// Daily update: read one Campspot export and fold it into the compact season data.
// Mirrors build_db.py + cancels.py + compact.py and is tested against a full rebuild (tests/check_ingest.mjs).
// Guest names, addresses, emails, notes and staff names are dropped as each row is read.
//
// cfg = { seasons: seasons.json, siteTypes: site_types.json, park: park.json } (the same files Python reads).
import crypto from "node:crypto";
import ExcelJS from "exceljs";

export const shortHash = (s) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 16);
const md5 = (bytes) => crypto.createHash("md5").update(bytes).digest("hex");
const STAMP = /(\d{4}-\d{2}-\d{2})T(\d{4})/;
const SETTLED_DAYS = 7;   // a season's books are final this many days after it closes (build_db.after_close)

// ---------- park settings (park_config.py) ----------
const normType = (raw) => String(raw).replace(/\(PF\)/gi, "").replace(/\s+/g, " ").trim().toUpperCase();

export function parkConfig(cfg) {
  const byRaw = {};
  for (const t of cfg.siteTypes.types) for (const raw of t.campspot) byRaw[normType(raw)] = { name: t.name, group: t.group };
  const unknown = { name: "Other", group: "Unrecognised" };
  const lookup = (raw) => byRaw[normType(raw)] || unknown;
  const imported = (raw) => cfg.siteTypes.groups[lookup(raw).group]?.import !== false;
  const seasons = Object.entries(cfg.seasons).filter(([k]) => !k.startsWith("_"));
  const seasonOf = (stay) => seasons.find(([, s]) => s.open <= stay && stay <= s.close)?.[0] || null;
  // as build_db.cut_by_date counts them: display names looked up as if they were Campspot names
  const parkTypes = cfg.siteTypes.types.map((t) => t.name).filter((n) => imported(n)).length;
  const afterClose = (asOf, stay) => {
    const sid = seasonOf(stay); if (!sid) return false;
    return days(cfg.seasons[sid].close, asOf) > SETTLED_DAYS;
  };
  return { classify: (raw) => lookup(raw).name, imported, seasonOf, parkTypes, afterClose,
    match: cfg.park.park_match, rowLimit: cfg.park.row_limit, seasons: cfg.seasons };
}

// ---------- reading files ----------
function parseCsv(text) {
  const rows = []; let row = [], field = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((x) => x !== ""));
}

const cellText = (v) => {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString().replace("T", " ").slice(0, 19);
  if (typeof v === "object") return v.result != null ? cellText(v.result) : v.text != null ? String(v.text) : v.richText ? v.richText.map((r) => r.text).join("") : "";
  return String(v);
};

export async function readRows(name, bytes) {
  if (/\.xlsx$/i.test(name)) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes);
    const ws = wb.worksheets[0];
    const rows = [];
    ws.eachRow({ includeEmpty: false }, (r) => {
      const vals = r.values.slice(1); // exceljs rows are 1-based
      rows.push(Array.from({ length: Math.max(vals.length, ws.columnCount) }, (_, i) => cellText(vals[i])));
    });
    return rows.filter((r) => r.some((x) => x !== ""));
  }
  let text = Buffer.from(bytes).toString("utf8");
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  return parseCsv(text);
}

