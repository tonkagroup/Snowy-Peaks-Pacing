// node tests/check_projection.mjs -> checks the season projection (site/js/projection.mjs) and the question box's
// season_projection tool against the data: backtest limits, totals that add up, and settings that move it the right way.
import { Pacing } from "../netlify/functions/lib/pacing.mjs";
import { Projector } from "../site/js/projection.mjs";
process.env.ANTHROPIC_API_KEY ||= "unused"; process.env.PACING_LOCAL_STORE ||= "/nonexistent";
const { runTool } = await import("../netlify/functions/ask.mjs");

const p = new Pacing(new URL("../data", import.meta.url).pathname);
const P = new Projector(p);
let bad = 0, ok = 0;
const check = (cond, msg) => { if (cond) ok++; else { bad++; console.log("FAIL", msg); } };
const pct = (a, b) => (100 * (a - b)) / b;

// 1. Backtest: project as if the finish were unknown, compare with the finished months.
const cases = [
  // Summer 2026 from Summer 2025: within 5% from mid-March (bookings opened in January 2026, November 2024 for 2025)
  { season: "summer-2026", months: [], limit: 5, dates: ["2026-03-15", "2026-04-15", "2026-05-15", "2026-06-15", "2026-07-15", "2026-08-15"] },
  // Winter 2026-27 Oct-Nov stays (the finished months) from Winter 2025-26
  { season: "winter-2026-27", months: ["10", "11"], limit: 11, dates: ["2026-02-15", "2026-05-15", "2026-08-15", "2026-09-15", "2026-10-01", "2026-10-15"] },
];
for (const c of cases) {
  const act = P.actual(c.season, c.months);
  const errs = c.dates.map((d) => {
    const r = P.project({ season: c.season, as_of: d, months: c.months });
    if (r.error) { check(false, `${c.season} ${d}: ${r.error}`); return null; }
    const e = pct(r.totals.base.nights, act.nights);
    check(Math.abs(e) <= c.limit, `${c.season} ${c.months.join(",") || "all"} from ${d}: ${e.toFixed(1)}% (limit ${c.limit}%)`);
    return `${d} ${e >= 0 ? "+" : ""}${e.toFixed(1)}%`;
  });
  console.log(`${c.season} ${c.months.join(",") || "all months"} (actual ${act.nights}):`, errs.join(", "));
}

// 2. A finished season projected after its close equals how it finished.
for (const s of ["summer-2026"]) {
  const r = P.project({ season: s }), act = P.actual(s);
  check(Math.abs(pct(r.totals.base.nights, act.nights)) < 0.5, `${s} after close: ${r.totals.base.nights} vs ${act.nights}`);
  check(Math.abs(r.totals.otb - act.nights) === 0, `${s} on the books = actual`);
}

// 3. Totals add up; scenarios ordered; capped at site-nights; months and groups split the whole.
const base = P.project({ season: "winter-2026-27", as_of: "2026-09-01" });
const sum = (cells, k) => cells.reduce((a, c) => a + c.base[k], 0);
check(Math.abs(sum(base.cells, "nights") - base.totals.base.nights) < 1e-6, "cells add up to the total");
check(base.totals.conservative.nights <= base.totals.base.nights && base.totals.base.nights <= base.totals.optimistic.nights, "scenarios in order");
check(base.cells.every((c) => c.optimistic.nights <= Math.max(c.cap, c.otb) + 1e-6), "capped at site-nights");
let parts = 0; for (const g of P.groups) parts += P.project({ season: "winter-2026-27", as_of: "2026-09-01", groups: [g] }).totals.base.nights;
check(Math.abs(parts - base.totals.base.nights) < 1e-6, "site groups add up to all sites");
parts = 0; for (const mo of P.months("winter-2026-27")) parts += P.project({ season: "winter-2026-27", as_of: "2026-09-01", months: [mo.m] }).totals.base.nights;
check(Math.abs(parts - base.totals.base.nights) < 1e-6, "months add up to the season");
check(P.months("winter-2026-27").map((m) => m.ym).join() === "2026-10,2026-11,2026-12,2027-01,2027-02,2027-03,2027-04", "winter months cross the new year");

// 4. Settings move it the right way; the reference is a finished season of the same kind.
const s26 = { season: "summer-2026", as_of: "2026-03-15" };
const b = P.project(s26).totals.base, more = P.project({ ...s26, cancel_multiplier: 1.5 }).totals.base, dear = P.project({ ...s26, rate_change: 0.1 }).totals.base;
check(more.nights < b.nights && more.cancelledNights > b.cancelledNights, "more cancellations -> fewer nights");
check(dear.nights === b.nights && dear.revenue > b.revenue, "higher rates -> same nights, more revenue");
check(P.project(s26).refs.join() === "summer-2025", "Summer 2026 is projected from Summer 2025");
check(P.availableRefs("winter-2026-27", "2026-12-11").join() === "winter-2025-26", "Winter 2026-27 from Winter 2025-26");
check(!!P.project({ season: "summer-2025" }).error && !!P.project({ season: "winter-2025-26" }).error, "no projection without an earlier season");
check(!!P.project({ season: "winter-2026-27", as_of: "2025-12-01" }).error, "no projection before the season's first report");

// 5. The question box's tool gives the same figures as the page.
const t = runTool(p, "season_projection", { season: "summer-2026", as_of: "2026-03-15", reference_seasons: [], months: [], site_groups: [], cancellation_multiplier: 1, rate_change: 0 });
check(t.totals?.base.nights === Math.round(b.nights) && t.totals.base.revenue === Math.round(b.revenue), "question box tool = page");
check(Object.keys(t.by_month).join() === "05,06,07,08,09" && Object.keys(t.by_site_group).length === 3, "tool breaks down by month and site group");
check(t.reference_final.nights === 10452, "tool gives the reference season's final (Summer 2025: 10,452)");
check(t.caveats?.some((x) => x.includes("rebuilt")), "tool passes on the rebuilt-history caveat");
const e = runTool(p, "season_projection", { season: "summer-2025", as_of: null, reference_seasons: [], months: [], site_groups: [], cancellation_multiplier: 1, rate_change: 0 });
check(!!e.error, "tool explains when a season can't be projected");

console.log(`${ok} checks passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
