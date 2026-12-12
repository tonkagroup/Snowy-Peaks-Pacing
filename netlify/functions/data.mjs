// GET /api/data: the live season data for the dashboard (same passcode as the question box).
// Serves what the daily update stored; before its first run, the files bundled with the deploy.
import { readData } from "./lib/store.mjs";
import { passcodeError } from "./lib/bundled.mjs";

export default async (req) => {
  const denied = passcodeError(req);
  if (denied) return denied;
  const d = await readData();
  const meta = { source: d.meta?.source || "bundled", last_ingest: d.meta?.last_ingest, recent: (d.meta?.log || []).slice(0, 20) };
  return new Response(JSON.stringify({ seasons: d.seasons, config: d.config, cancels: d.cancels, siteTypes: d.siteTypes, meta }), {
    headers: { "content-type": "application/json", "cache-control": "private, no-cache" },
  });
};

export const config = { path: "/api/data" };
