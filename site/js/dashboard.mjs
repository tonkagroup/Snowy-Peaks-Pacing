// Booking-pace dashboard. All numbers come from PacingCore (the same engine the question box uses).
// Seasons are summer (May-Sep) and winter (Oct-Apr, across the new year); a season is compared with
// another of the same kind at the same calendar point.
import { PacingCore } from "./pacing-core.mjs";
import { barChart, lineChart } from "./charts.mjs";

const $ = (id) => document.getElementById(id);
const MONTH_NAME = { "01": "Jan", "02": "Feb", "03": "Mar", "04": "Apr", "05": "May", "06": "Jun", "07": "Jul", "08": "Aug", "09": "Sep", "10": "Oct", "11": "Nov", "12": "Dec" };
const METRICS = { nights: "Nights", revenue: "Revenue", adr: "Avg rate", fill: "Occupancy" };
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};

// ---------- formatting ----------
const fmtInt = (n) => (n == null ? "—" : Math.round(n).toLocaleString("en-US"));
const fmtMoney = (n) => (n == null ? "—" : "$" + Math.round(n).toLocaleString("en-US"));
const fmtMoneyShort = (n) => n == null ? "—" : Math.abs(n) >= 1e6 ? "$" + (n / 1e6).toFixed(2) + "M" : Math.abs(n) >= 1e3 ? "$" + Math.round(n / 1e3) + "K" : "$" + Math.round(n);
const fmtAdr = (n) => (n == null ? "—" : "$" + n.toFixed(2));
const fmtPct = (n) => (n == null ? "—" : n.toFixed(1) + "%");
const FMT = { nights: fmtInt, revenue: fmtMoney, adr: fmtAdr, fill: fmtPct };
const AXIS_FMT = { nights: fmtInt, revenue: fmtMoneyShort, adr: (n) => "$" + Math.round(n), fill: (n) => Math.round(n) + "%" };
function deltaHtml(cur, prev, metric) {
  if (cur == null || prev == null || prev === 0) return "";
  const d = metric === "fill" ? cur - prev : (100 * (cur - prev)) / prev;
  const txt = metric === "fill" ? `${d >= 0 ? "+" : "−"}${Math.abs(d).toFixed(1)} pts` : `${d >= 0 ? "+" : "−"}${Math.abs(d).toFixed(1)}%`;
  return `<span class="delta ${d >= 0 ? "up" : "down"}">${d >= 0 ? "▲" : "▼"} ${txt}</span>`;
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// ---------- dates ----------
const D = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const shiftYears = (s, y) => {
  if (!y) return s;
  const t = new Date(D(s)); t.setUTCFullYear(t.getUTCFullYear() + y); return iso(t.getTime());
};
const monthEnd = (ym) => iso(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0));
const shortDate = (s) => `${MONTH_NAME[s.slice(5, 7)]} ${+s.slice(8, 10)}`;
const longDate = (s) => `${shortDate(s)}, ${s.slice(0, 4)}`;
const shiftDays = (s, n) => iso(D(s) + n * 864e5);

// ---------- state ----------
let core;
const state = { season: null, compare: null, asOf: null, months: [], sites: "all", metric: "nights", business: "all" };
const BUSINESS = { all: "All guests", short: "Short-term guests (stays under 28 nights)", long: "Long-term guests (stays of 28+ nights)" };
const kindOf = (s) => s.split("-")[0];
const name = (s) => core.config[s]?.name || s;
const openYear = (s) => +core.config[s].open.slice(0, 4);
const yearsBetween = (a, b) => openYear(a) - openYear(b);   // a is this many years after b
// colours by recency within a kind: newest blue, previous orange, the one before green
function color(s) {
  const ids = core.seasonIds(kindOf(s)).filter((x) => core.seasons[x]).reverse();
  const k = ids.indexOf(s);
  return k >= 0 && k < 3 ? `var(--c${k})` : "var(--muted)";
}

// ---------- data ----------
async function load() {
  let pass = store.get("askPasscode");
  for (let attempt = 0; attempt < 3; attempt++) {
    if (!pass) { pass = prompt("Passcode:") || ""; store.set("askPasscode", pass); }
    const r = await fetch("/api/data", { headers: { "x-ask-passcode": pass } });
    if (r.status === 401) { pass = null; continue; }
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `Couldn't load data (${r.status})`);
    return r.json();
  }
  throw new Error("Wrong passcode. Reload the page to try again.");
}

// ---------- season months ----------
// "YYYY-MM" for every month of a season, in order (winter: Oct ... Apr of the next year)
function seasonMonths(s) {
  const out = [], { open, close } = core.config[s];
  for (let y = +open.slice(0, 4), m = +open.slice(5, 7); `${y}-${String(m).padStart(2, "0")}` <= close.slice(0, 7); m === 12 ? (y++, m = 1) : m++)
    out.push(`${y}-${String(m).padStart(2, "0")}`);
  return out;
}
const selectedMonths = (s) => seasonMonths(s).filter((ym) => state.months.includes(ym.slice(5, 7)));
function seasonRange(s) {
  const ms = selectedMonths(s);
  return { from: `${ms[0]}-01`, to: monthEnd(ms.at(-1)) };
}
const inMonths = (dateOrYm) => state.months.includes(dateOrYm.slice(5, 7));

