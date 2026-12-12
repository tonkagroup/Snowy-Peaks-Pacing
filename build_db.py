"""Import every Campspot export in a folder into one SQLite dataset (Snowy Peaks).

Usage: python build_db.py <raw_exports_folder> <output.sqlite> [--until YYYY-MM-DD]
(--until ignores reports dated after that day; used to test the daily update against a full rebuild.)

Table snap: one row per (as_of, stay_date, site_type_raw) = the books on that morning.
Seasons come from seasons.json (summer and winter; winter spans the new year), site types from site_types.json.

Files read (recognised by their columns, never by position):
  scheduled occupancy reports, by site type ...........  'Site Type Name', 'Date', 'Occupied Sites', ...
  scheduled occupancy reports, wide, nights only ......  first row holds 'Stay Date' and one column per night
  cancellations (scheduled and one-off) ...............  'Cancelation ...' columns, see cancels.py
  origination reports (scheduled and one-off) .........  read by early_history.py
  one-off "Daily_Revenue_and_Occupancy_by_Site_Type_-_..._retrieved_YYYYMMDD" exports: the final numbers for their
      stay dates, used to rebuild stay dates no daily report covered, and as a real report on the retrieval day.
Rejected: files for another park, scheduled reports cut off at Campspot's 5,000-row limit, and (while the season
is selling) byte-identical repeats that the booking records show should have changed.
"""
import csv, datetime as dt, hashlib, os, re, sqlite3, sys, time, warnings
warnings.filterwarnings('ignore')
import openpyxl
import cancels as cancel_import
import early_history
import stay_mix
from park_config import classify_site, imported, park, season_of, seasons, site_type_names

def parse_date(s):
    s = str(s).strip()[:10] if '-' in str(s) else str(s).strip().split(' ')[0]
    for f in ('%Y-%m-%d', '%m/%d/%Y', '%m-%d-%Y'):
        try: return dt.datetime.strptime(s, f).date().isoformat()
        except ValueError: pass
    return None

def num(s):
    s = str(s).replace('$', '').replace(',', '').strip()
    try: return float(s) if s not in ('', 'None') else 0.0
    except ValueError: return 0.0

def read_rows(path):
    if path.endswith('.xlsx'):
        ws = openpyxl.load_workbook(path, read_only=True).active
        return [['' if c is None else str(c) for c in r] for r in ws.iter_rows(values_only=True)]
    with open(path, encoding='utf-8-sig', errors='replace') as f:
        return list(csv.reader(f))

STAMP = re.compile(r'(\d{4}-\d{2}-\d{2})T(\d{4})')
RETRIEVED = re.compile(r'(\d{8})-(\d{8})_retrieved_(\d{8})')
ROW_LIMIT = park()['row_limit']      # scheduled reports stop at exactly this many rows

def kind_of(rows):
    if not rows: return 'empty'
    h0 = [x.strip() for x in rows[0]]
    if 'Stay Date' in h0: return 'wide'
    if any(x.startswith('Origination') for x in h0): return 'originations'
    if any(x.startswith('Cancelation') for x in h0): return 'cancellations'
    if 'Site Type Name' in h0 and 'Occupied Sites' in h0: return 'tall'
    return 'unknown'

def park_names(rows, kind):
    """Park names found in a report (empty if it has no park column)."""
    hdr = rows[1] if kind == 'wide' and len(rows) > 1 else rows[0]
    h = [x.strip() for x in hdr]
    col = next((h.index(c) for c in ('Park Name', 'Park') if c in h), None)
    if col is None: return set()
    return {r[col].strip() for r in rows[(2 if kind == 'wide' else 1):] if len(r) > col and r[col].strip() not in ('', 'None')}

def tall_rows(rows, as_of, srcfmt):
    h = [x.strip() for x in rows[0]]
    sites_col = 'Active Sites' if 'Active Sites' in h else 'Available Sites'
    ix = {k: h.index(k) for k in ('Site Type Name', 'Date', 'Occupied Sites', 'Site Revenue', sites_col)}
    out = []
    for r in rows[1:]:
        if len(r) <= max(ix.values()): continue
        d = parse_date(r[ix['Date']])
        if d: out.append((as_of, d, r[ix['Site Type Name']].strip(), int(num(r[ix['Occupied Sites']])),
                          num(r[ix['Site Revenue']]), int(num(r[ix[sites_col]])), srcfmt))
    return out