export function parseDate(s) {
  s = String(s).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})/);   // 5/9/2025, 05/09/2025 or 05-09-2025
  if (m) return `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  return null;
}
function parseTs(s) {
  s = String(s).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?/);
  if (m) return { date: `${m[1]}-${m[2]}-${m[3]}`, time: m[4] ? `${m[4].padStart(2, "0")}:${m[5]}` : "00:00" };
  m = s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (m) return { date: `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`, time: m[4] ? `${m[4].padStart(2, "0")}:${m[5]}` : "00:00" };
  return null;
}
const num = (s) => { const v = parseFloat(String(s).replace(/[$,]/g, "").trim()); return Number.isFinite(v) ? v : 0; };
const days = (a, b) => (Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 864e5;
const addDays = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);

function kindOf(rows) {
  const h = rows[0].map((x) => x.trim());
  if (h.includes("Stay Date")) return "wide";
  if (h.some((x) => x.startsWith("Origination"))) return "originations";
  if (h.some((x) => x.startsWith("Cancelation"))) return "cancellations";
  if (h.includes("Site Type Name") && h.includes("Occupied Sites")) return "tall";
  return "unknown";
}

// Park names in a report; a report naming another park is rejected (Grizzly's reports reach the same inbox).
function otherParks(rows, match) {
  const h = rows[0].map((x) => x.trim());
  const col = ["Park Name", "Park"].map((c) => h.indexOf(c)).find((i) => i >= 0);
  if (col == null) return [];
  return [...new Set(rows.slice(1).map((r) => (r[col] || "").trim()).filter((p) => p && p !== "None" && !p.includes(match)))];
}

// ---------- classify + parse ----------
// Returns {kind: "snapshot"|"cancels"|"bookings"|"skip", ...}
export async function parseExport(name, bytes, cfg) {
  const P = parkConfig(cfg);
  const rows = await readRows(name, bytes);
  if (!rows.length) return { kind: "skip", reason: "empty file" };
  const kind = kindOf(rows);
  if (kind === "unknown") return { kind: "skip", reason: "columns not recognised" };
  if (rows.length < 2) return { kind: "skip", reason: "no rows (nothing happened that day)" };
  const other = otherParks(rows, P.match);
  // not an error: the inbox also receives another park's reports
  if (other.length) return { kind: "skip", reason: `another park's report (${other.join(", ")}); ignored` };
  if (kind === "cancellations") return { kind: "cancels", rows: parseCancels(rows, P) };
  const m = name.match(STAMP);
  if (!m) return { kind: "skip", reason: "no report date in the file name" };
  if (kind === "originations") return { kind: "bookings", as_of: m[1], rows: parseBookings(rows, P) };
  if (kind === "wide") return { kind: "skip", rejected: true, reason: "nights-only layout (no revenue); Campspot no longer sends it" };
  return { kind: "snapshot", as_of: m[1], series: name.slice(0, m.index), hash: md5(bytes), ...parseSnapshot(rows, m[1], P) };
}

function parseSnapshot(rows, asOf, P) {
  const h = rows[0].map((x) => x.trim());
  const sitesCol = h.includes("Active Sites") ? "Active Sites" : "Available Sites";
  const ix = Object.fromEntries(["Site Type Name", "Date", "Occupied Sites", "Site Revenue", sitesCol].map((k) => [k, h.indexOf(k)]));
  if (Object.values(ix).some((i) => i < 0)) return { rejected: "columns not recognised" };
  const maxIx = Math.max(...Object.values(ix));
  let out = [];
  for (const r of rows.slice(1)) {
    if (r.length <= maxIx) continue;
    const stay = parseDate(r[ix.Date]); if (!stay) continue;
    out.push({ stay, raw: r[ix["Site Type Name"]].trim(), nights: Math.trunc(num(r[ix["Occupied Sites"]])),
      rev: num(r[ix["Site Revenue"]]), sites: Math.trunc(num(r[ix[sitesCol]])) });
  }
  out = out.filter((x) => !P.afterClose(asOf, x.stay));
  // Campspot stops scheduled exports at exactly row_limit rows. Cut by date (every site type up to the cut) the
  // complete stay dates are usable; cut by site type (only the first types in its sort order) the file is not.
  let cutNote = null;
  if (rows.length - 1 === P.rowLimit && out.length) {
    const nTypes = new Set(out.map((x) => P.classify(x.raw))).size;
    if (nTypes < 0.75 * P.parkTypes) return { rejected: `cut off at the ${P.rowLimit}-row export limit, keeping only some site types` };
    const last = out.reduce((m, x) => (x.stay > m ? x.stay : m), "");
    out = out.filter((x) => x.stay < last);
    cutNote = `cut off at the ${P.rowLimit}-row limit; kept stay dates before ${last}`;
  }
  return { rows: out, cut: cutNote };
}

const CANCEL_ALIASES = {
  "Cancelation (Park TZ) Time": "cancel_ts", "Cancelation Date": "cancel_ts",
  "Booking (Park TZ) Time": "booking_ts", "Booking Date": "booking_ts",
  "Arrival Date": "arrival", "Departure Date": "departure", "Confirmation": "confirmation",
  "Type Name": "site_type_raw", "Site/Add-on Name": "site",
  "Canceled By User": "canceled_by", "Canceled by User": "canceled_by",
  "Cancelation Fee": "fee", "Reservation Charges": "charges", "Park Name": "park",
};
export function normSite(s) {
  s = String(s).trim();
  if (s.endsWith(".0")) s = s.slice(0, -2);
  return /^\d+$/.test(s) ? s.replace(/^0+/, "") || s : s;
}
const round2 = (v) => Math.round(v * 100) / 100;

