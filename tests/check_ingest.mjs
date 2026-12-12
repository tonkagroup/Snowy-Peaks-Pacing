// node tests/check_ingest.mjs <data cut at the cutoff> <full data> <raw exports folder> <cutoff YYYY-MM-DD>
// Sends every scheduled export dated after the cutoff, oldest first, through the daily-update code onto the
// cut-off data (as the Apps Script does each morning), then checks the result equals a full rebuild:
// every report day, every value on every day after the cutoff, site counts, gaps and cancellations.
// Seasons settled before the cutoff must be left untouched. Days the full rebuild estimates (Campspot re-sent a stale copy) are skipped by the daily update instead,
// so they are left out of the comparison.
import fs from "node:fs"; import path from "node:path";
import { ingestFile } from "../netlify/functions/lib/ingest-core.mjs";

const [baseDir, fullDir, rawDir, cutoff] = process.argv.slice(2);
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const json = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const cfg = { seasons: json(path.join(root, "seasons.json")), siteTypes: json(path.join(root, "site_types.json")), park: json(path.join(root, "park.json")) };
const load = (dir) => {
  const seasons = {};
  for (const f of fs.readdirSync(dir)) { const m = f.match(/^season_(.+)\.json$/); if (m) seasons[m[1]] = json(path.join(dir, f)); }
  const seed = path.join(dir, "short_stays.json");
  return { seasons, cancels: json(path.join(dir, "cancels.json")), meta: {}, shortSeed: fs.existsSync(seed) ? json(seed) : null };
};
const data = load(baseDir), full = load(fullDir), base = load(baseDir);

const STAMP = /(\d{4}-\d{2}-\d{2})T\d{4}/;
const files = fs.readdirSync(rawDir).filter((f) => /\.(csv|xlsx)$/i.test(f) && (f.match(STAMP)?.[1] || "") > cutoff)
  .sort((a, b) => a.match(STAMP)[0].localeCompare(b.match(STAMP)[0]) || a.localeCompare(b));
const tally = {};
for (const f of files) {
  const r = await ingestFile(data, f, fs.readFileSync(path.join(rawDir, f)), cfg);
  tally[r.status] = (tally[r.status] || 0) + 1;
  if (r.status !== "ok" || process.env.VERBOSE) console.log(f.slice(0, 64).padEnd(64), JSON.stringify(r).slice(0, 150));
}
console.log(`${files.length} files sent:`, JSON.stringify(tally));

let bad = 0;
const fail = (msg) => { bad++; if (bad <= (+process.env.SHOW || 25)) console.log("  DIFF", msg); };
const addDays = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const valueAt = (entries, i) => { let v = null; for (const e of entries || []) { if (e[0] <= i) v = e; else break; } return v ? `${v[1]}/${v[2]}` : "-"; };

