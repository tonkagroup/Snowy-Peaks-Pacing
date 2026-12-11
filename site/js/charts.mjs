// Shared SVG charts (bar with hover, line with crosshair) for the dashboard and projections pages.
const MONTH_NAME = { "01": "Jan", "02": "Feb", "03": "Mar", "04": "Apr", "05": "May", "06": "Jun", "07": "Jul", "08": "Aug", "09": "Sep", "10": "Oct", "11": "Nov", "12": "Dec" };
// ---------- charts (plain SVG) ----------
const SVGNS = "http://www.w3.org/2000/svg";
function el(tag, attrs = {}, parent) {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
}
function niceTicks(max, n = 4) {
  if (!(max > 0)) return [0, 1];
  const raw = max / n, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((s) => s * mag).find((s) => raw <= s);
  const out = []; for (let v = 0; v <= max + step * 0.001; v += step) out.push(v);
  if (out.at(-1) < max) out.push(out.at(-1) + step);
  return out;
}
const tip = document.getElementById("tooltip");
export function showTip(evt, head, rows) {
  tip.replaceChildren();
  const h = document.createElement("div"); h.className = "t-head"; h.textContent = head; tip.appendChild(h);
  for (const r of rows) {
    const row = document.createElement("div"); row.className = "t-row";
    const name = document.createElement("span"); name.className = "t-name";
    const key = document.createElement("i"); key.className = "key-line" + (r.dash ? " dash" : ""); key.style.borderColor = r.color;
    name.append(key, document.createTextNode(r.name));
    const v = document.createElement("b"); v.textContent = r.value;
    row.append(name, v); tip.appendChild(row);
  }
  tip.hidden = false;
  const pad = 14, w = tip.offsetWidth, hgt = tip.offsetHeight;
  let x = evt.clientX + pad, y = evt.clientY + pad;
  if (x + w > innerWidth - 8) x = evt.clientX - w - pad;
  if (y + hgt > innerHeight - 8) y = evt.clientY - hgt - pad;
  tip.style.left = x + "px"; tip.style.top = y + "px";
}
const hideTip = () => { tip.hidden = true; };

function frame(container, height) {
  const W = Math.max(320, container.clientWidth || 700), H = height;
  const m = { l: 56, r: 56, t: 12, b: 26 };
  container.replaceChildren();
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img" }, container);
  return { svg, W, H, m, iw: W - m.l - m.r, ih: H - m.t - m.b };
}
function yAxis(svg, f, ticks, y, axisFmt) {
  for (const t of ticks) {
    el("line", { x1: f.m.l, x2: f.W - f.m.r, y1: y(t), y2: y(t), class: t === 0 ? "baseline" : "gridline" }, svg);
    const tx = el("text", { x: f.m.l - 8, y: y(t) + 4, "text-anchor": "end", class: "tick" }, svg); tx.textContent = axisFmt(t);
    tx.setAttribute("style", "fill:var(--muted);font-size:11px");
  }
}

export function barChart(container, { categories, series, markers, fmt, axisFmt }) {
  const f = frame(container, 260), svg = f.svg;
  svg.setAttribute("aria-label", "Bar chart by month");
  const max = Math.max(0, ...series.flatMap((s) => s.values), ...markers.values.filter((v) => v != null));
  const ticks = niceTicks(max), top = ticks.at(-1);
  const y = (v) => f.m.t + f.ih * (1 - v / top);
  yAxis(svg, f, ticks, y, axisFmt);
  const band = f.iw / categories.length, bw = Math.min(24, (band * 0.6) / series.length), gap = 2;
  categories.forEach((c, i) => {
    const cx = f.m.l + band * i + band / 2, groupW = series.length * bw + (series.length - 1) * gap;
    const lbl = el("text", { x: cx, y: f.H - 8, "text-anchor": "middle" }, svg); lbl.textContent = c; lbl.setAttribute("style", "fill:var(--muted);font-size:11px");
    series.forEach((s, j) => {
      const v = s.values[i]; if (v == null) return;
      const x = cx - groupW / 2 + j * (bw + gap), h = Math.max(0, y(0) - y(v)), r = Math.min(4, h);
      // 4px rounded data end, square at the baseline
      const p = `M${x},${y(0)} V${y(v) + r} Q${x},${y(v)} ${x + r},${y(v)} H${x + bw - r} Q${x + bw},${y(v)} ${x + bw},${y(v) + r} V${y(0)} Z`;
      el("path", { d: p, fill: s.color, class: "bar" }, svg);
    });
    const mv = markers.values[i];
    if (mv != null) el("line", { x1: cx - groupW / 2 - 6, x2: cx + groupW / 2 + 6, y1: y(mv), y2: y(mv), stroke: "var(--ink-2)", "stroke-width": 2, "stroke-linecap": "round" }, svg);
    // hit target: the whole band
    const hit = el("rect", { x: f.m.l + band * i, y: f.m.t, width: band, height: f.ih, fill: "transparent", tabindex: 0 }, svg);
    const rows = () => [...series.map((s) => ({ name: s.name, color: s.color, value: fmt(s.values[i]) })), { name: markers.name, color: "var(--ink-2)", value: fmt(mv) }];
    hit.addEventListener("pointermove", (e) => showTip(e, c, rows()));
    hit.addEventListener("pointerleave", hideTip);
    hit.addEventListener("focus", () => { const b = hit.getBoundingClientRect(); showTip({ clientX: b.x + b.width / 2, clientY: b.y + 20 }, c, rows()); });
    hit.addEventListener("blur", hideTip);
  });
}