def wide_rows(rows, as_of, covered):
    """Nights-only layout: row 0 'Stay Date' + one column per night, row 1 column names, then one row per type.
    A revenue report for the same morning is authoritative for the stay dates it covers."""
    first = [x.strip() for x in rows[0]].index('Stay Date') + 1
    names = [x.strip() for x in rows[1]]
    it, ia = names.index('Site Type'), names.index('Active Sites')
    dates = [parse_date(d) for d in rows[0][first:]]
    out = []
    for r in rows[2:]:
        if len(r) <= first or not r[it].strip() or r[it].strip() == 'None': continue
        for d, v in zip(dates, r[first:]):
            if d and not (covered and covered[0] <= d <= covered[1]):
                out.append((as_of, d, r[it].strip(), int(num(v)), None, int(num(r[ia])), 'wide'))
    return out

SETTLED_DAYS = 7    # a season's books are final this many days after it closes

def after_close(as_of, stay):
    """True for a report dated more than SETTLED_DAYS after the stay's season closed. Such reports do not change
    the season: its final numbers come from the one-off export. (On Oct 7 2026 the scheduled report dropped the
    Standard Tent Site type for good, which would otherwise erase a closed season's tent nights.)"""
    sid = season_of(stay)
    if not sid: return False
    close = dt.date.fromisoformat(seasons()[sid]['close'])
    return dt.date.fromisoformat(as_of) > close + dt.timedelta(days=SETTLED_DAYS)

def cut_by_date(out_rows):
    """A cut-off report is usable only if Campspot cut it by date (every site type kept up to the cut). One cut by
    site type keeps only the first types in its sort order: it has far fewer site types than the park."""
    n_types = len({classify_site(r[2]) for r in out_rows})
    park_types = [t for t in site_type_names() if imported(t)]
    return n_types >= 0.75 * len(park_types)

_T0 = time.time()
def step(msg):
    print(f'[{time.time() - _T0:6.0f}s] {msg}', flush=True)

def log(db, f, status, n, note):
    db.execute('INSERT INTO import_log VALUES(?,?,?,?)', (f, status, n, note))

