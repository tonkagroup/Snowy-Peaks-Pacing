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
- Phase 4, dashboard: `site/index.html`, `site/js/dashboard.mjs`, `site/js/charts.mjs`, `site/css/dashboard.css`
  (Grizzly's, adapted: summer/winter seasons, months follow the season, compare = same kind a year earlier, Sites
  filter by group or type, colours by recency within a kind). `/api/data` serves the bundled data behind the passcode;
  the check page is now `/status.html`. Checked in a browser: headline figures equal engine lookups and the checked
  finals (Summer 2025 10,452 / $564,679; Winter 2025-26 15,322 / $332,667; Summer 2026 9,673 / $537,187); no console
  errors; desktop, phone, dark.
  - `compact.py` now writes `gaps` per season (stretches before close with no usable report). The dashboard breaks
    the curve there, shows a warning, and marks headline cards "not reliable". Phase 6 ingest must keep `gaps` as is
    (new reports only add days at the end; the freshness line warns about a stale end).
  - Fixed in Phase 4: `read_originations` took every version of a booking from overlapping origination reports
    (daily emails from Mar 31 2026 + the full one-off export), double counting edited or later-cancelled bookings.
    Now each confirmation comes only from the newest report holding it. Winter 2026-27 rebuilt total on Sep 9 2026
    went 14,282 -> 7,023 (first real report Sep 10: 8,230); other seasons unchanged; Phase 1 check 0 failures;
    engine 452 lookups 0 mismatches.
  - Rebuilt history still runs low where it meets the first real report: Summer 2025 -5%, Winter 2025-26 -26%
    (Sep 15-16 2025), Winter 2026-27 -15%. The page says so. Phase 7 to investigate (likely bookings missing from
    origination reports, or moved between seasons).
- Summer 2026 rebuilt (owner asked for it before Phase 5). Cut-off reports are now imported: Campspot's 5,000-row
  cut keeps the earliest stay dates for every site type and stops mid-day, so the stay dates before the last one
  are complete (checked: Sep 30 2026 cut-off report = final export for May 1 - Sep 28, 9,560 vs 9,563). A cut by
  site type (the 2025 'NEW_..._Daily_Revenue...' series) keeps only some types and is rejected (`cut_by_date`).
  Reports dated more than 7 days after a season closed no longer change it (`after_close`): on Oct 7 2026 the
  scheduled report dropped Standard Tent Site (the patio pull-through type appeared the same day), which had erased
  ~100 tent nights. Result: 358 cut-off reports used, 23 files rejected; Phase 1 check 0 failures (105 PASS, incl.
  spot days Feb 10, Jun 15, Aug 20 2026 from cut-off reports); finals unchanged; engine 452 lookups 0 mismatches.
  Summer 2026 now has real daily figures from Jan 1 2026 (0 nights) on; only Sep 29-30 stays come from booking
  records before Dec 11 2026. Remaining gaps: Summer 2025 Sep 11-20 2025, Summer 2026 Nov 6-9 2025.
  - Owner answered (2026-12-12): no. The patio type is the new premium pull-throughs, held there until Summer 2027.
    See PARK-DECISIONS.md.
- Phase 5, question box: `netlify/functions/ask.mjs` + `site/ask.html` (Grizzly's plumbing: browser holds the
  conversation, one Claude request per call, Claude Opus 5.5 at low effort, server-side refusal fallback
  `fallbacks: "default"`, strict tools, thinking passed back unchanged). Snowy changes: tools take season ids (enum
  from the data), site types and site groups; new `same_point_last_year` tool; no projection tool until Phase 8;
  system prompt with the park's seasons and rules; passcode required (none set = closed); browser may send only
  user/assistant turns (max 200, 2 MB). Engine `info()` now states Snowy's estimate caveat and report gaps.
  Check: `tests/ask_loop.mjs` (stand-in API, no cost) 16/16, also run on the esbuild bundle; page checked in a
  browser. Live check is the owner asking a question on the site (needs ANTHROPIC_API_KEY, already set).
