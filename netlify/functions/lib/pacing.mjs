// Server-side loader for the shared engine (site/js/pacing-core.mjs).
import fs from "node:fs";
import path from "node:path";
import { PacingCore } from "../../../site/js/pacing-core.mjs";

export function loadData(dataDir) {
  const seasons = {};
  for (const f of fs.readdirSync(dataDir)) {
    const m = f.match(/^season_(.+)\.json$/);
    if (m) seasons[m[1]] = JSON.parse(fs.readFileSync(path.join(dataDir, f), "utf8"));
  }
  return {
    seasons,
    config: JSON.parse(fs.readFileSync(path.join(dataDir, "..", "seasons.json"), "utf8")),
    cancels: JSON.parse(fs.readFileSync(path.join(dataDir, "cancels.json"), "utf8")),
    siteTypes: JSON.parse(fs.readFileSync(path.join(dataDir, "..", "site_types.json"), "utf8")),
    // short stays on the books when the data was built: where the daily update's short-term count starts
    shortSeed: fs.existsSync(path.join(dataDir, "short_stays.json")) ? JSON.parse(fs.readFileSync(path.join(dataDir, "short_stays.json"), "utf8")) : null,
  };
}

export class Pacing extends PacingCore {
  constructor(dataDir) {
    const d = loadData(dataDir);
    super(d.seasons, d.config, d.cancels, d.siteTypes);
  }
}
