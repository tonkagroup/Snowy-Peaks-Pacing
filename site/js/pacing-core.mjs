// Exact lookups over the compact season files. Shared by the dashboard (browser) and the
// question box (Netlify function), so charts and answers always agree. Tested against the full dataset.

// Site types and groups come from site_types.json (the same list the Python importer uses).
export function siteTypeIndex(siteTypes) {
  const imported = (g) => siteTypes.groups[g]?.import !== false;
  const types = siteTypes.types.filter((t) => imported(t.group)).map((t) => t.name);
  const groupOf = Object.fromEntries(siteTypes.types.map((t) => [t.name, t.group]));
  const groups = [...new Set(siteTypes.types.filter((t) => imported(t.group)).map((t) => t.group))];
  // Season kinds a type is open in ("summer", "winter"); a type with no list is open in every season.
  const openIn = Object.fromEntries(siteTypes.types.filter((t) => t.seasons).map((t) => [t.name, t.seasons]));
  return { types, groupOf, groups, openIn };
}

export class PacingCore {
  // seasons: {"summer-2026": season_summer-2026.json, ...}; config: seasons.json; cancels: cancels.json;
  // siteTypes: site_types.json
  constructor(seasons, config, cancels, siteTypes) {
    this.seasons = seasons;
    this.config = Object.fromEntries(Object.entries(config).filter(([k]) => !k.startsWith("_")));
    this.cancels = cancels.rows.map((r) => Object.fromEntries(cancels.columns.map((k, i) => [k, r[i]])));
    this.siteTypes = siteTypeIndex(siteTypes);
  }

  // Season ids in date order, optionally only one kind ("summer" or "winter").
  seasonIds(kind) {
    return Object.keys(this.config).filter((k) => !kind || k.startsWith(kind))
      .sort((a, b) => this.config[a].open.localeCompare(this.config[b].open));
  }

  // The same season one year earlier (summer-2026 -> summer-2025, winter-2026-27 -> winter-2025-26).
  previousSeason(season) {
    const kind = String(season).split("-")[0], ids = this.seasonIds(kind), k = ids.indexOf(String(season));
    return k > 0 ? ids[k - 1] : null;
  }

  // The as-of date in `toSeason` at the same calendar point as `asOf` in `fromSeason`
  // (shifted by whole years between the two seasons' opening dates; Feb 29 becomes Feb 28).
  samePoint(asOf, fromSeason, toSeason) {
    const years = Number(this.config[toSeason].open.slice(0, 4)) - Number(this.config[fromSeason].open.slice(0, 4));
    const y = Number(asOf.slice(0, 4)) + years, md = asOf.slice(5);
    const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    return `${y}-${md === "02-29" && !leap ? "02-28" : md}`;
  }

  // Site types for a request: explicit types, plus every type in the named groups.
  _types(s, site_types, site_groups) {
    const fromGroups = (site_groups || []).flatMap((g) => this.siteTypes.types.filter((t) => this.siteTypes.groupOf[t] === g));
    const wanted = [...new Set([...(site_types || []), ...fromGroups])];
    return wanted.length ? wanted : Object.keys(s.series);
  }

  info() {
    const out = { site_types: this.siteTypes.types, site_groups: Object.fromEntries(this.siteTypes.groups.map((g) =>
      [g, this.siteTypes.types.filter((t) => this.siteTypes.groupOf[t] === g)])), seasons: {} };
    for (const [y, s] of Object.entries(this.seasons)) {
      out.seasons[y] = {
        ...(this.config[y] || {}),
        first_report: s.as_of_dates[0],
        latest_report: s.as_of_dates.at(-1),
        report_days: s.as_of_dates.length,
        missing_report_days: missingDays(s.as_of_dates),
        estimated: s.estimated
          ? `Report days before ${s.estimated.nights_before} are rebuilt from Campspot booking records and corrected against the real reports: ` +
            `an estimate. Checked against held-back real reports it was within about 1% on average in summers and Winter 2026-27, ` +
            `but about 8% low (worst 17%) in Winter 2025-26, so winter estimates may understate the books` +
            (s.estimated.revenue_before ? `; revenue before ${s.estimated.revenue_before} is estimated as nights x the final rate.` : ".")
          : undefined,
        no_usable_report: s.gaps?.length
          ? s.gaps.map(([a, b]) => `No usable report between ${a} and ${b}: figures for days in between are the ${a} report carried forward.`)
          : undefined,
      };
    }
    out.cancellation_history = {
      first_cancel: this.cancels[0]?.cancel_date,
      last_cancel: this.cancels.at(-1)?.cancel_date,
    };
    return out;
  }

