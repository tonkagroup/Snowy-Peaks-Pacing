"""Shrink the full dataset to a hostable file per season: store a value only on the days it changed.

Usage: python compact.py snowy.sqlite out_dir/
Writes out_dir/season_<season id>.json (e.g. season_winter-2025-26.json):
  {"season", "name", "as_of_dates": [...], "sites": {type: {stay_date: capacity}},
   "series": {type: {stay_date: [[as_of_index, nights, revenue_cents_or_null], ...]}},
   "estimated": {...} (rebuilt days), "gaps": [[last report, next report], ...] (no usable report in between),
   "short": {type: {stay_date: [[as_of_index, short-term nights], ...]}} (stays under 28 nights; stay_mix.py),
   "short_rate_ratio": {site group: k} (splits each night's revenue between short- and long-term)}
Also out_dir/short_stays.json: short stays on the books in seasons still open (hashed keys), for the daily update.
Value on any report day = the last entry at or before that day's index.
"""
import datetime as dt, hashlib, json, os, sqlite3, sys
import stay_mix
HERE = os.path.dirname(os.path.abspath(__file__))

def main(db_path, out_dir):
    db = sqlite3.connect(db_path); os.makedirs(out_dir, exist_ok=True)
    for (season,) in db.execute('SELECT DISTINCT season FROM snap ORDER BY 1').fetchall():
        dates = [r[0] for r in db.execute('SELECT DISTINCT as_of FROM snap WHERE season=? ORDER BY 1', (season,))]
        idx = {d: i for i, d in enumerate(dates)}
        series, sites = {}, {}
        rows = db.execute('''SELECT site_type, stay_date, as_of, sum(nights),
                               CASE WHEN sum(revenue IS NULL) THEN NULL ELSE round(sum(revenue) * 100) END, sum(active_sites)
                             FROM snap WHERE season=? GROUP BY 1,2,3 ORDER BY 1,2,3''', (season,))
        totals = {}
        for t, stay, as_of, n, rev, cap in rows:
            tot = totals.setdefault((t, stay), [])
            if not tot or tot[-1][1] != n: tot.append((idx[as_of], n))
            s = series.setdefault(t, {}).setdefault(stay, [])
            if not s or s[-1][1] != n or s[-1][2] != rev:
                s.append([idx[as_of], n, None if rev is None else int(rev)])
            sites.setdefault(t, {})[stay] = cap          # capacity from the latest report
        cfg = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'seasons.json'))).get(str(season), {})
        out = {'season': season, 'name': cfg.get('name', season), 'open': cfg.get('open'), 'close': cfg.get('close'),
               'revision': cfg.get('revision', 1), 'as_of_dates': dates, 'sites': sites, 'series': series}
        if db.execute("SELECT name FROM sqlite_master WHERE name='short_events'").fetchone():
            out['short'] = stay_mix.short_series(db, season, dates, totals)
            mix = json.load(open(os.path.join(HERE, 'stay_mix.json')))
            out['long_stay_nights'] = mix['long_stay_nights']
            out['short_rate_ratio'] = mix['short_rate_ratio'].get(season.split('-')[0], {})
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
        # after a season closes its books barely move, so a pause in reports then is not a gap
        gaps = [g for g in report_gaps(db, season) if not cfg.get('close') or g[0] <= cfg['close']]
        if gaps:
            # stretches with no usable report (none received, or cut off at the row limit): the books shown
            # there are the last report's, carried forward, until rebuilt from booking records
            out['gaps'] = gaps
        path = os.path.join(out_dir, f'season_{season}.json')
        with open(path, 'w') as f: json.dump(out, f, separators=(',', ':'))
        print(path, round(os.path.getsize(path) / 1e6, 2), 'MB')
    export_cancels(db, out_dir)
    export_short_stays(db, out_dir)

def export_short_stays(db, out_dir):
    """Short stays on the books whose season is not settled yet (closed + 7 days before the latest report), so the
    daily update can carry the short-term count on: [key, site type, arrival, departure, booked]."""
    if not db.execute("SELECT name FROM sqlite_master WHERE name='short_stays'").fetchone(): return
    latest = db.execute('SELECT max(as_of) FROM snap').fetchone()[0]
    cfg = stay_mix.seasons_cfg()
    open_from = min((v['open'] for v in cfg.values()
                     if (dt.date.fromisoformat(v['close']) + dt.timedelta(7)).isoformat() >= latest), default='9999')
    rows = [[short_hash(f'{c}|{s}|{a}|{d}'), t, a, d, b] for c, s, a, d, t, b in db.execute(
        'SELECT confirmation, site, arrival, departure, site_type, booked FROM short_stays WHERE departure > ? ORDER BY arrival, 1', (open_from,))]
    path = os.path.join(out_dir, 'short_stays.json')
    with open(path, 'w') as f: json.dump({'columns': ['key', 'site_type', 'arrival', 'departure', 'booked'], 'rows': rows}, f, separators=(',', ':'))
    print(path, len(rows), 'short stays on the books')

REAL = "source NOT LIKE 'rebuilt%' AND source NOT LIKE 'estimated%'"

def report_gaps(db, season, min_missing=2):
    """[[last report day, next report day], ...] wherever at least `min_missing` days in a row had no real report
    covering most of the season's stay dates. Only from the first such report on (earlier days are rebuilt)."""
    import datetime as dt
    n_stays = db.execute('SELECT count(DISTINCT stay_date) FROM snap WHERE season=?', (season,)).fetchone()[0]
    real = [d for (d,) in db.execute(f'''SELECT as_of FROM snap WHERE season=? AND {REAL}
                                         GROUP BY as_of HAVING count(DISTINCT stay_date) * 2 >= ? ORDER BY 1''',
                                      (season, n_stays))]
    out = []
    for a, b in zip(real, real[1:]):
        if (dt.date.fromisoformat(b) - dt.date.fromisoformat(a)).days > min_missing:
            out.append([a, b])
    return out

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
