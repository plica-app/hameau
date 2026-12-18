import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-direct-"));
// Temporary files of this test are removed at exit (not in after(): a debounced write may still
// recreate them once the tests are done).
process.on("exit", () => {
  fs.rmSync(tmp, { recursive: true, force: true });
  for (const f of [process.env.HAMEAU_STATE!, process.env.HAMEAU_CONFIG!]) fs.rmSync(f, { force: true });
});
process.env.HAMEAU_CLOUD_FILE = path.join(tmp, "cloud.json");
process.env.HAMEAU_ACCOUNT_FILE = path.join(tmp, "account.json");
process.env.HAMEAU_DECLARATIONS = path.join(tmp, "decl.json");
delete process.env.HAMEAU_PIN_SPACE;
// Never read nor write the real ~/.config/hameau (agents.ts loads the roster).
process.env.HAMEAU_STATE = path.join(os.tmpdir(), `hameau-roster-${process.pid}.json`);
process.env.HAMEAU_CONFIG = path.join(os.tmpdir(), `hameau-config-${process.pid}.json`);
const { branchOf, ticketsOf, mainCheckoutOf, inScopeOrWorktree } = await import("./git.ts");
const { pathKey } = await import("../shared/scope.ts");
type Agent = import("../shared/protocol.ts").Agent;
const ticketOf = (cwd: string) => ticketsOf(cwd)[0] ?? null;
const { ticketKeyOf, ticketKeysOf } = await import("../shared/ticket.ts");
const { ingestHook, hookSessions, endsWithQuestion, orphanAgents } = await import("./sources/hooks.ts");
const { startPublisher, toBuilding, scoped, readLinks, setDirect, villageState } = await import("./publish.ts");
const { buildAgents } = await import("./agents.ts");
const { mergeHooks } = await import("./sources/merge.ts");
const { TICKET_KEY_RE, TICKET_KEY_MAX, keyCandidates, prefixOf } = await import("../shared/ticket.ts");
const account = await import("./account.ts");
const parseTicketPrefixesForTest = account.ticketPrefixesFor;
const { declare } = await import("./declare.ts");

// --- git branch ------------------------------------------------------------------------------

const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

test("branch of a plain repository, from any subfolder", () => {
  const repo = path.join(tmp, "plain");
  write(path.join(repo, ".git", "HEAD"), "ref: refs/heads/feature/demo-137-secret-thing\n");
  fs.mkdirSync(path.join(repo, "src", "deep"), { recursive: true });
  assert.equal(branchOf(repo), "feature/demo-137-secret-thing");
  assert.equal(branchOf(path.join(repo, "src", "deep")), "feature/demo-137-secret-thing");
  assert.equal(ticketOf(path.join(repo, "src")), "DEMO-137");
});

test("the cache follows HEAD when it changes", () => {
  const repo = path.join(tmp, "moves");
  const head = path.join(repo, ".git", "HEAD");
  write(head, "ref: refs/heads/main\n");
  assert.equal(branchOf(repo), "main");
  write(head, "ref: refs/heads/ham-9-direct\n");
  fs.utimesSync(head, new Date(), new Date(Date.now() + 5000));
  assert.equal(ticketOf(repo), "HAM-9");
});

test("branch of a worktree (.git is a file, absolute or relative)", () => {
  const main = path.join(tmp, "main-repo");
  write(path.join(main, ".git", "HEAD"), "ref: refs/heads/main\n");
  write(path.join(main, ".git", "worktrees", "wt", "HEAD"), "ref: refs/heads/ham-12-wt\n");
  const wt = path.join(tmp, "wt");
  write(path.join(wt, ".git"), `gitdir: ${path.join(main, ".git", "worktrees", "wt")}\n`);
  assert.equal(branchOf(wt), "ham-12-wt");
  const rel = path.join(tmp, "wt-rel");
  write(path.join(rel, ".git"), `gitdir: ${path.relative(rel, path.join(main, ".git", "worktrees", "wt"))}\n`);
  assert.equal(branchOf(rel), "ham-12-wt");
});

test("a worktree created anywhere counts as its main checkout in a village's scope", () => {
  const home = path.join(tmp, "home");
  const main = path.join(home, "dev", "acme");
  const admin = path.join(main, ".git", "worktrees", "feat");
  const wt = path.join(tmp, "elsewhere", "acme-feat");
  write(path.join(main, ".git", "HEAD"), "ref: refs/heads/main\n");
  write(path.join(admin, "HEAD"), "ref: refs/heads/demo-1-feat\n");
  write(path.join(admin, "commondir"), "../..\n");
  // Git writes forward slashes, even under Windows.
  write(path.join(admin, "gitdir"), path.join(wt, ".git").replaceAll("\\", "/") + "\n");
  write(path.join(wt, ".git"), `gitdir: ${admin.replaceAll("\\", "/")}\n`);
  fs.mkdirSync(path.join(wt, "web", "src"), { recursive: true });

  const key = (p: string | null) => (p ? pathKey(p) : p);
  assert.equal(key(mainCheckoutOf(wt)), key(main));
  assert.equal(key(mainCheckoutOf(path.join(wt, "web", "src"))), key(path.join(main, "web", "src")));
  assert.equal(mainCheckoutOf(main), null);
  assert.equal(mainCheckoutOf(path.join(main, "web")), null);
  assert.equal(mainCheckoutOf(path.join(tmp, "does", "not", "exist")), null);

  const scope = { include: [main], exclude: [] as string[] };
  assert.equal(inScopeOrWorktree(wt, scope, home), true);
  assert.equal(inScopeOrWorktree(path.join(wt, "web"), scope, home), true);
  assert.equal(inScopeOrWorktree(wt, { include: [path.join(home, "other")], exclude: [] }, home), false);
  // An exclude inside the project applies inside its worktrees too…
  assert.equal(inScopeOrWorktree(path.join(wt, "web", "src"), { include: [main], exclude: [path.join(main, "web")] }, home), false);
  // …and one on where the worktree really is keeps it out.
  assert.equal(inScopeOrWorktree(wt, { include: [main], exclude: [path.join(tmp, "elsewhere")] }, home), false);
  // The agents of the worktree are published by the link of the project.
  const agent = { cwd: path.join(wt, "web") } as Agent;
  assert.equal(scoped([agent], scope).length, 1);

  // A .git file claiming a repository that doesn't know it: not its worktree.
  const fake = path.join(tmp, "elsewhere", "fake");
  write(path.join(fake, ".git"), `gitdir: ${admin}\n`);
  assert.equal(mainCheckoutOf(fake), null);
  assert.equal(inScopeOrWorktree(fake, scope, home), false);
  // A removed worktree: its admin folder is gone, so nothing is published.
  const gone = path.join(tmp, "elsewhere", "gone");
  write(path.join(gone, ".git"), `gitdir: ${path.join(main, ".git", "worktrees", "gone")}\n`);
  assert.equal(inScopeOrWorktree(gone, scope, home), false);
});

