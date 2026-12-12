"""Phase 7 check: how close rebuilt history comes to the real daily reports.

Usage: python tests/check_history.py snowy.sqlite <raw exports folder>

For each case (season, pretend first-report day D) it copies the dataset, removes that season's real reports before D,
rebuilds those days with early_history.rebuild_early_history (the production code), and compares the rebuilt totals
with the real reports it removed, on every third report day (nights still to come only, as booked that morning).
Also shows the plain rebuild (booking records with no correction) for comparison.
Prints mean, mean absolute and worst error per case; exits 1 if a case's mean absolute error exceeds its limit.
"""
import os, shutil, sqlite3, sys, tempfile
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
import early_history as eh
from build_db import parse_date
from park_config import classify_site

# (season, pretend first full report, limit on mean absolute error) -- limits from the Phase 7 backtests, with margin
CASES = [
    ('summer-2025', '2025-07-01', 0.04),
    ('winter-2025-26', '2025-12-01', 0.12),
    ('winter-2025-26', '2026-01-15', 0.13),
    ('winter-2026-27', '2026-10-20', 0.05),
    ('winter-2026-27', '2026-11-15', 0.06),
    ('summer-2026', '2026-02-15', 0.03),
]
REAL = eh.REAL


def totals(db, season, day, rebuilt):
    src = "source = 'rebuilt from originations'" if rebuilt else REAL
    return dict(db.execute(f'SELECT stay_date, sum(nights) FROM snap WHERE season=? AND as_of=? AND {src} AND stay_date >= as_of '
                           'GROUP BY 1', (season, day)))


def main(db_path, raw):
    items = eh.read_originations(raw, classify_site, parse_date)
    bad = 0
    for season, D, limit in CASES:
        tmp = tempfile.mkdtemp()
        path = os.path.join(tmp, 'h.sqlite')
        shutil.copy(db_path, path)
        db = sqlite3.connect(path)
        full = db.execute('SELECT count(DISTINCT stay_date) FROM snap WHERE season=?', (season,)).fetchone()[0]
        held = [d for (d,) in db.execute(f'SELECT as_of FROM snap WHERE season=? AND as_of < ? AND {REAL} '
                                         'GROUP BY 1 HAVING count(DISTINCT stay_date) * 2 >= ? ORDER BY 1', (season, D, full))]
        truth = {d: totals(db, season, d, False) for d in held[::3]}
        # D must be a real report day: take the first one on or after D
        D = db.execute(f'SELECT min(as_of) FROM snap WHERE season=? AND as_of >= ? AND {REAL}', (season, D)).fetchone()[0]
        db.execute(f"DELETE FROM snap WHERE season=? AND as_of < ? AND ({REAL} OR source = 'rebuilt from originations')", (season, D))
        db.execute('DELETE FROM season_notes WHERE season=?', (season,)) if db.execute(
            "SELECT name FROM sqlite_master WHERE name='season_notes'").fetchone() else None
        eh.rebuild_early_history(db, raw, classify_site, parse_date)
        cancel_date = {(c, s, a, d): ts[:10] for c, s, a, d, ts in db.execute('SELECT confirmation, site, arrival, departure, cancel_ts FROM cancels')}
        stays = {d for (d,) in db.execute('SELECT DISTINCT stay_date FROM snap WHERE season=?', (season,))}
        events = eh.season_events(items + eh.unrecorded_cancellations(db, items, eh.imported), cancel_date, stays)
        errs, plain = [], []
        for d, real in truth.items():
            R = sum(real.values())
            if R < 300:
                continue
            est = totals(db, season, d, True)
            E = sum(est.get(s, 0) for s in real)
            P = sum(max(0, n) for (t, s), n in eh.books_before(events, d).items() if s in real)
            errs.append((E - R) / R)
            plain.append((P - R) / R)
        db.close()
        shutil.rmtree(tmp)
        if not errs:
            print(f'{season} from {D}: no held-back days with enough bookings'); continue
        f = lambda xs: f'mean {sum(xs) / len(xs) * 100:+5.1f}%  mean abs {sum(map(abs, xs)) / len(xs) * 100:4.1f}%  worst {max(xs, key=abs) * 100:+5.1f}%'
        mae = sum(map(abs, errs)) / len(errs)
        ok = mae <= limit
        bad += not ok
        print(f'{season}, real reports before {D} removed, {len(errs)} days checked ({min(truth)} .. {max(truth)})')
        print(f'   rebuilt (as used): {f(errs)}   {"ok" if ok else "OVER LIMIT"} (limit {limit * 100:.0f}%)')
        print(f'   plain rebuild:     {f(plain)}')
    print('history check:', 'FAILED' if bad else 'all cases within limits')
    return bad


if __name__ == '__main__':
    sys.exit(1 if main(sys.argv[1], sys.argv[2]) else 0)
