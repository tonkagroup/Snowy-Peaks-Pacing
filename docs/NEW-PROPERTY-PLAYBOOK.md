# Playbook: building a pacing dashboard for another property

This is how the Yellowstone Grizzly RV Park pacing system was built, what it learned along the way, and the
order to rebuild it for another park. Bring this file to a new Claude Code session.

## How to start the new session

1. Create an empty private GitHub repository for the new park (e.g. `tonkagroup/<park>-pacing`), and connect it
   when you start the session at claude.ai/code.
2. First message, roughly:
   > "I'm building a booking-pacing and projection dashboard for my second park, <name>. Read the attached
   > playbook. The working reference implementation is the repo tonkagroup/grizzly-pacing; attach it read-only and
   > reuse its code. Start with Phase 0."
3. Upload this file, and have ready: one sample of each daily report from the new park's reservation system, and
   the answers to the questions in "Decisions to make for the new park".

Working style that worked well: the owner is not a developer, so everything is explained in business terms with
click-by-click steps for Netlify, Google and Campspot; every number is tested against a known figure before it
goes on a page; anything estimated is marked as estimated.

---

## What gets built

| Piece | What it does |
|---|---|
| Importer (Python) | Reads every daily export, drops guest details, builds one dataset: for each report day, nights and revenue on the books for every stay date and site type. |
| Compact data files | The dataset stored as changes only (~1 MB per three seasons), committed to the repo. |
| Shared engine (JavaScript) | Exact lookups (nights, revenue, rate, fill % for any stay dates, site types, season, as-of date) used by every page, so numbers always agree. |
| Dashboard | Season vs comparison season at the same calendar point: headline numbers, booking momentum (day/week/month vs last year), pace by month, booking curve, each stay date, site types, cancellations. |
| Projections page | Projected final nights/revenue/fill with conservative/base/optimistic range, cancellation breakdown, history of the projection, and a backtest table. |
| Question box | Ask in plain English; Claude turns the question into exact lookups and explains the results. |
| Daily update | A Google Apps Script copies each morning's report emails to Drive and sends new files to the site, which updates its stored data and emails only on problems. |

Hosting: GitHub (code + processed data) → Netlify (pages + functions, deploys on every push) → Netlify Blobs
(live data updated daily). Raw exports live in Google Drive only; they contain guest names and are never
committed. Cost: Netlify free tier; Claude API only when someone asks a question (a few cents each).

---

## Decisions to make for the new park (answer before Phase 1)

- Reservation system and the exact names of its daily reports (the Grizzly system uses Campspot).
- Season: opening and closing dates for each year with data (they change; Grizzly opened May 14 in 2025, then
  found earlier nights existed).
- Site types and site counts per year, including any sites moved between types. Decide the grouping of
  variants (e.g. all cabins = "Cabin"), and display names.
- Which revenue counts: Grizzly uses Campspot "Site Revenue" (≈ reservation charges, within ~1% of the rent
  roll); cancellation fees are reported separately, never in revenue.
- Cancellation policy, and what the cancellation report's user field means (at Grizzly "System Placeholder" =
  guest cancelled online = real cancellation; cancelled within a day of booking = booking error, excluded from
  rates).
- Time zone for the daily run (Grizzly: 7am Central).
- Whether the site gets a passcode (`ASK_PASSCODE`); recommended, since revenue is otherwise public.
- Separate site per park (simplest: copy the repo) or one combined multi-park site (more work up front, one
  place to look). Recommendation: copy first; combine later if wanted.

---

## Reports to get from the reservation system

