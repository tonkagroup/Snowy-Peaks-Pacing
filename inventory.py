"""Phase 0 inventory of a park's raw report exports.

Usage: python inventory.py <folder or .zip of raw exports> <output folder> [--seasons seasons.json]

Reads every .csv/.xlsx (subfolders included) and writes, without any guest details:
  inventory.md         what was found: report types, date ranges, layouts, gaps, truncated files, stale copies
  files.csv            one line per file: type, report date, layout, rows, stay-date range, flags
  season_totals.csv    final nights and revenue by season, month and site type, from the latest
                       occupancy report covering each stay date (compare against the rent roll)
Only column names, dates, site-type names and totals are read out; guest columns are never printed.
"""
import collections, csv, datetime as dt, hashlib, io, json, os, re, sys, tempfile, warnings, zipfile
warnings.filterwarnings('ignore')
import openpyxl

STAMP = re.compile(r'(\d{4}-\d{2}-\d{2})T(\d{4})')
ROW_LIMIT = 5000    # Campspot's scheduled (emailed) reports stop at exactly this many rows; exports pulled by hand do not
ROUND_LIMITS = (1000, 2000, 10000)    # other systems' usual caps: flagged as suspicious

DATE_FORMATS = (('YYYY-MM-DD', '%Y-%m-%d'), ('M/D/YYYY', '%m/%d/%Y'), ('MM-DD-YYYY', '%m-%d-%Y'))

def parse_date(v):
    """-> (iso date, format name) or (None, None). Accepts the four formats seen at Grizzly."""
    if isinstance(v, (dt.date, dt.datetime)):
        return (v.date() if isinstance(v, dt.datetime) else v).isoformat(), 'Excel date'
    s = str(v).strip()
    if not s: return None, None
    if re.fullmatch(r'\d{5}(\.0+)?', s):                       # Excel serial number saved as text
        return (dt.date(1899, 12, 30) + dt.timedelta(int(float(s)))).isoformat(), 'Excel serial'
    s = s[:10] if re.match(r'\d{4}-', s) else s.split(' ')[0]
    for name, f in DATE_FORMATS:
        try: return dt.datetime.strptime(s, f).date().isoformat(), name
        except ValueError: pass
    return None, None

def num(v):
    s = str(v).replace('$', '').replace(',', '').strip()
    try: return float(s) if s not in ('', 'None', 'N/A') else 0.0
    except ValueError: return 0.0

def read_rows(name, data):
    if name.lower().endswith('.xlsx'):
        ws = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True).active
        return [['' if c is None else c for c in r] for r in ws.iter_rows(values_only=True)]
    return list(csv.reader(io.StringIO(data.decode('utf-8-sig', errors='replace'))))

def col(h, *names):
    for n in names:
        if n in h: return h.index(n)
    return None

def classify(rows):
    """Report type from its columns, never from position or file name alone."""
    if not rows: return 'empty', []
    h = [str(x).strip() for x in rows[0]]
    if 'Stay Date' in h: return 'occupancy (wide, nights only)', h
    if any(x.startswith('Origination') for x in h): return 'originations', h
    if col(h, 'Cancelation Date', 'Cancelation (Park TZ) Time', 'Cancellation Date') is not None: return 'cancellations', h
    if col(h, 'Date') is not None and col(h, 'Occupied Sites') is not None: return 'occupancy by site type', h
    return 'unknown', h

def series_of(name):
    m = STAMP.search(name)
    base = name[:m.start()] if m else os.path.splitext(name)[0]
    base = re.sub(r'\d{4}-\d{2}-\d{2}', '<date>', base)
    return re.sub(r'[_\-\s]+$', '', base)

def iter_files(src):
    if src.lower().endswith('.zip'):
        with zipfile.ZipFile(src) as z:
            for i in z.infolist():
                n = os.path.basename(i.filename)
                if not i.is_dir() and not n.startswith('.'): yield i.filename, n, z.read(i)
    else:
        for root, _, names in os.walk(src):
            for n in names:
                if not n.startswith('.'):
                    p = os.path.join(root, n)
                    yield os.path.relpath(p, src), n, open(p, 'rb').read()

