// Where the live data lives: Netlify Blobs (built into Netlify, no extra account).
// The daily update writes here; the dashboard, question box and check page read from here.
// Until the first daily update runs, the data files bundled with the deploy are used.
import fs from "node:fs";
import path from "node:path";
import { getStore } from "@netlify/blobs";
import { loadData } from "./pacing.mjs";
import { BUNDLED_DIR } from "./bundled.mjs";

const KEY = "pacing-data";
let cache = null; // { data, at }

const readJson = (f) => JSON.parse(fs.readFileSync(path.join(BUNDLED_DIR, "..", f), "utf8"));
// seasons.json, site_types.json and park.json always come from the deploy (the repo is their one source).
export const parkFiles = () => ({ seasons: readJson("seasons.json"), siteTypes: readJson("site_types.json"), park: readJson("park.json") });

// PACING_LOCAL_STORE=<file> swaps Netlify Blobs for a local JSON file (tests and local runs only).
const store = () => {
  const f = process.env.PACING_LOCAL_STORE;
  if (f) return {
    get: async () => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null),
    setJSON: async (_k, v) => fs.writeFileSync(f, JSON.stringify(v)),
  };
  return getStore({ name: "pacing", consistency: "strong" });
};

export async function readData({ fresh = false } = {}) {
  if (!fresh && cache && Date.now() - cache.at < 60_000) return cache.data;
  let stored = null;
  try { stored = await store().get(KEY, { type: "json" }); } catch (e) { console.error("blob read failed", e); }
  const bundled = loadData(BUNDLED_DIR);
  const data = stored || { seasons: bundled.seasons, cancels: bundled.cancels, meta: { source: "bundled", log: [] } };
  if (stored) useCorrectedSeasons(data, bundled.seasons);
  data.config = bundled.config;
  data.siteTypes = bundled.siteTypes;
  data.shortSeed = bundled.shortSeed;
  cache = { data, at: Date.now() };
  return data;
}

// A season corrected in the repo (higher "revision" in seasons.json) replaces the stored copy; report days the
// stored copy has after the repo's last day (added by the daily update) are carried over on top.
function useCorrectedSeasons(data, bundled) {
  for (const [id, b] of Object.entries(bundled)) {
    const stored = data.seasons[id];
    if (stored && (b.revision || 1) <= (stored.revision || 1)) continue;
    data.seasons[id] = stored ? mergeNewerDays(b, stored) : b;
  }
}

export function mergeNewerDays(base, stored) {
  const out = structuredClone(base);
  const last = out.as_of_dates.at(-1);
  const valueAt = (entries, i) => { let v = null; for (const e of entries) { if (e[0] <= i) v = e; else break; } return v; };
  stored.as_of_dates.forEach((d, si) => {
    if (d <= last) return;
    const idx = out.as_of_dates.push(d) - 1;
    for (const [t, byStay] of Object.entries(stored.series)) for (const [stay, entries] of Object.entries(byStay)) {
      const v = valueAt(entries, si); if (!v) continue;
      const series = ((out.series[t] ||= {})[stay] ||= []);
      const prev = series.at(-1);
      if (!prev || prev[1] !== v[1] || prev[2] !== v[2]) series.push([idx, v[1], v[2]]);
    }
    if (out.short && stored.short) for (const [t, byStay] of Object.entries(stored.short)) for (const [stay, entries] of Object.entries(byStay)) {
      const v = valueAt(entries, si);
      const sr = ((out.short[t] ||= {})[stay] ||= []);
      if ((sr.at(-1)?.[1] ?? 0) !== (v?.[1] ?? 0)) sr.push([idx, v?.[1] ?? 0]);
      if (!sr.length) delete out.short[t][stay];
    }
  });
  if (stored.as_of_dates.at(-1) > last) out.sites = stored.sites; // site counts from the newest report
  return out;
}

export async function writeData(data) {
  const { config, siteTypes, shortSeed, ...rest } = data;
  await store().setJSON(KEY, rest);
  cache = { data, at: Date.now() };
}
