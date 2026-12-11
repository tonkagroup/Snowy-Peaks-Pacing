# Phase 3: putting the site online (Netlify) and the Claude API key

Everything here is done by the owner, in a browser. Nothing is copied from the Grizzly project.

## 1. Create the Netlify project
1. Go to app.netlify.com and sign in (the same account as Grizzly is fine; this is a separate project).
2. **Add new project → Import an existing project → GitHub.**
3. Pick **tonkagroup/Snowy-Peaks-Pacing**. If it is not listed, click **Configure Netlify on GitHub**, give it access
   to that repository, and come back.
4. Project name: `snowy-peaks-pacing` (or anything; it becomes the web address).
5. Leave the build settings as Netlify fills them from `netlify.toml`: base directory blank, build command blank,
   publish directory `site`, functions directory `netlify/functions`. Click **Deploy**.

## 2. Settings (environment variables)
**Project configuration → Environment variables → Add a variable**, tick "Contains secret values" for each:
- `ASK_PASSCODE`: a passcode for the dashboard and question box. Use a different one from Grizzly's. Until this is
  set, the site shows no figures at all.
- `ANTHROPIC_API_KEY`: from step 3 (needed in Phase 5; fine to add now).
- `INGEST_TOKEN`: added in Phase 6 (daily update). Not needed yet.

Then **Deploys → Trigger deploy → Deploy project**: settings only take effect on the next deploy.

## 3. Claude API key, with its own spend limit
1. console.anthropic.com → **Settings → Workspaces → Create workspace**, name it "Snowy Peaks". Costs then show
   separately from Grizzly.
2. In that workspace: **API keys → Create key**, name "Snowy Peaks pacing". Copy it straight into Netlify
   (step 2); it is shown only once. Don't paste it anywhere else.
3. Set a monthly spend limit for the workspace (Workspace settings → Limits), for example $20. Each question costs a
   few cents.

## 4. Check
Open the site address, enter the passcode, click **Check**. Expected: passcode "set", Claude API key "set", and four
seasons with latest report 2026-12-11 (Summer 2025, Winter 2025-26, Summer 2026, Winter 2026-27).
