// node tests/check_engine.mjs tests/cases.json -> compares the JS engine with answers taken straight from SQLite.
// Also checks that the booking curve, the month/site-type/site-group breakdowns and the plain total agree.
import fs from "node:fs";
import { Pacing } from "../netlify/functions/lib/pacing.mjs";
const p = new Pacing(new URL("../data", import.meta.url).pathname);
const { bookings, cancellations } = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
let bad = 0;
const fail = (...a) => { bad++; if (bad < 8) console.log("MISMATCH", ...a); };
const sum = (rows, k) => rows.reduce((t, r) => t + (r[k] || 0), 0);

for (const c of bookings) {
  const res = p.bookedNights({ ...c });
  const r = res.rows?.[0] || { nights: 0, revenue: 0 };
  if (res.error ? c.nights !== 0 : (r.nights !== c.nights || Math.abs((r.revenue ?? 0) - c.revenue) > 1)) fail("lookup", c, res.error || r);
  if (res.error) continue;
  for (const g of ["month", "site_type", "site_group", "stay_date"]) {
    const rows = p.bookedNights({ ...c, group_by: g }).rows;
    if (sum(rows, "nights") !== r.nights || Math.abs(sum(rows, "revenue") - r.revenue) > rows.length) fail(`group_by ${g}`, c);
  }
}
// the booking curve must equal the lookup on every report day (sampled)
for (const season of Object.keys(p.seasons)) {
  const s = p.seasons[season], o = p.config[season];
  const curve = p.curve({ season, stay_from: o.open, stay_to: o.close });
  for (let i = 0; i < curve.length; i += Math.max(1, Math.floor(curve.length / 40))) {
    const r = p.bookedNights({ season, stay_from: o.open, stay_to: o.close, as_of: curve[i].as_of }).rows[0];
    if (r.nights !== curve[i].nights || Math.abs(r.revenue - curve[i].revenue) > 1) fail("curve", season, curve[i], r);
  }
}
for (const c of cancellations) {
  const r = p.cancellations({ season: c.season, as_of: c.as_of }).rows[0] || { cancelled_sites: 0, nights: 0, fees_kept: 0 };
  if (r.cancelled_sites !== c.cancelled_sites || r.nights !== c.nights || Math.abs(r.fees_kept - c.fees_kept) > 1) fail("cancellations", c, r);
}
// capacity: winter-only site types count in winter seasons, never in summer (owner rule, site_types.json "seasons")
for (const season of Object.keys(p.seasons)) {
  const s = p.seasons[season], o = p.config[season], kind = season.split("-")[0];
  let want = 0;
  for (const [t, byStay] of Object.entries(s.sites))
    if (!p.siteTypes.openIn[t] || p.siteTypes.openIn[t].includes(kind))
      for (const [d, n] of Object.entries(byStay)) if (s.series[t]?.[d] && d >= o.open && d <= o.close) want += n;
  const got = p.bookedNights({ season, stay_from: o.open, stay_to: o.close }).rows[0]?.site_nights_available ?? 0;
  if (got !== want) fail("capacity", season, got, want);
}
if (!Object.keys(p.siteTypes.openIn).length) fail("no winter-only site types loaded");
console.log(`${bookings.length} lookups (each also by month, stay date, site type and site group), booking curves, ` +
            `${cancellations.length} cancellation counts: ${bad} mismatches`);
process.exit(bad ? 1 : 0);
