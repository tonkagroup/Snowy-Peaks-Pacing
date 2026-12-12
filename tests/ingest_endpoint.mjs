// Exercises /api/ingest, /api/data and /api/status end to end with made-up Campspot files (no real guest data),
// a local file standing in for Netlify Blobs. Run: node tests/ingest_endpoint.mjs
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ingest-"));
process.env.PACING_LOCAL_STORE = path.join(tmp, "store.json");
const ingest = (await import("../netlify/functions/ingest.mjs")).default;
const data = (await import("../netlify/functions/data.mjs")).default;
const status = (await import("../netlify/functions/status.mjs")).default;
const { PacingCore } = await import("../site/js/pacing-core.mjs");

let failed = 0;
const check = (name, ok, detail = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : " " + detail}`); if (!ok) failed++; };
const post = (name, body, token = "tok") => ingest(new Request("http://x/api/ingest", { method: "POST", body,
  headers: { "x-ingest-token": token, "x-filename": name } }));

// A made-up occupancy report: every bundled Winter 2026-27 stay date and site type, with the newest values
// plus a few extra nights on Jan 10, 2027 for Pull-Through (50AMP).
const before = JSON.parse(fs.readFileSync(new URL("../data/season_winter-2026-27.json", import.meta.url)));
const types = JSON.parse(fs.readFileSync(new URL("../site_types.json", import.meta.url))).types;
const rawName = Object.fromEntries(types.map((t) => [t.name, t.campspot[0]]));
const lines = ["Park Name,Site Type Name,Date,Occupied Sites,Site Revenue,Active Sites"];
for (const [t, byStay] of Object.entries(before.series)) for (const [stay, e] of Object.entries(byStay)) {
  const [, n, rev] = e.at(-1);
  const extra = t === "Pull-Through (50AMP)" && stay === "2027-01-10" ? 3 : 0;
  lines.push(`Snowy Peaks RV Park - Buena Vista CO,${rawName[t]},${stay},${n + extra},${((rev || 0) / 100 + extra * 60).toFixed(2)},${before.sites[t]?.[stay] ?? 0}`);
}
const report = lines.join("\n");
const valueOn = (s, t, stay) => s.series[t][stay].at(-1).slice(1);

delete process.env.INGEST_TOKEN;
check("no token set: 503", (await post("x.csv", "a")).status === 503);
process.env.INGEST_TOKEN = "tok";
check("wrong token: 401", (await post("x.csv", "a", "nope")).status === 401);
check("GET refused", (await ingest(new Request("http://x/api/ingest"))).status === 405);

// A new season's first report, dated the same day as the newest report already loaded (what happened on the
// owner's first run): it must be added, while a report for a season that already has that day is not.
const summer = "Park Name,Site Type Name,Date,Occupied Sites,Site Revenue,Active Sites\n" +
  ["2027-07-01", "2027-07-02", "2027-07-03"].map((d) => `Snowy Peaks RV Park - Buena Vista CO,${rawName["Pull-Through (50AMP)"]},${d},4,240.00,40`).join("\n");
let r = await (await post("Daily_Revenue_and_Occupancy_by_Site_Type_summer_2027_2026-12-11T1502.xlsx".replace(".xlsx", ".csv"), summer)).json();
check("new season's first report added (same day as the newest report)", r.status === "ok" && /added 2026-12-11/.test(r.seasons?.["summer-2027"]), JSON.stringify(r));
r = await (await post("Snowy_Peaks_Winter_26_thru_winter_2027_2026-12-11T0622.csv", report)).json();
check("report for a day a season already has: skipped", r.status === "skipped" && /already has the 2026-12-11/.test(r.seasons?.["winter-2026-27"]), JSON.stringify(r));

r = await (await post("Snowy_Peaks_Winter_26_thru_winter_2027_2026-12-13T0621.csv", report)).json();
check("new report added", r.status === "ok" && /added 2026-12-13/.test(r.seasons?.["winter-2026-27"]), JSON.stringify(r));
const stored = JSON.parse(fs.readFileSync(process.env.PACING_LOCAL_STORE));
const w = stored.seasons["winter-2026-27"];
check("new day is the latest report", w.as_of_dates.at(-1) === "2026-12-13");
const [n0, r0] = valueOn(before, "Pull-Through (50AMP)", "2027-01-10"), [n1, r1] = valueOn(w, "Pull-Through (50AMP)", "2027-01-10");
check("changed value recorded (+3 nights, +$180)", n1 === n0 + 3 && r1 === (r0 || 0) + 18000, `${n0}/${r0} -> ${n1}/${r1}`);
check("only the changed values got new entries", r.seasons["winter-2026-27"].includes("(1 values changed)"), r.seasons["winter-2026-27"]);

r = await (await post("Snowy_Peaks_Winter_26_thru_winter_2027_2026-12-13T0621.csv", report)).json();
check("same file again: skipped", r.status === "skipped", JSON.stringify(r));

// The next morning Campspot re-sends the same file, though the origination report shows a booking the day before.
const orig = "Park Name,Guest Name,Reservation Status,Confirmation,Origination/Claimed (Park TZ) Date,Arrival Date,Departure Date,Site/Add-on Type,Site/Add-on Name\n" +
  "Snowy Peaks RV Park - Buena Vista CO,Zelda Testperson,CONFIRMED,CONF-XYZ-77,2026-12-13,2027-01-05,2027-01-08,Back-In (50AMP),12\n";
r = await (await post("Snowy_Peaks_Reservation_Item_Originations_by_Date__Source_2_2026-12-14T0611.csv", orig)).json();
check("origination report noted", r.status === "ok", JSON.stringify(r));
const storedText = fs.readFileSync(process.env.PACING_LOCAL_STORE, "utf8");
check("guest name and confirmation number not stored", !storedText.includes("Zelda") && !storedText.includes("CONF-XYZ-77"));
r = await (await post("Snowy_Peaks_Winter_26_thru_winter_2027_2026-12-14T0621.csv", report)).json();
check("stale copy rejected (owner gets an email)", r.status === "rejected" && r.stale, JSON.stringify(r));
// A quiet day: identical report, nothing booked the day before.
r = await (await post("Snowy_Peaks_Winter_26_thru_winter_2027_2026-12-16T0621.csv", report)).json();
check("quiet day accepted as a report", r.status === "ok" && /added 2026-12-16/.test(r.seasons?.["winter-2026-27"]), JSON.stringify(r));

r = await (await post("Grizzly_2027_reservations_2026-12-16T0612.csv", report.replace(/Snowy Peaks RV Park - Buena Vista CO/g, "Grizzly RV Park"))).json();
check("another park's report ignored", r.status === "skipped" && /another park/.test(r.reason), JSON.stringify(r));
const unknownType = report.split("\n").slice(0, 2).join("\n").replace(rawName[Object.keys(before.series)[0]], "Brand New Yurt");
r = await (await post("Snowy_Peaks_Winter_26_thru_winter_2027_2026-12-17T0621.csv", unknownType)).json();
check("unrecognised site type flagged", (r.unknown_site_types || []).includes("Brand New Yurt"), JSON.stringify(r));

process.env.ASK_PASSCODE = "pw";
const d = await (await data(new Request("http://x/api/data", { headers: { "x-ask-passcode": "pw" } }))).json();
check("dashboard data serves the update", d.meta.source === "daily update" && d.seasons["winter-2026-27"].as_of_dates.includes("2026-12-16") && d.meta.recent.length >= 5);
const p = new PacingCore(d.seasons, d.config, d.cancels, d.siteTypes);
check("engine reads the updated data", p.info().seasons["winter-2026-27"].latest_report >= "2026-12-16");
check("dashboard data needs the passcode", (await data(new Request("http://x/api/data"))).status === 401);
const s = await (await status(new Request("http://x/api/status", { headers: { "x-ask-passcode": "pw" } }))).json();
check("check page shows the daily log", s.daily?.source === "daily update" && s.daily.recent.some((e) => e.status === "rejected"));

fs.rmSync(tmp, { recursive: true });
console.log(failed ? `daily update endpoint: ${failed} FAILED` : "daily update endpoint: all checks passed");
process.exit(failed ? 1 : 0);
