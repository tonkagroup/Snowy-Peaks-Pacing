"""Import Campspot cancellation exports (the daily scheduled report and the one-off date-range export).

Only booking facts are kept. Guest name, address, email and the free-text Reservation Note are
dropped at read time because they identify guests.
One row per cancelled site: key = confirmation | site | arrival | departure.
booking_error = 1 when cancelled within 1 day of booking (owner's rule: these are booking mistakes,
kept in the table but excluded from cancellation rates). "System Placeholder" = guest cancelled online;
these are real cancellations.
(The old pipeline keyed on cancel date|arrival|departure|charges, which merged two identical
sites on the same reservation into one cancellation.)
"""
import datetime as dt

from park_config import season_of

ALIASES = {
    'Cancelation (Park TZ) Time': 'cancel_ts', 'Cancelation Date': 'cancel_ts',
    'Booking (Park TZ) Time': 'booking_ts', 'Booking Date': 'booking_ts',
    'Arrival Date': 'arrival', 'Departure Date': 'departure', 'Confirmation': 'confirmation',
    'Type Name': 'site_type_raw', 'Site/Add-on Name': 'site', 'Category Name': 'category',
    'Canceled By User': 'canceled_by', 'Canceled by User': 'canceled_by',
    'Cancelation Fee': 'fee', 'Reservation Charges': 'charges', 'Locked Site Fee': 'locked_fee',
    'Park Name': 'park',
}

def parse_ts(s):
    s = str(s).strip()
    for f in ('%Y-%m-%d %H:%M:%S', '%Y-%m-%d', '%m/%d/%Y %H:%M', '%m/%d/%Y', '%m-%d-%Y %H:%M', '%m-%d-%Y'):
        try: return dt.datetime.strptime(s, f)
        except ValueError: pass
    return None

def money(s):
    s = str(s).replace('$', '').replace(',', '').strip()
    return float(s) if s not in ('', 'None', 'N/A') else 0.0

SCHEMA = '''CREATE TABLE IF NOT EXISTS cancels(
  confirmation TEXT, site TEXT, arrival TEXT, departure TEXT, season TEXT, site_type_raw TEXT, site_type TEXT,
  nights INT, cancel_ts TEXT, booking_ts TEXT, days_before_arrival INT, fee REAL, charges REAL,
  locked_fee REAL, canceled_by_kind TEXT, booking_error INT, source TEXT,
  PRIMARY KEY(confirmation, site, arrival, departure))'''

def norm_site(s):
    s = str(s).strip()
    if s.endswith('.0'): s = s[:-2]                  # Excel turns site 7 into 7.0
    return s.lstrip('0') or s if s.isdigit() else s  # "07" and "7" are the same site

def kind(user):
    u = (user or '').strip().lower()
    if u == 'system placeholder': return 'placeholder'
    if u == 'aggregator client': return 'aggregator'
    return 'staff_or_guest'          # staff names are not stored

def import_rows(db, rows, source, classify, park_match=None):
    """Season = the season of the first night (arrival). Rows for another park are skipped."""
    db.execute(SCHEMA)
    h = [ALIASES.get(x.strip(), None) for x in rows[0]] if rows else []
    added = 0
    for r in rows[1:]:
        d = {k: v for k, v in zip(h, r) if k}
        if not d.get('confirmation'): continue
        if park_match and d.get('park') and park_match not in d['park']: continue
        a, dep, c, b = (parse_ts(d.get(k, '')) for k in ('arrival', 'departure', 'cancel_ts', 'booking_ts'))
        if not (a and dep and c): continue                    # incomplete Campspot record
        cur = db.execute('INSERT OR IGNORE INTO cancels VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', (
            d['confirmation'].strip(), norm_site(d.get('site', '')), a.date().isoformat(), dep.date().isoformat(),
            season_of(a.date().isoformat()), d.get('site_type_raw', '').strip(), classify(d.get('site_type_raw', '')),
            (dep - a).days, c.isoformat(' ', 'minutes'), b.isoformat(' ', 'minutes') if b else None,
            (a.date() - c.date()).days, money(d.get('fee')), money(d.get('charges')),
            money(d.get('locked_fee')), kind(d.get('canceled_by')),
            int(b is not None and (c.date() - b.date()).days <= 1), source))
        added += cur.rowcount
    return added
