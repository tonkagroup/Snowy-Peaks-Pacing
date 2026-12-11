// GET /api/status: confirms the deploy works. Shows which settings are present (never their values)
// and, with the passcode, the latest report date per season from the bundled data.
import { Pacing } from "./lib/pacing.mjs";
import { BUNDLED_DIR, passcodeError } from "./lib/bundled.mjs";

export default async (req) => {
  const settings = {
    ASK_PASSCODE: Boolean(process.env.ASK_PASSCODE),
    ANTHROPIC_API_KEY: Boolean(process.env.ANTHROPIC_API_KEY),
    INGEST_TOKEN: Boolean(process.env.INGEST_TOKEN),
  };
  const denied = passcodeError(req);
  if (denied) return Response.json({ ok: false, settings, error: (await denied.json()).error }, { status: denied.status });
  const info = new Pacing(BUNDLED_DIR).info();
  const seasons = Object.fromEntries(Object.entries(info.seasons).map(([id, s]) =>
    [id, { name: s.name, latest_report: s.latest_report, report_days: s.report_days }]));
  return Response.json({ ok: true, settings, seasons }, { headers: { "cache-control": "no-store" } });
};

export const config = { path: "/api/status" };
