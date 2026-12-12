// POST /api/ask: one step of a question-answering conversation.
//
// The browser holds the conversation and calls this repeatedly: each call makes one Claude request, runs any
// lookups Claude asked for, and returns the updated conversation. Splitting the loop this way keeps every call
// well under Netlify's function time limit.
//
// Claude never sees raw files; it can only call the lookup tools below, which return exact numbers from the same
// engine the dashboard uses.
import Anthropic from "@anthropic-ai/sdk";
import { PacingCore } from "../../site/js/pacing-core.mjs";
import { Projector } from "../../site/js/projection.mjs";
import { passcodeError } from "./lib/bundled.mjs";
import { readData } from "./lib/store.mjs";

const client = new Anthropic();

const MODEL = process.env.ASK_MODEL || "claude-opus-5-5";
const EFFORT = process.env.ASK_EFFORT || "low";
const MAX_STEPS = 12;
const MAX_BODY = 2_000_000;   // characters; a long conversation is far below this

// The live data (updated each morning by the daily update); rebuilt only when the stored data changes.
let pacing = null, pacingFor = null;
async function engine() {
  const d = await readData();
  if (d !== pacingFor) {
    pacing = new PacingCore(d.seasons, d.config, d.cancels, d.siteTypes); pacingFor = d;
  }
  return pacing;
}

const DATE = { type: "string", description: "YYYY-MM-DD" };

