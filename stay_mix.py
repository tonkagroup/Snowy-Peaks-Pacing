"""Short-term vs long-term business (owner, Dec 2026: a stay of 28 nights or more is long-term; monthly discounts
start at one month). The daily occupancy reports don't say how long guests stay, so:

  short-term nights on the books (site type, stay date, report day) = nights of short stays (under 28 nights, per
      booked site) booked before that day and not cancelled before it, from Campspot's booking records
      (origination reports) and the cancellation records. Short stays are rarely changed after booking, so their
      final state in the records is a fair picture of the books on earlier days.
  long-term nights = the report's total - short-term (short-term is capped at the total). Long stays shortened
      later (winter guests leaving early) therefore land in long-term, where they belong.
  revenue: the reports give each night's total only. It is split by how much more a short-term night earns than a
      long-term night on the same kind of site: short revenue = total x k*S / (k*S + L), with k per season kind and
      site group measured on the rent roll (stay_mix.json, written by `python stay_mix.py ratios <rent roll.csv>`).
      An estimate: checked against the rent roll by `python stay_mix.py check <rent roll.csv> snowy.sqlite`.

Usage inside build_db.py: stay_mix.build(db, src, classify_site, parse_date) after the cancellations are read.
"""
import collections as C, csv, datetime as dt, json, os, sqlite3, sys

LONG_STAY = 28
HERE = os.path.dirname(os.path.abspath(__file__))


def seasons_cfg():
    cfg = json.load(open(os.path.join(HERE, 'seasons.json')))
    return {k: v for k, v in cfg.items() if not k.startswith('_')}


def season_of(stay, cfg):
    for k, v in cfg.items():
        if v['open'] <= stay <= v['close']:
            return k
    return None


def is_short(arr, dep):
    return (dt.date.fromisoformat(dep) - dt.date.fromisoformat(arr)).days < LONG_STAY


def build(db, src, classify_site, parse_date, until=None):
    """Table short_events(site_type, stay_date, day, delta): short-term nights added (booking date) or removed
    (cancel date). Table short_stays: short stays on the books (for the daily update to carry on from)."""
    import early_history as eh
    items = eh.read_originations(src, classify_site, parse_date, until)
    items = items + eh.unrecorded_cancellations(db, items, eh.imported)
    cancel_date = {(c, s, a, d): ts[:10] for c, s, a, d, ts in
                   db.execute('SELECT confirmation, site, arrival, departure, cancel_ts FROM cancels')}
    db.execute('DROP TABLE IF EXISTS short_events')
    db.execute('CREATE TABLE short_events (site_type TEXT, stay_date TEXT, day TEXT, delta INTEGER)')
    db.execute('DROP TABLE IF EXISTS short_stays')
    db.execute('CREATE TABLE short_stays (confirmation TEXT, site TEXT, arrival TEXT, departure TEXT, site_type TEXT, booked TEXT)')
    ev = C.Counter()
    for it in items:
        if not it['orig'] or not is_short(it['arr'], it['dep']):
            continue
        c = cancel_date.get((it['conf'], it['site'], it['arr'], it['dep'])) if it['cancelled'] else None
        if it['cancelled'] and not c:
            continue                  # cancelled, date unknown: leave it out (as early_history does)
        if until and c and c >= until:
            c = None                  # cancelled after the cutoff: still on the books as of the cutoff (test cuts only;
                                      # one-off exports and later booking records would otherwise leak it in)
        day = dt.date.fromisoformat(it['arr'])
        while day.isoformat() < it['dep']:
            ev[(it['type'], day.isoformat(), it['orig'])] += 1
            if c: ev[(it['type'], day.isoformat(), c)] -= 1
            day += dt.timedelta(1)
        if not c:
            db.execute('INSERT INTO short_stays VALUES (?,?,?,?,?,?)', (it['conf'], it['site'], it['arr'], it['dep'], it['type'], it['orig']))
    db.executemany('INSERT INTO short_events VALUES (?,?,?,?)', [(t, s, d, n) for (t, s, d), n in ev.items() if n])
    db.commit()
    return len(ev)


