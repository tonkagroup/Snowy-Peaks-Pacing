"""Fill in what the daily reports never captured, from Campspot's Reservation Item Origination reports.

rebuild_early_history: the days between a season's first booking and its first daily report.
estimate_missing_revenue: revenue for report days that have nights but no revenue.

Both are estimates, recorded in season_notes so the dashboard can mark them. Tests (2026, which has real daily
reports for its whole booking cycle):
  nights rebuilt from origination reports  season totals within 1%, months mostly within 2%
  revenue = nights x final rate            within 0.6% from mid-October on; first weeks of a cycle ~10% high
"""
import csv
import datetime as dt
import os
import re

import cancels as cancel_import
from park_config import imported, park

# The one-off export and the daily scheduled report name the same columns differently.
ORIG_COLS = {
    'orig': ('Origination Date', 'Origination/Claimed (Park TZ) Date'),
    'arr': ('Arrival', 'Arrival Date'),
    'dep': ('Departure', 'Departure Date'),
    'type': ('Type', 'Site/Add-on Type'),
    'site': ('Site/Add-On Name', 'Site/Add-on Name'),
    'park': ('Park', 'Park Name'),
}


def is_origination_file(name):
    return name.startswith('Reservation_Item_Origination_Report_') or 'Reservation_Item_Originations' in name


def _get(r, key):
    for c in ORIG_COLS[key]:
        if c in r:
            return r[c] or ''
    return ''


def read_originations(src, classify_site, parse_date, until=None):
    """Every booked site in the origination reports, de-duplicated across overlapping reports.
    Guest names and staff names are not kept. Only types read from daily reports (site_types.json import=true),
    only this park, and (with until) only bookings made before that report date."""
    # A reservation appears in every report made while it existed, with the dates, sites and status it had then.
    # Take each confirmation only from the newest report holding it, so an edited stay (new dates or site)
    # or a later cancellation is not counted once per version.
    seen, items, owned = set(), [], set()
    files = sorted((x for x in os.listdir(src) if is_origination_file(x)),
                   key=lambda x: (_report_date(x), os.path.getsize(os.path.join(src, x))), reverse=True)
    for f in files:
        in_file = set()
        for r in csv.DictReader(open(os.path.join(src, f), encoding='utf-8-sig', errors='replace')):
            if 'Confirmation' not in r or not r['Confirmation']:
                continue
            if r['Confirmation'].strip() in owned:
                continue
            in_file.add(r['Confirmation'].strip())
            if _get(r, 'park') and park()['park_match'] not in _get(r, 'park'):
                continue
            raw = _get(r, 'type')
            if not imported(raw):
                continue
            a, dep, orig = parse_date(_get(r, 'arr')), parse_date(_get(r, 'dep')), parse_date(_get(r, 'orig'))
            conf, site = r['Confirmation'].strip(), cancel_import.norm_site(_get(r, 'site'))
            k = (conf, site, a, dep, r['Reservation Status'])
            if not a or not dep or k in seen or (until and orig and orig >= until):
                continue
            seen.add(k)
            items.append({'orig': orig, 'cancelled': r['Reservation Status'] == 'CANCELLED',
                          'conf': conf, 'site': site, 'arr': a, 'dep': dep, 'type': classify_site(raw)})
        owned |= in_file
    return items


def _report_date(name):
    """The day a report was made, from its file name: scheduled '..._2026-12-11T0611.csv' or one-off
    '..._231201-261211_...' (the second date is the day it was pulled)."""
    m = re.search(r'_(\d{4}-\d{2}-\d{2})T\d{4}', name)
    if m: return m.group(1)
    m = re.search(r'_\d{6}-(\d{2})(\d{2})(\d{2})_', name)
    return f'20{m.group(1)}-{m.group(2)}-{m.group(3)}' if m else ''



def season_events(items, cancel_date, stays):
    """date -> {(site type, stay date): change in nights} from bookings (+ on the booking date) and cancellations
    (- on the cancel date), for the given stay dates."""
    events = {}
    for it in items:
        if not it['orig']:
            continue
        per = {}
        day = dt.date.fromisoformat(it['arr'])
        while day.isoformat() < it['dep']:
            k = (it['type'], day.isoformat())
            if k[1] in stays:
                per[k] = per.get(k, 0) + 1
            day += dt.timedelta(1)
        if not per:
            continue
        e = events.setdefault(it['orig'], {})
        for k, v in per.items():
            e[k] = e.get(k, 0) + v
        if it['cancelled']:
            c = cancel_date.get((it['conf'], it['site'], it['arr'], it['dep']))
            if c:
                e = events.setdefault(c, {})
                for k, v in per.items():
                    e[k] = e.get(k, 0) - v
    return events


def books_before(events, day):
    """Rebuilt nights on the books for a report dated `day` (activity through day-1)."""
    cum = {}
    for d, changes in events.items():
        if d < day:
            for k, v in changes.items():
                cum[k] = cum.get(k, 0) + v
    return cum


