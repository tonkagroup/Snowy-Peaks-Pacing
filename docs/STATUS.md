# Snowy Peaks pacing: where things stand

Read with `docs/NEW-PROPERTY-PLAYBOOK.md` (the build order) and the reference repo `tonkagroup/grizzly-pacing`.
Owner is not a developer: explain in business terms, give click-by-click steps, test every number against a known
figure before it goes on a page, mark anything estimated.

## Done
- **Phase 0, inventory**: `docs/PHASE-0-FINDINGS.md` (reports, gaps, truncation, rent-roll check, booking windows),
  `docs/REFERENCE-FIGURES.md` (season totals from the rent roll), `docs/PARK-DECISIONS.md` (owner's answers),
  `docs/phase0/` (per-file inventory). Tools: `inventory.py`, `rent_roll_totals.py`, `apps-script/CollectPastReports.gs`.
- **Phase 1, importer**: `build_db.py`, `cancels.py`, `early_history.py`, `compact.py`, with `park.json`,
  `seasons.json` (summer May 1-Sep 30, winter Oct 1-Apr 30) and `site_types.json` (one list for Python and JS).
  Check `tests/check_phase1.py` passes (92/92): spot report days equal their files exactly; Summer 2025 (10,452
  nights), Winter 2025-26 (15,322) and Summer 2026 (9,673) equal the one-off exports and the rent roll exactly, revenue
  equal to the exports (excluding mobile home lots and storage). Data files: `python compact.py snowy.sqlite data`
  Committed to the private repo (owner agreed). `python export_workbook.py data snowy.sqlite out.xlsx` makes an Excel copy for the owner.

- **Phase 2, engine**: `site/js/pacing-core.mjs` (shared by dashboard and question box), loader
  `netlify/functions/lib/pacing.mjs`. Season ids are strings; site types and groups come from `site_types.json`
  (`site_groups` filter, `group_by: "site_group"`); `previousSeason` and `samePoint` compare summer with summer and
  winter with winter. Cancellation buckets no longer carry Grizzly's fee labels. Check: `npm test` = 452 random
  lookups from SQLite (`tests/make_cases.py`, latest value on or before any calendar day) plus breakdowns, curves and
  90 cancellation counts: 0 mismatches (a deliberately broken engine fails 432).

## Differences from Grizzly built in so far
- Season ids are strings (`summer-2026`, `winter-2026-27`) looked up by date, not the calendar year.
- Files for another park are rejected (13 Grizzly files were in Snowy Peaks' mailbox).
- Scheduled reports with exactly 5,000 rows are cut off and rejected; hand-pulled exports have no limit.
- An identical repeat report is stale only if booking/cancellation records show changes the day before.
- A site type a report leaves out counts as zero that day (Overflow disappeared from reports).
- History is rebuilt per stay date, because one season's report often covers the start of the next.
- Mobile home lots are not imported from daily reports (most leave them out); to be rebuilt from booking records.
- One-off "Daily_Revenue_and_Occupancy_by_Site_Type_-_..._retrieved_YYYYMMDD" exports count as that day's report.

## Next
- Phase 3, hosting: `netlify.toml`, `/api/status` (shows which settings exist, never values; season dates only with
  the passcode) and a check page at `site/index.html`. Unlike Grizzly, no passcode set = no data served.
  Owner steps: `docs/SETUP-NETLIFY.md`. Done Dec 11 2026: owner created the Netlify project, set ASK_PASSCODE and ANTHROPIC_API_KEY (Production only, Snowy Peaks workspace key); check page shows both set and all four seasons (latest report 2026-12-11).
- Phase 4: dashboard (replaces the check page; keep the check at /status.html or similar).
- Done: Winter Electric Only sites are winter-only (owner) and are left out of summer capacity (Summer 2026 RV fill 54.0% -> 55.2%).
- Phase 7 items already known: Summer 2024 and Winter 2024-25 have no daily reports at all (rebuild whole
  seasons from booking records; rent roll gives finals); the 4 stale days were not estimated (another report covered
  the same season that day, so fill_stale_days skipped them: check); Summer 2026 report days Dec 19, 2025 - Dec 10, 2026 are missing (every scheduled
  report was cut off) and need rebuilding from booking records (truncated files hold accurate partial rows);
  mobile home lots for every day; the report-timing lag at Snowy Peaks (reports arrive ~6:15am Mountain).

## Owner to-do in Campspot (before Jan 1, 2027)
1. New daily report "Summer 2027": Daily Revenue and Occupancy by Site Type, stays May 1 - Sep 30, 2027, all
   categories including Other, CSV, emailed daily.
2. Edit "Winter 26 thru winter 2027" to end Apr 30, 2027 and include Other.

## To rebuild the dataset in a new session
Raw files contain guest names and are not in this repo. Upload: the "Snowy Peaks raw exports" zip from Google Drive,
the three one-off occupancy exports, the origination export, the cancellation export, and the rent roll. Then:
```
python build_db.py <folder with all raw files, flat> snowy.sqlite      # ~7 minutes
python tests/check_phase1.py snowy.sqlite <raw folder> <rent roll csv>
python compact.py snowy.sqlite data
```