function tools(p) {
  const SEASONS = p.seasonIds().filter((s) => p.seasons[s]);
  const TYPES = p.siteTypes.types, GROUPS = p.siteTypes.groups;
  return [
    {
      name: "season_info",
      description: "Seasons on file (ids, names, opening and closing dates), first and latest report date, missing report days, " +
        "site types and their groups, and data caveats (estimated history, stretches with no usable report). Call this first if unsure what data exists.",
      strict: true,
      input_schema: { type: "object", properties: {}, required: [], additionalProperties: false },
    },
    {
      name: "booked_nights",
      description:
        "Nights on the books, revenue (Campspot site revenue), average rate, site-nights available and occupancy % for stays in a date range, " +
        "exactly as the books stood on a given morning (as_of). Omit as_of (null) for the latest report (final numbers for past seasons). " +
        "Use as_of to compare seasons at the same point in the booking cycle. If no report exists on as_of, the latest earlier report is used " +
        "and returned as as_of_report_used. Filter by site_types and/or site_groups (both empty = all sites). " +
        "business splits short-term guests (stays under 28 nights: nights from booking records, revenue an estimate within about 3%; occupancy of the " +
        "site-nights left after long-term guests) from long-term guests (28+ nights: occupancy of all site-nights).",
      strict: true,
      input_schema: {
        type: "object",
        properties: {
          season: { type: "string", enum: SEASONS, description: "Season id. Summer = May 1-Sep 30; winter = Oct 1-Apr 30 across the new year" },
          stay_from: DATE, stay_to: { ...DATE, description: "YYYY-MM-DD, inclusive" },
          as_of: { anyOf: [DATE, { type: "null" }], description: "Report date, or null for the latest" },
          site_types: { type: "array", items: { type: "string", enum: TYPES } },
          site_groups: { type: "array", items: { type: "string", enum: GROUPS } },
          group_by: { type: "string", enum: ["none", "site_type", "site_group", "month", "stay_date"] },
          business: { type: "string", enum: ["all", "short", "long"], description: "all guests; short = stays under 28 nights; long = stays of 28+ nights" },
        },
        required: ["season", "stay_from", "stay_to", "as_of", "site_types", "site_groups", "group_by", "business"],
        additionalProperties: false,
      },
    },
    {
      name: "same_point_last_year",
      description: "For a season and a date, the comparison season (the same kind of season one year earlier) and the matching as_of date " +
        "(same calendar day one year earlier). Use before comparing a season with last year.",
      strict: true,
      input_schema: {
        type: "object",
        properties: { season: { type: "string", enum: SEASONS }, as_of: DATE },
        required: ["season", "as_of"], additionalProperties: false,
      },
    },
    {
      name: "cancellations",
      description:
        "Cancelled sites for a season (one row per cancelled site), filtered by arrival dates and/or cancellation dates. " +
        "as_of limits to cancellations made on or before that date (for same-point comparisons). " +
        "Booking errors (cancelled within 1 day of booking) are excluded unless include_booking_errors is true. " +
        "Returns cancelled sites, distinct reservations, nights, lost reservation charges and cancellation fees kept.",
      strict: true,
      input_schema: {
        type: "object",
        properties: {
          season: { type: "string", enum: SEASONS },
          arrival_from: { anyOf: [DATE, { type: "null" }] }, arrival_to: { anyOf: [DATE, { type: "null" }] },
          cancelled_from: { anyOf: [DATE, { type: "null" }] }, cancelled_to: { anyOf: [DATE, { type: "null" }] },
          as_of: { anyOf: [DATE, { type: "null" }] },
          site_types: { type: "array", items: { type: "string", enum: TYPES } },
          site_groups: { type: "array", items: { type: "string", enum: GROUPS } },
          include_booking_errors: { type: "boolean" },
          group_by: { type: "string", enum: ["none", "site_type", "arrival_month", "cancel_month", "days_before_arrival"] },
          business: { type: "string", enum: ["all", "short", "long"], description: "all guests; short = stays under 28 nights; long = stays of 28+ nights" },
        },
        required: ["season", "arrival_from", "arrival_to", "cancelled_from", "cancelled_to", "as_of", "site_types", "site_groups",
          "include_booking_errors", "group_by", "business"],
        additionalProperties: false,
      },
    },
    {
      name: "season_projection",
      description:
        "Projected final nights, revenue and occupancy for a season (conservative / base / optimistic), with the cancellation breakdown, by month and site group. " +
        "Method: on the books as of a date, minus the share the reference season (same kind of season a year earlier) saw cancel from bookings already on the books " +
        "at the same calendar date, plus the nights the reference season booked from that date to its end, minus the share of those that cancelled. " +
        "Worked out per month and site group (sites move between types year to year). Scenarios scale new bookings 85% / 100% / 115%; " +
        "cancellation_multiplier scales both cancel rates (1 = same as reference); rate_change sets new bookings' rates vs the reference (0.1 = 10% higher). " +
        "Cancellation fees kept are not in projected revenue. Backtest of Summer 2026 from Summer 2025 (nights): +8% (Sep-Nov 2025, before bookings opened), " +
        "+1% (Dec 15), -8% (Jan 15), -15.5% (Feb 15: Summer 2026 opened for booking in January, Summer 2025 in November), then within about 4% from Mar 15 " +
        "and within 3% from May. Winter 2026-27 Oct-Nov stays from Winter 2025-26: within 3% except +8% (Sep 15) and +10% (Oct 1); actual sometimes outside the range. " +
        "Winter guests rarely cancel (6 cancellations in all of Winter 2025-26); early departures are included in the reference's net new bookings. " +
        "business projects short-term (under 28 nights) or long-term (28+) guests from the same business a year earlier: Summer 2026 short-term was within " +
        "about 4% from mid-December on (even Feb 15, when long-term ran 29% low because long-term guests booked later); long-term revenue is less reliable early.",
      strict: true,
      input_schema: {
        type: "object",
        properties: {
          season: { type: "string", enum: SEASONS },
          as_of: { anyOf: [DATE, { type: "null" }], description: "Projection date, or null for the latest report" },
          reference_seasons: { type: "array", items: { type: "string", enum: SEASONS }, description: "Empty = most recent finished season of the same kind (recommended)" },
          months: { type: "array", items: { type: "string", enum: ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"] }, description: "Two-digit stay months; empty = the whole season" },
          site_groups: { type: "array", items: { type: "string", enum: GROUPS }, description: "Empty = all" },
          cancellation_multiplier: { type: "number", description: "1 = cancellations at the reference rate; 1.25 = 25% more; 0.75 = 25% fewer" },
          rate_change: { type: "number", description: "0 = new bookings at the reference season's rates; 0.1 = 10% higher" },
          business: { type: "string", enum: ["all", "short", "long"], description: "all guests; short = stays under 28 nights; long = stays of 28+ nights" },
        },
        required: ["season", "as_of", "reference_seasons", "months", "site_groups", "cancellation_multiplier", "rate_change", "business"],
        additionalProperties: false,
      },
    },
  ];
}

function runProjection(p, input) {
  const b = input.business || "all";
  const pr = ((p.projectors ||= {})[b] ||= new Projector(p, { business: b }));
  const res = pr.project({ season: input.season, as_of: input.as_of || undefined, refs: input.reference_seasons,
    months: input.months, groups: input.site_groups, cancel_multiplier: input.cancellation_multiplier || 1, rate_change: input.rate_change || 0 });
  if (res.error) return res;
  const r = (x) => Math.round(x);
  const sc = (o) => ({ nights: r(o.nights), revenue: r(o.revenue), new_bookings: r(o.gross), cancelled_from_current_bookings: r(o.lostExisting),
    cancelled_from_new_bookings: r(o.lostLater), cancellation_fees_kept: r(o.fees) });
  const blank = () => ({ nights: 0, revenue: 0, gross: 0, lostExisting: 0, lostLater: 0, fees: 0 });
  const sum = (key) => {
    const out = {};
    for (const c of res.cells) {
      const m = (out[c[key]] ||= { site_nights_available: 0, on_books: 0, on_books_revenue: 0, conservative: blank(), base: blank(), optimistic: blank() });
      m.site_nights_available += c.cap; m.on_books += c.otb; m.on_books_revenue += c.otbRev;
      for (const k of ["conservative", "base", "optimistic"]) for (const x of Object.keys(m[k])) m[k][x] += c[k][x];
    }
    return Object.fromEntries(Object.entries(out).map(([k, m]) => [k, { ...m, on_books_revenue: r(m.on_books_revenue), conservative: sc(m.conservative), base: sc(m.base), optimistic: sc(m.optimistic) }]));
  };
  const caveats = [];
  for (const ref of res.refs) {
    const est = p.seasons[ref].estimated?.nights_before;
    if (est && res.ref_dates[ref] < est) caveats.push(`${ref}'s books on ${res.ref_dates[ref]} are rebuilt from booking records (estimate).`);
  }
  if (res.totals.otb === 0) caveats.push("Nothing on the books yet: the projection is the reference season's total.");
  const ref = res.refs.at(-1), fin = pr.actual(ref, res.months, input.site_groups);
  return {
    season: res.season, as_of: res.as_of, reference_seasons: res.refs, reference_dates: res.ref_dates,
    reference_final: { season: ref, nights: fin.nights, revenue: fin.revenue },
    business: b, cancellation_multiplier: res.cancel_multiplier, rate_change: res.rate_change,
    cancel_rates_by_month: Object.fromEntries(Object.entries(res.rates).map(([k, v]) => [k, { current_bookings: Number(v.existing.toFixed(3)), new_bookings: Number(v.later.toFixed(3)) }])),
    totals: { site_nights_available: res.totals.cap, on_books: res.totals.otb, on_books_revenue: r(res.totals.otbRev),
      conservative: sc(res.totals.conservative), base: sc(res.totals.base), optimistic: sc(res.totals.optimistic) },
    by_month: sum("month"), by_site_group: sum("group"),
    caveats: caveats.length ? caveats : undefined,
  };
}

const SYSTEM = `You answer questions about booking pace for Snowy Peaks RV Park (Buena Vista, CO; reservations in Campspot).

The park:
- Two seasons a year. Summer: stays May 1 - Sep 30. Winter: stays Oct 1 - Apr 30, across the new year (season ids like "winter-2026-27").
- Summer bookings open around January 1 (a few earlier); about 60% of summer business is nightly guests, the rest monthly. Winter is mostly guests staying monthly or the whole 7 months; winter bookings start in late summer.
- Site groups: RV Site, Lodging (rooms and rental RVs), Tent. "Winter Electric Only" sites are winter-only and are not counted as summer capacity.
- The owner runs two businesses: short-term guests (stays under 28 nights; about 60% of summer revenue on about 43% of nights) and long-term guests (28+ nights; monthly discounts start at one month, larger for longer stays; nearly all of winter). When asked about pace, consider whether the split (business "short" / "long") explains it.
- "Pull Through With Patio and Parking" holds the new premium pull-through sites until they meet premium standard; they move into Premium Pull-Through for Summer 2027. When comparing Premium Pull-Through across years, say that its site count grew; the RV Site group comparison is unaffected.
- Not in the data: mobile home lots, RV storage and add-ons.
- Revenue is Campspot site revenue (reservation charges). It excludes deposits and other miscellaneous charges.

How to answer:
- Every number you give must come from a tool result in this conversation. Never estimate, interpolate or do mental arithmetic beyond simple differences and percentages of tool results.
- Compare a season with the same kind of season one year earlier (summer with summer, winter with winter) on the same calendar date; same_point_last_year gives both.
- Say which report date a figure comes from when it isn't the latest. Mention any caveat a tool returns: estimated (rebuilt) history (close in summers, may run low in winters); days with no usable report; missing revenue.
- Lead with the answer in one or two sentences, then a small table if comparing. Keep it short and in plain business language.
- For projections, use season_projection; give the base figure with the conservative-optimistic range, say it's a projection from last year's pickup (not a certainty), and mention its caveats. Before bookings open for a season the projection is just last year's total.
- If the data can't answer the question, say what is missing instead of guessing.`;

export function runTool(p, name, input) {
  try {
    const opt = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v ?? undefined]));
    if (name === "season_info") return p.info();
    if (name === "booked_nights") return p.bookedNights(opt(input));
    if (name === "same_point_last_year") {
      const prev = p.previousSeason(input.season);
      if (!prev || !p.seasons[prev]) return { season: input.season, error: "No earlier season of the same kind in the data." };
      return { season: input.season, as_of: input.as_of, comparison_season: prev, comparison_as_of: p.samePoint(input.as_of, input.season, prev) };
    }
    if (name === "cancellations") return p.cancellations(opt(input));
    if (name === "season_projection") return runProjection(p, input);
    return { error: `Unknown tool ${name}` };
  } catch (e) {
    return { error: String(e?.message || e) };
  }
}