// ---------- queries for the current filter state ----------
function siteFilter(sites = state.sites, business = state.business) {
  const b = business === "all" ? {} : { business };
  if (sites === "all") return b;
  return { ...b, ...(sites.startsWith("g:") ? { site_groups: [sites.slice(2)] } : { site_types: [sites.slice(2)] }) };
}
function totals(s, asOf, sites) {
  const { from, to } = seasonRange(s);
  const r = core.bookedNights({ season: s, stay_from: from, stay_to: to, as_of: asOf, ...siteFilter(sites), group_by: "month" });
  if (r.error) return { error: r.error };
  const rows = r.rows.filter((x) => inMonths(x.group));
  // with no gap in the selected months, take the total in one piece (summing months rounds each to the dollar)
  const whole = seasonMonths(s).filter((ym) => `${ym}-01` >= from && `${ym}-01` <= to).every(inMonths)
    ? core.bookedNights({ season: s, stay_from: from, stay_to: to, as_of: asOf, ...siteFilter(sites) }).rows : rows;
  return { report: r.as_of_report_used, revenueComplete: r.revenue_complete, ...sumRows(whole), byMonth: rows };
}
function sumRows(rows) {
  const s = { nights: 0, revenue: 0, cap: 0, noRev: 0 };
  for (const x of rows) { s.nights += x.nights; s.revenue += x.revenue; s.cap += x.site_nights_available; s.noRev += x.nights_without_revenue_data || 0; }
  return metricsOf(s);
}
function metricsOf({ nights, revenue, cap, noRev }) {
  const revNights = nights - noRev;
  return {
    nights, revenue: revNights > 0 || nights === 0 ? revenue : null,
    adr: revNights > 0 ? revenue / revNights : null,
    fill: cap ? (100 * nights) / cap : null, cap, noRev,
  };
}
const hasReport = (s, asOf) => core.seasons[s].as_of_dates[0] <= asOf;
const latest = (s) => core.seasons[s].as_of_dates.at(-1);
// the stretch with no usable report that contains this day (the books shown are carried forward from gap[0])
const gapAt = (s, d) => (core.seasons[s].gaps || []).find(([a, b]) => d > a && d < b);

// ---------- filters ----------
function buildFilters() {
  const ids = core.seasonIds().filter((s) => core.seasons[s]).reverse();
  for (const s of ids) $("f-season").add(new Option(name(s), s));
  const ty = $("f-types");
  ty.add(new Option("All sites", "all"));
  for (const g of core.siteTypes.groups) {
    const og = document.createElement("optgroup"); og.label = g;
    og.appendChild(new Option(`All ${g === "Lodging" ? "lodging" : g.toLowerCase() + "s"}`, "g:" + g));
    for (const t of core.siteTypes.types.filter((t) => core.siteTypes.groupOf[t] === g)) og.appendChild(new Option(t, "t:" + t));
    ty.appendChild(og);
  }
  const mt = $("f-metric");
  for (const [k, v] of Object.entries(METRICS)) {
    const b = document.createElement("button"); b.type = "button"; b.textContent = v; b.dataset.k = k;
    b.setAttribute("aria-pressed", k === state.metric); mt.appendChild(b);
  }
  $("f-season").onchange = (e) => { setSeason(e.target.value); render(); };
  $("f-compare").onchange = (e) => { state.compare = e.target.value; render(); };
  $("f-asof").onchange = (e) => { if (e.target.value) { state.asOf = e.target.value; render(); } };
  ty.onchange = () => { state.sites = ty.value; render(); };
  $("f-business").onchange = (e) => { state.business = e.target.value; render(); };
  $("f-months").onclick = (e) => {
    const m = e.target.dataset?.m; if (!m) return;
    const on = state.months.includes(m);
    if (on && state.months.length === 1) return;
    state.months = on ? state.months.filter((x) => x !== m) : [...state.months, m];
    e.target.setAttribute("aria-pressed", !on); render();
  };
  mt.onclick = (e) => {
    const k = e.target.dataset?.k; if (!k) return;
    state.metric = k;
    for (const b of mt.children) b.setAttribute("aria-pressed", b.dataset.k === k);
    render();
  };
}
// choosing a season resets the comparison (same kind), the as-of date and the months
function setSeason(s) {
  const kindChanged = !state.season || kindOf(s) !== kindOf(state.season);
  state.season = s;
  state.asOf = latest(s);
  const same = core.seasonIds(kindOf(s)).filter((x) => core.seasons[x]);
  // the same kind of season a year earlier; the oldest season has none, so it is shown against itself
  state.compare = core.previousSeason(s) && core.seasons[core.previousSeason(s)] ? core.previousSeason(s) : s;
  const cSel = $("f-compare"); cSel.replaceChildren();
  for (const x of [...same].reverse()) cSel.add(new Option(name(x), x));
  const mg = $("f-months");
  if (kindChanged) {
    state.months = seasonMonths(s).map((ym) => ym.slice(5, 7));
    mg.replaceChildren();
    for (const m of state.months) {
      const b = document.createElement("button"); b.type = "button"; b.textContent = MONTH_NAME[m]; b.dataset.m = m;
      b.setAttribute("aria-pressed", "true"); mg.appendChild(b);
    }
  }
  $("f-season").value = s; cSel.value = state.compare;
  const d = core.seasons[s].as_of_dates;
  $("f-asof").min = d[0]; $("f-asof").max = d.at(-1); $("f-asof").value = state.asOf;
}
const sitesLabel = () => state.sites === "all" ? "All sites" : state.sites.startsWith("g:") ? `All ${state.sites.slice(2)}` : state.sites.slice(2);

