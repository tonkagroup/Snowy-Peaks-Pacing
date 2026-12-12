// node tests/check_mix.mjs -> checks the short-term / long-term split (stays under / from 28 nights; stay_mix.py):
// the two parts add up to the whole, short-term never exceeds the report's total, season totals equal the rent roll,
// and the dashboard engine, booking curve, cancellations, projection and question box agree with each other.
import { Pacing } from "../netlify/functions/lib/pacing.mjs";
import { Projector } from "../site/js/projection.mjs";
process.env.ANTHROPIC_API_KEY ||= "unused"; process.env.PACING_LOCAL_STORE ||= "/nonexistent";
const { runTool } = await import("../netlify/functions/ask.mjs");
const p = new Pacing(new URL("../data", import.meta.url).pathname);
let bad = 0, ok = 0;
const check = (c, msg) => { if (c) ok++; else { bad++; if (bad < 12) console.log("FAIL", msg); } };

// a fixed pseudo-random sequence, so the run is repeatable
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = (xs) => xs[Math.floor(rnd() * xs.length)];
const addDays = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const seasons = Object.keys(p.seasons).filter((s) => p.seasons[s].short);
check(seasons.length === 4, `every season has the split (${seasons.join(", ")})`);

// 1. short-term never above the report's total; never negative
for (const s of seasons) {
  const S = p.seasons[s]; let over = 0;
  for (const [t, by] of Object.entries(S.short)) for (const [stay, e] of Object.entries(by)) for (const [i, n] of e) {
    const tot = (S.series[t]?.[stay] || []).filter((x) => x[0] <= i).at(-1)?.[1] ?? 0;
    if (n < 0 || n > tot) over++;
  }
  check(over === 0, `${s}: short-term within the report's total (${over} over)`);
}

// 2. short + long = all, for random lookups; curve = lookup
for (let k = 0; k < 300; k++) {
  const s = pick(seasons), S = p.seasons[s], o = p.config[s];
  const a = addDays(o.open, Math.floor(rnd() * 200)), b = addDays(a, Math.floor(rnd() * 60));
  const as_of = pick([undefined, pick(S.as_of_dates)]);
  const g = pick([[], ["RV Site"], ["Lodging"], ["Tent"]]);
  const q = (business) => p.bookedNights({ season: s, stay_from: a, stay_to: b > o.close ? o.close : b, as_of, site_groups: g, business });
  const all = q("all"), sh = q("short"), lg = q("long");
  if (all.error) continue;
  const A = all.rows[0] || { nights: 0, revenue: 0 }, X = sh.rows[0] || { nights: 0, revenue: 0 }, Y = lg.rows[0] || { nights: 0, revenue: 0 };
  check(X.nights + Y.nights === A.nights, `${s} ${a}..${b} as of ${as_of}: nights ${X.nights}+${Y.nights} vs ${A.nights}`);
  check(Math.abs(X.revenue + Y.revenue - A.revenue) <= 2, `${s} ${a}..${b}: revenue ${X.revenue}+${Y.revenue} vs ${A.revenue}`);
  if (k % 10 === 0) {
    const c = p.curve({ season: s, stay_from: a, stay_to: b > o.close ? o.close : b, site_groups: g, business: "short" });
    const i = as_of ? S.as_of_dates.indexOf(as_of) : S.as_of_dates.length - 1;
    check(c[i]?.nights === X.nights && Math.abs(c[i].revenue - X.revenue) <= 2, `${s}: short-term curve = lookup on ${S.as_of_dates[i]}`);
  }
}

// 3. season totals: short-term nights equal the rent roll (Campsite Rent Roll, Dec 2026)
const RENT_ROLL_SHORT = { "summer-2025": 4273, "summer-2026": 4267, "winter-2025-26": 486 };
for (const [s, n] of Object.entries(RENT_ROLL_SHORT)) {
  const o = p.config[s], r = p.bookedNights({ season: s, stay_from: o.open, stay_to: o.close, business: "short" }).rows[0];
  check(r.nights === n, `${s}: short-term nights ${r.nights} = rent roll ${n}`);
}

// 4. cancellations split by stay length add up
for (const s of seasons) {
  const c = (business) => p.cancellations({ season: s, business }).rows[0] || { nights: 0, cancelled_sites: 0 };
  const a = c("all"), x = c("short"), y = c("long");
  check(x.nights + y.nights === a.nights && x.cancelled_sites + y.cancelled_sites === a.cancelled_sites, `${s}: cancellations short + long = all`);
}

// 5. projection by business: short-term within 5% of Summer 2026's finish from mid-December (backtest)
const PS = new Projector(p, { business: "short" }), PL = new Projector(p, { business: "long" }), PA = new Projector(p);
const act = PS.actual("summer-2026");
for (const d of ["2025-12-15", "2026-01-15", "2026-02-15", "2026-03-15", "2026-04-15", "2026-05-15", "2026-06-15", "2026-07-15", "2026-08-15"]) {
  const e = (100 * (PS.project({ season: "summer-2026", as_of: d }).totals.base.nights - act.nights)) / act.nights;
  check(Math.abs(e) <= 5, `Summer 2026 short-term projected from ${d}: ${e.toFixed(1)}% (limit 5%)`);
}
const after = (P) => P.project({ season: "summer-2026" }).totals;
check(Math.round(after(PS).otb + after(PL).otb) === after(PA).otb, "projection: short + long on the books = all");

// 6. question box tools pass business through
const bn = (business) => runTool(p, "booked_nights", { season: "summer-2026", stay_from: "2026-07-01", stay_to: "2026-07-31", as_of: "2026-04-15", site_types: [], site_groups: [], group_by: "none", business });
check(bn("short").rows[0].nights === p.bookedNights({ season: "summer-2026", stay_from: "2026-07-01", stay_to: "2026-07-31", as_of: "2026-04-15", business: "short" }).rows[0].nights, "question box booked_nights = engine (short)");
check(!!bn("long").business_note, "question box gets the business caveat");
const tp = runTool(p, "season_projection", { season: "summer-2026", as_of: "2026-02-15", reference_seasons: [], months: [], site_groups: [], cancellation_multiplier: 1, rate_change: 0, business: "short" });
check(tp.business === "short" && tp.totals.base.nights === Math.round(PS.project({ season: "summer-2026", as_of: "2026-02-15" }).totals.base.nights), "question box projection = page (short)");

console.log(`short/long split: ${ok} checks passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
