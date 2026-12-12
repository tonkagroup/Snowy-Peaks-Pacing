// Projections page. Numbers come from Projector (site/js/projection.mjs) over PacingCore.
import { PacingCore } from "./pacing-core.mjs";
import { Projector, SCENARIOS, monthName } from "./projection.mjs";
import { barChart, lineChart } from "./charts.mjs";

const $ = (id) => document.getElementById(id);
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };
const fmtInt = (n) => (n == null ? "—" : Math.round(n).toLocaleString("en-US"));
const fmtMoney = (n) => (n == null ? "—" : "$" + Math.round(n).toLocaleString("en-US"));
const fmtMoneyShort = (n) => n == null ? "—" : Math.abs(n) >= 1e6 ? "$" + (n / 1e6).toFixed(2) + "M" : "$" + Math.round(n / 1e3) + "K";
const fmtAdr = (n) => (n == null || !isFinite(n) ? "—" : "$" + n.toFixed(2));
const fmtPct = (n) => (n == null || !isFinite(n) ? "—" : n.toFixed(1) + "%");
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const D = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const longDate = (s) => `${monthName(s.slice(5, 7))} ${+s.slice(8, 10)}, ${s.slice(0, 4)}`;
const addMonths = (s, n) => { const d = new Date(D(s)); d.setUTCMonth(d.getUTCMonth() + n); return iso(d.getTime()); };
const pctDiff = (a, b) => (b ? `${a >= b ? "+" : "−"}${Math.abs((100 * (a - b)) / b).toFixed(1)}%` : "—");

let core, P;
const state = { season: null, asOf: null, ref: "auto", cx: 1, rate: 0, months: [], groups: "all", business: "all" };
const projectors = {};
const projector = (b) => (projectors[b] ||= new Projector(core, { business: b }));
const name = (s) => core.config[s]?.name || s;
const kindOf = (s) => s.split("-")[0];
function color(s) {
  const ids = core.seasonIds(kindOf(s)).filter((x) => core.seasons[x]).reverse();
  const k = ids.indexOf(s);
  return k >= 0 && k < 3 ? `var(--c${k})` : "var(--muted)";
}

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

const latest = (s) => core.seasons[s].as_of_dates.at(-1);
const groupsArg = () => (state.groups === "all" ? [] : [state.groups]);
const refsArg = () => (state.ref === "auto" ? undefined : state.ref === "all" ? "all" : [state.ref]);
const opts = () => ({ refs: refsArg(), months: state.months, groups: groupsArg(), cancel_multiplier: state.cx, rate_change: state.rate });
const projectable = () => core.seasonIds().filter((s) => core.seasons[s] && P.availableRefs(s, latest(s)).length);
// a month is finished once a report more than 7 days after its last night is in
const finishedMonths = (s) => P.months(s).filter((mo) => latest(s) > iso(D(mo.to) + 7 * 864e5)).map((mo) => mo.m);