for (const id of Object.keys(full.seasons)) {
  const A = data.seasons[id], B = full.seasons[id];
  if (!A) { fail(`${id}: missing after replay`); continue; }
  // Seasons settled before the cutoff: reports no longer change them (build_db.after_close), and their final
  // numbers come from one-off exports, which the daily update never receives. Check they were left untouched.
  if (addDays(cfg.seasons[id].close, 7) < cutoff) {
    const same = JSON.stringify(A) === JSON.stringify(base.seasons[id]);
    console.log(`${id}: settled before the cutoff; ${same ? "untouched by the daily update" : "CHANGED"}`);
    if (!same) fail(`${id}: settled season changed by the daily update`);
    continue;
  }
  const skip = new Set(B.estimated?.days || []);
  // Days after the season settled exist only in the full rebuild, from the one-off final export (and history
  // rebuilt for it). The daily update never receives one-off exports; the season's site counts then also come
  // from that export, so they are not compared either.
  const settled = addDays(cfg.seasons[id].close, 7);
  const finalDays = B.as_of_dates.filter((d) => d > settled && !A.as_of_dates.includes(d));
  if (finalDays.length) console.log(`${id}: ${finalDays.length} day(s) after it settled come from the one-off final export only (${finalDays[0]} .. ${finalDays.at(-1)})`);
  finalDays.forEach((d) => skip.add(d));
  // A season whose first daily report came after the cutoff: the daily update starts it at that report, while the
  // full rebuild also rebuilds the days before it from booking records (the estimate marked in "estimated").
  const firstReal = B.estimated?.nights_before;
  if (!base.seasons[id] && firstReal) {
    const rebuilt = B.as_of_dates.filter((d) => d < firstReal && !A.as_of_dates.includes(d));
    console.log(`${id}: new season; ${rebuilt.length} day(s) before its first report (${firstReal}) are rebuilt from booking records by the full rebuild only`);
    rebuilt.forEach((d) => skip.add(d));
  }
  const datesB = B.as_of_dates.filter((d) => !skip.has(d));
  if (JSON.stringify(A.as_of_dates) !== JSON.stringify(datesB)) {
    const onlyA = A.as_of_dates.filter((d) => !datesB.includes(d)), onlyB = datesB.filter((d) => !A.as_of_dates.includes(d));
    fail(`${id}: report days differ; only daily update: ${onlyA.slice(0, 20).join(",") || "-"}; only rebuild: ${onlyB.slice(0, 20).join(",") || "-"}`);
  }
  const later = A.as_of_dates.map((d, i) => [d, i]).filter(([d]) => d > cutoff);
  // Nights no daily report ever covered: the full rebuild fills them from booking records and the one-off final
  // export, which the daily update never receives. Listed by name so a night dropped by mistake would show up.
  const covered = new Set(Object.values(A.series).flatMap((b) => Object.keys(b)));
  const uncovered = [...new Set(Object.values(B.series).flatMap((b) => Object.keys(b)))].filter((x) => !covered.has(x)).sort();
  if (uncovered.length) console.log(`${id}: night(s) no daily report covered, filled only by the full rebuild: ${uncovered.join(", ")}`);
  let n = 0;
  for (const t of new Set([...Object.keys(A.series), ...Object.keys(B.series)])) {
    for (const stay of new Set([...Object.keys(A.series[t] || {}), ...Object.keys(B.series[t] || {})])) {
      if (uncovered.includes(stay)) continue;
      for (const [d, i] of later) {
        const a = valueAt(A.series[t]?.[stay], i), b = valueAt(B.series[t]?.[stay], B.as_of_dates.indexOf(d));
        n++;
        if (a !== b) fail(`${id} ${t} ${stay} on ${d}: daily update ${a}, rebuild ${b}`);
      }
      const ca = A.sites[t]?.[stay], cb = B.sites[t]?.[stay];
      if (ca !== cb && later.length && !finalDays.length) fail(`${id} ${t} ${stay}: sites ${ca} vs ${cb}`);
    }
  }
  // Short-term nights (stays under 28 nights): the full rebuild takes each booking's final version from the
  // booking records; the daily update only sees bookings as they were made and cancellations as they arrive, so
  // small differences are expected: Campspot's daily booking email lists only the previous day's new bookings, so a
  // stay changed later (moved to another site, new dates, shortened under 28 nights) is seen only at the next full
  // rebuild. Measured: about 2% in summer, about 5% (~20 nights) in winter. Compared as season totals per report
  // day: a day may be off by 10% or 20 nights, whichever is larger, and all days together by 6%. Edits pile up
  // over time, so the first report day after the cutoff must match within 1% or 5 nights: a bad seed (the cut-off
  // bug this check found was ~185 nights low) shows there at once.
  if (B.short) {
    if (!A.short) fail(`${id}: no short-term series after replay`);
    else {
      const tot = (S, i) => Object.values(S).reduce((x, by) => x + Object.values(by).reduce((y, e) => { let v = 0; for (const z of e) { if (z[0] <= i) v = z[1]; else break; } return y + v; }, 0), 0);
      let worst = 0, worstDay = null, sumA = 0, sumB = 0;
      for (const [d, i] of later) {
        const a = tot(A.short, i), b = tot(B.short, B.as_of_dates.indexOf(d));
        if (d === later[0][0]) {
          console.log(`${id}: short-term nights on the first day after the cutoff (${d}): ${a} vs ${b}`);
          if (Math.abs(a - b) > Math.max(5, 0.01 * b)) fail(`${id}: short-term nights on the first day after the cutoff differ (${d}: ${a} vs ${b})`);
        }
        sumA += a; sumB += b;
        const diff = Math.abs(a - b) <= 20 ? 0 : Math.abs(a - b) / b;
        if (diff > worst) { worst = diff; worstDay = `${d}: ${a} vs ${b}`; }
      }
      console.log(`${id}: short-term nights, daily update vs rebuild: worst day beyond 20 nights ${(100 * worst).toFixed(1)}% (${worstDay || "-"}), all days ${sumA} vs ${sumB}`);
      if (worst > 0.10) fail(`${id}: short-term nights differ by more than 10% and 20 nights (${worstDay})`);
      if (Math.abs(sumA - sumB) > 0.06 * sumB) fail(`${id}: short-term nights over all days differ by more than 6% (${sumA} vs ${sumB})`);
    }
  }
  if (JSON.stringify(A.gaps || []) !== JSON.stringify(B.gaps || [])) fail(`${id}: gaps ${JSON.stringify(A.gaps)} vs ${JSON.stringify(B.gaps)}`);
  console.log(`${id}: ${later.length} new report days, ${n} values compared`);
}
const byKey = (c) => new Map(c.rows.map((r) => [r[c.columns.indexOf("key")], JSON.stringify(r)]));
const KA = byKey(data.cancels), KB = byKey(full.cancels);
const cdiff = [...KB.keys()].filter((k) => KA.get(k) !== KB.get(k)).length + [...KA.keys()].filter((k) => !KB.has(k)).length;
console.log(`cancellations: ${KA.size} vs ${KB.size} rows, ${cdiff} differences`); if (cdiff) bad++;
console.log(bad ? `FAILED: ${bad} differences` : "daily update equals the full rebuild");
process.exit(bad ? 1 : 0);