test("detached HEAD and no repository give no branch", () => {
  const repo = path.join(tmp, "detached");
  write(path.join(repo, ".git", "HEAD"), "0123456789abcdef0123456789abcdef01234567\n");
  assert.equal(branchOf(repo), null);
  assert.equal(ticketOf(repo), null);
  const none = fs.mkdtempSync(path.join(tmp, "norepo-"));
  assert.equal(branchOf(none), null);
  assert.equal(branchOf(null), null);
  assert.equal(branchOf(path.join(tmp, "does", "not", "exist")), null);
});

test("ticket key extraction", () => {
  assert.equal(ticketKeyOf("feature/demo-137-dashboard"), "DEMO-137");
  assert.equal(ticketKeyOf("HAM-9"), "HAM-9");
  assert.equal(ticketKeyOf("fix/abc-1-and-def-2"), "ABC-1");
  assert.equal(ticketKeyOf("main"), null);
  assert.equal(ticketKeyOf("release-2026"), "RELEASE-2026"); // same pattern as the server
  assert.equal(ticketKeyOf("a-1"), null);
  assert.equal(ticketKeyOf("DEMO-137_dashboard"), "DEMO-137");
  // Jira keys may hold underscores, up to 20 characters before the dash.
  assert.equal(ticketKeyOf("feature_demo-137"), "FEATURE_DEMO-137");
  assert.equal(ticketKeyOf("feat/my_team-42-x"), "MY_TEAM-42");
  assert.equal(ticketKeyOf("abcdefghijklmnopqrst-1234567"), "ABCDEFGHIJKLMNOPQRST-1234567");
  assert.equal(ticketKeyOf("abcdefghijklmnopqrstu-1"), null);
  assert.equal(ticketKeyOf("_demo-1"), "DEMO-1"); // a match may start right after an underscore
  // snake_case branches: every match is scanned, each expanded with its candidates.
  assert.deepEqual(ticketKeysOf("fix_payment_retry_logic_demo-42"), ["RETRY_LOGIC_DEMO-42", "LOGIC_DEMO-42", "DEMO-42"]);
  assert.ok(ticketKeysOf("feature/fix_payment_retry_demo-42").includes("DEMO-42"));
  assert.deepEqual(ticketKeysOf("hotfix_2026-01-demo-5"), ["HOTFIX_2026-01", "DEMO-5"]);
  assert.equal(ticketKeyOf("DEMO-12345678"), null);
  assert.equal(prefixOf("DEMO-137"), "DEMO");
  assert.equal(prefixOf("MY_TEAM-4"), "MY_TEAM");
  assert.deepEqual(keyCandidates("FEATURE_DEMO-137"), ["FEATURE_DEMO-137", "DEMO-137"]);
  assert.equal("ABCDEFGHIJKLMNOPQRST-1234567".length, TICKET_KEY_MAX);
  // The source string the publication spec gives (docs/spec/publication.md, "Ticket keys").
  assert.equal(TICKET_KEY_RE.source, "(?<![A-Z0-9])([A-Z][A-Z0-9_]{1,19}-\\d{1,7})(?!\\d)");
  assert.equal(ticketKeyOf(null), null);
});

// --- why it waits ------------------------------------------------------------------------------

let n = 0;
const session = () => `${String(++n).padStart(8, "0")}-aaaa-0000-0000-000000000000`;
const ev = (sid: string, event: string, extra: Record<string, unknown> = {}, now = 1000) =>
  ingestHook({ session_id: sid, hook_event_name: event, cwd: "/tmp/x", ...extra }, {}, now);
const waitOf = (sid: string) => hookSessions(2000).find((s) => s.sessionId === sid)!.wait;

test("permission: pending until the tool ends", () => {
  const s = session();
  ev(s, "UserPromptSubmit", {}, 100);
  ev(s, "PreToolUse", { tool_name: "Bash", tool_input: { command: "ls" } }, 200);
  ev(s, "PermissionRequest", { tool_name: "Bash" }, 300);
  assert.deepEqual(waitOf(s), { kind: "permission", since: 300 });
  ev(s, "PermissionRequest", { tool_name: "Bash" }, 400);
  assert.equal(waitOf(s)!.since, 300, "the start time is kept");
  ev(s, "PostToolUse", { tool_name: "Bash" }, 500);
  assert.equal(waitOf(s), null);
});

