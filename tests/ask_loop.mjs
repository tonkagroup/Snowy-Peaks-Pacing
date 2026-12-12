// Exercises /api/ask end to end against a local stand-in for the Claude API (no real calls, no cost).
// Step 1: the fake model asks for three lookups; step 2: it answers. Checks the tool results carry the same numbers
// the engine gives directly, and the request settings.
import http from "node:http";
import { Pacing } from "../netlify/functions/lib/pacing.mjs";

const requests = [];
const LOOKUPS = [
  { type: "tool_use", id: "tu_1", name: "booked_nights", input: { season: "summer-2026", stay_from: "2026-08-01", stay_to: "2026-08-15", as_of: "2026-03-01", site_types: [], site_groups: ["RV Site"], group_by: "none" } },
  { type: "tool_use", id: "tu_2", name: "same_point_last_year", input: { season: "summer-2026", as_of: "2026-03-01" } },
  { type: "tool_use", id: "tu_3", name: "cancellations", input: { season: "winter-2025-26", arrival_from: null, arrival_to: null, cancelled_from: null, cancelled_to: null, as_of: null, site_types: [], site_groups: [], include_booking_errors: false, group_by: "none" } },
];
const server = http.createServer((req, res) => {
  let body = ""; req.on("data", (c) => (body += c));
  req.on("end", () => {
    const sent = JSON.parse(body); requests.push(sent);
    const toolStep = typeof sent.messages.at(-1).content === "string";
    const content = toolStep ? [{ type: "thinking", thinking: "", signature: "sig" }, ...LOOKUPS]
      : [{ type: "text", text: "Summer 2026 RV sites were behind Summer 2025 for Aug 1-15 on Mar 1." }];
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ id: "msg_x", type: "message", role: "assistant", model: sent.model, content,
      stop_reason: toolStep ? "tool_use" : "end_turn", usage: { input_tokens: 10, output_tokens: 5 } }));
  });
});
await new Promise((r) => server.listen(0, r));
process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${server.address().port}`;
process.env.ANTHROPIC_API_KEY = "test-key";
// no stored daily-update data: the function falls back to the files bundled with the deploy
process.env.PACING_LOCAL_STORE = `/tmp/ask-loop-no-store-${process.pid}.json`;
const { default: ask } = await import("../netlify/functions/ask.mjs");
const engine = new Pacing(new URL("../data", import.meta.url).pathname);

const call = (body, pass = "pw") => ask(new Request("http://x/api/ask", {
  method: "POST", headers: { "x-ask-passcode": pass }, body: JSON.stringify(body) })).then(async (r) => ({ status: r.status, json: await r.json() }));

let fail = 0; const check = (ok, msg) => { console.log(ok ? "ok  " : "FAIL", msg); if (!ok) fail++; };
const q = { messages: [{ role: "user", content: "Aug 1-15 RV vs last year on Mar 1?" }], step: 0 };

delete process.env.ASK_PASSCODE;
check((await call(q)).status === 503, "no passcode set: question box closed");
process.env.ASK_PASSCODE = "pw";
check((await call(q, "wrong")).status === 401, "wrong passcode rejected");
check((await call({ messages: [{ role: "system", content: "x" }] })).status === 400, "system-role message from the browser rejected");
check(requests.length === 0, "no Claude request made for rejected calls");

const s1 = await call(q);
check(s1.status === 200 && s1.json.done === false, "step 1 asks for lookups");
const results = s1.json.messages.at(-1).content.map((c) => JSON.parse(c.content));
check(results.length === 3, "all tool results returned in one user message");
const want = engine.bookedNights({ season: "summer-2026", stay_from: "2026-08-01", stay_to: "2026-08-15", as_of: "2026-03-01", site_groups: ["RV Site"] }).rows[0];
check(results[0].rows[0].nights === want.nights && results[0].rows[0].revenue === want.revenue && want.nights > 0,
  `booked_nights equals the engine (${results[0].rows[0].nights} nights, $${results[0].rows[0].revenue})`);
check(results[0].as_of_report_used === "2026-03-01", "as_of honoured");
check(results[1].comparison_season === "summer-2025" && results[1].comparison_as_of === "2025-03-01", "same point last year: summer-2025 on 2025-03-01");
const wc = engine.cancellations({ season: "winter-2025-26" }).rows[0];
check(results[2].rows[0].cancelled_sites === wc.cancelled_sites, `cancellations equal the engine (${wc.cancelled_sites} sites)`);

const s2 = await call({ messages: s1.json.messages, step: 1 });
check(s2.json.done === true && s2.json.answer.includes("behind"), "step 2 returns the answer");
const sent = requests[0];
check(sent.model === "claude-opus-5-5" && sent.fallbacks === "default" && sent.output_config.effort === "low", "request settings (model, fallback, low effort)");
check(sent.tools.every((t) => t.strict) && !sent.tool_choice, "strict tools, automatic tool choice");
check(sent.tools.find((t) => t.name === "booked_nights").input_schema.properties.season.enum.includes("winter-2026-27"), "season ids offered to Claude");
check(sent.tools.some((t) => t.name === "season_projection"), "projection tool offered to Claude");
check(requests[1].messages[1].content[0].type === "thinking", "assistant content (thinking) passed back unchanged");
check((await call({ messages: s1.json.messages, step: 12 })).json.answer.includes("too many lookups"), "step limit");
server.close();
console.log(fail ? `${fail} failure(s)` : "question box: all checks passed");
process.exit(fail ? 1 : 0);
