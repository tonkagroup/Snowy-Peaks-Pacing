# Snowy Peaks pacing

Booking pacing and projections for Snowy Peaks, rebuilt from `tonkagroup/grizzly-pacing`
following `docs/NEW-PROPERTY-PLAYBOOK.md`.

## Phase 0 — inventory of past reports
1. `apps-script/CollectPastReports.gs`: run once in the Google account that receives the report emails
   (`preview`, then `collect` until it says Done). Download the Drive folder as a zip.
2. `python inventory.py <zip or folder> <output folder> [--seasons seasons.json]` writes `inventory.md`,
   `files.csv` and `season_totals.csv`: report types, date ranges, layouts, missing days, truncated files,
   stale copies, and season totals to check against the rent roll. No guest details are printed.

Raw exports contain guest names and never go in this repo (see `.gitignore`).
