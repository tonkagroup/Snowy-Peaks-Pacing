"""Phase 1 check: the dataset reproduces known figures exactly.

Usage: python tests/check_phase1.py <snowy.sqlite> <raw exports folder> [rent roll .csv]

1. Spot days: for sample report files, nights and revenue by stay month in the dataset (the books as of that day)
   equal the sums of the file itself.
2. Final totals: for each completed season, the dataset's last day equals the one-off final export, by month,
   and (nights) the rent roll, leaving out the groups the reports do not carry (mobile home lots, storage).
Prints PASS/FAIL lines; exits 1 on any failure.
"""
import collections as C, csv, datetime as dt, os, sqlite3, sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import build_db
from park_config import imported, season_of, seasons

FAILS = []

def report(ok, msg):
    print(('PASS ' if ok else 'FAIL ') + msg)
    if not ok: FAILS.append(msg)

def books(db, season, as_of):
    """(stay_date, site_type) -> (nights, revenue) on the books as of a day: latest row at or before it."""
    out = {}
    for stay, t, a, n, r in db.execute('''SELECT stay_date, site_type, as_of, sum(nights), sum(revenue) FROM snap
            WHERE season=? AND as_of<=? GROUP BY 1,2,3 ORDER BY 3''', (season, as_of)):
        out[(stay, t)] = (n, r)
    return out

def by_month(d):
    m = C.defaultdict(lambda: [0, 0.0])
    for (stay, _t), (n, r) in d.items():
        m[stay[:7]][0] += n; m[stay[:7]][1] += r or 0
    return m

def file_by_month(path, as_of):
    """Sums by (season, month) of a report file, and the stay dates it covers."""
    rows = build_db.read_rows(path)
    m, stays = C.defaultdict(lambda: [0, 0.0]), set()
    # what the importer takes from the file: nothing for seasons closed over a week earlier; for a cut-off file,
    # the stay dates before its incomplete last day
    tall = [r for r in build_db.tall_rows(rows, as_of, 'tall') if not build_db.after_close(as_of, r[1])]
    if len(rows) - 1 == build_db.ROW_LIMIT and tall:
        last = max(r[1] for r in tall); tall = [r for r in tall if r[1] < last]
    for (_a, d, t, n, rev, _s, _f) in tall:
        stays.add(d)
        if season_of(d) and imported(t) and 'DO NOT USE' not in t.upper():
            m[(season_of(d), d[:7])][0] += n; m[(season_of(d), d[:7])][1] += rev or 0
    return m, stays

def spot_days(db, raw):
    files = sorted(f for f in os.listdir(raw) if build_db.STAMP.search(f))
    used = {f for (f,) in db.execute("SELECT DISTINCT source FROM snap WHERE source LIKE '%T____%'")}
    picks = []
    for series in ('Snowy_Peaks_2025_through_winter_2026', 'Snowy_Peaks_Full_Year_2026', 'Snowy_Peaks_Winter_26_thru_winter_2027',
                   'NEW_Snowy_Peaks_Daily_Revenue_and_Occupancy_Repo'):
        cand = [f for f in files if f.startswith(series) and f in used]
        if cand: picks += [cand[len(cand) // 3], cand[-1]]
    # cut-off reports during Summer 2026's booking season (only their complete stay dates are imported)
    picks += [f for f in files if f in used and f.startswith('Snowy_Peaks_Full_Year_2026_')
              and build_db.STAMP.search(f).group(1) in ('2026-02-10', '2026-06-15', '2026-08-20')]
    for f in picks:
        as_of = build_db.STAMP.search(f).group(1)
        want, stays = file_by_month(os.path.join(raw, f), as_of)
        for season in sorted({s for s, _ in want}):
            got = by_month({k: v for k, v in books(db, season, as_of).items() if k[0] in stays})
            for (s, m), (n, r) in sorted(want.items()):
                if s != season: continue
                g = got.get(m, [0, 0.0])
                report(g[0] == n and abs(g[1] - r) < 0.5, f'{f[:45]}… as of {as_of}, {season} {m}: nights {g[0]} vs file {n}, revenue {g[1]:.0f} vs {r:.0f}')

def finals(db, raw, rent_roll):
    final, _files = build_db.read_final_exports(raw)
    want = C.defaultdict(lambda: [0, 0.0])
    for (season, _t, d), (n, rev, _s) in final.items():
        want[(season, d[:7])][0] += n; want[(season, d[:7])][1] += rev
    rr = C.Counter()
    if rent_roll:
        P = lambda s: dt.datetime.strptime(s.strip(), '%m-%d-%Y').date()
        for r in csv.DictReader(open(rent_roll, encoding='utf-8-sig', errors='replace')):
            if not imported(r['Campsite Type']): continue
            a, dep = P(r['Arrival Date (within period)']), P(r['Departure Date (within period)'])
            while a < dep:
                if season_of(a.isoformat()): rr[(season_of(a.isoformat()), a.isoformat()[:7])] += 1
                a += dt.timedelta(1)
    for season in sorted({s for s, _ in want}, key=lambda s: seasons()[s]['open']):
        last = db.execute('SELECT max(as_of) FROM snap WHERE season=?', (season,)).fetchone()[0]
        got = by_month(books(db, season, last))
        tn = tr = wn = wr = rn = 0
        for (s, m), (n, r) in sorted(want.items()):
            if s != season: continue
            g = got.get(m, [0, 0.0])
            report(g[0] == n and abs(g[1] - r) < 1, f'final {season} {m} (as of {last}): nights {g[0]} vs export {n}, revenue {g[1]:.0f} vs {r:.0f}'
                   + (f', rent roll nights {rr[(s, m)]}' if rent_roll else ''))
            if rent_roll: report(g[0] == rr[(s, m)], f'final {season} {m}: nights {g[0]} vs rent roll {rr[(s, m)]}')
            tn += g[0]; tr += g[1]; wn += n; wr += r; rn += rr[(s, m)]
        print(f'     {season} total: nights {tn:,} (export {wn:,}, rent roll {rn:,}); revenue ${tr:,.0f} (export ${wr:,.0f})')

if __name__ == '__main__':
    db = sqlite3.connect(sys.argv[1])
    spot_days(db, sys.argv[2])
    finals(db, sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else None)
    print(f'\n{len(FAILS)} failure(s)')
    sys.exit(1 if FAILS else 0)