// ---------- render ----------
function render() {
  const S = state.season, C = state.compare, yrs = yearsBetween(S, C);
  const asOf = state.asOf, cmpAsOf = core.samePoint(asOf, S, C);
  const cur = totals(S, asOf);
  const cmp = hasReport(C, cmpAsOf) ? totals(C, cmpAsOf) : null;
  const cmpFinal = totals(C, undefined);
  const final = cur.report > core.config[S].close;
  $("subtitle").textContent =
    `${name(S)} as of ${longDate(cur.report)}${final ? " (season over)" : ""}, compared with ${name(C)} on ${longDate(cmp?.report || cmpAsOf)}` +
    `${cmp && cmp.report !== cmpAsOf ? " (nearest earlier report)" : ""}. ${sitesLabel()}; ${selectedMonths(S).map((m) => MONTH_NAME[m.slice(5)]).join(", ")} stays` +
    `${state.business === "all" ? "" : `; ${BUSINESS[state.business].toLowerCase()}`}.`;
  renderWarnings(S, C, cur, cmp);
  renderKpis(S, C, cur, cmp, cmpFinal, cmpAsOf);
  renderMomentum(S, C, cur, cmp);
  renderMonths(S, C, cur, cmp, cmpFinal);
  renderMix(S, C, asOf, cmpAsOf);
  renderCurve(S, asOf);
  renderStay(S, C, asOf, cmpAsOf, yrs);
  renderTypes(S, C, asOf, cmpAsOf);
  renderCancels(S, C, asOf, cmpAsOf);
}

// days with no usable Campspot report: the figures there are the last good report's, so they understate bookings
function renderWarnings(S, C, cur, cmp) {
  const out = [];
  if (S === C) out.push(`<p>No earlier ${esc(kindOf(S))} season in the data to compare with, so ${esc(name(S))} is compared with itself.</p>`);
  for (const [s, rep, asked] of [[S, cur.report, state.asOf], [C, cmp?.report, core.samePoint(state.asOf, S, C)]]) {
    const g = rep && gapAt(s, asked);
    if (g) out.push(`<p><strong>⚠ ${esc(name(s))}: no usable Campspot report between ${esc(longDate(g[0]))} and ${esc(longDate(g[1]))}.</strong> ` +
      `The figures for ${esc(longDate(asked))} are the ${esc(longDate(g[0]))} report carried forward, so they leave out everything booked or cancelled since. ` +
      `(Campspot's emailed reports were cut off at 5,000 rows.) This stretch is due to be rebuilt from booking records.</p>`);
  }
  $("warnings").innerHTML = [...new Set(out)].join("");
}