function parseCancels(rows, P) {
  const h = rows[0].map((x) => CANCEL_ALIASES[x.trim()] || null);
  const out = [];
  for (const r of rows.slice(1)) {
    const d = {}; h.forEach((k, i) => { if (k) d[k] = r[i] ?? ""; });
    if (!d.confirmation?.trim()) continue;
    if (d.park && !d.park.includes(P.match)) continue;
    const a = parseDate(d.arrival), dep = parseDate(d.departure), c = parseTs(d.cancel_ts), b = parseTs(d.booking_ts || "");
    if (!a || !dep || !c) continue; // incomplete Campspot record
    const conf = d.confirmation.trim(), site = normSite(d.site);
    const who = String(d.canceled_by || "").trim().toLowerCase();
    out.push({
      arrival: a, departure: dep, season: P.seasonOf(a), site_type: P.classify(d.site_type_raw || ""),
      nights: days(a, dep), cancel_date: c.date, cancel_ts: `${c.date} ${c.time}`, booking_date: b ? b.date : null,
      days_before_arrival: days(c.date, a), fee: round2(num(d.fee)), charges: round2(num(d.charges)),
      kind: who === "system placeholder" ? "placeholder" : who === "aggregator client" ? "aggregator" : "staff_or_guest",
      booking_error: b && days(b.date, c.date) <= 1 ? 1 : 0,
      reservation: shortHash(conf), key: shortHash(`${conf}|${site}|${a}|${dep}`),
    });
  }
  return out;
}

// Daily origination report: only what the stale-copy check needs (site type and nights, per booking day).
function parseBookings(rows, P) {
  const h = rows[0].map((x) => x.trim());
  const col = (...names) => names.map((n) => h.indexOf(n)).find((i) => i >= 0);
  const io = col("Origination/Claimed (Park TZ) Date", "Origination Date"), ia = col("Arrival Date", "Arrival"),
    id = col("Departure Date", "Departure"), it = col("Site/Add-on Type", "Type"), ip = col("Park Name", "Park"),
    ic = col("Confirmation"), is = col("Site/Add-on Name", "Site/Add-On Name"), ist = col("Reservation Status");
  if ([io, ia, id, it].some((i) => i == null)) return [];
  const out = [];
  for (const r of rows.slice(1)) {
    if (ip != null && r[ip] && !r[ip].includes(P.match)) continue;
    if (!P.imported(r[it])) continue;
    const o = parseDate(r[io]);
    let a = parseDate(r[ia]), d = parseDate(r[id]);
    if (!(o && a && d)) continue;
    // the daily email ("Arrival Date"/"Departure Date") shows both dates one day early (early_history.daily_email_dates)
    if (h[ia] === "Arrival Date") { a = addDays(a, 1); d = addDays(d, 1); }
    const row = [o, P.classify(r[it]), a, d];
    // for the short-term count: a one-way key (the same as the cancellations' key) and whether it is cancelled.
    // Not part of the stored list used by the stale-report check.
    if (ic != null && is != null && r[ic]) {
      row.key = shortHash(`${r[ic].trim()}|${normSite(r[is])}|${a}|${d}`);
      row.cancelled = ist != null && r[ist].trim() === "CANCELLED";
    }
    out.push(row);
  }
  return out;
}

// ---------- applying to the stored data ----------
// data = { seasons: {id: seasonJson}, cancels: {columns, rows}, meta: {...} }. Mutates data; returns a summary.
// data.meta.day holds the raw rows of the newest report day, so a second report the same morning is merged the
// way the full rebuild merges it (first file wins for each stay date and Campspot type).

const valueOf = (series, t, stay) => series[t]?.[stay]?.at(-1) || null;