def main(src, out, seasons_path=None):
    seasons = json.load(open(seasons_path)) if seasons_path else {}
    os.makedirs(out, exist_ok=True)
    files, skipped = [], collections.Counter()
    occ = {}                 # (stay date, site type) -> (report date, nights, revenue, active sites) latest report wins
    for path, name, data in iter_files(src):
        if not name.lower().endswith(('.csv', '.xlsx')):
            skipped[os.path.splitext(name)[1].lower() or '(no extension)'] += 1; continue
        m = STAMP.search(name)
        rec = {'path': path, 'name': name, 'series': series_of(name), 'report_date': m.group(1) if m else '',
               'md5': hashlib.md5(data).hexdigest(), 'flags': []}
        try: rows = read_rows(name, data)
        except Exception as e:
            rec.update(type='unreadable', layout='', rows=0, stay_from='', stay_to='', date_formats='')
            rec['flags'].append(f'unreadable: {type(e).__name__}'); files.append(rec); continue
        kind, h = classify(rows)
        rec.update(type=kind, layout=' | '.join(h), rows=max(len(rows) - 1, 0))
        if not m: rec['flags'].append('no report date in name')
        if rec['rows'] == ROW_LIMIT: rec['flags'].append(f'TRUNCATED: {rec["rows"]} rows (export limit {ROW_LIMIT})')
        elif rec['rows'] in ROUND_LIMITS: rec['flags'].append(f'suspicious: exactly {rec["rows"]} rows')
        stays, fmts = [], collections.Counter()
        truncated = rec['rows'] == ROW_LIMIT          # a cut-off file never feeds the totals
        if kind == 'occupancy by site type':
            id_, it, io_, ir, ia = (col(h, 'Date'), col(h, 'Site Type Name', 'Site Type'), col(h, 'Occupied Sites'),
                                    col(h, 'Site Revenue', 'Revenue'), col(h, 'Active Sites', 'Available Sites'))
            if ir is None: rec['flags'].append('no revenue column')
            for r in rows[1:]:
                if len(r) <= max(x for x in (id_, it, io_) if x is not None): continue
                d, f = parse_date(r[id_])
                if not d: continue
                fmts[f] += 1; stays.append(d)
                t = str(r[it]).strip() if it is not None else '(all)'
                if truncated or 'DO NOT USE' in t.upper(): continue
                k, rd = (d, t), rec['report_date'] or '0000'
                if k not in occ or rd >= occ[k][0]:
                    occ[k] = (rd, num(r[io_]), num(r[ir]) if ir is not None else None,
                              num(r[ia]) if ia is not None else None)
        elif kind == 'occupancy (wide, nights only)':
            for v in rows[0][9:]:
                d, f = parse_date(v)
                if d: fmts[f] += 1; stays.append(d)
        elif kind in ('cancellations', 'originations'):
            ia = col(h, 'Arrival Date', 'Arrival')
            if ia is None and len(rows) > 1 and not any(str(x).strip() for x in rows[0]): rec['flags'].append('blank header row')
            for r in rows[1:]:
                if ia is not None and len(r) > ia:
                    d, f = parse_date(r[ia])
                    if d: fmts[f] += 1; stays.append(d)
        rec['stay_from'], rec['stay_to'] = (min(stays), max(stays)) if stays else ('', '')
        rec['date_formats'] = ', '.join(sorted(fmts))
        if stays and len(fmts) == 0: rec['flags'].append('dates not recognised')
        files.append(rec)

    # stale copies: byte-identical to the previous file of the same series while stays are still ahead
    by_series = collections.defaultdict(list)
    for r in files: by_series[r['series']].append(r)
    for rs in by_series.values():
        rs.sort(key=lambda r: (r['report_date'], r['name']))
        for prev, r in zip(rs, rs[1:]):
            if r['md5'] == prev['md5'] and r['type'] in ('cancellations', 'originations'):
                r['flags'].append('identical to previous (no new events: normal)')
            elif r['md5'] == prev['md5']:
                selling = r['stay_to'] and r['report_date'] and r['stay_to'] > r['report_date']
                r['flags'].append('STALE copy of previous report' if selling else 'identical to previous (season over: normal)')
            elif r['report_date'] and r['report_date'] == prev['report_date']:
                r['flags'].append('second file for the same report date')

    write_files_csv(files, out)
    totals = season_totals(occ, seasons)
    write_totals_csv(totals, out)
    write_report(files, by_series, totals, occ, skipped, src, out, seasons)
    print(f'{len(files)} files read; report in {os.path.join(out, "inventory.md")}')