// ----- booking momentum: net change on the books over the last 1 / 7 / 30 days, vs the same window last year -----
function renderMomentum(S, C, cur, cmp) {
  const el = $("momentum"); el.replaceChildren();
  const windows = [["Day over day", 1], ["Week over week", 7], ["Month over month", 30]];
  const signed = (v, f) => (v == null ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${f(Math.abs(v))}`);
  const vsHtml = (a, b, f) => {
    if (a == null || b == null) return "";
    if (Math.round(a) === Math.round(b)) return `<span class="delta">= even</span>`;
    let d;
    // a percentage against a tiny or opposite-signed base means nothing; show the difference instead
    if (b > 0 && a >= 0 && a <= 10 * b && a >= b / 10) { const pct = (100 * (a - b)) / b; d = `${pct >= 0 ? "▲" : "▼"} ${pct >= 0 ? "+" : "−"}${Math.abs(pct).toFixed(1)}%`; }
    else d = `${a - b >= 0 ? "▲" : "▼"} ${signed(a - b, f)}`;
    return `<span class="delta ${a - b >= 0 ? "up" : "down"}">${d}</span>`;
  };
  const rateLine = (n, r, cn, cr) => {
    const a = n > 0 && r != null ? r / n : null, b = cn > 0 && cr != null ? cr / cn : null;
    if (a == null) return "";
    return `Nights added at ${fmtAdr(a)}${b != null ? ` avg vs ${fmtAdr(b)} in ${esc(name(C))}` : " avg"}`;
  };
  // a window that touches a stretch with no usable report shows no change there, which is not real
  const touchesGap = (s, a, b) => (core.seasons[s].gaps || []).some(([g0, g1]) => a < g1 && b > g0);
  const notes = new Set();
  for (const [label, days] of windows) {
    const prevA = shiftDays(cur.report, -days);
    const before = hasReport(S, prevA) ? totals(S, prevA) : null;
    const nN = before ? cur.nights - before.nights : null;
    const nR = before && cur.revenue != null && before.revenue != null ? cur.revenue - before.revenue : null;
    if (before && touchesGap(S, before.report, cur.report)) notes.add(`⚠ Some ${name(S)} windows fall in a stretch with no usable report, so they show too little change.`);
    let cN = null, cR = null, cWin = "";
    if (cmp) {
      const prevC = shiftDays(cmp.report, -days);
      const cb = hasReport(C, prevC) ? totals(C, prevC) : null;
      if (cb) {
        cN = cmp.nights - cb.nights;
        cR = cmp.revenue != null && cb.revenue != null ? cmp.revenue - cb.revenue : null;
        cWin = `${shortDate(cb.report)} – ${shortDate(cmp.report)}, ${cmp.report.slice(0, 4)}`;
        const est = core.seasons[C].estimated;
        if (est?.nights_before && cb.report < est.nights_before) notes.add(`${name(C)} windows before ${longDate(est.nights_before)} use history rebuilt from booking records.`);
        if (touchesGap(C, cb.report, cmp.report)) notes.add(`⚠ Some ${name(C)} windows fall in a stretch with no usable report, so they show too little change.`);
      }
    }
    const win = before ? `${shortDate(before.report)} – ${shortDate(cur.report)}` : `no report by ${longDate(prevA)}`;
    const d = document.createElement("div"); d.className = "kpi";
    d.innerHTML = `<div class="label">${esc(label)} · ${esc(win)}</div>
      <div class="pair"><span class="big">${signed(nN, fmtInt)}</span><span class="sub">nights ${cN != null ? `${vsHtml(nN, cN, fmtInt)} vs ${signed(cN, fmtInt)} in ${esc(name(C))}` : ""}</span>
      <span class="big">${signed(nR, fmtMoney)}</span><span class="sub">revenue ${cR != null ? `${vsHtml(nR, cR, fmtMoney)} vs ${signed(cR, fmtMoney)} in ${esc(name(C))}` : ""}</span></div>
      <div class="cmp">${rateLine(nN, nR, cN, cR)}</div>
      <div class="cmp">${cWin ? `${esc(name(C))} window: ${esc(cWin)}` : `No ${esc(name(C))} comparison for this window`}</div>`;
    el.appendChild(d);
  }
  $("momentum-note").textContent = `Nights and revenue added to the books over each window, net of cancellations, for the selected months and sites. ` +
    `The rate line is revenue added ÷ nights added: it moves with which stay dates and site types were booked, not just with prices. ` +
    `${name(C)} is the same window one year earlier. ${[...notes].join(" ")}`;
}

function renderKpis(S, C, cur, cmp, cmpFinal, cmpAsOf) {
  const el = $("kpis");
  el.innerHTML = "";
  const unreliable = [gapAt(S, state.asOf) && name(S), cmp && gapAt(C, cmpAsOf) && name(C)].filter(Boolean);
  for (const [k, label] of Object.entries(METRICS)) {
    const v = cur[k], p = cmp ? cmp[k] : null, f = cmpFinal[k];
    const div = document.createElement("div"); div.className = "kpi";
    div.innerHTML = `<div class="label">${esc(label)} · ${esc(name(S))}</div>
      <div class="value">${FMT[k](v)}</div>
      <div class="cmp">${cmp ? `${deltaHtml(v, p, k)} vs ${FMT[k](p)} in ${esc(name(C))} at this point` : `No ${esc(name(C))} report by ${esc(longDate(cmpAsOf))}`}</div>
      <div class="cmp">${esc(name(C))} finished at ${FMT[k](f)}</div>
      ${unreliable.length ? `<div class="cmp error">Not reliable for ${esc(unreliable.join(" or "))} on this date: see the warning above</div>` : ""}`;
    el.appendChild(div);
  }
  const notes = [];
  if (state.business === "short") notes.push("Short-term = stays under 28 nights, counted from Campspot's booking records (season totals equal the rent roll). Revenue is each night's total split by how much more short-term nights earn: an estimate, within about 3% on season totals. Occupancy is of the site-nights left after long-term guests.");
  if (state.business === "long") notes.push("Long-term = stays of 28 nights or more: the report's total less short-term stays. Revenue is the total less the short-term estimate (within about 3% on season totals). Occupancy is of all site-nights.");
  if (cur.noRev || cmp?.noRev || cmpFinal.noRev) notes.push("Some nights in this selection have no revenue data, so revenue and rate figures exclude them.");
  for (const [s, rep] of [[S, cur.report], [C, cmp?.report]]) {
    const est = core.seasons[s]?.estimated; if (!rep || !est) continue;
    if (est.nights_before && rep < est.nights_before) notes.push(`${name(s)} figures on ${longDate(rep)} are rebuilt from Campspot's booking records (before its first full daily report). Checked against real reports, that estimate is usually within 1–2% in summers, but in winters it can run about 10% low (more for nights months away), so treat this comparison with caution.`);
    else if (est.revenue_before && rep < est.revenue_before) notes.push(`${name(s)} revenue on ${longDate(rep)} is estimated from final rates (that day's report had nights only).`);
  }
  if (notes.length) { const n = document.createElement("p"); n.className = "note"; n.style.gridColumn = "1/-1"; n.textContent = notes.join(" "); el.appendChild(n); }
}