def main(src, out, until=None):
    if os.path.exists(out): os.remove(out)
    db = sqlite3.connect(out)
    db.executescript('''
      CREATE TABLE snap(as_of TEXT, stay_date TEXT, season TEXT, site_type_raw TEXT,
        site_type TEXT, nights INT, revenue REAL, active_sites INT, source TEXT,
        PRIMARY KEY(as_of, stay_date, site_type_raw));
      CREATE TABLE import_log(file TEXT, status TEXT, rows INT, note TEXT);
      CREATE TABLE stale_candidates(as_of TEXT, file TEXT, stay_from TEXT, stay_to TEXT);
      CREATE TABLE stale_days(season TEXT, as_of TEXT, file TEXT);''')
    db.execute(cancel_import.SCHEMA)
    match = park()['park_match']
    names = sorted(f for f in os.listdir(src) if f.endswith(('.csv', '.xlsx')))

    step(f'reading {len(names)} files')
    # 1. read every scheduled report once; keep only the latest file of a series for each report day
    reports = []          # (as_of, time, series, file, kind, rows)
    for f in names:
        if RETRIEVED.search(f) and f.startswith('Daily_Revenue_and_Occupancy_by_Site_Type_-_'):
            continue                                            # one-off final exports: step 4
        rows = read_rows(os.path.join(src, f))
        kind = kind_of(rows)
        if kind == 'empty' or (kind in ('cancellations', 'originations') and len(rows) < 2):
            log(db, f, 'empty', 0, kind); continue
        other = {p for p in park_names(rows, kind) if match not in p}
        if other:
            log(db, f, 'rejected', len(rows) - 1, 'another park: ' + ', '.join(sorted(other))); continue
        m = STAMP.search(f)
        if kind == 'cancellations':
            if until and m and m.group(1) > until: continue
            n = cancel_import.import_rows(db, rows, f, classify_site, match)
            log(db, f, 'ok', n, 'cancellations'); continue
        if kind == 'originations':
            log(db, f, 'deferred', len(rows) - 1, 'booking records (early_history.py)'); continue
        if kind == 'unknown':
            log(db, f, 'skipped', 0, 'columns not recognised'); continue
        if not m:
            log(db, f, 'skipped', 0, 'no report date in the name'); continue
        if until and m.group(1) > until: continue
        reports.append((m.group(1), m.group(2), f[:m.start()], f, kind, rows))
    latest = {}
    for r in reports:
        k = (r[2], r[0])
        if k in latest: log(db, latest[k][3] if latest[k][1] < r[1] else r[3], 'superseded', 0, 'a later file arrived the same day')
        if k not in latest or latest[k][1] < r[1]: latest[k] = r
    reports = sorted(latest.values(), key=lambda r: (r[0], r[4] != 'tall', r[3]))   # by day; revenue reports first

    step(f'importing {len(reports)} daily reports')
    # 2. import, day by day
    tall_range = {}       # as_of -> (first, last) stay date covered by that day's revenue reports
    state = {}            # (stay date, site type) -> latest (nights, revenue), to record types a report leaves out
    last_hash = {}
    for as_of, _t, series, f, kind, rows in reports:
        out_rows = tall_rows(rows, as_of, 'tall') if kind == 'tall' else wide_rows(rows, as_of, tall_range.get(as_of))
        out_rows = [r for r in out_rows if not after_close(r[0], r[1])]
        cut = kind == 'tall' and len(rows) - 1 == ROW_LIMIT
        if cut and out_rows and not cut_by_date(out_rows):
            log(db, f, 'rejected', len(rows) - 1, f'cut off at the {ROW_LIMIT}-row export limit, keeping only some site types'); continue
        if cut and out_rows:
            # Campspot keeps the earliest stay dates (every site type) and stops mid-way through one day: keep the
            # stay dates before that day (checked: the Sep 30 2026 cut-off report equals the final export there)
            last = max(r[1] for r in out_rows)
            out_rows = [r for r in out_rows if r[1] < last]
        # An identical file is either a quiet day or a stale copy; decided in step 3 from the booking records.
        h = hashlib.md5(open(os.path.join(src, f), 'rb').read()).hexdigest()
        if last_hash.get(series) == h and out_rows:
            ds = [x[1] for x in out_rows]
            db.execute('INSERT INTO stale_candidates VALUES(?,?,?,?)', (as_of, f, min(ds), max(ds)))
        last_hash[series] = h
        if kind == 'tall' and out_rows:
            ds = [x[1] for x in out_rows]
            prev = tall_range.get(as_of, (min(ds), max(ds)))
            tall_range[as_of] = (min(prev[0], min(ds)), max(prev[1], max(ds)))
        n = insert(db, out_rows, f, state)
        if cut: log(db, f, 'partial', n, f'cut off at the {ROW_LIMIT}-row export limit; kept stay dates before {last}')
        else: log(db, f, 'ok', n, kind if out_rows else 'empty')

    # indexes before the per-stay-date steps below (the table holds millions of rows)
    db.execute('CREATE INDEX ix ON snap(season, as_of, stay_date)')
    db.execute('CREATE INDEX ix_stay ON snap(season, stay_date, site_type)')
    step('checking identical reports against booking records')
    # 3. stale copies: identical file while the season sells AND booking records show changes that day
    decide_stale(db, src)
    # 4. stay dates no daily report covered, final numbers, estimates
    step('backfilling stay dates no report covered'); backfill_missing_stays(db, src, until)
    step('adding final exports'); add_final_exports(db, src, until)
    step('rebuilding history from booking records'); early_history.rebuild_early_history(db, src, classify_site, parse_date)
    step('estimating stale days'); early_history.fill_stale_days(db, src, classify_site, parse_date)
    step('estimating missing revenue'); early_history.estimate_missing_revenue(db)
    step('short-term stays from booking records'); stay_mix.build(db, src, classify_site, parse_date, until)
    step('done')
    db.commit()
    for r in db.execute("SELECT status, count(*), sum(rows) FROM import_log GROUP BY status"): print(r)
    other = db.execute("SELECT DISTINCT site_type_raw FROM snap WHERE site_type='Other'").fetchall()
    if other: print('UNRECOGNISED SITE TYPES (add them to site_types.json):', other)
    return db