def write_files_csv(files, out):
    with open(os.path.join(out, 'files.csv'), 'w', newline='') as f:
        w = csv.writer(f)
        w.writerow(['path', 'type', 'series', 'report_date', 'rows', 'stay_from', 'stay_to', 'date_formats', 'flags', 'layout'])
        for r in sorted(files, key=lambda r: (r['type'], r['series'], r['report_date'], r['name'])):
            w.writerow([r['path'], r['type'], r['series'], r['report_date'], r['rows'], r['stay_from'], r['stay_to'],
                        r['date_formats'], '; '.join(r['flags']), r['layout']])

def season_totals(occ, seasons):
    t = collections.defaultdict(lambda: [0.0, 0.0, False])   # (season, month, site type) -> nights, revenue, revenue missing
    for (d, typ), (_, n, rev, _) in occ.items():
        s = seasons.get(d[:4])
        if s and not (s['open'] <= d <= s['close']): continue
        k = (d[:4], d[:7], typ)
        t[k][0] += n
        if rev is None: t[k][2] = True
        else: t[k][1] += rev
    return t

def write_totals_csv(t, out):
    with open(os.path.join(out, 'season_totals.csv'), 'w', newline='') as f:
        w = csv.writer(f)
        w.writerow(['season', 'month', 'site_type', 'nights', 'revenue', 'revenue_missing'])
        for k in sorted(t): w.writerow([*k, int(t[k][0]), round(t[k][1], 2), 'yes' if t[k][2] else ''])

def day_gaps(dates):
    ds = sorted({dt.date.fromisoformat(d) for d in dates if d})
    gaps = []
    for a, b in zip(ds, ds[1:]):
        if (b - a).days > 1:
            gaps.append(f'{(a + dt.timedelta(1)).isoformat()}' + (f' to {(b - dt.timedelta(1)).isoformat()}' if (b - a).days > 2 else ''))
    return gaps