function buildFilters() {
  const sSel = $("f-season");
  for (const s of [...projectable()].reverse()) sSel.add(new Option(name(s), s));
  sSel.onchange = () => { setSeason(sSel.value); render(); };
  $("f-asof").onchange = (e) => { if (e.target.value) { state.asOf = e.target.value; refreshRefs(); render(); } };
  $("f-ref").onchange = (e) => { state.ref = e.target.value; render(); };
  $("f-cx").onchange = (e) => { state.cx = +e.target.value; render(); };
  $("f-rate").onchange = (e) => { state.rate = +e.target.value; render(); };
  const g = $("f-groups"); g.add(new Option("All sites", "all")); for (const x of P.groups) g.add(new Option(x, x));
  g.onchange = () => { state.groups = g.value; render(); };
  $("f-business").onchange = (e) => { state.business = e.target.value; P = projector(state.business); refreshRefs(); render(); };
  $("f-months").onclick = (e) => {
    const m = e.target.dataset?.m; if (!m) return;
    const on = state.months.includes(m); if (on && state.months.length === 1) return;
    const order = P.months(state.season).map((x) => x.m);
    state.months = order.filter((x) => (x === m ? !on : state.months.includes(x)));
    e.target.setAttribute("aria-pressed", !on); render();
  };
}
function setSeason(s) {
  state.season = s; state.asOf = latest(s); $("f-season").value = s;
  state.months = P.months(s).map((x) => x.m);
  const mg = $("f-months"); mg.replaceChildren();
  for (const m of state.months) {
    const b = document.createElement("button"); b.type = "button"; b.textContent = monthName(m); b.dataset.m = m;
    b.setAttribute("aria-pressed", "true"); mg.appendChild(b);
  }
  refreshRefs();
}
function refreshRefs() {
  const a = $("f-asof"), dates = core.seasons[state.season].as_of_dates;
  a.min = dates[0]; a.max = dates.at(-1); a.value = state.asOf;
  const avail = P.availableRefs(state.season, state.asOf);
  const r = $("f-ref"); r.replaceChildren();
  r.add(new Option(avail.length ? `${name(avail.at(-1))} (most recent${avail.length > 1 ? ", recommended" : ""})` : "No earlier season yet", "auto"));
  for (const y of [...avail].reverse().slice(1)) r.add(new Option(name(y), y));
  if (avail.length > 1) r.add(new Option(`Average of ${avail.map(name).join(" + ")}`, "all"));
  if (state.ref !== "auto" && state.ref !== "all" && !avail.includes(state.ref)) state.ref = "auto";
  if (state.ref === "all" && avail.length < 2) state.ref = "auto";
  r.value = state.ref;
}

function render() {
  const S = state.season;
  const p = P.project({ season: S, as_of: state.asOf, ...opts() });
  if (p.error) {
    $("subtitle").textContent = p.error;
    for (const id of ["kpis", "chart-month", "table-month", "chart-hist", "table-groups", "month-legend", "hist-legend", "warn"]) $(id).replaceChildren();
    renderAccuracy(); return;
  }
  const ref = p.refs.at(-1);
  const cxTxt = state.cx === 1 ? "at the reference rate" : `${Math.round(Math.abs(state.cx - 1) * 100)}% ${state.cx > 1 ? "above" : "below"} the reference rate`;
  const rateTxt = state.rate ? `; new bookings' rates ${Math.round(Math.abs(state.rate) * 100)}% ${state.rate > 0 ? "above" : "below"} the reference` : "";
  $("subtitle").textContent = `${name(S)} projected from the books on ${longDate(p.as_of)}, using ${p.refs.map(name).join(" + ")} from ${p.refs.map((r) => longDate(p.ref_dates[r])).join(" / ")}. ` +
    `${state.groups === "all" ? "All sites" : state.groups}; ${p.months.map(monthName).join(", ")} stays` +
    `${state.business === "all" ? "" : state.business === "short" ? "; short-term guests (stays under 28 nights)" : "; long-term guests (28+ nights)"}. Cancellations ${cxTxt}${rateTxt}.`;
  renderWarnings(p);
  renderKpis(p, ref);
  renderMonths(p, ref);
  renderHistory(p);
  renderGroups(p);
  renderAccuracy();
}

function renderWarnings(p) {
  const out = [];
  for (const r of p.refs) {
    const est = core.seasons[r].estimated?.nights_before;
    if (est && p.ref_dates[r] < est) out.push(`${name(r)}'s books on ${longDate(p.ref_dates[r])} are rebuilt from booking records (an estimate${kindOf(r) === "winter" ? "; Winter 2025-26 rebuilt days run about 8% low, which makes the projected new bookings too high" : ""}).`);
    const gap = core.seasons[r].gaps?.find(([a, b]) => a <= p.ref_dates[r] && p.ref_dates[r] <= b);
    if (gap) out.push(`${name(r)} has no usable report between ${longDate(gap[0])} and ${longDate(gap[1])}; its figures on ${longDate(p.ref_dates[r])} are carried forward.`);
  }
  const s = core.seasons[p.season], est = s.estimated?.nights_before;
  if (est && p.as_of < est) out.push(`${name(p.season)}'s own books on ${longDate(p.as_of)} are rebuilt from booking records (an estimate).`);
  if (p.totals.otb === 0) out.push(`Nothing is on the books for ${name(p.season)} yet, so the projection is the reference season's total.`);
  $("warn").innerHTML = out.length ? `<p class="warn">${out.map(esc).join("<br>")}</p>` : "";
}