// ----- grouped bars by month -----
function renderMonths(S, C, cur, cmp, cmpFinal) {
  const m = state.metric;
  const byMonth = (t) => Object.fromEntries((t?.byMonth || []).map((r) => [r.group.slice(5, 7), metricsOf({ nights: r.nights, revenue: r.revenue, cap: r.site_nights_available, noRev: r.nights_without_revenue_data || 0 })]));
  const a = byMonth(cur), b = byMonth(cmp), f = byMonth(cmpFinal);
  const months = selectedMonths(S).map((ym) => ym.slice(5));
  const series = [
    { name: `${name(S)} now`, color: color(S), values: months.map((x) => a[x]?.[m] ?? null) },
    { name: `${name(C)} same point`, color: color(C), values: months.map((x) => b[x]?.[m] ?? null) },
  ];
  const finals = months.map((x) => f[x]?.[m] ?? null);
  $("month-legend").innerHTML = series.map((s) => `<span><i class="key-rect" style="background:${s.color}"></i>${esc(s.name)}</span>`).join("") +
    `<span><i class="key-line" style="border-color:var(--ink-2)"></i>${esc(name(C))} final</span>`;
  barChart($("chart-month"), { categories: months.map((x) => MONTH_NAME[x]), series, markers: { name: `${name(C)} final`, values: finals }, fmt: FMT[m], axisFmt: AXIS_FMT[m] });
  $("month-note").textContent = `${METRICS[m]} for ${name(S)} on the books now vs ${name(C)} on the same date; the line marks where ${name(C)} finished.`;
  $("table-month").innerHTML = table(["Month", `${name(S)} now`, `${name(C)} same point`, "Change", `${name(C)} final`],
    months.map((x, i) => [MONTH_NAME[x], FMT[m](series[0].values[i]), FMT[m](series[1].values[i]), deltaHtml(series[0].values[i], series[1].values[i], m), FMT[m](finals[i])]));
}

// ----- long-term and short-term side by side: how many site-nights long-term guests hold, what is left for
// short-term guests, and how much of that short-term guests have booked -----
function renderMix(S, C, asOf, cmpAsOf) {
  const card = $("mix-card");
  if (!core.seasons[S].short || !core.seasons[C].short) { card.hidden = true; return; }
  card.hidden = false;
  const months = selectedMonths(S).map((ym) => ym.slice(5));
  const q = (y, a, business) => {
    if (a && !hasReport(y, a)) return {};
    const { from, to } = seasonRange(y);
    const r = core.bookedNights({ season: y, stay_from: from, stay_to: to, as_of: a, ...siteFilter(state.sites, business), group_by: "month" });
    return Object.fromEntries((r.rows || []).map((x) => [x.group.slice(5, 7), x]));
  };
  const get = (y, a) => ({ long: q(y, a, "long"), short: q(y, a, "short") });
  const now = get(S, asOf), same = get(C, cmpAsOf), fin = get(C, undefined);
  const occ = (g, m) => g.short[m]?.site_nights_available ? (100 * g.short[m].nights) / g.short[m].site_nights_available : null;
  const days = (m) => { const ym = selectedMonths(S).find((x) => x.slice(5) === m); return +monthEnd(ym).slice(8, 10); };
  const series = [
    { name: `${name(S)} now`, color: color(S), values: months.map((m) => occ(now, m)) },
    { name: `${name(C)} same point`, color: color(C), values: months.map((m) => occ(same, m)) },
  ];
  $("mix-legend").innerHTML = series.map((s) => `<span><i class="key-rect" style="background:${s.color}"></i>${esc(s.name)}</span>`).join("") +
    `<span><i class="key-line" style="border-color:var(--ink-2)"></i>${esc(name(C))} final</span>`;
  barChart($("chart-mix"), { categories: months.map((m) => MONTH_NAME[m]), series, markers: { name: `${name(C)} final`, values: months.map((m) => occ(fin, m)) }, fmt: fmtPct, axisFmt: AXIS_FMT.fill });
  const sum = (g, part, k) => months.reduce((t, m) => t + (g[part][m]?.[k] || 0), 0);
  const share = (g, m) => {
    const a = m ? g.short[m]?.revenue : sum(g, "short", "revenue"), b = m ? g.long[m]?.revenue : sum(g, "long", "revenue");
    return a + b ? (100 * a) / (a + b) : null;
  };
  const row = (label, m) => {
    const v = (g, part, k) => (m ? g[part][m]?.[k] : sum(g, part, k));
    const left = (g) => v(g, "short", "site_nights_available");
    const o = (g) => (left(g) ? (100 * v(g, "short", "nights")) / left(g) : null);
    const ndays = m ? days(m) : months.reduce((t, x) => t + days(x), 0);
    return [label, fmtInt(v(now, "long", "nights")), fmtInt(v(same, "long", "nights")), (v(now, "long", "nights") / ndays).toFixed(0),
      fmtInt(left(now)), fmtInt(v(now, "short", "nights")), fmtInt(v(same, "short", "nights")),
      fmtPct(o(now)), fmtPct(o(same)), fmtPct(o(fin)), fmtPct(share(now, m)), fmtPct(share(same, m))];
  };
  const rows = months.map((m) => row(MONTH_NAME[m], m));
  rows.push({ cls: "total", cells: row("Total", null) });
  $("table-mix").innerHTML = table(["Month", `Long-term nights ${name(S)}`, `${name(C)} same pt`, "Sites held by long-term (avg a night)",
    "Site-nights left for short-term", `Short-term nights ${name(S)}`, `${name(C)} same pt`, `Short-term occupancy of what's left ${name(S)}`,
    `${name(C)} same pt`, `${name(C)} final`, `Short-term share of revenue ${name(S)}`, `${name(C)} same pt`], rows);
  $("mix-note").textContent = `Bars: of the site-nights left after long-term guests (stays of 28+ nights), the share short-term guests have booked so far. ` +
    `Long-term guests take sites months ahead, so this shows how much room is left for nightly guests and how fast it is filling. ` +
    `Short-term nights come from Campspot's booking records; revenue shares are estimates (within about 3% on season totals). Selected months and sites; the Business filter does not apply here.`;
}