- Phase 6, daily update (code done; owner turns it on per docs/SETUP-DAILY-UPDATE.md):
  `netlify/functions/lib/ingest-core.mjs` mirrors build_db/cancels/compact for one file at a time: cut-off reports
  (complete stay dates kept, type-cut rejected), 7-day settle after a season closes, site types a report leaves out
  count as zero (with the rebuild's exact same-morning merge), report gaps, new seasons created from seasons.json.
  Stale copies: identical to the series' previous file AND the daily origination report (kept 10 days in meta) or
  cancellations show nights booked/cancelled the day before -> day skipped, owner emailed; else a quiet day, kept.
  Data lives in Netlify Blobs (`lib/store.mjs`); /api/data, /api/ask and /api/status read it (bundled files until the
  first run; a higher seasons.json revision replaces a stored season). `apps-script/DailyUpdate.gs`: 7am Mountain.
  Checks: `tests/check_ingest.mjs` replays every scheduled export after a cutoff onto data built with
  `build_db.py --until` and compares with the full rebuild: cutoffs 2026-07-01 (654 files; Summer 2026 98 days /
  297,920 values, Winter 2026-27 93 days / 372,837 values), 2026-11-01 (40 days / 160,360) and 2026-12-04 (7 days /
  28,063): identical; cancellations identical; settled seasons untouched. Allowed and listed by the test: what only
  one-off exports give (final-export days and site counts, Sep 30 2026 which no daily report covered) and history
  rebuilt from booking records before a season's first report. `tests/ingest_endpoint.mjs` (in npm test): token,
  stale copy, quiet day, other park, unknown type, no guest data stored, dashboard/engine/check page see the update.
  Functions also run bundled with esbuild.
  Known limits: the daily update does not rebuild history (a new season starts at its first report; the next full
  rebuild adds the earlier days) and does not receive one-off exports.
- Found (checked against the one-off cancellation export of Dec 11): the daily **cancellations** report caught every
  cancellation from Mar 31 to Sep 2, 2026 (143), then none from Sep 3 (45 missed in Sep-Oct, summer and winter
  arrivals alike) although it still arrives daily, header only. Not an arrival filter (an earlier note said so: wrong).
  Likely a fixed date range ending ~Sep 2; owner to check the report settings. Nov 1 - Dec 11 really had no
  cancellations. The dataset's cancellations are complete to Dec 11 from the one-off export.
- Done: Winter Electric Only sites are winter-only (owner) and are left out of summer capacity (Summer 2026 RV fill 54.0% -> 55.2%).
- Phase 7, estimated history (done 2026-12-12). Cause of the low rebuild: origination records hold only each
  booking's final version, so stays later shortened (winter guests leaving early), moved, or cancelled without a
  cancel record are missing or short on earlier days. `early_history.py` now corrects the plain rebuild:
  - Winter: each stay date is scaled, per site type, to its first real report (est = plain x real/plain on that
    report day; stay-level fallback when a type had no plain nights).
  - Summer: plain x the real/rebuilt ratio by days ahead (`LEAD_EDGES`), measured on the other summers' real
    reports (buckets with 500 or fewer rebuilt nights use 1.0). Ratios run 1.00 -> about 1.10.
  - Cancellations from the cancels table with no booking record are added (on the books from booking to cancel).
  Check `tests/check_history.py` (production code; rebuild as if reports started later, compare with the real
  reports): Summer 2025 from Jul 1 2025 avg -0.5% (plain -5.1%); Summer 2026 from Feb 15 2026 +0.7%; Winter 2026-27
  from Oct 20 2026 +0.5% (plain -6.2%), from Nov 15 -3.0%; Winter 2025-26 from Dec 1 2025 -7.2% (plain -17.8%, worst
  -13.9%), from Jan 15 2026 -8.4% (worst -17.2%). Phase 1 check 0 failures, finals unchanged; npm test passes;
  ingest replays at 2026-11-01 and 2026-12-04 identical. Examples: Winter 2025-26 on Sep 1 2025 6,040 -> 7,328;
  Summer 2025 on May 1 2025 6,883 -> 7,304. seasons.json revision 2 for the four seasons, so the live site replaces
  its stored copies and keeps daily days added since (checked with a stored copy plus a Dec 12 day).
  Still open: Winter 2025-26 rebuilt days run about 8% low (worst 17%); Summer 2024 and Winter 2024-25 not built (no
  daily reports; rent roll gives finals); report gaps Summer 2025 Sep 11-20 2025 and Summer 2026 Nov 6-9 2025 not
  filled; mobile home lots not rebuilt.

- Phase 8, projections (done 2026-12-12): `site/js/projection.mjs`, `site/projections.html` +
  `site/js/projections-page.mjs` (tab on the dashboard and question box), `season_projection` tool in the question
  box. Grizzly's method (on the books - expected cancels of current bookings + the reference season's new bookings
  from the same calendar date - their cancels; scenarios 85/100/115%), with Snowy changes, each chosen by backtest:
  - Reference = the same kind of season a year earlier, finished only (settled 7 days after close).
  - Per month x site group, not site type (types renamed/resized year to year: patio pull-throughs, winter-only
    sites). Type-level was worse on summer (-8% at Mar 15 vs -3%) and cannot absorb the patio sites in 2027.
  - New bookings in nights as booked, not fill-% points: Snowy's site counts include rarely-sold sites (winter
    capacity grew with the winter-only sites); fill points projected Winter 2026-27 Oct-Nov 12-15% high.
  - No automatic rate factor: the first bookings are short, high-rate stays ($95 vs $45 a night later), which put
    Summer 2026 revenue +93% in January. Owner sets "Rates vs reference" instead (0 by default).
  Backtest (`tests/check_projection.mjs`, in npm test, 31 checks): Summer 2026 from Summer 2025, nights:
  +8% Sep-Nov 2025 (before bookings opened, = Summer 2025's total), +1% Dec 15, -8% Jan 15, -15.5% Feb 15 (Summer
  2026 opened for booking in January, Summer 2025 in November), -3% Mar 15, -4% Apr 15, then within 3%; revenue
  within about 5% from Mar 15. Winter 2026-27 Oct-Nov stays (finished months) from Winter 2025-26: within 3%
  except +8% (Sep 15) and +10% (Oct 1). Actual outside the 85-115% range 1 of 12 times in summer (Feb 15), 2 of 9 in winter (Sep 15, Oct 15).
  Today (Dec 11 2026): Winter 2026-27 projected 15,671 nights (15,172 on the books; Winter 2025-26 finished 15,322).
  Winter guests rarely cancel (6 cancellations in all of Winter 2025-26); early departures are in the reference's net
  new bookings. Not testable: Summer 2025 and Winter 2025-26 (no earlier season built). Next improvements in the
  playbook order (blend with booking-curve share for booking-window shifts; ranges from backtest error).