def write_report(files, by_series, totals, occ, skipped, src, out, seasons):
    L = [f'# Raw export inventory', '', f'Source: `{os.path.basename(src.rstrip("/"))}` - {len(files)} report files read.', '']
    if skipped: L += ['Not read (not .csv/.xlsx): ' + ', '.join(f'{n} {e}' for e, n in skipped.most_common()), '']
    L += ['## Report types', '', '| Type | Series (file name pattern) | Files | First report | Last report | Missing days | Layouts | Flags |',
          '|---|---|---|---|---|---|---|---|']
    for key, rs in sorted(by_series.items(), key=lambda kv: (kv[1][0]['type'], kv[0])):
        rd = [r['report_date'] for r in rs if r['report_date']]
        gaps = day_gaps(rd) if len(rd) > 3 else []
        layouts = collections.OrderedDict()
        for r in rs: layouts.setdefault(r['layout'], r['report_date'])
        flags = collections.Counter(f.split(':')[0] for r in rs for f in r['flags'])
        L.append(f'| {rs[0]["type"]} | `{key}` | {len(rs)} | {min(rd) if rd else "-"} | {max(rd) if rd else "-"} | '
                 f'{len(gaps) and sum(1 for _ in gaps)} gap(s) | {len(layouts)} | '
                 + (', '.join(f'{n}x {f}' for f, n in flags.most_common()) or '-') + ' |')
    L += ['', '## Details by series', '']
    for key, rs in sorted(by_series.items(), key=lambda kv: (kv[1][0]['type'], kv[0])):
        L += [f'### `{key}` ({rs[0]["type"]})', '']
        rd = [r['report_date'] for r in rs if r['report_date']]
        if len(rd) > 3:
            g = day_gaps(rd)
            L.append('- Missing report days: ' + (', '.join(g) if g else 'none'))
        fm = sorted({x for r in rs for x in r['date_formats'].split(', ') if x})
        L.append('- Date formats: ' + (', '.join(fm) or '-'))
        st = [r for r in rs if r['stay_from']]
        if st: L.append(f'- Stay/arrival dates covered: {min(r["stay_from"] for r in st)} to {max(r["stay_to"] for r in st)}')
        layouts = collections.OrderedDict()
        for r in sorted(rs, key=lambda r: r['report_date']): layouts.setdefault(r['layout'], r['report_date'] or '?')
        for i, (lay, since) in enumerate(layouts.items(), 1):
            L.append(f'- Layout {i} (from {since}): `{lay[:400]}`')
        for r in rs:
            for f in r['flags']:
                if not f.startswith('identical to previous') and not f.startswith('TRUNCATED'): L.append(f'- {r["report_date"] or r["name"]}: {f}')
        tr = sorted(r['report_date'] for r in rs if any(f.startswith('TRUNCATED') for f in r['flags']))
        if tr: L.append(f'- TRUNCATED at the {ROW_LIMIT}-row export limit: {len(tr)} files, {tr[0]} to {tr[-1]}')
        L.append('')
    # season summary
    L += ['## Season totals (latest occupancy report for each stay date)', '',
          'Compare these with the rent roll for each completed season. A stay date taken from a report '
          'produced before the season ended is not final.', '']
    by_season = collections.defaultdict(lambda: [0, 0.0, set(), set(), '9999', '0000'])
    for (d, typ), (rd, n, rev, _) in occ.items():
        s = seasons.get(d[:4])
        if s and not (s['open'] <= d <= s['close']): continue
        b = by_season[d[:4]]
        b[0] += n; b[1] += rev or 0; b[2].add(typ)
        if rev is None: b[3].add(d)
        b[4], b[5] = min(b[4], d), max(b[5], d)
    if by_season:
        L += ['| Season | First stay | Last stay | Nights | Revenue | Site types | Stay dates without revenue |', '|---|---|---|---|---|---|---|']
        for y, (n, rev, types, norev, lo, hi) in sorted(by_season.items()):
            L.append(f'| {y} | {lo} | {hi} | {int(n):,} | ${rev:,.0f} | {len(types)} | {len(norev)} |')
        L += ['', 'Month by site type: `season_totals.csv`.', '', '## Site types seen', '',
              '| Site type (as named in the reports) | Seasons | Most active sites on one date |', '|---|---|---|']
        types = collections.defaultdict(lambda: [set(), 0])
        for (d, typ), (_, _, _, a) in occ.items():
            types[typ][0].add(d[:4]); types[typ][1] = max(types[typ][1], a or 0)
        for t, (ys, a) in sorted(types.items()):
            L.append(f'| {t} | {", ".join(sorted(ys))} | {int(a) or "-"} |')
    else:
        L.append('No occupancy-by-site-type report was recognised.')
    unknown = [r for r in files if r['type'] in ('unknown', 'unreadable')]
    if unknown:
        groups = collections.OrderedDict()
        for r in unknown: groups.setdefault((r['series'], r['type'], r['layout']), []).append(r)
        L += ['', '## Files not recognised', ''] + [f'- `{k[0]}` ({len(v)} files, {k[1]}): columns `{k[2][:300]}`' for k, v in groups.items()]
    open(os.path.join(out, 'inventory.md'), 'w').write('\n'.join(L) + '\n')

if __name__ == '__main__':
    a = sys.argv[1:]
    sp = a[a.index('--seasons') + 1] if '--seasons' in a else None
    main(a[0], a[1], sp)