// ----- booking curve -----
function renderCurve(S, asOf) {
  const m = state.metric, filt = siteFilter();
  const series = [];
  let gapsShown = [];
  const seasons = core.seasonIds(kindOf(S)).filter((s) => core.seasons[s] && openYear(s) <= openYear(S));
  for (const y of seasons) {
    const { from, to } = seasonRange(y);
    const cap = core.bookedNights({ season: y, stay_from: from, stay_to: to, ...filt }).rows[0]?.site_nights_available || 0;
    // curve() covers a continuous range; subtract months inside it that are not selected
    let pts = core.curve({ season: y, stay_from: from, stay_to: to, ...filt });
    for (const ym of seasonMonths(y).filter((ym) => `${ym}-01` >= from && `${ym}-01` <= to && !inMonths(ym))) {
      const sub = core.curve({ season: y, stay_from: `${ym}-01`, stay_to: monthEnd(ym), ...filt });
      pts = pts.map((p, i) => ({ ...p, nights: p.nights - sub[i].nights, revenue: p.revenue - sub[i].revenue, nights_without_revenue: p.nights_without_revenue - sub[i].nights_without_revenue }));
    }
    const shift = yearsBetween(S, y), gaps = core.seasons[y].gaps || [];
    const values = pts.map((p) => {
      const known = p.nights - p.nights_without_revenue;
      // no line through a stretch with no usable report (it would be flat, then jump)
      const v = gaps.some(([a, b]) => p.as_of > a && p.as_of < b) ? null
        : m === "nights" ? p.nights : m === "fill" ? (cap ? (100 * p.nights) / cap : null)
        : m === "revenue" ? (known > 0 ? p.revenue : null) : (known > 0 ? p.revenue / known : null);
      return { x: D(shiftYears(p.as_of, shift)), y: v, label: p.as_of };
    }).filter((p) => (y === S ? p.label <= asOf : true));
    for (const g of gaps) if (g[0] <= (y === S ? asOf : g[1])) gapsShown.push(`${name(y)}: ${longDate(g[0])} – ${longDate(g[1])}`);
    // the part rebuilt from booking records (before the first full daily report) is drawn dashed
    const est = core.seasons[y].estimated || {};
    const cut = (m === "revenue" || m === "adr") ? (est.revenue_before > (est.nights_before || "") ? est.revenue_before : est.nights_before) : est.nights_before;
    const estPts = cut ? values.filter((p) => p.label <= cut) : [];
    const realPts = cut ? values.filter((p) => p.label >= cut) : values;
    if (estPts.length) series.push({ name: `${name(y)} (estimated)`, color: color(y), points: estPts, width: 1.5, dash: "4 3", hideEmpty: true });
    series.push({ name: name(y), color: color(y), points: realPts, width: y === S ? 2.5 : 2, hideEmpty: estPts.length > 0 });
  }
  const anyEst = series.some((s) => s.dash);
  $("curve-legend").innerHTML = series.filter((s) => !s.dash).map((s) => `<span><i class="key-line" style="border-color:${s.color}"></i>${esc(s.name)}</span>`).join("") +
    (anyEst ? `<span><i class="key-line dash" style="border-color:var(--ink-2)"></i>estimated (rebuilt from booking records)</span>` : "");
  // from the earliest booking shown (at most 15 months before opening) to a month after closing
  const open = core.config[S].open, close = core.config[S].close;
  const first = Math.min(...series.flatMap((s) => s.points.filter((p) => p.y != null).map((p) => p.x)), D(open));
  const x0 = Math.max(first, D(shiftDays(open, -456))), x1 = D(shiftDays(close, 31));
  lineChart($("chart-curve"), { series, xDomain: [x0, x1], marker: D(asOf), fmt: FMT[m], axisFmt: AXIS_FMT[m],
    tooltipHead: (x) => `${shortDate(iso(x))} (equivalent date)` });
  const notes = [];
  if (anyEst) notes.push("Dashed: before a season's first full daily report, nights are rebuilt from Campspot's booking records and revenue is nights × the final rate for that site type and night. " +
    "Booking records show only each stay's final dates, so the rebuild is corrected against the real reports. Checked against held-back real reports: " +
    "summers within about 1% on average, winters about 1% (Winter 2026-27) to 8% low (Winter 2025-26, whose guests often left early), so a dashed winter line may understate the books.");
  if (gapsShown.length) notes.push(`Breaks in a line are stretches with no usable Campspot report (cut off at 5,000 rows), due to be rebuilt from booking records: ${gapsShown.join("; ")}.`);
  $("curve-note").textContent = notes.join(" ");
}