def short_series(db, season, dates, totals):
    """{type: {stay: [[as_of_index, short nights], ...]}} change points, short capped at the report's total.
    totals: {(type, stay): [(as_of_index, nights), ...]} change points of the total."""
    cfg = seasons_cfg()[season]
    ev = C.defaultdict(list)
    for t, stay, day, n in db.execute('SELECT site_type, stay_date, day, delta FROM short_events WHERE stay_date BETWEEN ? AND ? ORDER BY day',
                                      (cfg['open'], cfg['close'])):
        ev[(t, stay)].append((day, n))
    out = {}
    for key, tot in totals.items():
        e = ev.get(key)
        if not e:
            continue
        s, j, raw, k, total, last = [], 0, 0, 0, 0, None
        for i, d in enumerate(dates):
            while j < len(e) and e[j][0] < d:      # a report dated d holds activity through d-1
                raw += e[j][1]; j += 1
            while k < len(tot) and tot[k][0] <= i:
                total = tot[k][1]; k += 1
            v = max(0, min(raw, total))
            if v != last and (last is not None or v):
                s.append([i, v]); last = v
        if s:
            out.setdefault(key[0], {})[key[1]] = s
    return out


# ---------- revenue ratio from the rent roll ----------
def rent_roll_rows(path):
    """(stay date, site type name in the rent roll, short?, revenue for that night). Names and invoices are not read."""
    import rent_roll_totals as R
    for r in csv.DictReader(open(path, encoding='utf-8-sig', errors='replace')):
        a, d = R.parse(r['Arrival Date (within period)']), R.parse(r['Departure Date (within period)'])
        n = (d - a).days
        if not n: continue
        short = int(r['Site Nights (Entire Reservation)'] or n) < LONG_STAY
        per = R.num(r['Reservation Charges']) / n
        x = a
        while x < d:
            yield x.isoformat(), r['Campsite Type'], short, per
            x += dt.timedelta(1)


def _site_types():
    st = json.load(open(os.path.join(HERE, 'site_types.json')))
    norm = lambda s: ' '.join(s.replace('(PF)', '').lower().split())
    by_raw = {norm(c): t for t in st['types'] for c in t['campspot']}
    return lambda raw: by_raw.get(norm(raw)), {g for g, v in st['groups'].items() if v.get('import', True)}


def night_cells(path):
    """{(type, group, stay): [short nights, short revenue, long nights, long revenue]} from the rent roll."""
    classify, groups = _site_types()
    out = C.defaultdict(lambda: [0, 0.0, 0, 0.0])
    for stay, raw, short, per in rent_roll_rows(path):
        t = classify(raw)
        if not t or t['group'] not in groups: continue
        x = out[(t['name'], t['group'], stay)]
        if short: x[0] += 1; x[1] += per
        else: x[2] += 1; x[3] += per
    return out


def split(total, s, l, k):
    return total * (k * s / (k * s + l)) if s + l else 0.0


def ratios(night, seasons):
    """k per season kind and site group, fitted on the given seasons so that splitting each night's revenue
    (type, stay date) with it gives their actual short-term revenue: the same calculation the dashboard makes.
    Groups with too few short or long nights get none (the dashboard then uses 1: equal rates)."""
    cfg = seasons_cfg()
    pool = C.defaultdict(list)
    for (t, g, stay), v in night.items():
        s = season_of(stay, cfg)
        if s in seasons: pool[(s.split('-')[0], g)].append(v)
    out = {}
    for (kind, g), cells in pool.items():
        sn = sum(c[0] for c in cells); ln = sum(c[2] for c in cells); actual = sum(c[1] for c in cells)
        if sn < 50 or ln < 50: continue
        f = lambda k: sum(split(c[1] + c[3], c[0], c[2], k) for c in cells) - actual
        lo, hi = 0.5, 10.0
        if f(lo) > 0 or f(hi) < 0 or abs(f(lo) - f(hi)) < 1:
            # no fit (short and long stays rarely share a type and night, e.g. one-unit lodging types, where the
            # split is exact whatever k is): the ratio of average rates instead
            sr, lr = actual, sum(c[3] for c in cells)
            out.setdefault(kind, {})[g] = round(max(1.0, (sr / sn) / (lr / ln)), 3)
            continue
        for _ in range(60):
            mid = (lo * hi) ** 0.5
            lo, hi = (mid, hi) if f(mid) < 0 else (lo, mid)
        out.setdefault(kind, {})[g] = round((lo * hi) ** 0.5, 3)
    return out