- Short-term vs long-term (owner, 2026-12-12: 28+ nights = long-term; monthly discounts start at one month; two
  groups; lodging split the same way; ~60% of summer revenue is nightly). Branch `long-short-split`, not deployed
  (Netlify deploy allowance used up for the month; pushes to main deploy).
  - `stay_mix.py`: short-term nights per site type, stay date and report day from booking records (stays under 28
    nights, booked before the report day, not cancelled before it), capped at the report's total; long-term = total -
    short. Season totals equal the rent roll exactly (Summer 2025 4,273, Summer 2026 4,267, Winter 2025-26 486).
    Revenue split per night as total x k*S/(k*S+L), k fitted on the rent roll per season kind and group
    (`stay_mix.json`; RV Site summer 1.44, winter 2.48; lodging is exact: one unit per type). Leave-one-season-out
    check `python stay_mix.py check <rent roll> snowy.sqlite`: season short-term revenue within 3% (single winter
    months up to 25%, small amounts). Short-term share of revenue: 60% / 59% / 63% (summers 2024-26), 7-8% winters.
  - Found: the daily origination email shows arrival and departure one day early (1,235 reservations vs the one-off
    export, which agrees with the rent roll; booking dates equal). Corrected in `early_history.daily_email_dates`
    and ingest-core (affects bookings only in daily emails, the stale-report check and the short-term count).
  - Compact files: `short`, `short_rate_ratio`, `long_stay_nights` per season; `data/short_stays.json` (hashed keys)
    seeds the daily update, which adds short bookings from the origination email, removes cancellations, and recounts
    the latest report day (`refreshShort`); new seasons copy the ratio from the previous same-kind season.
  - Limit: the daily origination email lists only the previous day's new bookings, so a stay changed later (other
    site, new dates, shortened under 28 nights) shows only at the next full rebuild. Replays (cutoffs Jul 1, Nov 1,
    Dec 4): first day after the cutoff within 10 nights; later drift up to ~3% summer, ~10% / 22 nights on a winter
    day (5% over the season). Totals for all guests are unaffected. Test cuts had leaked later cancellations into
    the seed (fixed in `stay_mix.build` with `until`; the live build has no cutoff).
  - Engine `business: all|short|long` (bookedNights, curve, cancellations); short-term occupancy is of the site-nights
    left after long-term guests. Dashboard: Business filter + "Long-term and short-term" card. Projections: Business
    selector (each projected from the same business a year earlier). Backtest Summer 2026: short-term within 4% from
    Dec 15 (Feb 15: +0.8% while all-guests was -15.5%; long-term -29%: long-term guests booked later). Question box
    tools take `business`. Excel: "Short and long term" sheet + daily columns per season.
  - Tests: `tests/check_mix.mjs` (655 checks, in npm test); `check_ingest.mjs` compares short-term season totals per
    day (limit 5%).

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