function renderKpis(p, ref) {
  const t = p.totals, rf = P.actual(ref, p.months, groupsArg());
  const b = t.base, c = t.conservative, o = t.optimistic;
  const items = [
    ["Nights", fmtInt(b.nights), `Range ${fmtInt(c.nights)} – ${fmtInt(o.nights)}`, `${pctDiff(b.nights, rf.nights)} vs ${name(ref)} final (${fmtInt(rf.nights)})`, `On the books now: ${fmtInt(t.otb)}`],
    ["Revenue", fmtMoney(b.revenue), `Range ${fmtMoneyShort(c.revenue)} – ${fmtMoneyShort(o.revenue)}`, `${pctDiff(b.revenue, rf.revenue)} vs ${name(ref)} final (${fmtMoneyShort(rf.revenue)})`, `On the books now: ${fmtMoney(t.otbRev)}`],
    ["Avg rate", fmtAdr(b.revenue / b.nights), `Range ${[c.revenue / c.nights, o.revenue / o.nights].sort((x, y) => x - y).map(fmtAdr).join(" – ")}`, `${name(ref)} final ${fmtAdr(rf.adr)}`, `On the books now: ${fmtAdr(t.otb ? t.otbRev / t.otb : null)}`],
    ["Occupancy", fmtPct((100 * b.nights) / t.cap), `Range ${fmtPct((100 * c.nights) / t.cap)} – ${fmtPct((100 * o.nights) / t.cap)}`, `${name(ref)} final ${fmtPct(rf.fill)}`, `On the books now: ${fmtPct((100 * t.otb) / t.cap)}`],
  ];
  const share = (a, x) => (x ? ((100 * a) / x).toFixed(1) + "%" : "—");
  const el = $("kpis"); el.replaceChildren();
  for (const [label, v, range, vs, now] of items) {
    const d = document.createElement("div"); d.className = "kpi";
    d.innerHTML = `<div class="label">Projected ${esc(label.toLowerCase())} · base</div><div class="value">${esc(v)}</div>
      <div class="cmp">${esc(range)}</div><div class="cmp">${esc(vs)}</div><div class="cmp">${esc(now)}</div>`;
    el.appendChild(d);
  }
  const d = document.createElement("div"); d.className = "kpi";
  d.innerHTML = `<div class="label">Expected cancelled nights · base</div><div class="value">−${esc(fmtInt(b.cancelledNights))}</div>
    <div class="cmp">${esc(`${fmtInt(b.lostExisting)} from current bookings (${share(b.lostExisting, t.otb)})`)}</div>
    <div class="cmp">${esc(`${fmtInt(b.lostLater)} from new bookings (${share(b.lostLater, b.gross)} of ${fmtInt(b.gross)})`)}</div>
    <div class="cmp">${esc(`Fees kept ≈ ${fmtMoney(b.fees)} (not in revenue)`)}</div>`;
  el.appendChild(d);
}

function sumBy(cells, key) {
  const g = {}, keys = ["nights", "revenue", "gross", "lostExisting", "lostLater", "cancelledNights", "fees"];
  for (const c of cells) {
    const a = (g[c[key]] ||= { cap: 0, otb: 0, otbRev: 0, ...Object.fromEntries(Object.keys(SCENARIOS).map((s) => [s, Object.fromEntries(keys.map((x) => [x, 0]))])) });
    a.cap += c.cap; a.otb += c.otb; a.otbRev += c.otbRev;
    for (const s of Object.keys(SCENARIOS)) for (const x of keys) a[s][x] += c[s][x];
  }
  return g;
}

