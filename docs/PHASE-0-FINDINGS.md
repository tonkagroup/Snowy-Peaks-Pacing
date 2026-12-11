# Phase 0 findings: Snowy Peaks raw exports (Dec 11, 2026)

Source: 1,742 report files from Gmail ("Snowy Peaks raw exports" zip), one file per report email, May 3, 2025 to
Dec 11, 2026. Full per-file list: `docs/phase0/files.csv`; generated report: `docs/phase0/inventory.md`
(its "Season totals" section uses calendar years and skips truncated files, so use the checks below instead).

## Reports found

| Report (file name) | Kind | Report days | Stay dates | Notes |
|---|---|---|---|---|
| Occupancy_by_Site_Type_Snowy_peaks_full_summer (.xlsx) | wide, nights only | 2025-05-03 to 2025-12-09 | 2025-05-02 to 2025-09-29 (to 11-17 from Sep 6) | Grizzly's wide layout; includes mobile home lots. Missing day 2025-09-12 |
| Snowy_Peaks_Daily_Revenue_and_Occupancy_by_Site_Type_full_year_2025 | by site type | 2025-05-30 to 2025-06-11 | 2025-05-14 to 2025-10-14 | **Grizzly's data** (Park Name: Yellowstone Grizzly RV Park), found in Phase 1; rejected by the importer |
| NEW_Snowy_Peaks_Daily_Revenue_and_Occupancy_Repo | by site type | 2025-06-12 to 2025-09-15 | 2025-06-09 to 2025-10-14; to 2026-12-30 from Sep 6 | last 10 files truncated |
| Snowy_Peaks_2025_through_winter_2026 | by site type | 2025-09-16 to 2026-09-10 | 2025-09-14 to 2026-04-29 | clean; identical files after the season are normal |
| Snowy_Peaks_Full_Year_2026 | by site type | 2025-09-15 to 2026-12-11 | 2026-01-01 to 2026-09-29 | **358 of 453 truncated** (from 2025-12-19) |
| Snowy_Peaks_Winter_26_thru_winter_2027 (.xlsx) | by site type | 2026-09-10 to 2026-12-11 | 2026-10-01 to 2027-04-29 | 3,798-4,009 rows: close to the 5,000 limit |
| Snowy_Peaks_Cancelations | cancellations | 2026-03-31 to 2026-12-11 | | daily; 0-7 rows |
| Snowy_Peaks_Reservation_Item_Originations_by_Date__Source_2 | originations | 2026-03-31 to 2026-12-11 | | daily; 0-21 rows; one empty file 2026-05-31 |

Layouts changed on 2026-04-17 (first column "Park ID" renamed "ID") and 2026-06-25 (leading blank column dropped);
read by column name, as Grizzly does. Date formats: YYYY-MM-DD in CSVs, Excel dates in the .xlsx files.

## Check against the rent roll

Nights by stay date from the last report covering each date, against the rent roll (`docs/REFERENCE-FIGURES.md`),
for the site types each report includes:

| Season | Nights | Revenue (Site Revenue vs Reservation Charges) | What differs |
|---|---|---|---|
| Summer 2025 | Jun-Sep **exact** | Jun 9-Aug 31: **+0.0%** | May 1 not in any report (47 nights); the wide report has no revenue |
| Winter 2025-26 | Oct-Mar **exact** | **-0.3%** | Apr 30 not in the report (67 nights); mobile home lots not in the report |
| Summer 2026 | **exact** except Sep 30 | | Sep 30 not in the report; mobile home lots not in the report |
| Winter 2026-27 to date | Oct-Dec **exact** | **-0.0%** | mobile home lots not in the report |

Revenue measure: Campspot **Site Revenue** = rent-roll Reservation Charges (within 0.3%). "Total Revenue" runs 1-5% higher.
Monthly revenue differs by up to ~3% either way because monthly stays are spread over nights differently; season totals agree.

## Problems to fix

