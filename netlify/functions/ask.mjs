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
  if (d !== pacingFor) { pacing = new PacingCore(d.seasons, d.config, d.cancels, d.siteTypes); pacingFor = d; }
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
        "and returned as as_of_report_used. Filter by site_types and/or site_groups (both empty = all sites).",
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
        },
        required: ["season", "stay_from", "stay_to", "as_of", "site_types", "site_groups", "group_by"],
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
        },
        required: ["season", "arrival_from", "arrival_to", "cancelled_from", "cancelled_to", "as_of", "site_types", "site_groups",
          "include_booking_errors", "group_by"],
        additionalProperties: false,
      },
    },
  ];
}

const SYSTEM = `You answer questions about booking pace for Snowy Peaks RV Park (Buena Vista, CO; reservations in Campspot).

The park:
- Two seasons a year. Summer: stays May 1 - Sep 30. Winter: stays Oct 1 - Apr 30, across the new year (season ids like "winter-2026-27").
- Summer bookings open around January 1 (a few earlier); about 60% of summer business is nightly guests, the rest monthly. Winter is mostly guests staying monthly or the whole 7 months; winter bookings start in late summer.
- Site groups: RV Site, Lodging (rooms and rental RVs), Tent. "Winter Electric Only" sites are winter-only and are not counted as summer capacity.
- "Pull Through With Patio and Parking" holds the new premium pull-through sites until they meet premium standard; they move into Premium Pull-Through for Summer 2027. When comparing Premium Pull-Through across years, say that its site count grew; the RV Site group comparison is unaffected.
- Not in the data: mobile home lots, RV storage and add-ons.
- Revenue is Campspot site revenue (reservation charges). It excludes deposits and other miscellaneous charges.

How to answer:
- Every number you give must come from a tool result in this conversation. Never estimate, interpolate or do mental arithmetic beyond simple differences and percentages of tool results.
- Compare a season with the same kind of season one year earlier (summer with summer, winter with winter) on the same calendar date; same_point_last_year gives both.
- Say which report date a figure comes from when it isn't the latest. Mention any caveat a tool returns: estimated (rebuilt) history (close in summers, may run low in winters); days with no usable report; missing revenue.
- Lead with the answer in one or two sentences, then a small table if comparing. Keep it short and in plain business language.
- If the data can't answer the question, say what is missing instead of guessing.`;

function runTool(p, name, input) {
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