export function applySnapshot(data, parsed, cfg) {
  if (parsed.rejected) return { status: "rejected", reason: parsed.rejected };
  const P = parkConfig(cfg);
  const meta = (data.meta ||= {});
  const asOf = parsed.as_of;
  // Each season is judged on its own: a report day is new for a season that has no report on or after it (a new
  // season such as Summer 2027 takes reports dated before other seasons' latest). A season whose latest report is
  // this same day accepts the file only if the daily update began that day itself (a second report the same morning).
  let day;
  if (meta.day?.as_of === asOf) day = meta.day;
  else if (asOf > (meta.day?.as_of || "")) day = meta.day = { as_of: asOf, series: [], seasons: [], raw: {}, zeroed: meta.day?.zeroed || {} };
  else day = { as_of: asOf, series: [], seasons: [], raw: {}, zeroed: {} };   // an older day for some season: not kept
  day.seasons ||= [];
  const accepts = (season) => {
    const last = data.seasons[season]?.as_of_dates.at(-1);
    return !last || last < asOf || (last === asOf && day.seasons.includes(season));
  };
  if (day.series.includes(parsed.series)) return { status: "skipped", reason: "this report was already loaded today" };

  // Identical to the previous file of this report while bookings happened the day before = Campspot re-sent
  // yesterday's report. A quiet day (nothing booked or cancelled) is a real report that happens to be unchanged.
  const lastHash = (meta.last_hash ||= {});
  const identical = lastHash[parsed.series] === parsed.hash && parsed.rows.length;
  lastHash[parsed.series] = parsed.hash;
  if (identical) {
    const moved = changedYesterday(data, asOf, parsed.rows);
    if (moved) {
      day.series.push(parsed.series);
      return { status: "rejected", stale: true, reason: `Campspot re-sent the previous report unchanged, but ${moved} nights were booked or cancelled the day before; day skipped` };
    }
  }
  day.series.push(parsed.series);

  const results = {}, unknown = new Set();
  const stays = new Set(parsed.rows.map((r) => r.stay));
  const present = new Set();
  const touched = {};       // season -> Set(stay)
  const older = {};         // season -> its latest report, for seasons that already have this day or a later one
  for (const r of parsed.rows) {
    const season = P.seasonOf(r.stay);
    if (!season || r.raw.toUpperCase().includes("DO NOT USE") || !P.imported(r.raw)) continue;
    if (!accepts(season)) { older[season] = data.seasons[season].as_of_dates.at(-1); continue; }
    const t = P.classify(r.raw); if (t === "Other") unknown.add(r.raw);
    const raw = (day.raw[season] ||= {});
    const k = `${r.stay}|${r.raw}`;
    if (!raw[k]) raw[k] = [t, r.nights, r.rev, r.sites];
    present.add(`${r.stay}|${t}`);
    (touched[season] ||= new Set()).add(r.stay);
  }
  // A report covers every site type for its stay dates, so a type it leaves out that still showed bookings had
  // nothing booked: record a zero instead of carrying the old value forward (build_db.insert).
  for (const [season, s] of Object.entries(data.seasons)) {
    if (!accepts(season)) continue;
    for (const [t, byStay] of Object.entries(s.series)) for (const stay of Object.keys(byStay)) {
      if (!stays.has(stay) || present.has(`${stay}|${t}`)) continue;
      const zk = `${season}|${stay}|${t}`;
      const cur = sumToday(day.raw[season], stay, t) || (day.zeroed[zk] ? null : valueOf(s.series, t, stay)?.slice(1));
      if (!cur || !(cur[0] || cur[1])) continue;
      const raw = (day.raw[season] ||= {});
      const k = `${stay}|absent:${t}`;
      if (!raw[k]) raw[k] = [t, 0, 0, 0];
      day.zeroed[zk] = 1;
      (touched[season] ||= new Set()).add(stay);
    }
  }
  for (const k of present) for (const season of Object.keys(touched)) delete day.zeroed[`${season}|${k}`];

  for (const [season, stayset] of Object.entries(touched)) {
    const s = (data.seasons[season] ||= newSeason(season, cfg, data));
    if (s.as_of_dates.at(-1) !== asOf) s.as_of_dates.push(asOf);
    const idx = s.as_of_dates.length - 1;
    let changed = 0;
    // aggregate today's raw rows for the stays this file touched into dashboard site types
    const agg = {};
    for (const [k, [t, n, rev, sites]] of Object.entries(day.raw[season])) {
      const stay = k.slice(0, 10); if (!stayset.has(stay)) continue;
      const a = (agg[`${t}|${stay}`] ||= { t, stay, n: 0, rev: 0, sites: 0 });
      a.n += n; a.rev += rev; a.sites += sites;
    }
    for (const a of Object.values(agg)) {
      const series = ((s.series[a.t] ||= {})[a.stay] ||= []);
      if (series.at(-1)?.[0] === idx) series.pop();
      const prev = series.at(-1), rev = Math.round(a.rev * 100);
      if (!prev || prev[1] !== a.n || prev[2] !== rev) { series.push([idx, a.n, rev]); changed++; }
      if (!series.length) delete s.series[a.t][a.stay];
      (s.sites[a.t] ||= {})[a.stay] = a.sites;
    }
    noteGap(s, asOf, stayset.size);
    results[season] = `added ${asOf} (${changed} values changed)`;
    if (!day.seasons.includes(season)) day.seasons.push(season);
  }
  if (Object.keys(touched).length) refreshShort(data, Object.keys(touched));
  for (const [season, last] of Object.entries(older)) results[season] = `already has the ${last} report; this one (${asOf}) is not newer`;
  if (Object.keys(older).length && Object.keys(touched).length === 0) {
    return { status: "skipped", seasons: results, reason: `older than or the same as the latest report already loaded (${Object.values(older).sort().at(-1)})` };
  }
  return { status: "ok", seasons: results, ...(parsed.cut ? { note: parsed.cut } : {}),
    ...(Object.keys(results).length ? {} : { note: "no stay dates in a season that is still open" }),
    unknown_site_types: [...unknown] };
}

