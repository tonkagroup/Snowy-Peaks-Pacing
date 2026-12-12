# Snowy Peaks: decisions (playbook "Decisions to make for the new park")

| Question | Answer | Source |
|---|---|---|
| Park | Snowy Peaks RV Park, Buena Vista, CO | rent roll |
| Reservation system | Campspot (same as Grizzly) | rent roll |
| Seasons | Summer May 1 - Sep 30; Winter Oct 1 - Apr 30 (crosses the new year) | owner |
| Guest mix | Winter: almost all 7-month or monthly stays. Summer: ~60% nightly, rest monthly | owner; rent roll shows nightly = ~57% of summer revenue, ~39% of summer nights |
| Booking window | Summer: bookings from around Jan 1 (some in the fall before). Winter: bookings start in late summer | owner; origination report agrees (see PHASE-0-FINDINGS) |
| Other inventory | Lodging, plus mobile homes the park owns and rents out | owner |
| Revenue measure | Campspot Site Revenue = rent-roll Reservation Charges. Miscellaneous charges are excluded: they are mostly deposits, many returned in spring | owner |

Site types in the rent roll, grouping (confirmed by owner):
- **RV Site**: every Pull-Through / Pull-Thru / Back-In variant, Overflow, Winter Electric Only (winter-only types: owner confirmed Dec 2026 they are winter sites only, so they are left out of summer capacity and fill %; set by `"seasons": ["winter"]` in `site_types.json`)
- **Mobile Home Lot**: Standard Double Wide Mobile Home Lot (6 sites)
- **Lodging**: Room with 2 Queen Beds, Deluxe RV Sleeps 4, Deluxe RV Sleeps 5, Luxury RV Sleeps 6
- **Tent**: Standard Tent Site, Primitive Tent Site
- **RV Storage** and add-ons: excluded from nights, revenue and fill

## Differences from Grizzly that change the build
1. Two seasons a year, and winter spans two calendar years. Grizzly keys every season by the calendar year of
   the stay date (`int(d[:4])` in the importer, engine and daily update); Snowy Peaks needs season keys such as
   `2026-summer` and `2026-27-winter` throughout.
2. Monthly guests are most of winter and ~40% of summer nights. The daily occupancy-by-site-type report does
   not say how long each stay is, so a nightly vs monthly split needs the origination report.
3. Winter 2023-24 and Winter 2026-27 are partial in the rent roll; the next rent roll should cover full seasons.

## New premium pull-through sites (owner, 2026-12-12)
- "Pull Through With Patio and Parking Space" holds the **new premium pull-through sites**. They sit there for
  now because they are not yet up to premium standard. They are **not** the old tent sites.
- They move into Premium Pull-Through for Summer 2027. So Premium Pull-Through will have more sites in Summer 2027
  than in Summer 2026, and year-on-year comparisons for that one type will be lopsided. Comparisons for the RV Site
  group are unaffected: both types are already in that group.
- Standard Tent Site dropping out of the scheduled reports from Oct 7 2026 is unrelated. Campspot leaves out types
  it isn't selling. The daily update (Phase 6) must count a missing type as zero, not as "no news".

