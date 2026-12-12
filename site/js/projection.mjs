// Season projection, shared by the projections page and the question box (Grizzly's method, adapted to
// Snowy Peaks' summer and winter seasons).
//
// Worked out per stay month x site group (RV Site, Lodging, Tent). Site types are too unstable at Snowy Peaks to
// project one by one: types are renamed, sites move between them (the patio pull-throughs sold nothing until
// Winter 2026-27 and join Premium Pull-Through for Summer 2027) and winter-only capacity nearly tripled.
//
// From the reference season (the same kind of season a year earlier), at the same calendar date:
//   existing-book cancel rate = nights later cancelled from bookings already on the books / nights on the books
//   gross new bookings        = net change to the end of the season + all cancellations after that date
//                               (net change already includes stays shortened later, e.g. winter guests leaving early)
//   new-booking cancel rate   = nights cancelled from bookings made after that date / gross new bookings
// This season:
//   projected = on books now x (1 - existing cancel rate x C)
//             + gross new bookings (scaled, see `scale`) x D x (1 - new cancel rate x C)
//   capped at the group's site-nights. D = demand scenario (85% / 100% / 115%), C = cancellation setting.
// scale "nights": the reference season's new nights as they were; "fill": as fill-% points x this season's site
// count (Grizzly's choice). Snowy's site counts include sites that are rarely sold, so the backtest decides.
// Cancel rates are pooled across groups per month. Booking errors (cancelled within a day) are left out.
// Revenue: revenue on the books less the share expected to cancel + new nights x the rate the reference season's
// late bookings came in at x (1 + rate_change), the owner's expected rate change. Grizzly also scaled by this
// season's rate vs the reference at the same point ("overall"); at Snowy the first bookings are short, high-rate
// stays ($95 a night against $45 later), which made that factor swing wildly, and the backtest was better without it.

export const SCENARIOS = { conservative: 0.85, base: 1, optimistic: 1.15 };
export const DEFAULT_SCALE = "nights";
export const DEFAULT_UNIT = "group";

const iso = (t) => new Date(t).toISOString().slice(0, 10);
const D = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
const addDays = (s, n) => iso(D(s) + n * 864e5);
const MONTH_NAME = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const monthName = (m) => MONTH_NAME[+m - 1];

export class Projector {
  // business: "all" | "short" (stays under 28 nights) | "long": each projected from the same business a year earlier
  constructor(core, { scale = DEFAULT_SCALE, unit = DEFAULT_UNIT, rateMode = "off", business = "all" } = {}) {
    this.core = core; this.scale = scale; this.unit = unit; this.rateMode = rateMode; this.business = business;
    this.cache = new Map(); this.cxCache = new Map(); this.statCache = new Map();
    this.groups = core.siteTypes.groups;
    // cancellations split into nights per season and stay month (a stay can cross a month or season boundary)
    const seasonOf = (stay) => Object.keys(core.config).find((k) => core.config[k].open <= stay && stay <= core.config[k].close);
    this.cx = {};
    for (const c of core.cancels) {
      if (c.booking_error) continue;
      if (business !== "all" && (business === "short") !== (c.nights < 28)) continue;
      const group = core.siteTypes.groupOf[c.site_type];
      if (!this.groups.includes(group)) continue;
      const per = {};
      for (let t = D(c.arrival); t < D(c.departure); t += 864e5) {
        const stay = iso(t), s = seasonOf(stay); if (!s) continue;
        const k = `${s}|${stay.slice(0, 7)}`; per[k] = (per[k] || 0) + 1;
      }
      const all = Object.values(per).reduce((a, b) => a + b, 0) || 1;
      for (const [k, n] of Object.entries(per)) {
        const [s, ym] = k.split("|");
        (this.cx[s] ||= []).push({ unit: this.unit === "group" ? group : c.site_type, ym, nights: n,
          booked: c.booking_date || "0000", cancelled: c.cancel_date, fee: (c.fee * n) / all });
      }
    }
  }