def insert(db, out_rows, f, state=None):
    """Insert a report's rows. A report covers every site type for its stay dates, so a type it leaves out had
    nothing booked: with `state` ((stay, site type) -> last nights, revenue), such a type that still showed bookings
    gets a zero row that day instead of carrying its old value forward (e.g. Overflow after its sites were reassigned)."""
    n, present = 0, set()
    for a, d, t, nights, rev, sites, srcfmt in out_rows:
        season = season_of(d)
        if not season or 'DO NOT USE' in t.upper() or not imported(t): continue
        cur = db.execute('INSERT OR IGNORE INTO snap VALUES(?,?,?,?,?,?,?,?,?)',
                         (a, d, season, t, classify_site(t), nights, rev, sites, f))
        n += cur.rowcount
        present.add((d, classify_site(t)))
    if state is not None and out_rows:
        a, stays = out_rows[0][0], {r[1] for r in out_rows}
        nightly_only = out_rows[0][4] is None
        sums = {}
        for (d, st) in present:
            sums[(d, st)] = db.execute('SELECT sum(nights), sum(revenue) FROM snap WHERE as_of=? AND stay_date=? AND site_type=?',
                                       (a, d, st)).fetchone()
        for (d, st), (old_n, old_r) in list(state.items()):
            if d in stays and (d, st) not in present and (old_n or old_r):
                db.execute('INSERT OR IGNORE INTO snap VALUES(?,?,?,?,?,?,?,?,?)',
                           (a, d, season_of(d), 'absent:' + st, st, 0, None if nightly_only else 0.0, 0, f))
                state[(d, st)] = (0, 0.0)
        state.update(sums)
    return n

def decide_stale(db, src):
    """Snowy Peaks books months ahead with long stays, so many days genuinely have no change: an identical report
    is a stale copy only if the booking or cancellation records show a change for its stay dates on the day before
    (a report dated d holds activity through d-1). The stale day is removed and estimated later."""
    cands = db.execute('SELECT as_of, file, stay_from, stay_to FROM stale_candidates').fetchall()
    if not cands: return
    items = early_history.read_originations(src, classify_site, parse_date)
    cancel_date = {(c, s, a, d): ts[:10] for c, s, a, d, ts in
                   db.execute('SELECT confirmation, site, arrival, departure, cancel_ts FROM cancels')}
    first_record = min((it['orig'] for it in items if it['orig']), default=None)
    for as_of, f, lo, hi in cands:
        prev_day = (dt.date.fromisoformat(as_of) - dt.timedelta(1)).isoformat()
        if not first_record or prev_day < first_record:
            log(db, f, 'ok', 0, 'identical to the previous report; no booking records to check'); continue
        changed = {}
        for it in items:
            for day, sign in ((it['orig'], 1), (cancel_date.get((it['conf'], it['site'], it['arr'], it['dep'])) if it['cancelled'] else None, -1)):
                if day != prev_day: continue
                d = dt.date.fromisoformat(it['arr'])
                while d.isoformat() < it['dep']:
                    s = d.isoformat()
                    if lo <= s <= hi:
                        changed[(it['type'], s)] = changed.get((it['type'], s), 0) + sign
                    d += dt.timedelta(1)
        changed = {k: v for k, v in changed.items() if v and k[1] > prev_day}   # nights still to come only
        if not changed:
            log(db, f, 'ok', 0, 'identical to the previous report: a quiet day (no bookings or cancellations)'); continue
        seasons_hit = sorted({season_of(s) for _, s in changed if season_of(s)})
        db.execute('DELETE FROM snap WHERE as_of=? AND source=?', (as_of, f))
        for season in seasons_hit: db.execute('INSERT INTO stale_days VALUES(?,?,?)', (season, as_of, f))
        log(db, f, 'stale', 0, f'identical to the previous report, but {sum(abs(v) for v in changed.values())} nights changed the day before')

def read_final_exports(src, until=None):
    """One-off Campspot exports: (season, raw type, stay) -> (nights, revenue, open sites), and their retrieval dates."""
    final, files = {}, []
    for f in sorted(os.listdir(src)):
        m = RETRIEVED.search(f)
        if not (m and f.startswith('Daily_Revenue_and_Occupancy_by_Site_Type_-_')): continue
        got = dt.datetime.strptime(m.group(3), '%Y%m%d').date().isoformat()
        if until and got > until: continue
        rows = read_rows(os.path.join(src, f))
        if {p for p in park_names(rows, 'tall') if park()['park_match'] not in p}: continue
        files.append((got, f, rows))
        for (_a, d, t, n, rev, sites, _s) in tall_rows(rows, got, 'export'):
            if season_of(d) and imported(t) and 'DO NOT USE' not in t.upper():
                final[(season_of(d), t, d)] = (n, rev, sites)
    return final, files