// ----- by stay date -----
function renderStay(S, C, asOf, cmpAsOf, yrs) {
  const m = state.metric, filt = siteFilter();
  const get = (y, a) => {
    const { from, to } = seasonRange(y);
    const r = core.bookedNights({ season: y, stay_from: from, stay_to: to, as_of: a, ...filt, group_by: "stay_date" });
    return r.error ? [] : r.rows.filter((x) => inMonths(x.group));
  };
  const val = (r) => metricsOf({ nights: r.nights, revenue: r.revenue, cap: r.site_nights_available, noRev: r.nights_without_revenue_data || 0 })[m];
  // break the line between months that are not next to each other
  const mk = (rows, shift) => {
    const out = [];
    for (const r of rows) {
      const x = D(shiftYears(r.group, shift));
      if (out.length && x - out.at(-1).x > 864e5) out.push({ x: out.at(-1).x + 864e5, y: null });
      out.push({ x, y: val(r), label: r.group });
    }
    return out;
  };
  const series = [{ name: `${name(S)} now`, color: color(S), points: mk(get(S, asOf), 0), width: 2 }];
  if (hasReport(C, cmpAsOf)) series.push({ name: `${name(C)} same point`, color: color(C), points: mk(get(C, cmpAsOf), yrs), width: 2 });
  series.push({ name: `${name(C)} final`, color: color(C), points: mk(get(C, undefined), yrs), width: 1.5, dash: "4 3" });
  $("stay-legend").innerHTML = series.map((s) => `<span><i class="key-line${s.dash ? " dash" : ""}" style="border-color:${s.color}"></i>${esc(s.name)}</span>`).join("");
  const { from, to } = seasonRange(S);
  lineChart($("chart-stay"), { series, xDomain: [D(from), D(to)], fmt: FMT[m], axisFmt: AXIS_FMT[m], endLabels: false,
    tooltipHead: (x) => { const d = iso(x); return `${new Date(x).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" })} ${shortDate(d)}`; } });
}

// ----- tables -----
function renderTypes(S, C, asOf, cmpAsOf) {
  const rows = [];
  const cmpOk = hasReport(C, cmpAsOf);
  const line = (label, a, b) => [label, fmtInt(a.nights), fmtInt(b?.nights), deltaHtml(a.nights, b?.nights, "nights"), fmtPct(a.fill),
    fmtMoney(a.revenue), fmtMoney(b?.revenue), deltaHtml(a.revenue, b?.revenue, "revenue"), fmtAdr(a.adr), fmtAdr(b?.adr)];
  for (const g of core.siteTypes.groups) {
    const typeRows = [];
    for (const t of core.siteTypes.types.filter((t) => core.siteTypes.groupOf[t] === g)) {
      const a = totals(S, asOf, "t:" + t), b = cmpOk ? totals(C, cmpAsOf, "t:" + t) : null;
      if (!a.nights && !a.cap && !b?.nights) continue;
      typeRows.push({ cls: "sub", cells: line(t, a, b) });
    }
    if (!typeRows.length) continue;
    rows.push({ cls: "grp", cells: line(g, totals(S, asOf, "g:" + g), cmpOk ? totals(C, cmpAsOf, "g:" + g) : null) }, ...typeRows);
  }
  rows.push({ cls: "total", cells: line("Total", totals(S, asOf, "all"), cmpOk ? totals(C, cmpAsOf, "all") : null) });
  $("table-types").innerHTML = table(["Site type", `Nights ${name(S)}`, `${name(C)} same pt`, "Change", `Occupancy ${name(S)}`,
    `Revenue ${name(S)}`, `${name(C)} same pt`, "Change", `Rate ${name(S)}`, `Rate ${name(C)}`], rows);
}