test("permission from a notification", () => {
  const s = session();
  ev(s, "Notification", { notification_type: "permission_prompt" }, 300);
  assert.deepEqual(waitOf(s), { kind: "permission", since: 300 });
});

test("decision: a question with choices, a plan to validate", () => {
  const s = session();
  ev(s, "PreToolUse", { tool_name: "AskUserQuestion" }, 300);
  assert.deepEqual(waitOf(s), { kind: "decision", since: 300 });
  ev(s, "PermissionRequest", { tool_name: "AskUserQuestion" }, 310);
  assert.deepEqual(waitOf(s), { kind: "decision", since: 300 });
  ev(s, "PostToolUse", { tool_name: "AskUserQuestion" }, 400);
  assert.equal(waitOf(s), null);
  const p = session();
  ev(p, "PreToolUse", { tool_name: "ExitPlanMode" }, 300);
  ev(p, "PermissionRequest", { tool_name: "ExitPlanMode" }, 310);
  assert.deepEqual(waitOf(p), { kind: "decision", since: 300 });
});

test("decision: the turn ends on a question; none when it does not", () => {
  const s = session();
  ev(s, "UserPromptSubmit", {}, 100);
  ev(s, "Stop", { last_assistant_message: "Je continue avec la solution B ou la A ?" }, 500);
  assert.deepEqual(waitOf(s), { kind: "decision", since: 500 });
  const t = session();
  ev(t, "UserPromptSubmit", {}, 100);
  ev(t, "Stop", { last_assistant_message: "C'est fait." }, 500);
  assert.equal(waitOf(t), null);
  const u = session();
  ev(u, "Stop", {}, 500); // old Claude Code: no message
  assert.equal(waitOf(u), null);
  assert.ok(endsWithQuestion("Ready? **Yes?**"));
  assert.ok(endsWithQuestion("Tu veux que je continue ? 🙂"));
  assert.ok(!endsWithQuestion("Pourquoi ? Parce que."));
  assert.ok(!endsWithQuestion(null));
});

test("review: the turn ended and files were modified since the last prompt", () => {
  const s = session();
  ev(s, "UserPromptSubmit", {}, 100);
  ev(s, "PostToolUse", { tool_name: "Read" }, 150);
  ev(s, "PostToolUse", { tool_name: "Edit" }, 200);
  ev(s, "Stop", {}, 500);
  assert.deepEqual(waitOf(s), { kind: "review", since: 500 });
  // The next prompt ends the wait, and the turn after reads only: nothing to review.
  ev(s, "UserPromptSubmit", {}, 600);
  assert.equal(waitOf(s), null);
  ev(s, "PostToolUse", { tool_name: "Grep" }, 650);
  ev(s, "Stop", {}, 700);
  assert.equal(waitOf(s), null);
});

test("the wait ends when the session works again", () => {
  const s = session();
  ev(s, "PostToolUse", { tool_name: "Write" }, 200);
  ev(s, "Stop", {}, 500);
  assert.equal(waitOf(s)!.kind, "review");
  ev(s, "PreToolUse", { tool_name: "Bash" }, 600);
  assert.equal(waitOf(s), null);
});

test("subagent events never make a session wait for a human", () => {
  const s = session();
  ev(s, "UserPromptSubmit", {}, 100);
  ev(s, "PreToolUse", { tool_name: "AskUserQuestion", agent_id: "sub1" }, 200);
  assert.equal(waitOf(s), null);
  ev(s, "Stop", { agent_id: "sub1", last_assistant_message: "ok ?" }, 300);
  assert.equal(waitOf(s), null);
});

test("neither the message nor any file name is kept in the session", () => {
  const s = session();
  ev(s, "PostToolUse", { tool_name: "Edit", tool_input: { file_path: "/secret/passwords.ts" } }, 200);
  ev(s, "Stop", { last_assistant_message: "Le mot de passe est hunter2, on continue ?" }, 300);
  const dump = JSON.stringify(hookSessions(2000).find((x) => x.sessionId === s));
  assert.ok(!dump.includes("hunter2"));
  assert.ok(!dump.includes("passwords"));
});

// --- control, opt-in, privacy -------------------------------------------------------------------

const S = (k: number) => `${String(k).padStart(8, "0")}-bbbb-0000-0000-000000000000`;
const raw = (id: string, session: string, cwd: string, wait: { kind: "review" | "decision" | "permission"; since: number } | null) => ({
  id,
  source: "hooks" as const,
  sessionId: session,
  label: null,
  title: id,
  subtitle: "",
  status: "done" as const,
  cwd,
  group: { key: "g", label: "g", order: 0 },
  place: null,
  caps: { prompt: false, keys: false, terminal: false, focus: false },
  activeAt: 4242,
  wait,
});
const NO_BOARDS = { entries: {}, orchestrators: [{ agent: "orchestrator", space: null, team: null }] };

