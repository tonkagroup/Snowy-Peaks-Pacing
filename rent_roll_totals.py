"""Season totals from a Campspot Campsite Rent Roll export: the reference figures every later phase is checked against.

Usage: python rent_roll_totals.py <rent roll .csv> [--through YYYY-MM-DD]

Each row's Reservation Charges cover only the nights inside the report period (checked: clipped stays show the
same nightly rate as whole stays), so they are spread evenly over those nights and each night is assigned to
its season by stay date. Seasons: Summer = May 1 - Sep 30; Winter = Oct 1 - Apr 30 (named by both years).
Monthly = a reservation of 28+ nights in total. Guest names, invoice links and confirmations are never read out.
"""
import csv, sys, collections as C, datetime as dt

def parse(s): return dt.datetime.strptime(s.strip(), '%m-%d-%Y').date()
def num(v): return float(str(v).replace('$', '').replace(',', '') or 0)

def group(t):
    u = t.upper()
    if 'STORAGE' in u: return 'RV Storage'
    if 'MOBILE HOME' in u: return 'Mobile Home Lot'
    if 'ROOM' in u or 'SLEEPS' in u: return 'Lodging'
    if 'TENT' in u: return 'Tent'
    return 'RV Site'

def season(d):
    if 5 <= d.month <= 9: return f'Summer {d.year}'
    y = d.year if d.month >= 10 else d.year - 1
    return f'Winter {y}-{str(y + 1)[2:]}'

def order(s): return int(s.split()[1][:4]) + (0.5 if s.startswith('Winter') else 0)

def main(path, through=None):
    tot = C.defaultdict(lambda: [0, 0.0, 0, 0.0])     # season -> nights, revenue, monthly nights, monthly revenue
    grp = C.defaultdict(lambda: [0, 0.0, set()])      # (season, group) -> nights, revenue, sites
    span = C.defaultdict(lambda: [dt.date.max, dt.date.min])
    for r in csv.DictReader(open(path, encoding='utf-8-sig', errors='replace')):
        a, dep = parse(r['Arrival Date (within period)']), parse(r['Departure Date (within period)'])
        n = (dep - a).days
        if not n: continue
        per_night = num(r['Reservation Charges']) / n
        g = group(r['Campsite Type'])
        monthly = int(r['Site Nights (Entire Reservation)'] or n) >= 28
        d = a
        while d < dep:
            if through and d.isoformat() > through: break
            s = season(d)
            x = grp[(s, g)]; x[0] += 1; x[1] += per_night; x[2].add(r['Campsite Name'])
            span[s][0], span[s][1] = min(span[s][0], d), max(span[s][1], d)
            if g != 'RV Storage':
                t = tot[s]; t[0] += 1; t[1] += per_night
                if monthly: t[2] += 1; t[3] += per_night
            d += dt.timedelta(1)
    print('| Season | Stay dates in file | Nights | Revenue | Monthly share of nights | Monthly share of revenue |')
    print('|---|---|---|---|---|---|')
    for s in sorted(tot, key=order):
        n, rev, mn, mr = tot[s]
        print(f'| {s} | {span[s][0]} to {span[s][1]} | {n:,} | ${rev:,.0f} | {100*mn/n:.0f}% | {100*mr/rev:.0f}% |')
    groups = ['RV Site', 'Mobile Home Lot', 'Lodging', 'Tent', 'RV Storage']
    print('\n| Season | ' + ' | '.join(groups) + ' |\n|---|' + '---|' * len(groups))
    for s in sorted(tot, key=order):
        cells = [f'{grp[(s, g)][0]:,} n, ${grp[(s, g)][1]:,.0f}, {len(grp[(s, g)][2])} sites' if (s, g) in grp else '-' for g in groups]
        print(f'| {s} | ' + ' | '.join(cells) + ' |')

if __name__ == '__main__':
    a = sys.argv[1:]
    main(a[0], a[a.index('--through') + 1] if '--through' in a else None)