  // The season's stay months: [{ m: "05", ym: "2026-05", from, to }]
  months(season) {
    const { open, close } = this.core.config[season], out = [];
    for (let t = D(open); iso(t) <= close;) {
      const from = iso(t), y = +from.slice(0, 4), mo = +from.slice(5, 7);
      const to = [iso(Date.UTC(y, mo, 0)), close].sort()[0];
      out.push({ m: from.slice(5, 7), ym: from.slice(0, 7), from, to });
      t = Date.UTC(y, mo, 1);
    }
    return out;
  }
  _month(season, m) { return this.months(season).find((x) => x.m === m); }
  _typesOf(season, unit) {
    const kind = season.split("-")[0], st = this.core.siteTypes;
    const ts = this.unit === "group" ? st.types.filter((t) => st.groupOf[t] === unit) : [unit];
    return ts.filter((t) => !st.openIn[t] || st.openIn[t].includes(kind));
  }
  units(season) {
    if (this.unit === "group") return this.groups;
    return Object.keys(this.core.seasons[season]?.series || {}).filter((t) => this._typesOf(season, t).length);
  }

  _curve(season, unit, m) {
    const k = `${season}|${unit}|${m}`;
    if (!this.cache.has(k)) {
      const mo = this._month(season, m);
      const pts = this.core.curve({ season, stay_from: mo.from, stay_to: mo.to, site_types: this._typesOf(season, unit), business: this.business });
      this.cache.set(k, { dates: pts.map((p) => p.as_of), n: pts.map((p) => p.nights), rev: pts.map((p) => p.revenue), noRev: pts.map((p) => p.nights_without_revenue) });
    }
    return this.cache.get(k);
  }
  _at(c, date) {
    let lo = 0, hi = c.dates.length - 1, i = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (c.dates[m] <= date) { i = m; lo = m + 1; } else hi = m - 1; }
    return i < 0 ? null : { n: c.n[i], rev: c.rev[i], noRev: c.noRev[i] };
  }
  _final(c) { const i = c.dates.length - 1; return i < 0 ? null : { n: c.n[i], rev: c.rev[i], noRev: c.noRev[i] }; }
  _cap(season, unit, m) {
    const mo = this._month(season, m), s = this.core.seasons[season]; let cap = 0;
    for (const t of this._typesOf(season, unit)) for (const [stay, n] of Object.entries(s?.sites[t] || {})) if (stay >= mo.from && stay <= mo.to) cap += n;
    return cap;
  }
  // Cancellations in season `r` made after `date`, by unit|month, split by whether the booking existed on `date`.
  _cancelsAfter(r, date) {
    const k = `${r}|${date}`;
    if (!this.cxCache.has(k)) {
      const out = {};
      for (const c of this.cx[r] || []) {
        if (c.cancelled <= date) continue;
        const a = (out[`${c.unit}|${c.ym.slice(5, 7)}`] ||= { existing: 0, later: 0, fee: 0 });
        if (c.booked <= date) a.existing += c.nights; else a.later += c.nights;
        a.fee += c.fee;
      }
      this.cxCache.set(k, out);
    }
    return this.cxCache.get(k);
  }

  // A season is complete once a report more than 7 days after its close is in (the settled point).
  complete(season) {
    const s = this.core.seasons[season]; return !!s && s.as_of_dates.at(-1) > addDays(this.core.config[season].close, 7);
  }
  // Earlier seasons of the same kind that are complete and have a report by the same calendar point.
  availableRefs(season, asOf) {
    const kind = season.split("-")[0];
    return this.core.seasonIds(kind).filter((r) => this.core.config[r].open < this.core.config[season].open &&
      this.core.seasons[r] && this.complete(r) && (this.business === "all" || this.core.seasons[r].short) && this.core.seasons[r].as_of_dates[0] <= this.core.samePoint(asOf, season, r));
  }
  refDate(season, asOf, r) { return this.core.samePoint(asOf, season, r); }

  // Per reference season and month: cancel rates pooled across all units, plus per-unit gross pickup.
  _refStats(r, refDate) {
    const key = `${r}|${refDate}`;
    if (this.statCache.has(key)) return this.statCache.get(key);
    const cx = this._cancelsAfter(r, refDate), byMonth = {}, byCell = {};
    for (const unit of this.units(r)) for (const { m } of this.months(r)) {
      const c = this._curve(r, unit, m), fin = this._final(c); if (!fin) continue;
      const at = this._at(c, refDate) || { n: 0, rev: 0, noRev: 0 }, capR = this._cap(r, unit, m);
      const x = cx[`${unit}|${m}`] || { existing: 0, later: 0, fee: 0 };
      const net = fin.n - at.n, gross = Math.max(0, net + x.existing + x.later);
      const b = (byMonth[m] ||= { onBooks: 0, existingCx: 0, gross: 0, laterCx: 0, fee: 0 });
      b.onBooks += at.n; b.existingCx += x.existing; b.gross += gross; b.laterCx += x.later; b.fee += x.fee;
      const knownFinal = fin.n - fin.noRev;
      const pickAdr = fin.noRev === 0 && at.noRev === 0 && net >= 20 ? (fin.rev - at.rev) / net : knownFinal > 0 ? fin.rev / knownFinal : null;
      byCell[`${unit}|${m}`] = { capR, gross, net, pickAdr, refFinal: fin.n };
    }
    for (const b of Object.values(byMonth)) {
      b.existingRate = b.onBooks ? Math.min(1, b.existingCx / b.onBooks) : 0;
      b.laterRate = b.gross ? Math.min(1, b.laterCx / b.gross) : 0;
      b.feePerNight = b.existingCx + b.laterCx ? b.fee / (b.existingCx + b.laterCx) : 0;
    }
    const out = { byMonth, byCell };
    this.statCache.set(key, out);
    return out;
  }

  // months: two-digit months ("05"), empty = the whole season; groups: site groups, empty = all.
  project({ season, as_of, refs, months, groups, cancel_multiplier = 1, rate_change = 0 }) {
    season = String(season);
    const s = this.core.seasons[season];
    if (!s || !this.core.config[season]) return { error: `No data for season ${season}.` };
    if (this.business !== "all" && !s.short) return { error: `No short-term / long-term split for ${season} yet.` };
    const asOf = as_of || s.as_of_dates.at(-1);
    if (s.as_of_dates[0] > asOf) return { error: `No ${season} report on or before ${asOf}. First report: ${s.as_of_dates[0]}.` };
    const avail = this.availableRefs(season, asOf);
    const wanted = refs === "all" ? avail : refs?.length ? refs.map(String) : avail.slice(-1);
    const useRefs = wanted.filter((r) => avail.includes(r));
    if (!useRefs.length) return { error: `No completed earlier ${season.split("-")[0]} season has a report by the same point (${asOf}). Available: ${avail.join(", ") || "none"}.` };
    const allMonths = this.months(season).map((x) => x.m);
    const ms = months?.length ? allMonths.filter((m) => months.includes(m)) : allMonths;
    const wantGroups = groups?.length ? groups : this.groups;
    const unitList = this.units(season).filter((u) => wantGroups.includes(this.unit === "group" ? u : this.core.siteTypes.groupOf[u]));
    const C = cancel_multiplier;
    const stats = useRefs.map((r) => this._refStats(r, this.refDate(season, asOf, r)));
    const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
    const rates = Object.fromEntries(ms.map((m) => {
      const st = stats.filter((x) => x.byMonth[m]).map((x) => x.byMonth[m]);
      return [m, { existing: avg(st.map((x) => x.existingRate)), later: avg(st.map((x) => x.laterRate)), feePerNight: avg(st.map((x) => x.feePerNight)) }];
    }));
    const rateFactor = this._rateFactor(season, asOf, useRefs, ms, unitList) * (1 + rate_change);

    const cells = [];
    for (const unit of unitList) for (const m of ms) {
      const capNow = this._cap(season, unit, m); if (!capNow) continue;
      const now = this._at(this._curve(season, unit, m), asOf) || { n: 0, rev: 0, noRev: 0 };
      const per = stats.map((st) => st.byCell[`${unit}|${m}`]).filter((x) => x && (this.scale === "nights" || x.capR));
      const group = this.unit === "group" ? unit : this.core.siteTypes.groupOf[unit];
      const grossBase = per.length ? avg(per.map((x) => (this.scale === "fill" ? (x.gross / x.capR) * capNow : x.gross))) : 0;
      const adrs = per.filter((x) => x.pickAdr != null).map((x) => x.pickAdr);
      const pickAdr = adrs.length ? avg(adrs) : now.n ? now.rev / now.n : 0;
      const rE = Math.min(1, rates[m].existing * C), rL = Math.min(1, rates[m].later * C);
      const lostExisting = now.n * rE;
      const out = { unit, group, month: m, cap: capNow, otb: now.n, otbRev: now.rev, rateExisting: rE, rateLater: rL, noReference: !per.length };
      for (const [name, mult] of Object.entries(SCENARIOS)) {
        const gross = grossBase * mult, lostLater = gross * rL;
        const nights = Math.max(0, Math.min(Math.max(capNow, now.n), now.n - lostExisting + gross - lostLater));
        const kept = nights - (now.n - lostExisting); // nights from new bookings after the capacity cap
        out[name] = {
          nights, gross, lostExisting, lostLater, cancelledNights: lostExisting + lostLater,
          revenue: now.rev * (1 - rE) + kept * pickAdr * rateFactor,
          fees: (lostExisting + lostLater) * rates[m].feePerNight,
        };
      }
      cells.push(out);
    }
    return { season, as_of: asOf, refs: useRefs, ref_dates: Object.fromEntries(useRefs.map((r) => [r, this.refDate(season, asOf, r)])),
      rate_factor: rateFactor, rate_change, cancel_multiplier: C, months: ms, rates, cells, totals: total(cells) };
  }

  _rateFactor(season, asOf, refs, months, units) {
    const sum = (y, date) => {
      let n = 0, rev = 0, noRev = 0;
      for (const u of units) for (const m of months) {
        if (!this._month(y, m)) continue;
        const v = this._at(this._curve(y, u, m), date); if (v) { n += v.n; rev += v.rev; noRev += v.noRev; }
      }
      return n - noRev >= min ? rev / (n - noRev) : null; // rate over nights that have revenue data
    };
    // Early bookings are mostly short, high-rate stays, so the rate is compared only once a fair share of the
    // reference season's nights is on the books (guarded mode).
    let min = 50;
    if (this.rateMode === "guarded") {
      let fin = 0;
      for (const r of refs) for (const u of units) for (const m of months) { const f = this._month(r, m) && this._final(this._curve(r, u, m)); if (f) fin += f.n; }
      min = Math.max(50, (0.3 * fin) / refs.length);
    }
    if (this.rateMode === "off") return 1;
    const now = sum(season, asOf); if (!now) return 1;
    const f = refs.map((r) => sum(r, this.refDate(season, asOf, r))).filter(Boolean).map((a) => now / a);
    return f.length ? f.reduce((a, b) => a + b, 0) / f.length : 1;
  }

  // The projection as it would have been made on each report day (every `step`th day, plus the last).
  history({ season, refs, months, groups, cancel_multiplier, rate_change, step = 1 }) {
    const dates = this.core.seasons[String(season)].as_of_dates, out = [];
    const idx = []; for (let i = 0; i < dates.length; i += step) idx.push(i);
    if (idx.at(-1) !== dates.length - 1) idx.push(dates.length - 1);
    for (const i of idx) {
      const p = this.project({ season, as_of: dates[i], refs, months, groups, cancel_multiplier, rate_change });
      if (!p.error) out.push({ as_of: dates[i], ...p.totals, refs: p.refs });
    }
    return out;
  }

  // Final nights and revenue of a season (latest report) for the chosen months and groups.
  actual(season, months, groups) {
    let n = 0, rev = 0, noRev = 0, cap = 0;
    const wantGroups = groups?.length ? groups : this.groups;
    for (const mo of this.months(season)) {
      if (months?.length && !months.includes(mo.m)) continue;
      const r = this.core.bookedNights({ season, stay_from: mo.from, stay_to: mo.to, site_groups: wantGroups, business: this.business }).rows?.[0];
      if (r) { n += r.nights; rev += r.revenue; noRev += r.nights_without_revenue_data || 0; cap += r.site_nights_available; }
    }
    return { nights: n, revenue: rev, adr: n - noRev > 0 ? rev / (n - noRev) : null, fill: cap ? (100 * n) / cap : null, cap };
  }
}

function total(cells) {
  const t = { cap: 0, otb: 0, otbRev: 0 };
  const keys = ["nights", "gross", "lostExisting", "lostLater", "cancelledNights", "revenue", "fees"];
  for (const k of Object.keys(SCENARIOS)) t[k] = Object.fromEntries(keys.map((x) => [x, 0]));
  for (const c of cells) {
    t.cap += c.cap; t.otb += c.otb; t.otbRev += c.otbRev;
    for (const k of Object.keys(SCENARIOS)) for (const x of keys) t[k][x] += c[k][x];
  }
  return t;
}
