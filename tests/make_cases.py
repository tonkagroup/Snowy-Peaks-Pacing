"""Random lookups answered straight from the full SQLite dataset, for checking the JS engine (tests/check_engine.mjs).

Usage: python tests/make_cases.py <snowy.sqlite> tests/cases.json [n per season, default 75]

The books as of a day = for each site type and stay date, the latest value reported on or before that day (a day's
reports often refresh only some stay dates). as_of is any calendar day, report day or not. Revenue follows the data
files: a site type/stay date/day whose revenue is incomplete counts as no revenue.
Also cancellation counts straight from the cancellations table.
"""
import json, os, random, sqlite3, sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from park_config import seasons

db = sqlite3.connect(sys.argv[1]); random.seed(11); per = int(sys.argv[3]) if len(sys.argv) > 3 else 75
types = [r[0] for r in db.execute('SELECT DISTINCT site_type FROM snap ORDER BY 1')]
cases, cancel_cases = [], []
for season in [r[0] for r in db.execute('SELECT DISTINCT season FROM snap ORDER BY 1')]:
    first, last = db.execute('SELECT min(as_of), max(as_of) FROM snap WHERE season=?', (season,)).fetchone()
    stays = [r[0] for r in db.execute('SELECT DISTINCT stay_date FROM snap WHERE season=? ORDER BY 1', (season,))]
    import datetime as dt
    span = (dt.date.fromisoformat(last) - dt.date.fromisoformat(first)).days
    for k in range(per):
        a = (dt.date.fromisoformat(first) + dt.timedelta(random.randrange(-5, span + 5))).isoformat()
        lo = random.randrange(len(stays)); hi = min(len(stays) - 1, lo + random.randrange(90))
        st = random.sample(types, random.randint(1, 3)) if random.random() < .5 else []
        filt = (' AND site_type IN (%s)' % ','.join('?' * len(st))) if st else ''
        q = f'''WITH g AS (SELECT site_type, stay_date, as_of, sum(nights) AS n,
                        CASE WHEN sum(revenue IS NULL) THEN NULL ELSE round(sum(revenue) * 100) END AS rc
                      FROM snap WHERE season=? AND stay_date BETWEEN ? AND ?{filt} GROUP BY 1, 2, 3),
                 l AS (SELECT site_type, stay_date, max(as_of) AS m FROM g WHERE as_of <= ? GROUP BY 1, 2)
                SELECT sum(g.n), sum(g.rc) FROM g JOIN l ON g.site_type=l.site_type AND g.stay_date=l.stay_date AND g.as_of=l.m'''
        n, rc = db.execute(q, [season, stays[lo], stays[hi], *st, a]).fetchone()
        cases.append({'season': season, 'as_of': a, 'stay_from': stays[lo], 'stay_to': stays[hi], 'site_types': st,
                      'nights': n or 0, 'revenue': round((rc or 0) / 100)})
for season in [r[0] for r in db.execute('SELECT DISTINCT season FROM cancels WHERE season IS NOT NULL ORDER BY 1')]:
    for k in range(15):
        cut = random.choice([r[0] for r in db.execute('SELECT substr(cancel_ts,1,10) FROM cancels WHERE season=?', (season,))])
        n, nights, fees = db.execute('''SELECT count(*), coalesce(sum(nights),0), coalesce(sum(fee),0) FROM cancels
                                        WHERE season=? AND substr(cancel_ts,1,10) <= ? AND booking_error=0''', (season, cut)).fetchone()
        cancel_cases.append({'season': season, 'as_of': cut, 'cancelled_sites': n, 'nights': nights, 'fees_kept': round(fees)})
json.dump({'bookings': cases, 'cancellations': cancel_cases}, open(sys.argv[2], 'w'))
print(len(cases), 'booking cases,', len(cancel_cases), 'cancellation cases')