def final_rates(db, season):
    """rate(site type, stay date) = final revenue / nights for that night (type-month rate if it never sold)."""
    latest = {}
    for t, stay, _as_of, n, r in db.execute(
            'SELECT site_type, stay_date, as_of, sum(nights), sum(revenue) FROM snap WHERE season=? '
            'GROUP BY 1,2,3 HAVING sum(revenue IS NULL) = 0 ORDER BY 3', (season,)):
        latest[(t, stay)] = (n, r)
    tm = {}
    for (t, stay), (n, r) in latest.items():
        x = tm.setdefault((t, stay[5:7]), [0, 0.0])
        x[0] += n
        x[1] += r

    def rate(t, stay):
        n, r = latest.get((t, stay), (0, 0))
        if n:
            return r / n
        n, r = tm.get((t, stay[5:7]), (0, 0))
        return r / n if n else 0.0
    return rate


def fill_stale_days(db, src, classify_site, parse_date):
    """Days where Campspot re-sent the previous report unchanged (detected in build_db.py) are estimated: the last
    real report before it, plus the change the booking records show between the two dates. Revenue for that change
    is nights x the final rate for that site type and night."""
    if not db.execute("SELECT name FROM sqlite_master WHERE name='stale_days'").fetchone():
        return
    db.execute('CREATE TABLE IF NOT EXISTS estimated_days(season TEXT, as_of TEXT, reason TEXT)')
    stale = db.execute('SELECT DISTINCT season, as_of FROM stale_days ORDER BY 1, 2').fetchall()
    if not stale:
        return
    items = read_originations(src, classify_site, parse_date)
    cancel_date = {(c, s, a, d): ts[:10] for c, s, a, d, ts in
                   db.execute('SELECT confirmation, site, arrival, departure, cancel_ts FROM cancels')}
    cache = {}
    for season, day in stale:
        if db.execute('SELECT 1 FROM snap WHERE season=? AND as_of=? LIMIT 1', (season, day)).fetchone():
            continue  # a real report exists for that day after all (e.g. a duplicate download)
        prev = db.execute("SELECT max(as_of) FROM snap WHERE season=? AND as_of < ? AND source NOT IN "
                          "('rebuilt from originations', 'estimated (stale report)')", (season, day)).fetchone()[0]
        if not prev:
            continue
        if season not in cache:
            stays = {d for (d,) in db.execute('SELECT DISTINCT stay_date FROM snap WHERE season=?', (season,))}
            cache[season] = (season_events(items, cancel_date, stays), final_rates(db, season))
        events, rate = cache[season]
        if not events or min(events) >= prev:
            continue  # no booking records cover this period
        before, after = books_before(events, prev), books_before(events, day)
        real = {(t, stay): (n, r) for t, stay, n, r in db.execute(
            'SELECT site_type, stay_date, sum(nights), CASE WHEN sum(revenue IS NULL) THEN NULL ELSE sum(revenue) END '
            'FROM snap WHERE season=? AND as_of=? GROUP BY 1,2', (season, prev))}
        rows = []
        for k in set(real) | set(before) | set(after):
            n0, r0 = real.get(k, (0, 0.0))
            n = max(0, n0 + after.get(k, 0) - before.get(k, 0))
            r = None if r0 is None else r0 + (n - n0) * rate(*k)
            rows.append((day, k[1], season, 'estimated:' + k[0], k[0], n, r, 0, 'estimated (stale report)'))
        db.executemany('INSERT OR IGNORE INTO snap VALUES(?,?,?,?,?,?,?,?,?)', rows)
        db.execute('INSERT INTO estimated_days VALUES(?,?,?)', (season, day, 'Campspot re-sent the previous report'))
        db.execute('INSERT INTO import_log VALUES(?,?,?,?)',
                   ('stale fill', 'ok', len(rows), f'{season}: {day} estimated from booking records'))


def _notes(db):
    db.execute('CREATE TABLE IF NOT EXISTS season_notes(season TEXT PRIMARY KEY, '
               'nights_estimated_before TEXT, revenue_estimated_before TEXT)')


REAL = "source NOT LIKE 'rebuilt%' AND source NOT LIKE 'estimated%'"