Daily, scheduled (from day one; history can't be recreated exactly later):
1. **Revenue and occupancy by site type, by stay date**, for the whole season, CSV, delivered daily. One per
   season once its bookings open (e.g. "2027 reservations"). Set the stay-date range to the full season and make
   sure no row limit applies.
2. **Cancellations** with booking date, cancel date, arrival, departure, site type, site, fees, charges.
3. **Reservation item originations** (each new booking with its booking date and source).

One-off, for history and backfills:
- Origination report covering every booking since the earliest season's bookings opened (can be split across
  several date ranges; they're de-duplicated).
- Cancellation report for the same full range.
- Occupancy/revenue by site type for any stay dates the daily reports never covered.
- Every past daily report email (the Gmail export script below collects them).

---

## Data quirks learned the hard way (check each at the new park)

- **Several layouts per report**: columns renamed or reordered over time, a wide nights-only format, CSV and
  XLSX. Read columns by name, never position.
- **Four date formats**: 2025-05-09, 5/9/2025, 05-09-2025, Excel dates.
- **Silent truncation at 5,000 rows** in Campspot exports: reject any file that hits the limit.
- **Report timing**: a report dated d is produced around midnight and holds activity through d-1. Anything
  rebuilt from booking dates must lag one day to line up.
- **Stale copies**: Campspot sometimes re-sends yesterday's report unchanged even though bookings happened.
  While a season is still selling, a byte-identical report is a stale copy: skip it, estimate the day, alert.
  (After a season ends, identical reports are normal.)
- **Missing ranges**: Grizzly's 2025 report started at May 14 though stays began May 2; its 2025 reports had no
  revenue before May 30. Compare totals against the rent roll early to catch this.
- **Site numbers** appear as "07" in one report and "7" in another.
- **Site types renamed or moved** between years: compare per site (fill %) not raw nights; keep a rename map.
- **Origination reports show each booking's final state** (shortened stays, moved dates rewrite history). At
  Grizzly this mattered less than feared: rebuilt history was within 1% of real daily reports.
- Raw exports and origination reports include guest names/addresses: strip at read time, never print them.

---

## Build order (each phase ends with a check against a known number)

**Phase 0 — Inventory.** Collect all past report emails into one Drive folder (Gmail export script in the
reference repo history; search subjects for both the park name and report names), download the folder as a zip,
upload it. List every report type, date range, layout, gaps, truncated files and stale copies.
*Check:* season totals match the rent roll for completed seasons.

**Phase 1 — Importer.** Copy `build_db.py`, `cancels.py`, `early_history.py`, `compact.py`. Change the site-type
classifier (and keep the Python and JavaScript copies identical), `seasons.json`, report-name patterns.
*Check:* nights by month for a known date and final season totals match the reference figures exactly.

**Phase 2 — Engine + tests.** Copy `site/js/pacing-core.mjs`, `netlify/functions/lib/pacing.mjs`, and the tests.
*Check:* 450 random lookups through the JS engine match the SQLite dataset exactly (`npm test`).

**Phase 3 — Hosting.** New GitHub repo, new Netlify project (publish `site`, functions `netlify/functions`), env
vars `ANTHROPIC_API_KEY` (a separate key per park so costs are visible), `ASK_PASSCODE`, later `INGEST_TOKEN`.
Set a monthly spend limit in the Anthropic Console.

**Phase 4 — Dashboard.** Copy `site/index.html`, `site/js/dashboard.mjs`, `site/js/charts.mjs`, `site/css/`.
Season colours were validated for colour-blind safety; keep the palette. *Check:* headline numbers equal engine
lookups; screenshots at desktop and phone width, light and dark.

**Phase 5 — Question box.** Copy `netlify/functions/ask.mjs` and `site/ask.html`; update the system prompt with
the park's name and rules. Model: current Claude Opus at low effort; refusal fallback on; passcode-protected.
*Check:* with a stand-in API (tests/ask_loop.mjs), lookups return real data.

**Phase 6 — Daily update.** Copy `netlify/functions/ingest.mjs`, `lib/ingest-core.mjs`, `lib/store.mjs`,
`netlify/functions/data.mjs`, and `apps-script/DailyUpdate.gs` (set the folder name, site URL, Gmail search,
run hour and time zone). Owner pastes the script into a new Apps Script project in the park's Google account
(incognito, one account signed in), runs `setup`, copies the token into Netlify, redeploys, runs `dailyUpdate`.
The script must pick files by the date in their name, not by Drive date (a bulk copy makes every file look new).
*Check:* replaying the last week of files onto data cut a week earlier equals a full rebuild
(tests/check_ingest.mjs); the next morning the dashboard shows the new report date.

**Phase 7 — Estimated history.** With origination + cancellation reports, rebuild the days before the first daily
report, fill stale or missing days, and estimate revenue where missing (nights × final rate per site type and
night). *Check:* rebuild a season that has real daily reports and compare day by day (Grizzly: within 1% on
totals, ~2% by month, revenue within 0.6% from mid-October).

**Phase 8 — Projections.** Copy `site/js/projection.mjs` and the projections page. Method: on the books − current
bookings expected to cancel + the reference season's new bookings from the same date (in fill-% points × this
year's site count) × scenario − those expected to cancel; revenue from the reference season's late-booking rate
× this year's rate factor. Default reference = most recent completed season. *Check:* backtest each completed
season from every month of its booking cycle. (Grizzly: within ~4% from late March, but +8–12% in Oct–Dec when
the reference year booked later than the year projected. Expect similar first-year effects.)

**Phase 9 — Momentum and polish.** Day/week/month momentum cards with the average rate of nights added; update
log on the dashboard; warnings for missing days.

---

## What to bring forward from Grizzly (and what not to)

Reuse as-is: the engine, charts, page layouts, question-box plumbing, daily-update plumbing, stale-copy and
missing-data handling, tests.

Change per park: site-type classifier and names, `seasons.json`, report name patterns, Apps Script config,
question-box system prompt, palette years, any park-specific notes in the UI text.

Don't copy: Grizzly's data files, its Netlify settings or tokens, or its business-rule answers. Re-ask them.

---

## Known next improvements (from Grizzly, in agreed order)

1. Blend the pickup projection with a booking-curve-share projection, to fix far-out error when booking
   windows shift between years; backtest from October.
2. Projection ranges from actual backtest error by days out, instead of fixed 85% / 115%.
3. Per-night capacity caps; holiday and weekday alignment.
4. Rate-change effect, repeat-guest share (one-way hashed guest ID), booking channel mix.
5. Outside signals (for Grizzly: Yellowstone West Entrance visitation from the Park Service).
6. Pace alerts by stay date; a daily log of the projection so its accuracy is measured as it happens.
