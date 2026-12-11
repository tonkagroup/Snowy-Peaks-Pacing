"""Shrink the full dataset to a hostable file per season: store a value only on the days it changed.

Usage: python compact.py snowy.sqlite out_dir/
Writes out_dir/season_<season id>.json (e.g. season_winter-2025-26.json):
  {"season", "name", "as_of_dates": [...], "sites": {type: {stay_date: capacity}},
   "series": {type: {stay_date: [[as_of_index, nights, revenue_cents_or_null], ...]}}}
Value on any report day = the last entry at or before that day's index.
"""
import hashlib, json, os, sqlite3, sys

def main(db_path, out_dir):
    db = sqlite3.connect(db_path); os.makedirs(out_dir, exist_ok=True)
    for (season,) in db.execute('SELECT DISTINCT season FROM snap ORDER BY 1').fetchall():
        dates = [r[0] for r in db.execute('SELECT DISTINCT as_of FROM snap WHERE season=? ORDER BY 1', (season,))]
        idx = {d: i for i, d in enumerate(dates)}
        series, sites = {}, {}
        rows = db.execute('''SELECT site_type, stay_date, as_of, sum(nights),
                               CASE WHEN sum(revenue IS NULL) THEN NULL ELSE round(sum(revenue) * 100) END, sum(active_sites)
                             FROM snap WHERE season=? GROUP BY 1,2,3 ORDER BY 1,2,3''', (season,))
        for t, stay, as_of, n, rev, cap in rows:
            s = series.setdefault(t, {}).setdefault(stay, [])
            if not s or s[-1][1] != n or s[-1][2] != rev:
                s.append([idx[as_of], n, None if rev is None else int(rev)])
            sites.setdefault(t, {})[stay] = cap          # capacity from the latest report
        cfg = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'seasons.json'))).get(str(season), {})
        out = {'season': season, 'name': cfg.get('name', season), 'open': cfg.get('open'), 'close': cfg.get('close'),
               'revision': cfg.get('revision', 1), 'as_of_dates': dates, 'sites': sites, 'series': series}
        has_notes = db.execute("SELECT name FROM sqlite_master WHERE name='season_notes'").fetchone()
        notes = db.execute('SELECT nights_estimated_before, revenue_estimated_before FROM season_notes WHERE season=?',
                           (season,)).fetchone() if has_notes else None
        if notes and (notes[0] or notes[1]):
            # report days before these dates hold estimates (see early_history.py)
            out['estimated'] = {k: v for k, v in (('nights_before', notes[0]), ('revenue_before', notes[1])) if v}
        if db.execute("SELECT name FROM sqlite_master WHERE name='estimated_days'").fetchone():
            days = [d for (d,) in db.execute('SELECT DISTINCT as_of FROM estimated_days WHERE season=? ORDER BY 1', (season,))]
            if days:
                # single report days estimated because Campspot re-sent the previous day's report unchanged
                out.setdefault('estimated', {})['days'] = days
        path = os.path.join(out_dir, f'season_{season}.json')
        with open(path, 'w') as f: json.dump(out, f, separators=(',', ':'))
        print(path, round(os.path.getsize(path) / 1e6, 2), 'MB')
    export_cancels(db, out_dir)

CANCEL_COLS = ['arrival', 'departure', 'season', 'site_type', 'nights', 'cancel_date', 'booking_date',
               'days_before_arrival', 'fee', 'charges', 'kind', 'booking_error', 'reservation', 'key']

def short_hash(s):
    # One-way: lets the daily update skip cancellations it already has, and count distinct
    # reservations, without storing confirmation numbers. Must match ingest-core.mjs.
    return hashlib.sha256(s.encode()).hexdigest()[:16]

def export_cancels(db, out_dir):
    """One row per cancelled site. Confirmation numbers are replaced by one-way hashes."""
    if not db.execute("SELECT name FROM sqlite_master WHERE name='cancels'").fetchone(): return
    rows = []
    for r in db.execute('''SELECT arrival, departure, season, site_type, nights, substr(cancel_ts,1,10),
            substr(booking_ts,1,10), days_before_arrival, round(fee,2), round(charges,2), canceled_by_kind,
            booking_error, confirmation, site FROM cancels ORDER BY cancel_ts'''):
        r = list(r); conf, site = r[-2], r[-1]
        r[-2] = short_hash(conf); r[-1] = short_hash(f'{conf}|{site}|{r[0]}|{r[1]}')
        rows.append(r)
    path = os.path.join(out_dir, 'cancels.json')
    with open(path, 'w') as f: json.dump({'columns': CANCEL_COLS, 'rows': rows}, f, separators=(',', ':'))
    print(path, round(os.path.getsize(path) / 1e6, 2), 'MB', len(rows), 'rows')

if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