def rebuild_early_history(db, src, classify_site, parse_date):
    """Nights on the books on day d = bookings made before d, less those cancelled before d (a report dated d is
    produced in the early morning and holds activity through d-1), for every day before a stay date first appears in
    a real report. Worked out per stay date, because at Snowy Peaks a report for one season often already covers
    the first weeks of the next. Days that already have a row for that stay date are left alone.
    season_notes.nights_estimated_before = first report day on which stay dates holding 95% of the season's final
    nights have real data (the dashboard draws the part before it dashed)."""
    _notes(db)
    items = read_originations(src, classify_site, parse_date)
    if not items:
        return
    cancel_date = {(c, s, a, d): ts[:10] for c, s, a, d, ts in
                   db.execute('SELECT confirmation, site, arrival, departure, cancel_ts FROM cancels')}
    for (season,) in db.execute('SELECT DISTINCT season FROM snap ORDER BY 1').fetchall():
        first_real = dict(db.execute(f'SELECT stay_date, min(as_of) FROM snap WHERE season=? AND {REAL} GROUP BY 1', (season,)))
        if not first_real:
            continue
        have = {(a, d) for a, d in db.execute('SELECT DISTINCT as_of, stay_date FROM snap WHERE season=?', (season,))}
        events = season_events(items, cancel_date, set(first_real))
        if not events:
            continue
        start, end = min(events), max(first_real.values())
        cum, ev_dates, j, n_rows = {}, sorted(events), 0, 0
        day = dt.date.fromisoformat(start) + dt.timedelta(1)
        while day.isoformat() < end:
            d = day.isoformat()
            while j < len(ev_dates) and ev_dates[j] < d:
                for k, v in events[ev_dates[j]].items():
                    cum[k] = cum.get(k, 0) + v
                j += 1
            rows = [(d, stay, season, 'rebuilt:' + t, t, max(0, n), None, 0, 'rebuilt from originations')
                    for (t, stay), n in cum.items() if d < first_real.get(stay, '') and (d, stay) not in have]
            db.executemany('INSERT OR IGNORE INTO snap VALUES(?,?,?,?,?,?,?,?,?)', rows)
            n_rows += len(rows)
            day += dt.timedelta(1)
        # where estimates end: 95% of the final nights are in stay dates with real data
        last_day = db.execute('SELECT max(as_of) FROM snap WHERE season=?', (season,)).fetchone()[0]
        final = dict(db.execute('SELECT stay_date, sum(nights) FROM snap WHERE season=? AND as_of=? GROUP BY 1', (season, last_day)))
        total = sum(final.values()) or 1
        est_end = None
        for (as_of,) in db.execute(f'SELECT DISTINCT as_of FROM snap WHERE season=? AND {REAL} ORDER BY 1', (season,)):
            if sum(n for stay, n in final.items() if first_real.get(stay, '9999') <= as_of) >= 0.95 * total:
                est_end = as_of
                break
        if n_rows and est_end and est_end > start:
            db.execute('INSERT OR IGNORE INTO season_notes(season) VALUES(?)', (season,))
            db.execute('UPDATE season_notes SET nights_estimated_before=? WHERE season=?', (est_end, season))
        db.execute('INSERT INTO import_log VALUES(?,?,?,?)',
                   ('rebuild', 'ok', n_rows, f'{season}: bookings from {start}; rebuilt before each stay date\'s first report; estimates mostly end {est_end}'))


def estimate_missing_revenue(db):
    """Revenue = nights x the final average rate for that site type and stay date (the type's rate for that month
    if the night never sold). Applied only to rows with nights but no revenue."""
    _notes(db)
    for (season,) in db.execute('SELECT DISTINCT season FROM snap WHERE revenue IS NULL AND nights > 0').fetchall():
        latest = {}
        for t, stay, _as_of, n, r in db.execute('''SELECT site_type, stay_date, as_of, sum(nights), sum(revenue) FROM snap
                WHERE season=? GROUP BY 1,2,3 HAVING sum(revenue IS NULL) = 0 ORDER BY 3''', (season,)):
            latest[(t, stay)] = (n, r)
        tm = {}
        for (t, stay), (n, r) in latest.items():
            a = tm.setdefault((t, stay[5:7]), [0, 0.0])
            a[0] += n
            a[1] += r

        def rate(t, stay):
            n, r = latest.get((t, stay), (0, 0))
            if n:
                return r / n
            n, r = tm.get((t, stay[5:7]), (0, 0))
            return r / n if n else 0.0

        first_rev = db.execute("""SELECT min(as_of) FROM snap WHERE season=? AND revenue IS NOT NULL
                                  AND source NOT IN ('rebuilt from originations', 'estimated (stale report)')""",
                               (season,)).fetchone()[0]
        rows = db.execute('SELECT rowid, site_type, stay_date, nights FROM snap WHERE season=? AND revenue IS NULL',
                          (season,)).fetchall()
        db.executemany('UPDATE snap SET revenue=? WHERE rowid=?', [(n * rate(t, stay), rid) for rid, t, stay, n in rows])
        db.execute('INSERT OR IGNORE INTO season_notes(season) VALUES(?)', (season,))
        db.execute('UPDATE season_notes SET revenue_estimated_before=? WHERE season=?', (first_rev, season))
        db.execute('INSERT INTO import_log VALUES(?,?,?,?)',
                   ('revenue estimate', 'ok', len(rows), f'{season}: revenue estimated before {first_rev}'))
