import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { assertPrivate } from "./testkit.ts";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-costs-"));
// Temporary files of this test are removed when it ends.
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
process.env.HAMEAU_CLOUD_FILE = path.join(tmp, "cloud.json");
process.env.HAMEAU_ACCOUNT_FILE = path.join(tmp, "account.json");
process.env.HAMEAU_COSTS_SENT_FILE = path.join(tmp, "costs-sent.json");
// The folders below are POSIX ones: so is the home folder that says how to read them (shared/scope.ts).
if (process.platform === "win32") process.env.USERPROFILE = "/home/x";
const { costMicros, normalizeModel, priceOf, PRICES_DATE, PRICES_SOURCE } = await import("./prices.ts");
const { IDLE_CAP_MS, CostScanner, costDays, dayOf, ingestEntry, ingestText, newFileState, payloadFor, sendsCosts, startCostPublisher, unionMs, addInterval, readSent, COSTS_SENT_FILE } = await import("./costs.ts");
const { readLinks, setDirect, villageState } = await import("./publish.ts");
const account = await import("./account.ts");
const { COST_LIMITS } = await import("../shared/protocol.ts");

const MIN = 60_000;
const T0 = Date.parse("2026-12-05T10:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();
const ALL = { include: ["/"], exclude: [] };

type E = Record<string, unknown>;
const human = (ts: number, extra: E = {}): E => ({ type: "user", timestamp: iso(ts), cwd: "/w/app", gitBranch: "feature/demo-12-pay", message: { role: "user", content: "fais le paiement" }, ...extra });
const result = (ts: number, extra: E = {}): E => ({ type: "user", timestamp: iso(ts), cwd: "/w/app", gitBranch: "feature/demo-12-pay", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "ok" }] }, ...extra });
const reply = (ts: number, usage: E = { input_tokens: 10, output_tokens: 5 }, extra: E = {}, id = `msg_${ts}`, model = "claude-opus-5-5"): E => ({
  type: "assistant",
  timestamp: iso(ts),
  cwd: "/w/app",
  gitBranch: "feature/demo-12-pay",
  message: { id, model, role: "assistant", content: [{ type: "text", text: "secret conversation text" }], usage },
  ...extra,
});

// --- prices -----------------------------------------------------------------------------------