function sumToday(raw, stay, t) {
  if (!raw) return null;
  let n = 0, rev = 0, any = false;
  for (const [k, v] of Object.entries(raw)) if (k.startsWith(stay + "|") && v[0] === t) { n += v[1]; rev += v[2]; any = true; }
  return any ? [n, rev] : null;
}

function newSeason(id, cfg, data) {
  const c = cfg.seasons[id] || {};
  const s = { season: id, name: c.name || id, open: c.open, close: c.close, revision: c.revision || 1, as_of_dates: [], sites: {}, series: {} };
  // the short-term split carries on from the latest season of the same kind
  const prev = Object.values(data?.seasons || {}).filter((x) => x.short && x.season.split("-")[0] === id.split("-")[0])
    .sort((a, b) => (a.open < b.open ? -1 : 1)).at(-1);
  if (prev) Object.assign(s, { short: {}, long_stay_nights: prev.long_stay_nights, short_rate_ratio: prev.short_rate_ratio });
  return s;
}

// compact.report_gaps: a stretch of more than 2 days with no report covering most of the season's stay dates.
function noteGap(s, asOf, covered) {
  const nStays = new Set(Object.values(s.series).flatMap((b) => Object.keys(b))).size;
  if (covered * 2 < nStays) return;
  const est = s.estimated || {};
  const real = s.as_of_dates.filter((d) => d < asOf && (!est.nights_before || d >= est.nights_before) && !(est.days || []).includes(d));
  const prev = real.at(-1);
  if (!prev || days(prev, asOf) <= 2 || (s.close && prev > s.close)) return;
  s.gaps ||= [];
  if (!s.gaps.some((g) => g[0] === prev)) s.gaps.push([prev, asOf]);
}

// Nights booked or cancelled on the day before asOf (a report dated d holds activity through d-1), for stays in
// the report still to come. From the daily origination report (kept a few days in meta) and the cancellations.
function changedYesterday(data, asOf, rows) {
  const prevDay = addDays(asOf, -1);
  const lo = rows.reduce((m, r) => (r.stay < m ? r.stay : m), "9999"), hi = rows.reduce((m, r) => (r.stay > m ? r.stay : m), "");
  const net = {};
  const add = (t, a, d, sign) => { for (let x = a; x < d; x = addDays(x, 1)) if (x >= lo && x <= hi && x > prevDay) net[`${t}|${x}`] = (net[`${t}|${x}`] || 0) + sign; };
  for (const [o, t, a, d] of data.meta?.bookings || []) if (o === prevDay) add(t, a, d, 1);
  const c = data.cancels.columns;
  for (const r of data.cancels.rows) if (r[c.indexOf("cancel_date")] === prevDay) add(r[c.indexOf("site_type")], r[c.indexOf("arrival")], r[c.indexOf("departure")], -1);
  return Object.values(net).reduce((s, v) => s + Math.abs(v), 0);
}

export function applyBookings(data, parsed) {
  const meta = (data.meta ||= {});
  const keepFrom = addDays(parsed.as_of, -10);
  const have = new Set((meta.bookings || []).map((b) => b.join("|")));
  const fresh = parsed.rows.filter((b) => !have.has(b.join("|")));
  meta.bookings = [...(meta.bookings || []), ...fresh].map((b) => b.slice(0, 4)).filter((b) => b[0] >= keepFrom);
  // short-term stays (under 28 nights) join the list the short-term count is made from
  const short = shortStays(data);
  let added = 0;
  for (const b of parsed.rows) {
    if (!b.key || b.cancelled || short[b.key] || days(b[2], b[3]) >= LONG_STAY) continue;
    short[b.key] = [b[1], b[2], b[3], b[0]]; added++;
  }
  if (added) refreshShort(data);
  return { status: "ok", note: `${fresh.length} booked site(s) noted for the stale-report check; ${added} short-term stay(s) added` };
}