function renderMonths(p, ref) {
  const g = sumBy(p.cells, "month"), months = p.months.filter((m) => g[m]);
  const refFinal = months.map((m) => P.actual(ref, [m], groupsArg()).nights);
  const series = [
    { name: "On the books now", color: color(p.season), values: months.map((m) => g[m].otb) },
    { name: "Projected final (base)", color: "var(--muted)", values: months.map((m) => Math.round(g[m].base.nights)) },
  ];
  $("month-legend").innerHTML = series.map((s) => `<span><i class="key-rect" style="background:${s.color}"></i>${esc(s.name)}</span>`).join("") +
    `<span><i class="key-line" style="border-color:var(--ink-2)"></i>${esc(name(ref))} final</span>`;
  barChart($("chart-month"), { categories: months.map(monthName), series, markers: { name: `${name(ref)} final`, values: refFinal }, fmt: fmtInt, axisFmt: fmtInt });
  const neg = (x) => (x >= 0.5 ? "−" + fmtInt(x) : "0");
  const row = (label, a, rfin) => [label, fmtInt(a.otb), neg(a.base.lostExisting), "+" + fmtInt(a.base.gross), neg(a.base.lostLater), fmtInt(a.base.nights),
    `${fmtInt(a.conservative.nights)} – ${fmtInt(a.optimistic.nights)}`, fmtPct((100 * a.base.nights) / a.cap), fmtInt(rfin), fmtMoney(a.base.revenue)];
  const rows = months.map((m, i) => row(monthName(m), g[m], refFinal[i]));
  rows.push({ cls: "total", cells: row("Total", p.totals, refFinal.reduce((a, b) => a + b, 0)) });
  $("table-month").innerHTML = table(["Month", "On books", "Current that cancel", "New bookings", "New that cancel", "Projected", "Range", "Projected occupancy", `${name(ref)} final`, "Projected revenue"], rows);
  $("month-note").textContent = `Nights. Grey bars are the base projection; the line marks where ${name(ref)} finished. Cancellation rates used (current / new bookings): ` +
    months.map((m) => `${monthName(m)} ${(100 * p.rates[m].existing).toFixed(0)}% / ${(100 * p.rates[m].later).toFixed(0)}%`).join(", ") + ".";
}

function renderHistory(p) {
  const S = p.season, dates = core.seasons[S].as_of_dates;
  const h = P.history({ season: S, ...opts(), step: Math.max(1, Math.ceil(dates.length / 150)) });
  if (h.length < 2) {
    $("chart-hist").replaceChildren(); $("hist-legend").replaceChildren();
    $("hist-note").textContent = `Needs at least two report days for ${name(S)}; the line starts after the next daily update.`;
    return;
  }
  const pts = (f) => h.map((x) => ({ x: D(x.as_of), y: f(x), label: x.as_of }));
  const series = [
    { name: "Projected (base)", color: color(S), points: pts((x) => x.base.nights), width: 2.5 },
    { name: "Optimistic", color: color(S), points: pts((x) => x.optimistic.nights), width: 1, dash: "3 3" },
    { name: "Conservative", color: color(S), points: pts((x) => x.conservative.nights), width: 1, dash: "3 3" },
    { name: "On the books", color: "var(--muted)", points: pts((x) => x.otb), width: 2 },
  ];
  const done = P.complete(S);
  if (done) {
    const fin = P.actual(S, p.months, groupsArg()).nights;
    series.push({ name: `${name(S)} actual final`, color: "var(--ink-2)", points: [{ x: D(h[0].as_of), y: fin }, { x: D(h.at(-1).as_of), y: fin }], width: 1.5, dash: "6 3" });
  }
  $("hist-legend").innerHTML = series.map((s) => `<span><i class="key-line${s.dash ? " dash" : ""}" style="border-color:${s.color}"></i>${esc(s.name)}</span>`).join("");
  lineChart($("chart-hist"), { series, xDomain: [D(h[0].as_of), D(h.at(-1).as_of)], marker: D(p.as_of), fmt: fmtInt, axisFmt: fmtInt, endLabels: false,
    tooltipHead: (x) => `Projection made ${longDate(iso(x))}` });
  $("hist-note").textContent = done
    ? `What this method projected for ${name(S)} on each report day, against how it actually finished. Nights, selected months and sites.`
    : `What this method projected for ${name(S)} on each report day so far. Nights, selected months and sites.`;
}

