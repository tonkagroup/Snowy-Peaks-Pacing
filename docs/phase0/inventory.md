# Raw export inventory

Source: `Snowy Peaks raw exports-20261211T193444Z-1-001.zip` - 1742 report files read.

## Report types

| Type | Series (file name pattern) | Files | First report | Last report | Missing days | Layouts | Flags |
|---|---|---|---|---|---|---|---|
| cancellations | `Snowy_Peaks_Cancelations` | 256 | 2026-03-31 | 2026-12-11 | 0 gap(s) | 2 | 135x identical to previous (no new events |
| occupancy (wide, nights only) | `Occupancy_by_Site_Type_Snowy_peaks_full_summer` | 213 | 2025-05-03 | 2025-12-09 | 1 gap(s) | 2 | - |
| occupancy by site type | `NEW_Snowy_Peaks_Daily_Revenue_and_Occupancy_Repo` | 96 | 2025-06-12 | 2025-09-15 | 0 gap(s) | 1 | 10x TRUNCATED |
| occupancy by site type | `Snowy_Peaks_2025_through_winter_2026` | 360 | 2025-09-16 | 2026-09-10 | 0 gap(s) | 3 | 128x identical to previous (season over |
| occupancy by site type | `Snowy_Peaks_Daily_Revenue_and_Occupancy_by_Site_Type_full_year_2025` | 13 | 2025-05-30 | 2025-06-11 | 0 gap(s) | 1 | - |
| occupancy by site type | `Snowy_Peaks_Full_Year_2026` | 453 | 2025-09-15 | 2026-12-11 | 0 gap(s) | 3 | 358x TRUNCATED, 54x STALE copy of previous report |
| occupancy by site type | `Snowy_Peaks_Winter_26_thru_winter_2027` | 94 | 2026-09-10 | 2026-12-11 | 0 gap(s) | 1 | 1x second file for the same report date |
| originations | `Snowy_Peaks_Reservation_Item_Originations_by_Date__Source_2` | 257 | 2026-03-31 | 2026-12-11 | 0 gap(s) | 3 | 12x identical to previous (no new events, 1x second file for the same report date |

## Details by series

### `Snowy_Peaks_Cancelations` (cancellations)

- Missing report days: none
- Date formats: YYYY-MM-DD
- Stay/arrival dates covered: 2026-04-17 to 2026-09-25
- Layout 1 (from 2026-03-31): ` | Park ID | Park Name | Property Code | Confirmation | Guest Name | Address 1 | Address 2 | City | State | Postal Code | Email | Arrival Date | Departure Date | Category Name | Type Name | Site/Add-on Name | Reservation Note | Cancelation (Park TZ) Time | Booking (Park TZ) Time | Canceled By User | Cancelation Fee | Reservation Charges | Occupancy Fee | Locked Site Fee | Pet Fee | Reservation Sur`
- Layout 2 (from 2026-04-17): ` | ID | Park Name | Property Code | Confirmation | Guest Name | Address 1 | Address 2 | City | State | Postal Code | Email | Arrival Date | Departure Date | Category Name | Type Name | Site/Add-on Name | Reservation Note | Cancelation (Park TZ) Time | Booking (Park TZ) Time | Canceled By User | Cancelation Fee | Reservation Charges | Occupancy Fee | Locked Site Fee | Pet Fee | Reservation Surcharg`

### `Occupancy_by_Site_Type_Snowy_peaks_full_summer` (occupancy (wide, nights only))

- Missing report days: 2025-09-12 to 2025-09-19
- Date formats: YYYY-MM-DD
- Stay/arrival dates covered: 2025-05-02 to 2025-11-17
- Layout 1 (from 2025-05-03): ` |  |  |  |  |  |  |  | Stay Date | 2025-05-02 | 2025-05-03 | 2025-05-04 | 2025-05-05 | 2025-05-06 | 2025-05-07 | 2025-05-08 | 2025-05-09 | 2025-05-10 | 2025-05-11 | 2025-05-12 | 2025-05-13 | 2025-05-14 | 2025-05-15 | 2025-05-16 | 2025-05-17 | 2025-05-18 | 2025-05-19 | 2025-05-20 | 2025-05-21 | 2025-05-22 | 2025-05-23 | 2025-05-24 | 2025-05-25 | 2025-05-26 | 2025-05-27 | 2025-05-28 | 2025-05-29 | `
- Layout 2 (from 2025-09-06): ` |  |  |  |  |  |  |  | Stay Date | 2025-05-02 | 2025-05-03 | 2025-05-04 | 2025-05-05 | 2025-05-06 | 2025-05-07 | 2025-05-08 | 2025-05-09 | 2025-05-10 | 2025-05-11 | 2025-05-12 | 2025-05-13 | 2025-05-14 | 2025-05-15 | 2025-05-16 | 2025-05-17 | 2025-05-18 | 2025-05-19 | 2025-05-20 | 2025-05-21 | 2025-05-22 | 2025-05-23 | 2025-05-24 | 2025-05-25 | 2025-05-26 | 2025-05-27 | 2025-05-28 | 2025-05-29 | `

### `NEW_Snowy_Peaks_Daily_Revenue_and_Occupancy_Repo` (occupancy by site type)

- Missing report days: none
- Date formats: YYYY-MM-DD
- Stay/arrival dates covered: 2025-06-09 to 2026-12-30
- Layout 1 (from 2025-06-12): ` | Park ID | Park Name | Property Code | Category Name | Site Type Name | Date | Total Revenue | Discounts | Site Revenue | Occupied Sites | Admin Holds | Unclaimed Sites | Active Sites | Available Sites | Available Occupancy Percent | Total Occupancy Percent | Unclaimed Sites Discounts | Unclaimed Sites Total Revenue | Total Revenue (Discounts and Unclaimed included)`
- TRUNCATED at the 5000-row export limit: 10 files, 2025-09-06 to 2025-09-15

### `Snowy_Peaks_2025_through_winter_2026` (occupancy by site type)

- Missing report days: none
- Date formats: YYYY-MM-DD
- Stay/arrival dates covered: 2025-09-14 to 2026-04-29
- Layout 1 (from 2025-09-16): ` | Park ID | Park Name | Property Code | Category Name | Site Type Name | Date | Total Revenue | Discounts | Site Revenue | Occupied Sites | Admin Holds | Unclaimed Sites | Active Sites | Available Sites | Available Occupancy Percent | Total Occupancy Percent | Unclaimed Sites Discounts | Unclaimed Sites Total Revenue | Total Revenue (Discounts and Unclaimed included)`
- Layout 2 (from 2026-04-17): ` | ID | Park Name | Property Code | Category Name | Site Type Name | Date | Total Revenue | Discounts | Site Revenue | Occupied Sites | Admin Holds | Unclaimed Sites | Active Sites | Available Sites | Available Occupancy Percent | Total Occupancy Percent | Unclaimed Sites Discounts | Unclaimed Sites Total Revenue | Total Revenue (Discounts and Unclaimed included)`
- Layout 3 (from 2026-06-25): `ID | Park Name | Property Code | Category Name | Site Type Name | Date | Total Revenue | Discounts | Site Revenue | Occupied Sites | Admin Holds | Unclaimed Sites | Active Sites | Available Sites | Available Occupancy Percent | Total Occupancy Percent | Unclaimed Sites Discounts | Unclaimed Sites Total Revenue | Total Revenue (Discounts and Unclaimed included)`

### `Snowy_Peaks_Daily_Revenue_and_Occupancy_by_Site_Type_full_year_2025` (occupancy by site type)

- Missing report days: none
- Date formats: YYYY-MM-DD
- Stay/arrival dates covered: 2025-05-14 to 2025-10-14
- Layout 1 (from 2025-05-30): ` | Park ID | Park Name | Property Code | Category Name | Site Type Name | Date | Total Revenue | Discounts | Site Revenue | Occupied Sites | Admin Holds | Unclaimed Sites | Active Sites | Available Sites | Available Occupancy Percent | Total Occupancy Percent | Unclaimed Sites Discounts | Unclaimed Sites Total Revenue | Total Revenue (Discounts and Unclaimed included)`

### `Snowy_Peaks_Full_Year_2026` (occupancy by site type)

- Missing report days: none
- Date formats: YYYY-MM-DD
- Stay/arrival dates covered: 2026-01-01 to 2026-09-29
- Layout 1 (from 2025-09-15): ` | Park ID | Park Name | Property Code | Category Name | Site Type Name | Date | Total Revenue | Discounts | Site Revenue | Occupied Sites | Admin Holds | Unclaimed Sites | Active Sites | Available Sites | Available Occupancy Percent | Total Occupancy Percent | Unclaimed Sites Discounts | Unclaimed Sites Total Revenue | Total Revenue (Discounts and Unclaimed included)`
- Layout 2 (from 2026-04-17): ` | ID | Park Name | Property Code | Category Name | Site Type Name | Date | Total Revenue | Discounts | Site Revenue | Occupied Sites | Admin Holds | Unclaimed Sites | Active Sites | Available Sites | Available Occupancy Percent | Total Occupancy Percent | Unclaimed Sites Discounts | Unclaimed Sites Total Revenue | Total Revenue (Discounts and Unclaimed included)`
- Layout 3 (from 2026-06-25): `ID | Park Name | Property Code | Category Name | Site Type Name | Date | Total Revenue | Discounts | Site Revenue | Occupied Sites | Admin Holds | Unclaimed Sites | Active Sites | Available Sites | Available Occupancy Percent | Total Occupancy Percent | Unclaimed Sites Discounts | Unclaimed Sites Total Revenue | Total Revenue (Discounts and Unclaimed included)`
- 2025-09-16: STALE copy of previous report
- 2025-09-22: STALE copy of previous report
- 2025-09-23: STALE copy of previous report
- 2025-09-24: STALE copy of previous report
- 2025-09-29: STALE copy of previous report
- 2025-10-06: STALE copy of previous report
- 2025-10-07: STALE copy of previous report
- 2025-10-08: STALE copy of previous report
- 2025-10-13: STALE copy of previous report
- 2025-10-14: STALE copy of previous report
- 2025-10-15: STALE copy of previous report
- 2025-10-17: STALE copy of previous report
- 2025-10-20: STALE copy of previous report
- 2025-10-21: STALE copy of previous report
- 2025-10-24: STALE copy of previous report
- 2025-10-26: STALE copy of previous report
- 2025-11-03: STALE copy of previous report
- 2025-11-07: STALE copy of previous report
- 2025-11-08: STALE copy of previous report
- 2025-11-10: STALE copy of previous report
- 2025-11-11: STALE copy of previous report
- 2025-11-12: STALE copy of previous report
- 2025-11-15: STALE copy of previous report
- 2025-11-16: STALE copy of previous report
- 2025-11-17: STALE copy of previous report
- 2025-11-18: STALE copy of previous report
- 2025-11-19: STALE copy of previous report
- 2025-11-20: STALE copy of previous report
- 2025-11-21: STALE copy of previous report
- 2025-11-22: STALE copy of previous report
- 2025-11-23: STALE copy of previous report
- 2025-11-24: STALE copy of previous report
- 2025-11-26: STALE copy of previous report
- 2025-11-28: STALE copy of previous report
- 2025-11-30: STALE copy of previous report
- 2025-12-02: STALE copy of previous report
- 2025-12-03: STALE copy of previous report
- 2025-12-04: STALE copy of previous report
- 2025-12-05: STALE copy of previous report
- 2025-12-06: STALE copy of previous report
- 2025-12-07: STALE copy of previous report
- 2025-12-08: STALE copy of previous report
- 2025-12-09: STALE copy of previous report
- 2025-12-10: STALE copy of previous report
- 2025-12-11: STALE copy of previous report
- 2025-12-12: STALE copy of previous report
- 2025-12-13: STALE copy of previous report
- 2025-12-15: STALE copy of previous report
- 2025-12-21: STALE copy of previous report
- 2025-12-22: STALE copy of previous report
- 2025-12-24: STALE copy of previous report
- 2025-12-26: STALE copy of previous report
- 2025-12-27: STALE copy of previous report
- 2025-12-29: STALE copy of previous report
- TRUNCATED at the 5000-row export limit: 358 files, 2025-12-19 to 2026-12-11

### `Snowy_Peaks_Winter_26_thru_winter_2027` (occupancy by site type)

- Missing report days: none
- Date formats: Excel date
- Stay/arrival dates covered: 2026-10-01 to 2027-04-29
- Layout 1 (from 2026-09-10): `ID | Park Name | Property Code | Category Name | Site Type Name | Date | Total Revenue | Discounts | Site Revenue | Occupied Sites | Admin Holds | Unclaimed Sites | Active Sites | Available Sites | Available Occupancy Percent | Total Occupancy Percent | Unclaimed Sites Discounts | Unclaimed Sites Total Revenue | Total Revenue (Discounts and Unclaimed included)`
- 2026-09-10: second file for the same report date

### `Snowy_Peaks_Reservation_Item_Originations_by_Date__Source_2` (originations)

- Missing report days: none
- Date formats: YYYY-MM-DD
- Stay/arrival dates covered: 2026-03-29 to 2026-12-24
- Layout 1 (from 2026-03-31): ` | Park ID | Park Name | Property Code | Guest Name | Reservation Status | Confirmation | Origination/Claimed (Park TZ) Date | Invoice Number | Arrival Date | Departure Date | Site/Add-on Category | Site/Add-on Type | Site/Add-on Name | Request Origin | Reservation Source | Created By User`
- Layout 2 (from 2026-04-17): ` | ID | Park Name | Property Code | Guest Name | Reservation Status | Confirmation | Origination/Claimed (Park TZ) Date | Invoice Number | Arrival Date | Departure Date | Site/Add-on Category | Site/Add-on Type | Site/Add-on Name | Request Origin | Reservation Source | Created By User`
- Layout 3 (from 2026-05-31): ``
- 2026-05-31: second file for the same report date

## Season totals (latest occupancy report for each stay date)

Compare these with the rent roll for each completed season. A stay date taken from a report produced before the season ended is not final.

| Season | First stay | Last stay | Nights | Revenue | Site types | Stay dates without revenue |
|---|---|---|---|---|---|---|
| 2025 | 2025-05-14 | 2025-12-31 | 38,631 | $4,019,300 | 35 | 0 |
| 2026 | 2026-01-01 | 2026-12-31 | 15,396 | $340,601 | 22 | 0 |
| 2027 | 2027-01-01 | 2027-04-29 | 8,509 | $161,827 | 19 | 0 |

Month by site type: `season_totals.csv`.

## Site types seen

| Site type (as named in the reports) | Seasons | Most active sites on one date |
|---|---|---|
| BACK IN (PF) (Accessible) | 2025 | 51 |
| Back-In (30AMP) (PF) | 2025, 2026, 2027 | 14 |
| Back-In (50AMP) (PF) | 2025, 2026, 2027 | 11 |
| Back-In Water & Electric (30AMP) (PF) | 2025, 2026, 2027 | 13 |
| CABIN W/BATH (PF) (Accessible) | 2025 | 4 |
| CABIN W/KITCHINETTE (PF) (Accessible) | 2025 | 2 |
| DRY SITE (PF) (Accessible) | 2025 | 7 |
| Deluxe RV Sleeps 4 | 2025, 2026, 2027 | 1 |
| Deluxe RV Sleeps 5 | 2025, 2026, 2027 | 1 |
| ELECTRIC ONLY (PF) (Accessible) | 2025 | 3 |
| GALLATIN NATIONAL FOREST BACK IN (PF) (Accessible) | 2025 | 24 |
| LUXURY CABIN (PF) (Accessible) | 2025 | 3 |
| Luxury Pull-Through (50AMP) (PF) | 2025, 2026, 2027 | 3 |
| Luxury RV Sleeps 6 | 2025, 2026, 2027 | 1 |
| ONE BEDROOM APARTMENT | 2025 | 2 |
| Overflow (PF) | 2025, 2026 | 2 |
| PREMIUM BACK IN (PF) (Accessible) | 2025 | 23 |
| PREMIUM FOREST BACK IN (PF) (Accessible) | 2025 | 12 |
| PREMIUM PULL-THRU (PF) (Accessible) | 2025 | 39 |
| PRESIDENTIAL PULL-THRU (PF) (Accessible) | 2025 | 5 |
| PULL-THRU (PF) (Accessible) | 2025 | 64 |
| Premium Back In (50AMP) | 2025, 2026 | 9 |
| Premium Back In (50AMP) (PF) | 2025, 2026, 2027 | 9 |
| Premium Pull-Through (50AMP) (PF) | 2025, 2026, 2027 | 31 |
| Primitive Tent Site (PF) | 2025, 2026, 2027 | 5 |
| Pull Through With Patio and Parking Space (PF) | 2026, 2027 | 16 |
| Pull-Through (30AMP) (PF) | 2025, 2026, 2027 | 4 |
| Pull-Through (50AMP) (PF) | 2025, 2026, 2027 | 20 |
| Room with 2 Queen Beds | 2025, 2026 | 2 |
| Room with 2 Queen Beds (PF) | 2025, 2026, 2027 | 2 |
| Standard Back-In (50AMP) | 2025, 2026, 2027 | 7 |
| Standard Pull-Thru (50AMP) (PF) | 2025, 2026, 2027 | 2 |
| Standard Tent Site (PF) | 2025, 2026, 2027 | 3 |
| TWO BEDROOM APARTMENT | 2025 | 2 |
| Winter Electric Only Back-In (PF) | 2025, 2026, 2027 | 27 |
| Winter Electric Only Pull-Thru (PF) | 2025, 2026, 2027 | 4 |