1. **Truncation.** "Full Year 2026" hit Campspot's 5,000-row limit every day from 2025-12-19. Early on it lost the end
   of the last site type; later Campspot shuffled row order and the cut dropped other site types and dates, and the
   same rows stayed missing for months, so carrying the last value forward does not work. These rows need rebuilding
   from origination + cancellation records (Phase 7) or are marked missing.
2. **Mobile home lots** ("Other" category, 6 lots, fully booked long-term) are only in the 2025 wide report.
3. **Report ranges end a day early**: Sep 29 instead of Sep 30, Apr 29 instead of Apr 30.
4. **No history before May 3, 2025**, and cancellations/originations only from Mar 31, 2026. Summer 2025's booking
   build-up, Summer 2024 and Winter 2024-25 need the one-off origination and cancellation exports.
5. **"Stale" rule must change.** The 54 identical "Full Year 2026" files in fall 2025 were real quiet days: the winter
   report, which covers the same Jan-Apr 2026 stays, also showed no change on every one of them. Snowy Peaks books a
   season months ahead with long-term guests, so an identical file is not proof of a stale copy. Rule for Phase 1:
   treat a file as stale only if an overlapping report or the origination/cancellation reports show activity that day.
6. **No Summer 2027 report yet.** Bookings open around Jan 1; its daily history starts only once the report exists.

## One-off exports (retrieved Dec 11, 2026)

| Export | Rows | Covers | Check |
|---|---|---|---|
| Daily Revenue and Occupancy by Site Type, 2025-05-01 to 2025-09-30 | 3,060 | full Summer 2025 | nights = rent roll exactly (10,452, excluding mobile home lots); Site Revenue +0.3% |
| same, 2025-10-01 to 2026-04-30 | 4,238 | full Winter 2025-26 | nights exact (15,322); Site Revenue -0.3% |
| same, 2026-05-01 to 2026-09-30 | 2,907 | full Summer 2026 | nights exact (9,673); Site Revenue +0.1% |
| Reservation Item Origination Report, bookings 2023-12-08 to 2026-12-09 | 5,888 | every booked item, with booking date and source | rebuilt nights vs rent roll: Summer 2024 -0.2%, Winter 2024-25 0.0%, Summer 2025 +0.3%, Winter 2025-26 -1.2%, Summer 2026 +0.4%, Winter 2026-27 0.0% |
| Cancelations, 2023-12-01 to 2026-12-11 | 561 | every cancellation (560 cancelled items in the origination report) | |

- These occupancy exports also leave out the mobile home lots ("Other" category); the origination report includes
  them (41 items) and 53 add-on items, which are excluded.
- Exports pulled by hand are not limited to 5,000 rows (the origination export has 5,888); only scheduled report
  emails stop at exactly 5,000. Truncation is now flagged at exactly 5,000 rows.
- Winter 2023-24 is not rebuildable (most of it was booked before Dec 2023). Summer 2024 onward is.

## Booking windows (from the origination report; share of booked items by booking date)

| Season | First booking | 10% booked by | 50% by | 90% by |
|---|---|---|---|---|
| Summer 2024 | 2023-12-08 | 2024-01-26 | 2024-06-14 | 2024-09-01 |
| Winter 2024-25 | 2023-12-18 | 2024-06-17 | 2024-10-04 | 2025-03-12 |
| Summer 2025 | 2024-07-03 | 2025-02-05 | 2025-06-18 | 2025-09-03 |
| Winter 2025-26 | 2025-01-03 | 2025-08-13 | 2025-10-24 | 2026-03-30 |
| Summer 2026 | 2025-08-14 | 2026-02-14 | 2026-06-20 | 2026-09-03 |
| Winter 2026-27 | 2026-01-13 | 2026-08-03 | 2026-09-28 | 2026-11-06 |

Summer: half of all bookings are made after the season starts (short-notice nightly guests), so in-season pickup
matters most. Winter: a few bookings from January, most made Aug-Oct, half by about the opening day.