function renderCancels(S, C, asOf, cmpAsOf) {
  const q = (y, a) => {
    const { from, to } = seasonRange(y);
    return Object.fromEntries(core.cancellations({ season: y, arrival_from: from, arrival_to: to, as_of: a, ...siteFilter(), group_by: "arrival_month" })
      .rows.filter((r) => inMonths(r.group)).map((r) => [r.group.slice(5, 7), r]));
  };
  const a = q(S, asOf), b = q(C, cmpAsOf);
  const months = selectedMonths(S).map((ym) => ym.slice(5));
  const sum = (o, k) => months.reduce((s, m) => s + (o[m]?.[k] || 0), 0);
  const rows = months.map((m) => [MONTH_NAME[m], fmtInt(a[m]?.cancelled_sites || 0), fmtInt(b[m]?.cancelled_sites || 0), fmtInt(a[m]?.nights || 0), fmtInt(b[m]?.nights || 0), fmtMoney(a[m]?.lost_charges || 0), fmtMoney(b[m]?.lost_charges || 0), fmtMoney(a[m]?.fees_kept || 0), fmtMoney(b[m]?.fees_kept || 0)]);
  rows.push({ cls: "total", cells: ["Total", fmtInt(sum(a, "cancelled_sites")), fmtInt(sum(b, "cancelled_sites")), fmtInt(sum(a, "nights")), fmtInt(sum(b, "nights")), fmtMoney(sum(a, "lost_charges")), fmtMoney(sum(b, "lost_charges")), fmtMoney(sum(a, "fees_kept")), fmtMoney(sum(b, "fees_kept"))] });
  $("table-cancels").innerHTML = table(["Arrival month", `Sites ${name(S)}`, `${name(C)} same pt`, `Nights ${name(S)}`, `${name(C)} same pt`, `Lost ${name(S)}`, `${name(C)} same pt`, `Fees kept ${name(S)}`, `${name(C)} same pt`], rows);
}

function table(head, rows) {
  // cells are pre-formatted numbers or our own delta markup; first-column names are escaped
  return `<div class="table-wrap"><table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => {
    const cells = Array.isArray(r) ? r : r.cells;
    return `<tr${r.cls ? ` class="${r.cls}"` : ""}>${cells.map((c, i) => `<td>${i === 0 ? esc(c) : c}</td>`).join("")}</tr>`;
  }).join("")}</tbody></table></div>`;
}

// ---------- data freshness ----------
function showFreshness(data) {
  const last = Object.values(data.seasons).map((s) => s.as_of_dates.at(-1)).sort().at(-1);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Denver" });
  const age = Math.round((D(today) - D(last)) / 864e5);
  const p = document.createElement("p"); p.className = "note"; p.id = "freshness";
  const upd = data.meta?.last_ingest ? ` Last daily update ${new Date(data.meta.last_ingest).toLocaleString("en-US", { timeZone: "America/Denver", dateStyle: "medium", timeStyle: "short" })} MT.` : " Daily update not running yet.";
  p.textContent = `Latest Campspot report: ${longDate(last)}.${upd}`;
  if (age > 1) {
    const w = document.createElement("strong"); w.className = "error";
    w.textContent = ` ⚠ No new report for ${age} days${data.meta?.last_ingest ? " — check the daily update" : ""}.`;
    p.appendChild(w);
  }
  document.querySelector(".head").appendChild(p);
  const recent = data.meta?.recent || [];
  if (recent.length) {
    const det = document.createElement("details"); det.className = "note";
    const sum = document.createElement("summary"); sum.textContent = `Daily update log (last ${recent.length} files)`; det.appendChild(sum);
    const ul = document.createElement("ul");
    for (const r of recent) {
      const li = document.createElement("li");
      const what = r.seasons ? Object.entries(r.seasons).map(([y, v]) => `${y}: ${v}`).join("; ")
        : r.added != null ? `${r.added} new cancellation(s)` : r.reason || r.error || r.status;
      li.textContent = `${new Date(r.at).toLocaleString("en-US", { timeZone: "America/Denver", dateStyle: "short", timeStyle: "short" })} · ${r.file} · ${what}`;
      ul.appendChild(li);
    }
    det.appendChild(ul); document.querySelector(".head").appendChild(det);
  }
}

// ---------- start ----------
// default season: the one in progress today, else the newest
function defaultSeason() {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Denver" });
  const ids = core.seasonIds().filter((s) => core.seasons[s]);
  return ids.find((s) => core.config[s].open <= today && today <= core.config[s].close) || ids.at(-1);
}
(async () => {
  try {
    const data = await load();
    core = new PacingCore(data.seasons, data.config, data.cancels, data.siteTypes);
    window.__core = core; // for checks
    showFreshness(data);
    buildFilters(); setSeason(defaultSeason()); render();
    let t; addEventListener("resize", () => { clearTimeout(t); t = setTimeout(render, 150); });
  } catch (e) {
    $("subtitle").innerHTML = `<span class="error">${esc(e.message)}</span>`;
  }
})();