function renderGroups(p) {
  const g = sumBy(p.cells, "group");
  const rows = P.groups.filter((x) => g[x]).map((x) => {
    const a = g[x];
    return [x, fmtInt(a.cap), fmtInt(a.otb), fmtPct((100 * a.otb) / a.cap), fmtInt(a.base.nights), fmtPct((100 * a.base.nights) / a.cap), fmtMoney(a.base.revenue), fmtAdr(a.base.revenue / a.base.nights)];
  });
  $("table-groups").innerHTML = table(["Site group", "Site-nights", "On books", "Occupancy now", "Projected", "Projected occupancy", "Projected revenue", "Avg rate"], rows);
}

// Backtest: project each season with a reference as if its finish were unknown, on the 15th of each month from
// eight months before it opens, and compare with how its finished months actually ended.
function renderAccuracy() {
  const rows = [];
  for (const S of projectable()) {
    const fin = finishedMonths(S).filter((m) => state.months.length === P.months(state.season).length || kindOf(S) !== kindOf(state.season) || state.months.includes(m));
    if (!fin.length) continue;
    const act = P.actual(S, fin, groupsArg());
    const lastMonth = P.months(S).find((x) => x.m === fin.at(-1));
    const label = fin.length === P.months(S).length ? name(S) : `${name(S)}, ${fin.map(monthName).join("–")} stays`;
    for (let d = addMonths(core.config[S].open.slice(0, 8) + "15", -8); d < lastMonth.from; d = addMonths(d, 1)) {
      const p = P.project({ season: S, as_of: d, months: fin, groups: groupsArg() });
      if (p.error) continue;
      const t = p.totals, within = act.nights >= t.conservative.nights && act.nights <= t.optimistic.nights;
      const est = p.refs.some((r) => core.seasons[r].estimated?.nights_before > p.ref_dates[r]);
      rows.push([label, `${longDate(d)} (from ${p.refs.map(name).join(" + ")}${est ? ", rebuilt" : ""})`, fmtInt(t.base.nights), fmtInt(act.nights), pctDiff(t.base.nights, act.nights),
        within ? "yes" : "no", fmtMoney(t.base.revenue), fmtMoney(act.revenue), pctDiff(t.base.revenue, act.revenue)]);
    }
  }
  $("table-acc").innerHTML = rows.length ? table(["Season", "Projection made", "Projected nights", "Actual", "Error", "Inside range?", "Projected revenue", "Actual", "Error"], rows) : "";
  $("acc-note").textContent = rows.length
    ? "This method run as if the outcome were unknown, using the season a year earlier, for the selected sites, with cancellations and rates at the reference. " +
      "Only finished months are compared (for a season still running, the months already over). \"Rebuilt\" means the reference season's books on that date were rebuilt from booking records. " +
      "Summer 2025 and Winter 2025-26 can't be tested: the seasons before them have no data. Each finished season adds rows."
    : "Needs a finished season with an earlier one before it.";
}

function table(head, rows) {
  return `<div class="table-wrap"><table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => {
    const cells = Array.isArray(r) ? r : r.cells;
    return `<tr${r.cls ? ` class="${r.cls}"` : ""}>${cells.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`;
  }).join("")}</tbody></table></div>`;
}

// default season: the one in progress today if it can be projected, else the newest that can
function defaultSeason() {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Denver" }), ids = projectable();
  return ids.find((s) => core.config[s].open <= today && today <= core.config[s].close) || ids.at(-1);
}
(async () => {
  try {
    const data = await load();
    core = new PacingCore(data.seasons, data.config, data.cancels, data.siteTypes);
    P = projector("all");
    window.__proj = P; // for checks
    if (!projectable().length) throw new Error("No season can be projected yet: it needs a finished season of the same kind before it.");
    buildFilters(); setSeason(defaultSeason()); render();
    let t; addEventListener("resize", () => { clearTimeout(t); t = setTimeout(render, 150); });
  } catch (e) {
    $("subtitle").innerHTML = `<span class="error">${esc(e.message)}</span>`;
  }
})();