test("price table: dated, sourced, and model ids normalised", () => {
  assert.match(PRICES_DATE, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(PRICES_SOURCE, "https://platform.claude.com/docs/en/about-claude/pricing");
  assert.equal(normalizeModel("claude-opus-5-5"), "opus-5-5");
  assert.equal(normalizeModel("claude-opus-4-1-20250805"), "opus-4-1");
  assert.equal(normalizeModel("claude-sonnet-4-20250514"), "sonnet-4");
  assert.equal(normalizeModel("us.anthropic.claude-haiku-4-5-20251001-v1:0"), "haiku-4-5");
  assert.equal(normalizeModel("claude-opus-5-5[1m]"), "opus-5-5");
  assert.equal(normalizeModel("<synthetic>"), null);
  assert.equal(normalizeModel(42), null);
  // "opus-4" is not "opus-4-5": exact match only.
  assert.equal(priceOf("claude-opus-4-20250514")!.input, 15);
  assert.equal(priceOf("claude-opus-4-5")!.input, 5);
});

test("amount per response, in micro-dollars", () => {
  // Opus 5.5: $4 in, $20 out, $5 / $8 cache writes, $0.20 cache reads, per million tokens.
  assert.equal(costMicros("claude-opus-5-5", { input_tokens: 1_000_000 }), 4_000_000);
  assert.equal(costMicros("claude-opus-5-5", { output_tokens: 1_000 }), 20_000);
  assert.equal(costMicros("claude-opus-5-5", { cache_read_input_tokens: 1_000_000 }), 200_000);
  // Cache writes: 1h when split says so, else 5 min.
  assert.equal(costMicros("claude-opus-5-5", { cache_creation_input_tokens: 1_000_000 }), 5_000_000);
  assert.equal(costMicros("claude-opus-5-5", { cache_creation_input_tokens: 1_000_000, cache_creation: { ephemeral_1h_input_tokens: 1_000_000, ephemeral_5m_input_tokens: 0 } }), 8_000_000);
  // Haiku 5.5: higher prices once the prompt is over 100,000 tokens.
  assert.equal(costMicros("claude-haiku-5-5", { input_tokens: 100_000 }), 10_000);
  assert.equal(costMicros("claude-haiku-5-5", { input_tokens: 100_001 }), 100_001 * 0.5);
  // US-only inference: x1.1 on 4.6 and later, not on older models.
  assert.equal(Math.round(costMicros("claude-sonnet-4-6", { input_tokens: 1_000_000, inference_geo: "us" })!), 3_300_000);
  assert.equal(costMicros("claude-sonnet-4-5", { input_tokens: 1_000_000, inference_geo: "us" }), 3_000_000);
  // Web search: $10 per 1,000.
  assert.equal(costMicros("claude-opus-5-5", { server_tool_use: { web_search_requests: 2 } }), 20_000);
});

test("unknown model, or fast mode without a fast price: no amount, never a guess", () => {
  assert.equal(costMicros("claude-opus-9-9", { input_tokens: 1000 }), null);
  assert.equal(costMicros("gpt-something", { input_tokens: 1000 }), null);
  assert.equal(costMicros("claude-sonnet-5-5", { input_tokens: 1000, speed: "fast" }), null);
  assert.equal(costMicros("claude-opus-4-8", { input_tokens: 1000, speed: "fast" }), null);
});

test("fast mode: its own prices, with the caching multipliers on top", () => {
  // Opus 5.5 fast: $8 in, $40 out; 5m write 1.25x, 1h write 2x, reads 0.05x of the fast input.
  assert.equal(costMicros("claude-opus-5-5", { input_tokens: 1_000_000, speed: "fast" }), 8_000_000);
  assert.equal(costMicros("claude-opus-5-5", { output_tokens: 1_000_000, speed: "fast" }), 40_000_000);
  assert.equal(costMicros("claude-opus-5-5", { cache_creation_input_tokens: 1_000_000, speed: "fast" }), 10_000_000);
  assert.equal(costMicros("claude-opus-5-5", { cache_read_input_tokens: 1_000_000, speed: "fast" }), 400_000);
  assert.equal(costMicros("claude-fable-5-2", { input_tokens: 1_000_000, output_tokens: 1_000_000, speed: "fast" }), 96_000_000);
  assert.equal(costMicros("claude-mythos-5-2", { cache_read_input_tokens: 1_000_000, speed: "fast" }), 400_000);
  assert.equal(costMicros("claude-opus-5", { input_tokens: 1_000_000, speed: "fast" }), 10_000_000);
  // Microsoft Foundry names the fast model "-fast"; "standard" is the normal price.
  assert.equal(costMicros("claude-opus-5-5-fast", { input_tokens: 1_000_000 }), 8_000_000);
  assert.equal(costMicros("claude-opus-5-5", { input_tokens: 1_000_000, speed: "standard" }), 4_000_000);
});

// --- reading transcripts -----------------------------------------------------------------------

const bucketsOf = (entries: E[]) => {
  const st = newFileState();
  for (const e of entries) ingestEntry(st, e);
  return st;
};

test("tokens by kind and model, each response counted once", () => {
  const usage = { input_tokens: 2, output_tokens: 100, cache_creation_input_tokens: 300, cache_read_input_tokens: 4000, cache_creation: { ephemeral_1h_input_tokens: 300, ephemeral_5m_input_tokens: 0 } };
  // Claude Code writes one entry per content block, all with the same usage and message id.
  const st = bucketsOf([human(T0), reply(T0 + 1000, usage, {}, "m1"), reply(T0 + 1100, usage, {}, "m1"), reply(T0 + 1200, usage, {}, "m1"), reply(T0 + 2000, { input_tokens: 1, output_tokens: 1 }, {}, "m2", "claude-sonnet-5-5")]);
  const [b] = [...st.buckets.values()];
  assert.equal(st.buckets.size, 1);
  assert.deepEqual(b!.models["opus-5-5"], { input: 2, output: 100, cacheWrite5m: 0, cacheWrite1h: 300, cacheRead: 4000 });
  assert.deepEqual(b!.models["sonnet-5-5"], { input: 1, output: 1, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0 });
  assert.equal(b!.tokens, 4402 + 2);
  assert.equal(b!.unpriced, 0);
  const expected = 2 * 4 + 100 * 20 + 300 * 8 + 4000 * 0.2 + 1 * 2 + 1 * 10;
  assert.ok(Math.abs(b!.micros - expected) < 1e-6);
});

test("a repeated response with a larger usage replaces the first", () => {
  const st = bucketsOf([reply(T0, { output_tokens: 5 }, {}, "m"), reply(T0 + 10, { output_tokens: 50 }, {}, "m"), reply(T0 + 20, { output_tokens: 7 }, {}, "m")]);
  assert.equal([...st.buckets.values()][0]!.tokens, 50);
});

test("unknown model: tokens counted, amount unknown", () => {
  const st = bucketsOf([reply(T0, { input_tokens: 500 }, {}, "x", "claude-unreleased-1")]);
  const b = [...st.buckets.values()][0]!;
  assert.equal(b.tokens, 500);
  assert.equal(b.unpriced, 500);
  assert.equal(b.micros, 0);
  assert.equal(b.models.unknown, undefined);
  assert.ok(b.models["unreleased-1"]);
});

test("active time: agent work only, gaps capped, human think time excluded", () => {
  const st = bucketsOf([
    human(T0), // the person asks
    reply(T0 + 2 * MIN), // 2 min of work
    result(T0 + 3 * MIN), // a tool ran: 1 min
    reply(T0 + 4 * MIN), // 1 min
    human(T0 + 60 * MIN), // the person came back an hour later: not counted
    reply(T0 + 61 * MIN), // 1 min
    result(T0 + 81 * MIN), // a permission prompt left open 20 min: at most IDLE_CAP counts
  ]);
  const b = [...st.buckets.values()][0]!;
  assert.equal(unionMs([b.intervals]), 2 * MIN + MIN + MIN + MIN + IDLE_CAP_MS);
});

test("active time: split at midnight UTC between the two days", () => {
  const late = Date.parse("2026-12-04T23:58:00.000Z");
  const st = bucketsOf([human(late), reply(late + 4 * MIN)]);
  const days = [...st.buckets.values()].map((b) => [b.day, unionMs([b.intervals])]).sort();
  assert.deepEqual(days, [["2026-12-04", 2 * MIN], ["2026-12-05", 2 * MIN]]);
});

test("active time: sidechain entries are not part of the main thread's clock", () => {
  const st = bucketsOf([human(T0), reply(T0 + 50 * MIN, undefined, { isSidechain: true }), reply(T0 + MIN)]);
  assert.equal(unionMs([...st.buckets.values()].map((b) => b.intervals)), MIN);
});

test("intervals merge", () => {
  const l: [number, number][] = [];
  addInterval(l, 10, 20);
  addInterval(l, 30, 40);
  addInterval(l, 15, 35);
  addInterval(l, 50, 50); // empty: ignored
  assert.deepEqual(l, [[10, 40]]);
  assert.equal(unionMs([[[0, 10]], [[5, 15]], [[20, 25]]]), 20);
});

test("malformed lines and other entry types are skipped", () => {
  const st = newFileState();
  ingestText(st, `not json\n{"type":"summary","x":1}\n${JSON.stringify(reply(T0))}\n{"type":"assistant"`);
  assert.equal([...st.buckets.values()][0]!.tokens, 15);
  assert.equal(st.partial, '{"type":"assistant"');
});

// --- what a village may receive ------------------------------------------------------------------

test("per ticket and day: only allowed prefixes, in scope, in the window; two sessions at once count once", () => {
  const a = bucketsOf([human(T0), reply(T0 + 10 * MIN, { input_tokens: 1_000_000 })]); // $4, 5 min (capped)
  const b = bucketsOf([human(T0 + 2 * MIN), reply(T0 + 6 * MIN, { output_tokens: 1000 })]); // $0.02, [2, 6] overlaps a's [5, 10]
  const other = bucketsOf([human(T0, { gitBranch: "fix/abc-3" }), reply(T0 + MIN, undefined, { gitBranch: "fix/abc-3" })]);
  const outside = bucketsOf([human(T0, { cwd: "/elsewhere" }), reply(T0 + MIN, undefined, { cwd: "/elsewhere" })]);
  const noTicket = bucketsOf([human(T0, { gitBranch: "main" }), reply(T0 + MIN, undefined, { gitBranch: "main" })]);
  const old = bucketsOf([human(T0 - 10 * 86_400_000), reply(T0 - 10 * 86_400_000 + MIN)]);
  const all = [a, b, other, outside, noTicket, old].flatMap((s) => [...s.buckets.values()]);
  const days = costDays(all, { allowed: new Set(["DEMO"]), scope: { include: ["/w"], exclude: [] }, home: "/home/x", now: T0 + 3600_000 });
  assert.deepEqual(days, [{ ticket: "DEMO-12", day: "2026-12-05", cents: 402, unpriced: 0, tokens: 1_001_000, minutes: 8 }]);
  // Exactly these fields: no session, model, path or branch.
  assert.deepEqual(Object.keys(days[0]!).sort(), ["cents", "day", "minutes", "ticket", "tokens", "unpriced"]);
  assert.ok(!JSON.stringify(days).includes("feature"));
  // Nothing allowed: nothing at all.
  assert.deepEqual(costDays(all, { allowed: new Set(), scope: ALL, now: T0 }), []);
  // Windows folders, whatever the case: the same numbers, and nothing from the neighbour.
  const at = (cwd: string) => bucketsOf([human(T0, { cwd }), reply(T0 + MIN, undefined, { cwd })]).buckets.values();
  const windows = (cwd: string) => costDays(at(cwd), { allowed: new Set(["DEMO"]), scope: { include: ["E:\\w"], exclude: [] }, home: "C:\\Users\\x", now: T0 + 3600_000 }).length;
  assert.deepEqual([windows("e:\\W\\app"), windows("E:\\w-perso"), windows("E:\\w\\..\\x")], [1, 0, 0]);
  // A worktree of an included project counts as the project, unless where it is was excluded.
  const mainOf = (cwd: string) => (cwd.startsWith("/wt/feat") ? "/w" + cwd.slice("/wt/feat".length) : null);
  const wt = (cwd: string, exclude: string[] = []) =>
    costDays(at(cwd), { allowed: new Set(["DEMO"]), scope: { include: ["/w"], exclude }, home: "/home/x", now: T0 + 3600_000, mainOf }).length;
  assert.deepEqual([wt("/wt/feat/app"), wt("/wt/other"), wt("/wt/feat/app", ["/wt"]), wt("/wt/feat/app", ["/w/app"])], [1, 0, 0, 0]);
});

test("numbers stay within the protocol bounds", () => {
  const st = bucketsOf([reply(T0, { output_tokens: 6_000_000_000 }, {}, "huge")]);
  const [d] = costDays(st.buckets.values(), { allowed: new Set(["DEMO"]), scope: ALL, now: T0 });
  assert.equal(d!.tokens, COST_LIMITS.maxTokens);
  assert.equal(d!.cents, COST_LIMITS.maxCents);
  assert.ok(d!.minutes <= COST_LIMITS.maxMinutes);
});

test("zeros come first, so a withdrawal is never crowded out by a full payload", () => {
  const current = Array.from({ length: COST_LIMITS.maxDays }, (_, i) => ({ ticket: `DEMO-${i + 1}`, day: dayOf(T0), cents: 1, unpriced: 0, tokens: 1, minutes: 1 }));
  const body = payloadFor(current, [{ ticket: "DEMO-999", day: dayOf(T0) }], T0);
  assert.equal(body.days.length, COST_LIMITS.maxDays);
  assert.deepEqual(body.days[0], { ticket: "DEMO-999", day: dayOf(T0), cents: 0, unpriced: 0, tokens: 0, minutes: 0 });
});

test("a character cut at a read-chunk edge is decoded whole", () => {
  const st = newFileState();
  const buf = Buffer.from(JSON.stringify(reply(T0, undefined, { cwd: "/w/café", gitBranch: "demo-1-déjà" })) + "\n");
  const cut = buf.indexOf(Buffer.from("é")) + 1; // in the middle of the two bytes of "é"
  ingestText(st, st.decoder.write(buf.subarray(0, cut)));
  ingestText(st, st.decoder.write(buf.subarray(cut)));
  const [b] = [...st.buckets.values()];
  assert.equal(b!.cwd, "/w/café");
  assert.equal(b!.branch, "demo-1-déjà");
});

test("a day sent before and gone since (scope narrowed) is sent again as zeros, inside the window only", () => {
  const prev = [
    { ticket: "DEMO-1", day: dayOf(T0), cents: 5, unpriced: 0, tokens: 9, minutes: 1 },
    { ticket: "DEMO-2", day: "2026-11-01", cents: 5, unpriced: 0, tokens: 9, minutes: 1 },
  ];
  const body = payloadFor([], prev, T0);
  assert.deepEqual(body, { v: 1, days: [{ ticket: "DEMO-1", day: dayOf(T0), cents: 0, unpriced: 0, tokens: 0, minutes: 0 }] });
});

// --- consent and village support -----------------------------------------------------------------

const writeLinks = (links: unknown[]) => fs.writeFileSync(process.env.HAMEAU_CLOUD_FILE!, JSON.stringify({ v: 2, links }));
const link = (over: E = {}) => ({ id: "l1", url: "https://village.test", token: "tok", name: "Atelier", secret: "s", scope: ALL, ...over });

test("an option turned on before this version does not cover consumption until confirmed", () => {
  writeLinks([link({ direct: true })]);
  const yes = { prefixes: () => ["DEMO"], accepted: () => true };
  assert.equal(villageState([]).links[0]!.costs, false);
  assert.equal(sendsCosts(readLinks()[0]!, yes), false);
  setDirect("l1", true); // the developer confirms, under the new wording
  assert.equal(villageState([]).links[0]!.costs, true);
  assert.equal(sendsCosts(readLinks()[0]!, yes), true);
  setDirect("l1", false);
  assert.equal(villageState([]).links[0]!.costs, false);
  assert.equal(sendsCosts(readLinks()[0]!, yes), false);
  // costs without direct means nothing.
  writeLinks([link({ direct: false, costs: true })]);
  assert.equal(sendsCosts(readLinks()[0]!, yes), false);
  assert.equal(villageState([]).links[0]!.costs, false);
});

test("an older village (no `costs` in /v1/me) or no accepted prefix: nothing is sent", () => {
  const me = { ticketPrefixes: ["DEMO"] };
  const S = "https://server.example";
  assert.equal(account.parse(me, S, T0)!.costs, false);
  assert.equal(account.parse({ ...me, costs: 2 }, S, T0)!.costs, false);
  assert.equal(account.parse({ ...me, costs: 1 }, S, T0)!.costs, true);
  writeLinks([link({ direct: true, costs: true })]);
  const l = readLinks()[0]!;
  assert.equal(sendsCosts(l, { prefixes: () => ["DEMO"], accepted: () => false }), false);
  assert.equal(sendsCosts(l, { prefixes: () => [], accepted: () => true }), false);
  assert.equal(account.costsAcceptedBy("nope"), false);
});

// --- the publisher, end to end with a fake village ----------------------------------------------------

test("publisher: reads transcripts, sends numbers only, backs off from an older village", async () => {
  const projects = path.join(tmp, "projects");
  const session = path.join(projects, "-w-app", "11111111-2222-3333-4444-555555555555.jsonl");
  const sub = path.join(projects, "-w-app", "11111111-2222-3333-4444-555555555555", "subagents", "agent-1.jsonl");
  fs.mkdirSync(path.dirname(sub), { recursive: true });
  const now = Date.now();
  const lines = (es: E[]) => es.map((e) => JSON.stringify(e)).join("\n") + "\n";
  fs.writeFileSync(session, lines([human(now - 10 * MIN), reply(now - 8 * MIN, { input_tokens: 1_000_000 })]));
  fs.writeFileSync(sub, lines([human(now - 10 * MIN), reply(now - 9 * MIN, { output_tokens: 500 }, {}, "sub1", "claude-haiku-4-5")]));

  const calls: { url: string; body: string; auth: string }[] = [];
  let status = 204;
  const fakeFetch = (async (url: URL, init: RequestInit) => {
    calls.push({ url: String(url), body: String(init.body), auth: String((init.headers as Record<string, string>).authorization) });
    return new Response(null, { status });
  }) as unknown as typeof fetch;
  let clock = now;
  const links = [link({ direct: true, costs: true }), link({ id: "l2", direct: true })] as never[];
  const pub = startCostPublisher({ prefixes: () => ["DEMO"], accepted: () => true, links: () => links, scanner: new CostScanner(projects), fetch: fakeFetch, now: () => clock }, 3600_000);
  await pub.tick();
  assert.equal(calls.length, 1, "only the link whose option covers consumption");
  assert.equal(calls[0]!.url, "https://village.test/v1/costs");
  assert.equal(calls[0]!.auth, "Bearer tok");
  const body = JSON.parse(calls[0]!.body);
  assert.deepEqual(Object.keys(body).sort(), ["days", "v"]);
  assert.equal(body.days.length, 1);
  assert.equal(body.days[0].ticket, "DEMO-12");
  assert.equal(body.days[0].cents, 400 + Math.round(500 * 5 / 10_000));
  assert.equal(body.days[0].tokens, 1_000_500);
  assert.equal(body.days[0].minutes, 2, "main 2 min and subagent 1 min overlap: union");
  for (const secret of ["secret conversation", "feature/", "/w/app", "opus", "haiku", "11111111"]) assert.ok(!calls[0]!.body.includes(secret), secret);

  // Nothing changed: not sent again within 30 minutes.
  clock += 2 * MIN;
  await pub.tick();
  assert.equal(calls.length, 1);

  // More work: the running total is sent again (the village replaces, never adds).
  fs.appendFileSync(session, lines([reply(now - 7 * MIN, { input_tokens: 1_000_000 }, {}, "m-more")]));
  status = 404; // ... to a village that turns out to be older
  await pub.tick();
  assert.equal(calls.length, 2);
  assert.equal(JSON.parse(calls[1]!.body).days[0].cents, 800); // 8,002,500 micro-dollars
  clock += 5 * MIN;
  await pub.tick();
  assert.equal(calls.length, 2, "an older village is left alone for an hour");
});

test("publisher: with no link that may receive numbers, transcripts are not read", async () => {
  const scanner = new CostScanner(path.join(tmp, "projects"));
  let read = 0;
  scanner.scan = async () => void read++;
  const pub = startCostPublisher({ prefixes: () => ["DEMO"], accepted: () => true, links: () => [link({ direct: true })] as never[], scanner, fetch: (async () => new Response(null)) as never }, 3600_000);
  await pub.tick();
  assert.equal(read, 0);
});

// --- sub-agents, built like the real layout ---------------------------------------------------------
// ~/.claude/projects/<project>/<session>.jsonl, and <project>/<session>/subagents/agent-<id>.jsonl where
// every entry is marked isSidechain (checked on this machine: 1,154 sub-agent files, all marked, and no
// response id shared with the main transcript).

test("a sub-agent working 30 minutes counts 30 minutes, not the 5 the main thread's wait is capped at", async () => {
  const projects = path.join(tmp, "projects-sub");
  const sid = "22222222-3333-4444-5555-666666666666";
  const main = path.join(projects, "-w-app", `${sid}.jsonl`);
  const sub = path.join(projects, "-w-app", sid, "subagents", "agent-a07ec92a0bf1fdaef.jsonl");
  fs.mkdirSync(path.dirname(sub), { recursive: true });
  const lines = (es: E[]) => es.map((e) => JSON.stringify(e)).join("\n") + "\n";
  const side = { isSidechain: true, sessionId: sid };
  // Main thread: the person asks, the agent starts a sub-agent at +1 min, the result comes back at +31 min.
  fs.writeFileSync(main, lines([human(T0), reply(T0 + MIN, { input_tokens: 100 }, {}, "m-main"), result(T0 + 31 * MIN)]));
  // The sub-agent's own transcript: its prompt, then a reply or a tool result every 2 minutes.
  const subEntries: E[] = [human(T0 + MIN, side)];
  for (let t = 3; t <= 31; t += 2) subEntries.push(t % 4 === 1 ? result(T0 + t * MIN, side) : reply(T0 + t * MIN, { output_tokens: 10 }, side, `m-sub-${t}`, "claude-haiku-4-5"));
  // A response id that also appears in the main transcript: counted once only.
  subEntries.push(reply(T0 + 31 * MIN, { input_tokens: 100 }, side, "m-main"));
  fs.writeFileSync(sub, lines(subEntries));
  const scanner = new CostScanner(projects);
  await scanner.scan(T0 + 40 * MIN);
  const [d] = costDays(scanner.buckets(), { allowed: new Set(["DEMO"]), scope: ALL, now: T0 + 40 * MIN });
  assert.equal(d!.minutes, 31, "main 1 min + sub-agent 30 min, merged with the main thread's capped wait");
  const subTokens = subEntries.filter((e) => e.type === "assistant" && (e.message as { id: string }).id !== "m-main").length * 10;
  assert.equal(d!.tokens, 100 + subTokens, "the shared response is counted once");
});

// --- withdrawals, across restarts ------------------------------------------------------------------

test("keys sent are kept on disk (0600, keys and days only); after a restart, what is no longer covered is withdrawn", async () => {
  fs.rmSync(COSTS_SENT_FILE, { force: true });
  const projects = path.join(tmp, "projects-wd");
  const now = Date.now();
  fs.mkdirSync(path.join(projects, "-w-app"), { recursive: true });
  fs.writeFileSync(path.join(projects, "-w-app", "33333333-2222-3333-4444-555555555555.jsonl"), [human(now - 10 * MIN), reply(now - 8 * MIN, { input_tokens: 1_000_000 })].map((e) => JSON.stringify(e)).join("\n") + "\n");
  const bodies: { link: string; days: { ticket: string; cents: number }[] }[] = [];
  const fakeFetch = (async (url: URL, init: RequestInit) => {
    bodies.push({ link: String(url), ...JSON.parse(String(init.body)) });
    return new Response(null, { status: 204 });
  }) as unknown as typeof fetch;
  const base = { prefixes: () => ["DEMO"], accepted: () => true, fetch: fakeFetch };
  let clock = now;
  const a = startCostPublisher({ ...base, links: () => [link({ id: "w1", direct: true, costs: true })] as never[], scanner: new CostScanner(projects), now: () => clock }, 3600_000);
  await a.tick();
  assert.equal(bodies.at(-1)!.days[0]!.cents, 400);
  assertPrivate(COSTS_SENT_FILE);
  const onDisk = fs.readFileSync(COSTS_SENT_FILE, "utf8");
  assert.deepEqual(JSON.parse(onDisk), { w1: [{ ticket: "DEMO-12", day: dayOf(now) }] });
  assert.ok(!onDisk.includes("400") && !onDisk.includes("/w/app"));

  // Restart, with the folders narrowed to nothing of that project: the day is withdrawn.
  clock += 2 * MIN;
  const b = startCostPublisher({ ...base, links: () => [link({ id: "w1", direct: true, costs: true, scope: { include: ["/elsewhere"], exclude: [] } })] as never[], scanner: new CostScanner(projects), now: () => clock }, 3600_000);
  await b.tick();
  assert.deepEqual(bodies.at(-1)!.days, [{ ticket: "DEMO-12", day: dayOf(now), cents: 0, unpriced: 0, tokens: 0, minutes: 0 }]);
  assert.deepEqual(readSent(), {});
});

test("turning the option off withdraws the open days, then forgets them; forgetting a link withdraws first", async () => {
  fs.writeFileSync(COSTS_SENT_FILE, JSON.stringify({ off1: [{ ticket: "DEMO-3", day: dayOf(Date.now()) }, { ticket: "DEMO-4", day: "2020-01-01" }], gone1: [{ ticket: "DEMO-5", day: dayOf(Date.now()) }] }));
  const bodies: { url: string; days: unknown[] }[] = [];
  const fakeFetch = (async (url: URL, init: RequestInit) => {
    bodies.push({ url: String(url), ...JSON.parse(String(init.body)) });
    return new Response(null, { status: 204 });
  }) as unknown as typeof fetch;
  const scanner = new CostScanner(path.join(tmp, "nothing-here"));
  let scanned = 0;
  scanner.scan = async () => void scanned++;
  const off = link({ id: "off1", url: "https://off.test", direct: false });
  const pub = startCostPublisher({ prefixes: () => ["DEMO"], accepted: () => true, links: () => [off] as never[], scanner, fetch: fakeFetch }, 3600_000);
  await pub.tick();
  assert.equal(scanned, 0, "nothing to compute, only zeros to send");
  assert.deepEqual(bodies, [{ url: "https://off.test/v1/costs", v: 1, days: [{ ticket: "DEMO-3", day: dayOf(Date.now()), cents: 0, unpriced: 0, tokens: 0, minutes: 0 }] }]);
  assert.deepEqual(readSent(), {}, "withdrawn, and the link that is gone is forgotten");

  fs.writeFileSync(COSTS_SENT_FILE, JSON.stringify({ g2: [{ ticket: "DEMO-6", day: dayOf(Date.now()) }] }));
  const pub2 = startCostPublisher({ prefixes: () => ["DEMO"], accepted: () => true, links: () => [] as never[], scanner, fetch: fakeFetch }, 3600_000);
  await pub2.forget([link({ id: "g2", url: "https://gone.test" }) as never]);
  assert.equal(bodies.at(-1)!.url, "https://gone.test/v1/costs");
  assert.deepEqual(bodies.at(-1)!.days, [{ ticket: "DEMO-6", day: dayOf(Date.now()), cents: 0, unpriced: 0, tokens: 0, minutes: 0 }]);
});