test("a piloted session waits for its orchestrator, not for a human", () => {
  declare(S(1), { role: "orchestrator", team: "acme" });
  declare(S(2), { team: "acme", control: "piloted" });
  const repo = path.join(tmp, "ticketed");
  write(path.join(repo, ".git", "HEAD"), "ref: refs/heads/demo-5-x\n");
  const w = { kind: "review" as const, since: 10 };
  const agents = buildAgents({ raws: [raw("o", S(1), repo, null), raw("p", S(2), repo, w), raw("f", S(3), repo, w)], names: {}, boards: NO_BOARDS, metas: new Map(), subagents: new Map(), withTickets: true });
  const by = Object.fromEntries(agents.map((a) => [a.id, a]));
  assert.equal(by.p!.wait, null);
  assert.deepEqual(by.f!.wait, w);
  assert.equal(by.f!.ticket, "DEMO-5");
});

test("nothing is sent when the option is off; ticket, wait, activity when on, in scope only", () => {
  const inside = path.join(tmp, "scoped", "in");
  const outside = path.join(tmp, "elsewhere");
  write(path.join(inside, ".git", "HEAD"), "ref: refs/heads/feature/DEMO-137-do-the-secret-thing\n");
  write(path.join(outside, ".git", "HEAD"), "ref: refs/heads/feature/DEMO-999-other\n");
  const w = { kind: "review" as const, since: 10 };
  const agents = buildAgents({ raws: [raw("a", S(10), inside, w), raw("b", S(11), outside, w)], names: {}, boards: NO_BOARDS, metas: new Map(), subagents: new Map(), withTickets: true });
  const scope = { include: [path.join(tmp, "scoped")], exclude: [] };
  const link = { name: "Acme", secret: "s3cret", ticketPrefixes: ["DEMO"] };
  const inScope = scoped(agents, scope);
  assert.equal(inScope.length, 1);

  const off = JSON.stringify(toBuilding(inScope, link, 1));
  assert.ok(!/ticket|wait|activeAt|DEMO-/.test(off), off);
  assert.ok(!/ticket|wait|activeAt/.test(JSON.stringify(toBuilding(inScope, { ...link, direct: false }, 1))));

  const b = toBuilding(inScope, { ...link, direct: true }, 1);
  assert.equal(b.agents.length, 1);
  assert.equal(b.agents[0]!.ticket, "DEMO-137");
  assert.deepEqual(b.agents[0]!.wait, w);
  assert.equal(b.agents[0]!.activeAt, 0, "rounded down to 5 minutes");
  const on = JSON.stringify(b);
  assert.ok(!/secret-thing|do-the|feature\//.test(on), "no branch name");
  assert.ok(!on.includes("DEMO-999"), "out of scope");
});

test("no message text reaches the published payload", () => {
  const s = session();
  const repo = path.join(tmp, "leak");
  write(path.join(repo, ".git", "HEAD"), "ref: refs/heads/ham-1\n");
  ingestHook({ session_id: s, hook_event_name: "Stop", cwd: repo, last_assistant_message: "Mon secret de conversation, ok ?" }, {}, 1000);
  const hs = hookSessions(2000).find((x) => x.sessionId === s)!;
  const agents = buildAgents({ raws: [raw("m", s, repo, hs.wait)], names: {}, boards: NO_BOARDS, metas: new Map(), subagents: new Map(), withTickets: true });
  const payload = JSON.stringify(toBuilding(agents, { name: "Acme", secret: "x", direct: true, ticketPrefixes: ["HAM"] }, 1));
  assert.ok(payload.includes('"decision"'));
  assert.ok(!payload.includes("conversation"));
});

test("the option is stored on the link, off by default", () => {
  fs.writeFileSync(
    process.env.HAMEAU_CLOUD_FILE!,
    JSON.stringify({ v: 2, links: [{ id: "l1", url: "https://village.test", token: "t", name: "Acme", secret: "s", scope: { include: ["~"], exclude: [] } }] }),
  );
  assert.equal(readLinks()[0]!.direct, undefined);
  assert.equal(villageState([]).links[0]!.direct, false);
  setDirect("l1", true);
  assert.equal(readLinks()[0]!.direct, true);
  assert.equal(villageState([]).links[0]!.direct, true);
  setDirect("l1", false);
  assert.equal(villageState([]).links[0]!.direct, false);
  assert.throws(() => setDirect("nope", true));
});

// --- allow-list, rounding ------------------------------------------------------------------------

test("a ticket leaves only when its prefix is in the village's allow-list; wait and activity only with it", () => {
  const repo = path.join(tmp, "allow");
  write(path.join(repo, ".git", "HEAD"), "ref: refs/heads/lodash-4-upgrade\n");
  const w = { kind: "review" as const, since: 10 };
  const agents = buildAgents({ raws: [raw("a", S(20), repo, w)], names: {}, boards: NO_BOARDS, metas: new Map(), subagents: new Map(), withTickets: true });
  for (const prefixes of [undefined, [], ["DEMO"]]) {
    const a = toBuilding(agents, { name: "Acme", secret: "x", direct: true, ticketPrefixes: prefixes }, 1).agents[0]!;
    for (const k of ["ticket", "wait", "activeAt"]) assert.ok(!(k in a), `${k} sent with ${JSON.stringify(prefixes)}`);
  }
  const a = toBuilding(agents, { name: "Acme", secret: "x", direct: true, ticketPrefixes: ["LODASH"] }, 1).agents[0]!;
  assert.equal(a.ticket, "LODASH-4");
  // Without the option, the allow-list changes nothing.
  assert.ok(!("ticket" in toBuilding(agents, { name: "Acme", secret: "x", ticketPrefixes: ["LODASH"] }, 1).agents[0]!));
  // "feat_demo-12": the key sent is the one whose prefix the village knows, never the longer match.
  const under = path.join(tmp, "under");
  write(path.join(under, ".git", "HEAD"), "ref: refs/heads/feat_demo-12-paiement\n");
  const u = buildAgents({ raws: [raw("u", S(23), under, null)], names: {}, boards: NO_BOARDS, metas: new Map(), subagents: new Map(), withTickets: true });
  assert.equal(toBuilding(u, { name: "Acme", secret: "x", direct: true, ticketPrefixes: ["DEMO"] }, 1).agents[0]!.ticket, "DEMO-12");
  assert.equal(toBuilding(u, { name: "Acme", secret: "x", direct: true, ticketPrefixes: ["FEAT_DEMO"] }, 1).agents[0]!.ticket, "FEAT_DEMO-12");
  assert.ok(!("ticket" in toBuilding(u, { name: "Acme", secret: "x", direct: true, ticketPrefixes: ["PAY"] }, 1).agents[0]!));
  // The three snake_case branches of the review: the key the village knows leaves, nothing else.
  for (const [branch, key] of [["fix_payment_retry_logic_demo-42", "DEMO-42"], ["feature/fix_payment_retry_demo-42", "DEMO-42"], ["hotfix_2026-01-demo-5", "DEMO-5"]] as const) {
    const r3 = path.join(tmp, `snake-${key}-${branch.length}`);
    write(path.join(r3, ".git", "HEAD"), `ref: refs/heads/${branch}\n`);
    const ag = buildAgents({ raws: [raw("s", S(24), r3, null)], names: {}, boards: NO_BOARDS, metas: new Map(), subagents: new Map(), withTickets: true });
    assert.equal(toBuilding(ag, { name: "Acme", secret: "x", direct: true, ticketPrefixes: ["DEMO"] }, 1).agents[0]!.ticket, key, branch);
    assert.ok(!JSON.stringify(toBuilding(ag, { name: "Acme", secret: "x", direct: true, ticketPrefixes: ["DEMO"] }, 1)).includes("PAYMENT"));
  }
  for (const frag of ["UTF-8", "CORP-2026"]) {
    const r2 = path.join(tmp, `frag-${frag}`);
    write(path.join(r2, ".git", "HEAD"), `ref: refs/heads/${frag.toLowerCase()}\n`);
    const ag = buildAgents({ raws: [raw("f", S(21), r2, null)], names: {}, boards: NO_BOARDS, metas: new Map(), subagents: new Map(), withTickets: true });
    assert.ok(!("ticket" in toBuilding(ag, { name: "Acme", secret: "x", direct: true, ticketPrefixes: ["DEMO", "HAM"] }, 1).agents[0]!));
  }
});

test("activeAt is rounded down to 5 minutes", () => {
  const repo = path.join(tmp, "round");
  write(path.join(repo, ".git", "HEAD"), "ref: refs/heads/ham-3\n");
  const r = { ...raw("r", S(22), repo, null), activeAt: 1_700_000_123_456 };
  const ag = buildAgents({ raws: [r], names: {}, boards: NO_BOARDS, metas: new Map(), subagents: new Map(), withTickets: true });
  const at = toBuilding(ag, { name: "Acme", secret: "x", direct: true, ticketPrefixes: ["HAM"] }, 1).agents[0]!.activeAt!;
  assert.equal(at % 300_000, 0);
  assert.ok(at <= 1_700_000_123_456 && 1_700_000_123_456 - at < 300_000);
});

test("git is not read unless a link asks for tickets", () => {
  const repo = path.join(tmp, "nogit");
  write(path.join(repo, ".git", "HEAD"), "ref: refs/heads/ham-3\n");
  const [a] = buildAgents({ raws: [raw("n", S(23), repo, null)], names: {}, boards: NO_BOARDS, metas: new Map(), subagents: new Map() });
  assert.equal(a!.ticket, null);
});

test("no allow-list is known for a link nobody asked", () => {
  assert.deepEqual(parseTicketPrefixesForTest("unknown-link"), []);
});

// --- the wait state machine ------------------------------------------------------------------

const evx = (sid: string, event: string, extra: Record<string, unknown>, now: number) => ev(sid, event, extra, now);

test("a subagent's permission survives another subagent's Read, and ends with its own tool", () => {
  const s = session();
  evx(s, "UserPromptSubmit", {}, 100);
  evx(s, "PermissionRequest", { tool_name: "Bash", tool_use_id: "t1", agent_id: "A" }, 200);
  assert.deepEqual(waitOf(s), { kind: "permission", since: 200 });
  evx(s, "PreToolUse", { tool_name: "Read", tool_use_id: "t2", agent_id: "B" }, 300);
  evx(s, "PostToolUse", { tool_name: "Read", tool_use_id: "t2", agent_id: "B" }, 310);
  evx(s, "SubagentStop", { agent_id: "B" }, 320);
  assert.deepEqual(waitOf(s), { kind: "permission", since: 200 });
  evx(s, "PostToolUse", { tool_name: "Bash", tool_use_id: "t1", agent_id: "A" }, 400);
  assert.equal(waitOf(s), null);
});

test("a subagent finishing ends its own pending permission", () => {
  const s = session();
  evx(s, "PermissionRequest", { tool_name: "Bash", tool_use_id: "t1", agent_id: "A" }, 200);
  evx(s, "SubagentStop", { agent_id: "A" }, 250);
  assert.equal(waitOf(s), null);
});

test("main in AskUserQuestion keeps waiting through a background subagent's PostToolUse", () => {
  const s = session();
  evx(s, "UserPromptSubmit", {}, 100);
  evx(s, "PreToolUse", { tool_name: "AskUserQuestion", tool_use_id: "q1" }, 200);
  evx(s, "PostToolUse", { tool_name: "Grep", tool_use_id: "g1", agent_id: "bg" }, 250);
  evx(s, "PostToolUse", { tool_name: "Grep", agent_id: "bg" }, 260);
  assert.deepEqual(waitOf(s), { kind: "decision", since: 200 });
  evx(s, "PostToolUse", { tool_name: "AskUserQuestion", tool_use_id: "q1" }, 300);
  assert.equal(waitOf(s), null);
});

test("main Stop gives a review that a SubagentStop does not clear nor restart", () => {
  const s = session();
  evx(s, "UserPromptSubmit", {}, 100);
  evx(s, "PostToolUse", { tool_name: "Edit", tool_use_id: "e1" }, 150);
  evx(s, "Stop", {}, 200);
  assert.deepEqual(waitOf(s), { kind: "review", since: 200 });
  evx(s, "SubagentStop", { agent_id: "bg" }, 300);
  evx(s, "PostToolUse", { tool_name: "Read", tool_use_id: "r9", agent_id: "bg" }, 310);
  assert.deepEqual(waitOf(s), { kind: "review", since: 200 });
  evx(s, "PreToolUse", { tool_name: "Bash", tool_use_id: "b1" }, 400); // the main session works again
  assert.equal(waitOf(s), null);
});

const statusOf = (sid: string) => hookSessions(2000).find((s) => s.sessionId === sid)!.status;

test("a subagent that stops after the main Stop leaves the session done, not working", () => {
  const s = session();
  evx(s, "UserPromptSubmit", {}, 100);
  evx(s, "PostToolUse", { tool_name: "Bash", tool_use_id: "b1" }, 150);
  evx(s, "Stop", {}, 200);
  assert.equal(statusOf(s), "done");
  // One of Claude Code's own short subagents, never seen before, ends a second later.
  evx(s, "SubagentStop", { agent_id: "after" }, 1500);
  assert.equal(statusOf(s), "done");
  // The same without an agent id.
  evx(s, "SubagentStop", {}, 1600);
  assert.equal(statusOf(s), "done");
});

test("a background subagent keeps the session working after the main Stop, until it stops", () => {
  const s = session();
  evx(s, "UserPromptSubmit", {}, 100);
  evx(s, "PostToolUse", { tool_name: "Read", tool_use_id: "r1", agent_id: "bg1" }, 150);
  evx(s, "PostToolUse", { tool_name: "Read", tool_use_id: "r2", agent_id: "bg2" }, 160);
  evx(s, "Stop", {}, 200);
  assert.equal(statusOf(s), "done");
  evx(s, "PostToolUse", { tool_name: "Grep", tool_use_id: "g1", agent_id: "bg1" }, 300);
  assert.equal(statusOf(s), "working");
  evx(s, "SubagentStop", { agent_id: "bg1" }, 400); // bg2 is still at work
  assert.equal(statusOf(s), "working");
  evx(s, "SubagentStop", { agent_id: "bg2" }, 500);
  assert.equal(statusOf(s), "done");
});

test("a subagent stopping in the middle of the main turn leaves the session working", () => {
  const s = session();
  evx(s, "UserPromptSubmit", {}, 100);
  evx(s, "PostToolUse", { tool_name: "Read", tool_use_id: "r1", agent_id: "fg" }, 150);
  evx(s, "SubagentStop", { agent_id: "fg" }, 200);
  assert.equal(statusOf(s), "working");
  evx(s, "Stop", {}, 300);
  evx(s, "PostToolUse", { tool_name: "Bash", tool_use_id: "b2" }, 5000); // woken up by a background task
  evx(s, "SubagentStop", { agent_id: "late" }, 5100);
  assert.equal(statusOf(s), "working");
});

test("a parallel Read finishing does not clear a pending permission (tool_use_id)", () => {
  const s = session();
  evx(s, "UserPromptSubmit", {}, 100);
  evx(s, "PreToolUse", { tool_name: "Bash", tool_use_id: "b1" }, 200);
  evx(s, "PreToolUse", { tool_name: "Read", tool_use_id: "r1" }, 201);
  evx(s, "PermissionRequest", { tool_name: "Bash", tool_use_id: "b1" }, 210);
  evx(s, "PostToolUse", { tool_name: "Read", tool_use_id: "r1" }, 220);
  assert.deepEqual(waitOf(s), { kind: "permission", since: 210 });
  evx(s, "PostToolUse", { tool_name: "Bash", tool_use_id: "b1" }, 300);
  assert.equal(waitOf(s), null);
});

test("PostToolUseFailure ends the permission of its tool; StopFailure leaves no wait", () => {
  const s = session();
  evx(s, "PermissionRequest", { tool_name: "Bash", tool_use_id: "b1" }, 200);
  evx(s, "PostToolUseFailure", { tool_name: "Bash", tool_use_id: "b1" }, 250);
  assert.equal(waitOf(s), null);
  const t = session();
  evx(t, "PostToolUse", { tool_name: "Edit" }, 100);
  evx(t, "StopFailure", { last_assistant_message: "ça plante, on réessaie ?" }, 200);
  assert.equal(waitOf(t), null);
});

test("the permission ends on the next prompt and at the end of the session", () => {
  const s = session();
  evx(s, "PermissionRequest", { tool_name: "Bash", tool_use_id: "b1" }, 200);
  evx(s, "UserPromptSubmit", {}, 300);
  assert.equal(waitOf(s), null);
  evx(s, "PermissionRequest", { tool_name: "Bash", tool_use_id: "b2" }, 400);
  evx(s, "SessionEnd", {}, 500);
  assert.equal(waitOf(s), null);
});

test("since does not restart while the same wait goes on", () => {
  const s = session();
  evx(s, "PermissionRequest", { tool_name: "Bash", tool_use_id: "b1" }, 200);
  evx(s, "PermissionRequest", { tool_name: "Bash", tool_use_id: "b2" }, 300);
  evx(s, "Notification", { notification_type: "permission_prompt" }, 400);
  assert.deepEqual(waitOf(s), { kind: "permission", since: 200 });
  evx(s, "PostToolUse", { tool_name: "Bash", tool_use_id: "b1" }, 500);
  assert.deepEqual(waitOf(s), { kind: "permission", since: 200 }, "b2 is still pending");
  const t = session();
  evx(t, "Stop", { last_assistant_message: "Ok ?" }, 200);
  evx(t, "Stop", { last_assistant_message: "Ok ?" }, 300);
  assert.equal(waitOf(t)!.since, 200);
});

test("endsWithQuestion: code block, parenthesis, URL", () => {
  assert.ok(endsWithQuestion("Je continue avec B ?\n```ts\nconst a = 1;\n```"));
  assert.ok(!endsWithQuestion("Voilà le code\n```ts\nwhy?\n```"));
  assert.ok(!endsWithQuestion("C'est fait (tu vois pourquoi ?)"));
  assert.ok(endsWithQuestion("On continue ? (oui/non)"));
  assert.ok(!endsWithQuestion("Voir https://example.com/search?"));
  assert.ok(!endsWithQuestion("Voir <https://example.com/x?>"));
  assert.ok(endsWithQuestion("Tu en penses quoi ?"));
  assert.ok(endsWithQuestion("Tu en penses quoi ? **Merci**?"));
});

// --- the real merge path ---------------------------------------------------------------------------

test("end to end: hook events -> mergeHooks -> buildAgents -> toBuilding", () => {
  const repo = path.join(tmp, "e2e");
  write(path.join(repo, ".git", "HEAD"), "ref: refs/heads/feature/ham-9-direct\n");
  const pane = `e2e-${process.pid}`;
  const sid = session();
  const h = { pane };
  const at = (event: string, extra: Record<string, unknown>, now: number) => ingestHook({ session_id: sid, hook_event_name: event, cwd: repo, ...extra }, h, now);
  at("UserPromptSubmit", {}, Date.now() - 5000);
  at("PostToolUse", { tool_name: "Write", tool_use_id: "w1" }, Date.now() - 4000);
  at("Stop", { last_assistant_message: "Fini. Tu relis ?" }, Date.now() - 3000);
  const host = { ...raw(`herdr:${pane}`, "", repo, null), source: "herdr" as const, sessionId: null, status: "idle" as const, activeAt: null, wait: undefined };
  const { agents: merged } = mergeHooks([host], new Map());
  const agents = buildAgents({ raws: merged, names: {}, boards: NO_BOARDS, metas: new Map(), subagents: new Map(), withTickets: true });
  const sent = (prefixes: string[]) => toBuilding(agents, { name: "Acme", secret: "x", direct: true, ticketPrefixes: prefixes }, Date.now()).agents[0]!;
  assert.equal(sent(["HAM"]).ticket, "HAM-9");
  assert.equal(sent(["HAM"]).wait!.kind, "decision");
  assert.ok(sent(["HAM"]).activeAt! > 0);
  assert.ok(!("ticket" in sent([])));
  const payload = JSON.stringify(sent(["HAM"]));
  assert.ok(!/feature|direct|relis/.test(payload));
});

test("a refused publish is visible on the link, without the payload in the logs", async () => {
  const http = await import("node:http");
  let body = "";
  const server = http.createServer((req, res) => {
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.statusCode = 400;
      res.end("invalid");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  fs.writeFileSync(
    process.env.HAMEAU_CLOUD_FILE!,
    JSON.stringify({ v: 2, links: [{ id: "l2", url: `http://127.0.0.1:${port}`, token: "t", name: "Acme", secret: "s", scope: { include: ["/"], exclude: [] } }] }),
  );
  const logged: string[] = [];
  const origError = console.error;
  console.error = (...a: unknown[]) => void logged.push(a.join(" "));
  try {
    const repo = path.join(tmp, "refused");
    write(path.join(repo, ".git", "HEAD"), "ref: refs/heads/ham-1\n");
    const agents = buildAgents({ raws: [raw("r", S(30), repo, null)], names: {}, boards: NO_BOARDS, metas: new Map(), subagents: new Map() });
    assert.equal(villageState(agents).links[0]!.refused, null);
    startPublisher(() => agents).changed();
    for (let i = 0; i < 250 && villageState(agents).links[0]!.refused === null; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(villageState(agents).links[0]!.refused, 400);
    assert.ok(body.includes('"agents"'));
    assert.ok(!logged.some((l) => l.includes('"agents"') || l.includes("ham-1")));
  } finally {
    console.error = origError;
    server.close();
  }
});

test("the allow-list comes from /v1/me, per link, cleaned; an older village gives none", async () => {
  const http = await import("node:http");
  const answers: Record<string, unknown> = {
    "/a/v1/me": { login: "x", validUntil: Date.now() + 1e6, ticketPrefixes: ["demo", "HAM", "bad prefix!", 4, "DEMO", "my_team", "_X", "ABCDEFGHIJKLMNOPQRSTU"] },
    "/b/v1/me": { login: "x", validUntil: Date.now() + 1e6 },
  };
  const server = http.createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(answers[req.url!] ?? {}));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const link = (id: string, p: string) => ({ id, url: `${base}/${p}`, token: "t", name: "Acme", secret: "s", scope: { include: ["~"], exclude: [] } });
  // The account module asks `new URL("/v1/me", url)`: use one origin per link by path-prefixed proxy.
  const proxy = http.createServer((req, res) => {
    const who = req.headers.authorization === "Bearer ta" ? "a" : "b";
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(answers[`/${who}/v1/me`]));
  });
  await new Promise<void>((r) => proxy.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(proxy.address() as { port: number }).port}`;
  fs.writeFileSync(process.env.HAMEAU_CLOUD_FILE!, JSON.stringify({ v: 2, links: [{ ...link("la", "a"), url, token: "ta" }, { ...link("lb", "b"), url, token: "tb" }] }));
  await account.refreshAccount();
  assert.deepEqual(account.ticketPrefixesFor("la"), ["DEMO", "HAM", "MY_TEAM"]);
  assert.deepEqual(account.ticketPrefixesFor("lb"), []);
  assert.deepEqual(account.ticketPrefixesFor("la", Date.now() + 1e9), [], "expired answer");
  server.close();
  proxy.close();
});

test("the account is the server's words, shown as is: none when not linked, label cleaned, only a safe link", async () => {
  const http = await import("node:http");
  fs.writeFileSync(process.env.HAMEAU_CLOUD_FILE!, JSON.stringify({ v: 2, links: [] }));
  assert.deepEqual(account.currentAccount(), { login: null, label: null, url: null, checkedAt: null });
  let answer: unknown = {};
  const server = http.createServer((_req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(answer));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  fs.writeFileSync(process.env.HAMEAU_CLOUD_FILE!, JSON.stringify({ v: 2, links: [{ id: "lacc", url, token: "t", name: "Acme", secret: "s", scope: { include: ["~"], exclude: [] } }] }));
  try {
    // A server that says nothing about the account: the login only.
    answer = { login: "x", validUntil: Date.now() + 1e6 };
    await account.refreshAccount();
    assert.deepEqual({ ...account.currentAccount(), checkedAt: 0 }, { login: "x", label: null, url: null, checkedAt: 0 });
    // A label on one line, bounded; a link only if it is https (or this local server's own origin).
    answer = { login: "x", account: { label: "  Team\n\u0007plan  " + "x".repeat(100), url: "https://server.example/account" }, validUntil: Date.now() + 1e6 };
    await account.refreshAccount();
    const a = account.currentAccount();
    assert.ok(a.label!.startsWith("Team plan x"));
    assert.equal(a.label!.length, 60);
    assert.equal(a.url, "https://server.example/account");
    for (const bad of ["javascript:alert(1)", "http://elsewhere.example/a", 7]) {
      answer = { login: "x", account: { label: "L", url: bad }, validUntil: Date.now() + 1e6 };
      await account.refreshAccount();
      assert.equal(account.currentAccount().url, null, String(bad));
    }
    // An older server's plan fields are ignored: nothing is read from them, nothing is locked.
    answer = { login: "x", entitlements: { plan: "free", act: false, maxVillages: 2 }, validUntil: Date.now() + 1e6 };
    await account.refreshAccount();
    assert.deepEqual(Object.keys(account.currentAccount()).sort(), ["checkedAt", "label", "login", "url"]);
  } finally {
    server.close();
  }
});

test("a read-only session's folder is shown from ~ only when it is under the home folder", () => {
  const now = Date.now();
  const odd = `/tmp${os.homedir()}/x`; // contains the home path, but is not under it
  ingestHook({ session_id: S(90), hook_event_name: "SessionStart", cwd: odd }, {}, now);
  ingestHook({ session_id: S(91), hook_event_name: "SessionStart", cwd: path.join(os.homedir(), "dev", "y") }, {}, now);
  const orphans = orphanAgents(new Set(), now);
  assert.equal(orphans.find((o) => o.sessionId === S(90))!.subtitle, odd);
  assert.equal(orphans.find((o) => o.sessionId === S(91))!.subtitle, path.join("~", "dev", "y"));
});

test("Windows: the same folder written two ways is one group; a drive's root has a name", () => {
  const now = Date.now();
  ingestHook({ session_id: S(92), hook_event_name: "SessionStart", cwd: "e:\\Hameau" }, {}, now);
  ingestHook({ session_id: S(93), hook_event_name: "SessionStart", cwd: "E:\\hameau" }, {}, now);
  ingestHook({ session_id: S(94), hook_event_name: "SessionStart", cwd: "E:\\hameau-perso" }, {}, now);
  ingestHook({ session_id: S(95), hook_event_name: "SessionStart", cwd: "/w/Hameau" }, {}, now);
  const group = (n: number) => orphanAgents(new Set(), now).find((o) => o.sessionId === S(n))!.group;
  assert.equal(group(92).key, group(93).key);
  assert.notEqual(group(92).key, group(94).key);
  assert.equal(group(95).key, "cwd:/w/Hameau", "POSIX: the folder as it is");
  if (process.platform !== "win32") return; // path.basename follows the system
  assert.equal(group(92).label, "Hameau");
  ingestHook({ session_id: S(96), hook_event_name: "SessionStart", cwd: "E:\\" }, {}, now);
  assert.equal(group(96).label, "E:\\");
});
