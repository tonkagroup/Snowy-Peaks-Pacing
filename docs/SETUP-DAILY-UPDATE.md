# Phase 6: turning on the daily update

Each morning a small Google script, running in the Google account that receives the Campspot report emails, copies
the new report attachments into the "Snowy Peaks raw exports" Drive folder and sends them to the site. The site
removes guest details and adds the day to the dashboard and the question box. You get an email only if something
needs a look.

## 1. Create the script (about 5 minutes)

1. Open an **incognito/private window** and sign in to **only** the Google account that receives the Campspot
   emails (the same one you used for the collection script in Phase 0).
2. Go to **script.google.com**, click **New project**.
3. Click "Untitled project" at the top, name it **Snowy Peaks daily update**.
4. Delete the few lines already in the editor. Paste the whole of `apps-script/DailyUpdate.gs` (Claude sends it).
5. Check the line `siteUrl:` near the top shows your site's address exactly as Netlify shows it
   (e.g. `https://snowy-peaks-pacing.netlify.app`, no slash at the end). Click the save icon.
6. In the function menu next to **Run**, pick **setup**, click **Run**.
   - Google asks for permission: **Review permissions** → pick the account → **Advanced** →
     **Go to Snowy Peaks daily update (unsafe)** → **Allow**. ("Unsafe" only means Google hasn't reviewed a
     script you wrote yourself. It can read Gmail and Drive in this account, and send to your site.)
7. The log at the bottom shows "The site answered at ..." and a long token on the last line. Copy that token.
   - If it says WARNING, the site address on the `siteUrl` line is wrong: fix it, save, run **setup** again.

## 2. Give the token to Netlify

1. app.netlify.com → your Snowy Peaks project → **Project configuration** → **Environment variables**.
2. **Add a variable** → **Add a single variable**. Key: `INGEST_TOKEN`. Value: paste the token.
   Same values for all deploy contexts is fine. **Create variable**.
3. **Deploys** → **Trigger deploy** → **Deploy project**. Wait until it says Published (about a minute).

## 3. First run

1. Back in the script, pick **dailyUpdate** in the function menu, click **Run**.
2. The log lists each file sent and what the site did with it, e.g.
   `Snowy_Peaks_Winter_26_thru_winter_2027_2026-12-12T0621.xlsx -> winter-2026-27 added 2026-12-12 (...)`.
   Files older than the site's newest report say "older than the latest report": that is expected the first time.
3. Open the site's **Data check** page and enter the passcode: "Daily update" shows the last run and the files.

From then on it runs by itself each morning around 7am Mountain, about an hour after Campspot's emails arrive.

## What the emails mean

Subject "Snowy Peaks Pacing: daily update needs a look", with one line per problem:
- **No new occupancy report was added today**: Campspot didn't send the daily occupancy reports, or sent them late.
  The next run picks them up; if it repeats, check the scheduled reports in Campspot.
- **Campspot re-sent the previous report unchanged**: the day is skipped (the dashboard shows the day before), and the
  next real report catches up. Nothing to do unless it happens several days in a row.
- **Unrecognised site types: ...**: a new or renamed Campspot site type. Tell Claude which group it belongs in.
- **cut off at the 5,000-row export limit, keeping only some site types**: that report is too big. Split it (shorter
  date range) in Campspot.

## Stopping it

In the script: the clock icon (**Triggers**) on the left → the three dots on the `dailyUpdate` row → **Delete trigger**.