export function lineChart(container, { series, xDomain, marker, fmt, axisFmt, tooltipHead, endLabels = true }) {
  const f = frame(container, 300), svg = f.svg;
  svg.setAttribute("aria-label", "Line chart");
  const [x0, x1] = xDomain;
  const x = (t) => f.m.l + (f.iw * (t - x0)) / (x1 - x0);
  const pts = series.map((s) => ({ ...s, points: s.points.filter((p) => p.x >= x0 && p.x <= x1) }));
  const max = Math.max(0, ...pts.flatMap((s) => s.points.map((p) => p.y ?? 0)));
  const ticks = niceTicks(max), top = ticks.at(-1);
  const y = (v) => f.m.t + f.ih * (1 - v / top);
  yAxis(svg, f, ticks, y, axisFmt);
  // month ticks (every 2nd or 3rd label when narrow so names don't run together)
  const monthsSpan = (x1 - x0) / (30.4 * 864e5), every = Math.max(1, Math.ceil(monthsSpan / (f.iw / 46)));
  let k = 0;
  for (let d = new Date(x0); d.getTime() <= x1; d.setUTCMonth(d.getUTCMonth() + 1, 1)) {
    const t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); if (t < x0) continue;
    if (k++ % every) continue;
    el("line", { x1: x(t), x2: x(t), y1: f.m.t + f.ih, y2: f.m.t + f.ih + 4, class: "baseline" }, svg);
    const tx = el("text", { x: x(t) + 3, y: f.H - 8 }, svg); tx.textContent = MONTH_NAME[String(d.getUTCMonth() + 1).padStart(2, "0")];
    tx.setAttribute("style", "fill:var(--muted);font-size:11px");
  }
  if (marker != null) el("line", { x1: x(marker), x2: x(marker), y1: f.m.t, y2: f.m.t + f.ih, class: "marker-today" }, svg);
  for (const s of pts) {
    let d = "", pen = false;
    for (const p of s.points) {
      if (p.y == null) { pen = false; continue; }
      d += `${pen ? "L" : "M"}${x(p.x).toFixed(1)},${y(p.y).toFixed(1)}`; pen = true;
    }
    el("path", { d, fill: "none", stroke: s.color, "stroke-width": s.width || 2, "stroke-linejoin": "round", "stroke-linecap": "round", ...(s.dash ? { "stroke-dasharray": s.dash } : {}) }, svg);
    const last = [...s.points].reverse().find((p) => p.y != null);
    if (last) {
      if (!s.dash) el("circle", { cx: x(last.x), cy: y(last.y), r: 3, fill: s.color, stroke: "var(--surface)", "stroke-width": 2 }, svg);
      if (endLabels && pts.length <= 4 && !s.dash) { const t = el("text", { x: x(last.x) + 6, y: y(last.y) + 4, class: "endlabel" }, svg); t.textContent = s.name; t.setAttribute("style", "fill:var(--ink-2);font-size:12px"); }
    }
  }
  // crosshair + tooltip: snap to the nearest day, list every series at that x
  const cross = el("line", { y1: f.m.t, y2: f.m.t + f.ih, class: "crosshair", visibility: "hidden" }, svg);
  const hit = el("rect", { x: f.m.l, y: f.m.t, width: f.iw, height: f.ih, fill: "transparent" }, svg);
  // last point at or before t; nothing beyond where a line ends (e.g. the current season after today)
  const valueAt = (s, t) => { let v = null; for (const p of s.points) { if (p.x <= t) v = p; else break; } return v && t - s.points.at(-1).x > 2 * 864e5 ? null : v; };
  hit.addEventListener("pointermove", (e) => {
    const r = svg.getBoundingClientRect(), px = ((e.clientX - r.left) / r.width) * f.W;
    const t = Math.round((x0 + ((px - f.m.l) / f.iw) * (x1 - x0)) / 864e5) * 864e5;
    cross.setAttribute("x1", x(t)); cross.setAttribute("x2", x(t)); cross.setAttribute("visibility", "visible");
    showTip(e, tooltipHead(t), pts.map((s) => { const v = valueAt(s, t); return { name: s.name, color: s.color, dash: s.dash, hideEmpty: s.hideEmpty, value: v && v.y != null ? fmt(v.y) : "—" }; })
      .filter((r) => !(r.hideEmpty && r.value === "—")));
  });
  hit.addEventListener("pointerleave", () => { cross.setAttribute("visibility", "hidden"); hideTip(); });
}

