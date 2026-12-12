// GET /api/status: confirms the deploy works. Shows which settings are present (never their values)
// and, with the passcode, the latest report date per season and the daily update's recent log.
import { PacingCore } from "../../site/js/pacing-core.mjs";
import { passcodeError } from "./lib/bundled.mjs";
import { readData } from "./lib/store.mjs";

export default async (req) => {
  const settings = {
    ASK_PASSCODE: Boolean(process.env.ASK_PASSCODE),
    ANTHROPIC_API_KEY: Boolean(process.env.ANTHROPIC_API_KEY),
    INGEST_TOKEN: Boolean(process.env.INGEST_TOKEN),
  };
  const denied = passcodeError(req);
  if (denied) return Response.json({ ok: false, settings, error: (await denied.json()).error }, { status: denied.status });
  const d = await readData();
  const info = new PacingCore(d.seasons, d.config, d.cancels, d.siteTypes).info();
  const seasons = Object.fromEntries(Object.entries(info.seasons).map(([id, s]) =>
    [id, { name: s.name, latest_report: s.latest_report, report_days: s.report_days }]));
  const daily = { source: d.meta?.source || "bundled", last_ingest: d.meta?.last_ingest || null,
    recent: (d.meta?.log || []).slice(0, 12).map((e) => ({ at: e.at, file: e.file, status: e.status,
      result: e.seasons ? Object.entries(e.seasons).map(([k, v]) => `${k} ${v}`).join("; ") : e.added != null ? `${e.added} new cancellation(s)` : e.reason || e.note || "" })) };
  return Response.json({ ok: true, settings, seasons, daily }, { headers: { "cache-control": "no-store" } });
};

export const config = { path: "/api/status" };
