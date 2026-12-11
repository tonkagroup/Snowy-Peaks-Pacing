// GET /api/data: the season data for the dashboard (same passcode as the question box).
// Until the daily update (Phase 6) stores live data, this serves the files bundled with the deploy.
import { loadData } from "./lib/pacing.mjs";
import { BUNDLED_DIR, passcodeError } from "./lib/bundled.mjs";

let cache = null;
export default async (req) => {
  const denied = passcodeError(req);
  if (denied) return denied;
  cache ||= JSON.stringify({ ...loadData(BUNDLED_DIR), meta: { source: "bundled", recent: [] } });
  return new Response(cache, { headers: { "content-type": "application/json", "cache-control": "private, no-cache" } });
};

export const config = { path: "/api/data" };