// ---------- short-term vs long-term (stays under / from 28 nights; stay_mix.py) ----------
// meta.short_stays: {key: [site type, arrival, departure, booked]}, short stays on the books (seeded from the
// bundled short_stays.json). Each season's "short" series holds short-term nights per site type and stay date on each
// report day: stays booked before that day, capped at the report's total (as compact.py makes it).
export const LONG_STAY = 28;
function shortStays(data) {
  const meta = (data.meta ||= {});
  if (!meta.short_stays) {
    meta.short_stays = {};
    for (const [key, t, a, d, b] of data.shortSeed?.rows || []) meta.short_stays[key] = [t, a, d, b];
  }
  return meta.short_stays;
}

// Recount short-term nights for each season's latest report day (all seasons that have a short series).
export function refreshShort(data, only) {
  const short = shortStays(data);
  const latest = Object.values(data.seasons).map((s) => s.as_of_dates.at(-1) || "").sort().at(-1) || "";
  for (const [id, s] of Object.entries(data.seasons)) {
    if (!s.short || (only && !only.includes(id)) || !s.as_of_dates.length) continue;
    if (s.close && latest > addDays(s.close, 7)) continue;        // settled: left as it is (build_db.after_close)
    const idx = s.as_of_dates.length - 1, asOf = s.as_of_dates[idx];
    const count = {};
    for (const [t, a, d, b] of Object.values(short)) {
      if (b >= asOf || d <= s.open || a > s.close) continue;
      for (let x = a < s.open ? s.open : a; x < d && x <= s.close; x = addDays(x, 1)) count[`${t}|${x}`] = (count[`${t}|${x}`] || 0) + 1;
    }
    const keys = new Set(Object.keys(count));
    for (const [t, byStay] of Object.entries(s.short)) for (const stay of Object.keys(byStay)) keys.add(`${t}|${stay}`);
    for (const k of keys) {
      const [t, stay] = k.split("|");
      const total = valueOf(s.series, t, stay)?.[1] || 0;
      const v = Math.max(0, Math.min(count[k] || 0, total));
      const sr = s.short[t]?.[stay] || [];
      if (sr.at(-1)?.[0] === idx) sr.pop();
      if ((sr.at(-1)?.[1] ?? 0) !== v) sr.push([idx, v]);
      if (sr.length) ((s.short[t] ||= {})[stay] = sr); else if (s.short[t]) delete s.short[t][stay];
    }
  }
  // stays whose season is settled are no longer needed
  const keepFrom = Object.values(data.seasons).filter((s) => s.close && addDays(s.close, 7) >= latest).map((s) => s.open).sort()[0];
  if (keepFrom) for (const [k, v] of Object.entries(short)) if (v[2] <= keepFrom) delete short[k];
}

export function applyCancels(data, rows) {
  const cols = data.cancels.columns;
  const have = new Set(data.cancels.rows.map((r) => r[cols.indexOf("key")]));
  const fresh = rows.filter((r) => !have.has(r.key) && have.add(r.key));
  fresh.sort((a, b) => (a.cancel_ts < b.cancel_ts ? -1 : a.cancel_ts > b.cancel_ts ? 1 : 0));
  for (const r of fresh) data.cancels.rows.push(cols.map((c) => r[c] ?? null));
  const short = shortStays(data);
  if (fresh.some((r) => short[r.key])) { for (const r of fresh) delete short[r.key]; refreshShort(data); }
  return { status: "ok", added: fresh.length, already_had: rows.length - fresh.length,
    unknown_site_types: fresh.some((r) => r.site_type === "Other") ? ["(a cancelled site type is not recognised)"] : [] };
}

// One entry point for the endpoint and the test.
export async function ingestFile(data, name, bytes, cfg) {
  const p = await parseExport(name, bytes, cfg);
  if (p.kind === "snapshot") return applySnapshot(data, p, cfg);
  if (p.kind === "cancels") return applyCancels(data, p.rows);
  if (p.kind === "bookings") return applyBookings(data, p);
  return { status: p.rejected ? "rejected" : "skipped", reason: p.reason };
}