  // Index of the latest report on or before asOf (or the latest report if asOf is omitted).
  _reportIndex(season, asOf) {
    const dates = season.as_of_dates;
    if (!asOf) return dates.length - 1;
    let lo = 0, hi = dates.length - 1, ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (dates[mid] <= asOf) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
  }

  // Nights, revenue, rate and fill % on the books as of a day, for stay dates stay_from..stay_to (both included).
  // group_by: none | month | stay_date | site_type | site_group
  bookedNights({ season, stay_from, stay_to, as_of, site_types, site_groups, group_by = "none" }) {
    const s = this.seasons[String(season)];
    if (!s) return { error: `No data for season ${season}. Available: ${Object.keys(this.seasons).join(", ")}` };
    const i = this._reportIndex(s, as_of);
    if (i < 0) return { season, error: `No report on or before ${as_of}. First report for ${season} is ${s.as_of_dates[0]}; before that nothing was on the books in the data.` };
    const types = this._types(s, site_types, site_groups);
    const groups = {};
    let revenueMissing = false;
    const kind = String(season).split("-")[0];
    for (const t of types) {
      const byStay = s.series[t];
      if (!byStay) continue;
      const open = !this.siteTypes.openIn[t] || this.siteTypes.openIn[t].includes(kind);
      for (const [stay, entries] of Object.entries(byStay)) {
        if (stay < stay_from || stay > stay_to) continue;
        const e = lastAtOrBefore(entries, i);
        const nights = e ? e[1] : 0;
        const rev = e ? e[2] : 0;
        const key = group_by === "site_type" ? t : group_by === "site_group" ? (this.siteTypes.groupOf[t] || "Other")
          : group_by === "month" ? stay.slice(0, 7)
          : group_by === "stay_date" ? stay : "total";
        const g = (groups[key] ||= { nights: 0, revenue: 0, capacity: 0, nightsNoRev: 0 });
        g.nights += nights;
        // nights with no revenue data (a zero-night row with no revenue is not missing anything)
        if (rev === null) { if (nights > 0) { revenueMissing = true; g.nightsNoRev += nights; } } else g.revenue += rev / 100;  // stored in cents
        if (open) g.capacity += s.sites[t]?.[stay] ?? 0;  // winter-only sites are not summer capacity
      }
    }
    const rows = Object.entries(groups).sort().map(([k, g]) => ({
      group: k,
      nights: g.nights,
      revenue: Math.round(g.revenue),
      adr: g.nights - g.nightsNoRev > 0 ? round2(g.revenue / (g.nights - g.nightsNoRev)) : null,
      nights_without_revenue_data: g.nightsNoRev || undefined,
      site_nights_available: g.capacity,
      fill_pct: g.capacity ? round1((100 * g.nights) / g.capacity) : null,
    }));
    return {
      season, season_name: this.config[season]?.name, stay_from, stay_to,
      site_types: site_types?.length ? site_types : "all", site_groups: site_groups?.length ? site_groups : undefined,
      as_of_requested: as_of || "latest", as_of_report_used: s.as_of_dates[i],
      revenue_complete: !revenueMissing,
      revenue_note: revenueMissing ? "Some nights in this range have no revenue data; revenue and ADR cover only the nights that have it." : undefined,
      rows,
    };
  }