def complete_seasons():
    # finished seasons wholly inside the rent roll's stay dates (2024-01-01 .. 2026-12-31)
    return [s for s, v in seasons_cfg().items() if v['open'] >= '2024-01-01' and v['close'] <= '2026-12-31']


def write_ratios(path):
    complete = complete_seasons()
    out = {'_note': 'Short-term vs long-term (28+ nights). short_rate_ratio k per season kind and site group, fitted on '
                    'the rent roll (finished seasons ' + ', '.join(sorted(complete)) + ') so that splitting each '
                    'night\'s revenue as short = total x k*S/(k*S+L) gives the actual short-term revenue. A group not '
                    'listed uses 1. Written by stay_mix.py ratios.',
           'long_stay_nights': LONG_STAY, 'short_rate_ratio': ratios(night_cells(path), complete)}
    json.dump(out, open(os.path.join(HERE, 'stay_mix.json'), 'w'), indent=2)
    print(json.dumps(out['short_rate_ratio'], indent=1))


def check(path, db_path):
    """Rent roll vs (a) short-term nights rebuilt from booking records (final books) and (b) the revenue split
    applied to the rent roll's own nights, with k fitted on the other seasons (leave one season out)."""
    cfg, complete, night = seasons_cfg(), complete_seasons(), night_cells(path)
    db = sqlite3.connect(db_path)
    rebuilt = C.Counter()
    for t, stay, n in db.execute('SELECT site_type, stay_date, sum(delta) FROM short_events GROUP BY 1,2'):
        s = season_of(stay, cfg)
        if s: rebuilt[s] += n
    print('| Season | Short-term nights (rent roll) | Rebuilt from booking records | Short-term revenue (rent roll) | Split estimate | Error | Worst month | Short share of revenue |')
    print('|---|---|---|---|---|---|---|---|')
    worst = 0
    for s in sorted(complete, key=lambda x: cfg[x]['open']):
        k = ratios(night, [x for x in complete if x != s]).get(s.split('-')[0], {})
        sn, sr, est, tot, month = 0, 0.0, 0.0, 0.0, C.defaultdict(lambda: [0.0, 0.0])
        for (t, g, stay), (a, b, c, d) in night.items():
            if season_of(stay, cfg) != s: continue
            e = split(b + d, a, c, k.get(g, 1))
            sn += a; sr += b; tot += b + d; est += e
            month[stay[:7]][0] += b; month[stay[:7]][1] += e
        err = 100 * (est - sr) / sr if sr else 0
        wm = max(month.items(), key=lambda m: abs(m[1][1] - m[1][0]) / max(m[1][0], 1))
        worst = max(worst, abs(err))
        print(f'| {s} | {sn:,} | {rebuilt[s]:,} | ${sr:,.0f} | ${est:,.0f} | {err:+.1f}% | {wm[0]} {100*(wm[1][1]-wm[1][0])/max(wm[1][0],1):+.1f}% | {100*sr/tot:.1f}% |')
        grp = C.defaultdict(lambda: [0.0, 0.0])
        for (t, g, stay), (a, b, c, d) in night.items():
            if season_of(stay, cfg) == s: grp[g][0] += b; grp[g][1] += split(b + d, a, c, k.get(g, 1))
        print('|  | by group: ' + ', '.join(f'{g} ${v[0]:,.0f} vs ${v[1]:,.0f}' for g, v in sorted(grp.items())) + ' | | | | | | |')
    return worst


if __name__ == '__main__':
    if sys.argv[1] == 'ratios': write_ratios(sys.argv[2])
    elif sys.argv[1] == 'check': check(sys.argv[2], sys.argv[3])
