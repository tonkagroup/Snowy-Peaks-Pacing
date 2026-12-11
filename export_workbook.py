"""Excel copy of the pacing dataset, for the owner to keep.

Usage: python export_workbook.py <data folder> <snowy.sqlite> <output.xlsx>

Reads the compact season files (the same ones the site uses) and, from the full dataset, which days had a real report.
Sheets:
  Read me          what is in the workbook and how each day's numbers were obtained
  Season totals    final nights and revenue by season, stay month and site group
  <season name>    for every day of the season's booking cycle: nights and revenue on the books by stay month and
                   site group, and the day's status (report / rebuilt from booking records / carried forward)
No guest details: the files hold totals by night and site type only.
"""
import collections as C, datetime as dt, glob, json, os, sqlite3, sys
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter

HERE = os.path.dirname(os.path.abspath(__file__))
GROUP = {t['name']: t['group'] for t in json.load(open(os.path.join(HERE, 'site_types.json')))['types']}
GROUPS = ['RV Site', 'Lodging', 'Tent', 'Mobile Home Lot']
REAL = "source NOT LIKE 'rebuilt%' AND source NOT LIKE 'estimated%'"
BOLD = Font(bold=True)
SHADE = {'Rebuilt': PatternFill('solid', fgColor='FFF2CC'), 'Carried': PatternFill('solid', fgColor='F8CBAD')}

def load_seasons(data_dir):
    out = [json.load(open(f)) for f in glob.glob(os.path.join(data_dir, 'season_*.json'))]
    return sorted(out, key=lambda s: s['open'])

def daily_books(s):
    """For each report index: {(stay month, group): [nights, revenue]} on the books, from the change-only series."""
    deltas = C.defaultdict(lambda: C.defaultdict(lambda: [0, 0.0]))
    for t, stays in s['series'].items():
        g = GROUP.get(t, 'Other')
        for stay, entries in stays.items():
            prev_n, prev_r = 0, 0.0
            for idx, n, rc in entries:
                r = (rc or 0) / 100
                d = deltas[idx][(stay[:7], g)]
                d[0] += n - prev_n; d[1] += r - prev_r
                prev_n, prev_r = n, r
    cum, out = C.defaultdict(lambda: [0, 0.0]), []
    for i in range(len(s['as_of_dates'])):
        for k, (dn, dr) in deltas.get(i, {}).items():
            cum[k][0] += dn; cum[k][1] += dr
        out.append({k: list(v) for k, v in cum.items()})
    return out

def autosize(ws):
    for col in ws.columns:
        ws.column_dimensions[get_column_letter(col[0].column)].width = min(48, max(10, *(len(str(c.value or '')) + 2 for c in col)))

def main(data_dir, db_path, out):
    seasons = load_seasons(data_dir)
    db = sqlite3.connect(db_path)
    wb = Workbook()
    ws = wb.active; ws.title = 'Read me'
    made = dt.date.today().isoformat()
    lines = [
        ('Snowy Peaks RV Park: booking pacing data', BOLD),
        (f'Produced {made} from the pacing dataset (the same numbers the dashboard uses).', None),
        ('', None),
        ('Nights = site nights on the books. Revenue = Campspot Site Revenue (= rent-roll Reservation Charges).', None),
        ('Mobile home lots, RV storage and add-ons are not included yet (mobile home lots will be added from booking records).', None),
        ('Seasons: Summer = May 1 - Sep 30; Winter = Oct 1 - Apr 30.', None),
        ('', None),
        ('Status of each day on the season sheets:', BOLD),
        ('  Report: taken from that day\'s Campspot report (or a full export pulled that day).', None),
        ('  Rebuilt: no report yet for most of the season; rebuilt from the booking and cancellation records (estimate; '
         'tested within about 1% of the rent roll on season totals). Revenue on these days = nights x the final rate.', None),
        ('  Carried forward: no usable report that day (none received, or the report was cut off at Campspot\'s '
         '5,000-row limit); the numbers repeat the last report day shown. Summer 2026 has a long stretch of these '
         '(Dec 19, 2025 - Dec 10, 2026) until it is rebuilt from booking records.', None),
        ('', None),
        ('Seasons in this workbook:', BOLD),
    ]
    for s in seasons:
        est = s.get('estimated', {}).get('nights_before')
        lines.append((f"  {s['name']}: report days {s['as_of_dates'][0]} to {s['as_of_dates'][-1]}"
                      + (f'; days before {est} are rebuilt' if est else ''), None))
    for text, font in lines:
        ws.append([text])
        if font: ws.cell(ws.max_row, 1).font = font
    ws.column_dimensions['A'].width = 130

    tot = wb.create_sheet('Season totals')
    tot.append(['Season', 'Stay month', 'Site group', 'Nights', 'Revenue', 'As of'])
    for c in tot[1]: c.font = BOLD

    for s in seasons:
        books = daily_books(s)
        dates = s['as_of_dates']
        real_days = {d for (d,) in db.execute(f'SELECT DISTINCT as_of FROM snap WHERE season=? AND {REAL}', (s['season'],))}
        est = s.get('estimated', {}).get('nights_before') or ''
        last = books[-1]
        for (m, g), (n, r) in sorted(last.items(), key=lambda kv: (kv[0][0], GROUPS.index(kv[0][1]) if kv[0][1] in GROUPS else 9)):
            tot.append([s['name'], m, g, n, round(r, 2), dates[-1]])
        sh = wb.create_sheet(s['name'][:31])
        keys = sorted({k for b in books for k in b}, key=lambda k: (k[0], GROUPS.index(k[1]) if k[1] in GROUPS else 9))
        sh.append(['Report day', 'Status', 'Total nights', 'Total revenue'] + [f'{m} {g} nights' for m, g in keys] + [f'{m} {g} revenue' for m, g in keys])
        for c in sh[1]: c.font = BOLD
        sh.freeze_panes = 'C2'
        # one row per calendar day, carrying the last report forward
        day, end, i, last_real = dt.date.fromisoformat(dates[0]), dt.date.fromisoformat(dates[-1]), 0, None
        while day <= end:
            d = day.isoformat()
            while i + 1 < len(dates) and dates[i + 1] <= d: i += 1
            b = books[i]
            if d in real_days:
                status, last_real = 'Report', d
            elif d < est or (dates[i] == d and not last_real):
                status = 'Rebuilt from booking records'
            else:
                status = f'Carried forward from {last_real or dates[i]}'
            row = [d, status, sum(b.get(k, [0, 0])[0] for k in keys), round(sum(b.get(k, [0, 0])[1] for k in keys), 2)]
            row += [b.get(k, [0, 0])[0] for k in keys] + [round(b.get(k, [0, 0])[1], 2) for k in keys]
            sh.append(row)
            fill = SHADE['Rebuilt'] if status.startswith('Rebuilt') else SHADE['Carried'] if status.startswith('Carried') else None
            if fill: sh.cell(sh.max_row, 2).fill = fill
            day += dt.timedelta(1)
        autosize(sh)
    autosize(tot)
    wb.save(out)
    print(out, round(os.path.getsize(out) / 1e6, 2), 'MB')

if __name__ == '__main__':
    main(*sys.argv[1:4])