def add_final_exports(db, src, until=None):
    """A one-off export is the books on the day it was retrieved: add it as that day's report for its stay dates
    (unless a scheduled report already covers that day), so completed seasons end on their final numbers."""
    _final, files = read_final_exports(src, until)
    for got, f, rows in files:
        out_rows = [r for r in tall_rows(rows, got, 'export')
                    if not db.execute('SELECT 1 FROM snap WHERE as_of=? AND season=? LIMIT 1', (got, season_of(r[1]))).fetchone()]
        state = {}
        for season in sorted({season_of(r[1]) for r in out_rows if season_of(r[1])}):
            for stay, st, n_, r_ in db.execute('''SELECT s.stay_date, s.site_type, sum(s.nights), sum(s.revenue)
                    FROM snap s JOIN (SELECT stay_date, site_type, max(as_of) AS m FROM snap WHERE season=? AND as_of<?
                                      GROUP BY 1, 2) x
                      ON s.season=? AND s.stay_date=x.stay_date AND s.site_type=x.site_type AND s.as_of=x.m
                    GROUP BY 1, 2''', (season, got, season)):
                state[(stay, st)] = (n_, r_)
        n = insert(db, out_rows, f, state)
        log(db, f, 'ok', n, f'final numbers, as a report dated {got}')

def backfill_missing_stays(db, src, until=None):
    """Fill stay dates the daily reports never covered (e.g. May 1, 2025, before the reports' date range started)
    from the one-off occupancy exports (final nights, revenue, open sites) and the origination reports (every booked
    site with its booking date). 'On the books as of day d' = bookings made before d that weren't cancelled before d,
    because a report dated d holds activity through d-1. Also fills final revenue into nights-only rows."""
    final, _files = read_final_exports(src, until)
    if not final: return
    first_revs = {}
    for (season, t, d), (n, rev, _) in final.items():
        if season not in first_revs:
            first_revs[season] = db.execute("SELECT min(as_of) FROM snap WHERE season=? AND revenue IS NOT NULL", (season,)).fetchone()[0]
        first_rev = first_revs[season]
        if first_rev and n:
            db.execute('UPDATE snap SET revenue = ? * nights / ? WHERE season=? AND site_type=? AND stay_date=? AND revenue IS NULL AND as_of >= ?',
                       (rev, n, season, classify_site(t), d, first_rev))
    have = {(s, d) for s, d in db.execute('SELECT DISTINCT season, stay_date FROM snap')}
    missing = {(s, t, d) for (s, t, d) in final if (s, d) not in have}
    items = early_history.read_originations(src, classify_site, parse_date)
    if not missing or not items: return
    cancel_date = {(c, s, a, d): ts[:10] for c, s, a, d, ts in
                   db.execute('SELECT confirmation, site, arrival, departure, cancel_ts FROM cancels')}
    for season in sorted({s for s, _, _ in missing}):
        stays = {d for s, _, d in missing if s == season}
        events = early_history.season_events(items, cancel_date, stays)
        dates = [r[0] for r in db.execute('SELECT DISTINCT as_of FROM snap WHERE season=? ORDER BY 1', (season,))]
        first_rev = db.execute("SELECT min(as_of) FROM snap WHERE season=? AND revenue IS NOT NULL", (season,)).fetchone()[0]
        for as_of in dates:
            counts = early_history.books_before(events, as_of)
            for (s, t, d) in missing:
                if s != season: continue
                n_final, rev_final, open_sites = final[(s, t, d)]
                n = max(0, counts.get((classify_site(t), d), 0))
                rev = (rev_final * n / n_final if n_final else 0.0) if (first_rev and as_of >= first_rev) else None
                db.execute('INSERT OR IGNORE INTO snap VALUES(?,?,?,?,?,?,?,?,?)',
                           (as_of, d, s, t, classify_site(t), n, rev, open_sites, 'rebuilt from originations'))
        log(db, 'backfill', 'ok', len(stays) * len(dates), f'{season}: {len(stays)} stay dates rebuilt ({min(stays)} to {max(stays)})')

if __name__ == '__main__':
    a = sys.argv[1:]
    until = a[a.index('--until') + 1] if '--until' in a else None
    main(a[0], a[1], until)