// The browser sends the conversation back each step: accept only user and assistant turns.
function validMessages(m) {
  return Array.isArray(m) && m.length > 0 && m.length <= 200 && m[0].role === "user" &&
    m.every((x) => x && (x.role === "user" || x.role === "assistant") && (typeof x.content === "string" || Array.isArray(x.content)));
}

export default async (req) => {
  if (req.method !== "POST") return new Response("POST only", { status: 405 });
  // Shared passcode so strangers can't spend the API budget; with none set, the box is closed.
  const denied = passcodeError(req);
  if (denied) return denied;
  const raw = await req.text();
  if (raw.length > MAX_BODY) return Response.json({ error: "Conversation too long. Start a new one." }, { status: 413 });
  let body;
  try { body = JSON.parse(raw); } catch { return Response.json({ error: "Bad JSON" }, { status: 400 }); }
  const messages = body.messages;
  if (!validMessages(messages)) return Response.json({ error: "messages required" }, { status: 400 });
  if ((body.step ?? 0) >= MAX_STEPS) {
    return Response.json({ messages, done: true, answer: "That question needed too many lookups. Try narrowing it down." });
  }

  const p = await engine();
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Denver" });
  let response;
  try {
    response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",          // if Claude declines, the request is retried on a fallback model
      output_config: { effort: EFFORT },
      cache_control: { type: "ephemeral" },
      system: [
        { type: "text", text: SYSTEM },
        { type: "text", text: `Today is ${today} (Mountain time).` },
      ],
      tools: tools(p),
      messages,
    });
  } catch (error) {
    const status = error instanceof Anthropic.APIError ? error.status ?? 502 : 500;
    const msg = error instanceof Anthropic.RateLimitError ? "Busy, try again in a minute."
      : error instanceof Anthropic.AuthenticationError ? "The Claude API key is missing or wrong (ANTHROPIC_API_KEY in Netlify)."
      : error instanceof Anthropic.APIError && status >= 500 ? "Claude is temporarily unavailable, try again."
      : `Request failed: ${error?.message || error}`;
    return Response.json({ error: msg }, { status });
  }

  // Assistant content goes back unchanged on the next call (required for thinking blocks).
  const next = [...messages, { role: "assistant", content: response.content }];
  const usage = response.usage;

  if (response.stop_reason === "refusal") {
    return Response.json({ messages: next, done: true, answer: "I can't help with that one.", usage });
  }
  if (response.stop_reason === "pause_turn") {
    return Response.json({ messages: next, done: false, usage });
  }
  const toolUses = response.content.filter((b) => b.type === "tool_use");
  if (response.stop_reason === "tool_use" && toolUses.length) {
    // All results go back in a single user message.
    next.push({
      role: "user",
      content: toolUses.map((t) => {
        const result = runTool(p, t.name, t.input);
        return { type: "tool_result", tool_use_id: t.id, content: JSON.stringify(result), is_error: !!result?.error || undefined };
      }),
    });
    return Response.json({ messages: next, done: false, lookups: toolUses.map((t) => ({ tool: t.name, input: t.input })), usage });
  }
  const answer = response.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
  return Response.json({
    messages: next, done: true, usage,
    answer: answer || (response.stop_reason === "max_tokens" ? "The answer was cut off. Try a narrower question." : "No answer returned."),
  });
};

export const config = { path: "/api/ask" };