  // Totals on the books for every report day of a season (the booking curve), for stays in
  // [stay_from, stay_to] and the chosen site types. One pass over each series' change points.
  curve({ season, stay_from, stay_to, site_types, site_groups }) {
    const s = this.seasons[String(season)];
    if (!s) return [];
    const n = s.as_of_dates.length;
    const dN = new Float64Array(n + 1), dR = new Float64Array(n + 1), dX = new Float64Array(n + 1);
    const types = this._types(s, site_types, site_groups);
    for (const t of types) {
      for (const [stay, entries] of Object.entries(s.series[t] || {})) {
        if (stay < stay_from || stay > stay_to) continue;
        let pn = 0, pr = 0, px = 0;
        for (const [i, nights, rev] of entries) {
          const r = rev === null ? 0 : rev / 100, x = rev === null ? nights : 0;
          dN[i] += nights - pn; dR[i] += r - pr; dX[i] += x - px;
          pn = nights; pr = r; px = x;
        }
      }
    }
    const out = [];
    let N = 0, R = 0, X = 0;
    for (let i = 0; i < n; i++) {
      N += dN[i]; R += dR[i]; X += dX[i];
      out.push({ as_of: s.as_of_dates[i], nights: Math.round(N), revenue: Math.round(R), nights_without_revenue: Math.round(X) });
    }
    return out;
  }

  cancellations({ season, arrival_from, arrival_to, cancelled_from, cancelled_to, as_of, site_types, site_groups,
                  include_booking_errors = false, group_by = "none" }) {
    const cutoff = as_of || cancelled_to;
    if (site_groups?.length) site_types = [...(site_types || []), ...site_groups.flatMap((g) =>
      this.siteTypes.types.filter((t) => this.siteTypes.groupOf[t] === g))];
    const rows = this.cancels.filter((c) =>
      c.season === String(season) &&
      (!arrival_from || c.arrival >= arrival_from) && (!arrival_to || c.arrival <= arrival_to) &&
      (!cancelled_from || c.cancel_date >= cancelled_from) && (!cutoff || c.cancel_date <= cutoff) &&
      (!site_types?.length || site_types.includes(c.site_type)) &&
      (include_booking_errors || !c.booking_error));
    const groups = {};
    for (const c of rows) {
      const key = group_by === "site_type" ? c.site_type : group_by === "arrival_month" ? c.arrival.slice(0, 7)
        : group_by === "cancel_month" ? c.cancel_date.slice(0, 7)
        : group_by === "days_before_arrival" ? daysBucket(c.days_before_arrival) : "total";
      const g = (groups[key] ||= { sites: 0, reservations: new Set(), nights: 0, lost_charges: 0, fees_kept: 0 });
      g.sites++; g.reservations.add(c.reservation); g.nights += c.nights;
      g.lost_charges += c.charges; g.fees_kept += c.fee;
    }
    return {
      season, filters: { arrival_from, arrival_to, cancelled_from, cancelled_to: cutoff, site_types: site_types || "all" },
      booking_errors_excluded: !include_booking_errors,
      rows: Object.entries(groups).sort().map(([k, g]) => ({
        group: k, cancelled_sites: g.sites, reservations: g.reservations.size, nights: g.nights,
        lost_charges: Math.round(g.lost_charges), fees_kept: Math.round(g.fees_kept),
      })),
    };
  }
}

function lastAtOrBefore(entries, i) {
  let lo = 0, hi = entries.length - 1, ans = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (entries[mid][0] <= i) { ans = entries[mid]; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

function missingDays(dates) {
  const out = [];
  for (let k = 1; k < dates.length; k++) {
    const a = new Date(dates[k - 1] + "T00:00:00Z"), b = new Date(dates[k] + "T00:00:00Z");
    for (let d = new Date(a.getTime() + 864e5); d < b; d = new Date(d.getTime() + 864e5)) out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

function daysBucket(d) {
  for (const [lim, label] of [[7, "0-6 days"], [32, "7-31 days"], [61, "32-60 days"], [91, "61-90 days"], [181, "91-180 days"]])
    if (d < lim) return label;
  return "181+ days";
}

const round1 = (x) => Math.round(x * 10) / 10;
const round2 = (x) => Math.round(x * 100) / 100;
