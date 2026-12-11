# Reference figures (Phase 0 check)

Source: Campspot "Campsite Rent Roll Report", stay dates 2024-01-01 to 2026-12-31 (5,341 reservation lines,
one park: Snowy Peaks RV Park - Buena Vista, CO). Produced by `python rent_roll_totals.py <file>`.

- Revenue = **Reservation Charges** only (the same measure Grizzly uses). Not included: miscellaneous charges
  ($133k over the file), surcharges ($15k), occupancy charges ($21k), tax ($82k).
- A stay's charges are spread evenly over its nights. Monthly stays billed by the month will be spread a little
  differently in Campspot's daily occupancy report; expect small month-level differences, not season-level ones.
- Nights and revenue exclude RV Storage.
- Winter 2023-24 covers only Jan-Apr 2024 and Winter 2026-27 only Oct-Dec 2026 (the file ends Dec 31):
  neither is a full season.
- "Monthly" = a reservation of 28 nights or more in total.

| Season | Stay dates in file | Nights | Revenue | Monthly share of nights | Monthly share of revenue |
|---|---|---|---|---|---|
| Winter 2023-24 | 2024-01-01 to 2024-04-30 | 9,146 | $179,816 | 97% | 94% |
| Summer 2024 | 2024-05-01 to 2024-09-30 | 11,651 | $565,716 | 61% | 43% |
| Winter 2024-25 | 2024-10-01 to 2025-04-30 | 18,415 | $389,551 | 98% | 94% |
| Summer 2025 | 2025-05-01 to 2025-09-30 | 11,342 | $597,144 | 62% | 44% |
| Winter 2025-26 | 2025-10-01 to 2026-04-30 | 16,536 | $381,420 | 97% | 93% |
| Summer 2026 | 2026-05-01 to 2026-09-30 | 10,591 | $571,418 | 60% | 41% |
| Winter 2026-27 | 2026-10-01 to 2026-12-31 | 7,215 | $175,835 | 96% | 90% |

| Season | RV Site | Mobile Home Lot | Lodging | Tent | RV Storage |
|---|---|---|---|---|---|
| Winter 2023-24 | 8,413 n, $155,847, 89 sites | 726 n, $23,335, 6 sites | 6 n, $594, 1 sites | 1 n, $40, 1 sites | 139 n, $1,250, 2 sites |
| Summer 2024 | 10,195 n, $474,497, 82 sites | 888 n, $29,460, 6 sites | 381 n, $53,064, 5 sites | 187 n, $8,694, 8 sites | 6 n, $40, 2 sites |
| Winter 2024-25 | 17,058 n, $332,716, 86 sites | 1,272 n, $49,214, 6 sites | 68 n, $7,107, 4 sites | 17 n, $514, 3 sites | - |
| Summer 2025 | 9,930 n, $501,694, 83 sites | 890 n, $33,993, 6 sites | 354 n, $52,796, 5 sites | 168 n, $8,662, 8 sites | - |
| Winter 2025-26 | 15,132 n, $316,736, 92 sites | 1,214 n, $47,909, 6 sites | 184 n, $16,491, 5 sites | 6 n, $284, 3 sites | - |
| Summer 2026 | 9,193 n, $478,277, 86 sites | 918 n, $34,850, 6 sites | 320 n, $49,482, 5 sites | 160 n, $8,809, 7 sites | - |
| Winter 2026-27 | 6,585 n, $144,699, 98 sites | 552 n, $22,680, 6 sites | 69 n, $8,031, 3 sites | 9 n, $426, 2 sites | - |
