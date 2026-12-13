import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Sessions with a host application (HAMEAU_HOST), docs/spec/declarations.md. Nothing here reads the
// real ~/.config/hameau or ~/.claude.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-hosted-"));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
process.env.HOME = tmp;
process.env.USERPROFILE = tmp;
process.env.HAMEAU_HOME = path.join(tmp, "cfg");
process.env.CLAUDE_PROJECTS_DIR = path.join(tmp, "projects");
process.env.CLAUDE_SETTINGS = path.join(tmp, "settings.json");
for (const v of ["HAMEAU_CONFIG", "HAMEAU_STATE", "HAMEAU_CLOUD_FILE", "HAMEAU_DECLARATIONS", "HAMEAU_ACCOUNT_FILE", "HAMEAU_MISSIONS", "HAMEAU_PIN_SPACE"]) delete process.env[v];
const { hookSessions, hostName, ingestHook, orphanAgents, settleHosted } = await import("./sources/hooks.ts");
const { mergeHooks } = await import("./sources/merge.ts");
const { Live } = await import("./live.ts");
const { toBuilding } = await import("./publish.ts");
const { declare } = await import("./declare.ts");
const { HOSTED } = await import("../shared/protocol.ts");

const MIN = 60_000;
const HOUR = 60 * MIN;
const T = Date.now();
const LIVE = process.pid;
// A second live process, to tell one turn's process from the next one's.
const other = spawn(process.execPath, ["-e", "setInterval(() => {}, 1e6)"], { stdio: "ignore" });
after(() => other.kill());
const LIVE2 = other.pid!;
const dead = () => spawnSync(process.execPath, ["-e", ""]).pid;

let n = 0;
let id = "";
let pid: number | undefined;
let clock = false;
let host: string | undefined;
beforeEach(() => {
  id = `0000057a-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  pid = undefined;
  clock = false;
  host = "francois";
});
const ns = (ms: number) => `${BigInt(ms) * 1_000_000n}`;
/** One event, `t` ms after T; `at`: when it happened, when that differs from its arrival. */
const ev = (event: string, t: number, extra: Record<string, unknown> = {}, at = t) =>
  ingestHook({ session_id: id, hook_event_name: event, cwd: path.join(tmp, "demo"), ...extra }, { host, pid: pid ? String(pid) : undefined, at: clock ? ns(T + at) : undefined }, T + t);
const seen = (t: number) => orphanAgents(new Set(), T + t).find((a) => a.sessionId === id);
const look = (t: number) => {
  const a = seen(t);
  return a ? [a.status, a.wait?.kind ?? null] : null;
};
const edit = (t: number) => {
  ev("PreToolUse", t, { tool_name: "Edit", tool_input: { file_path: "a.ts" } });
  ev("PostToolUse", t + 1, { tool_name: "Edit" });
};
/** A whole `claude -p` turn that changes a file, from `t` to `t + 40`. */
const turn = (t: number, source = "startup") => {
  ev("SessionStart", t, { source });
  ev("UserPromptSubmit", t + 1);
  edit(t + 10);
  ev("Stop", t + 30);
  ev("SessionEnd", t + 40, { reason: "other" });
};

test("host name: one line, cleaned, 40 characters; nothing left means no host", () => {
  assert.equal(hostName("  fran\n\tcois  "), "fran cois");
  assert.equal([...hostName("é🙂".repeat(40))!].length, 40);
  for (const v of [undefined, "", " \u0007 "]) assert.equal(hostName(v), null);
});

test("two turns: visible in between as done with its review, then back to work as the same agent", () => {
  pid = LIVE;
  turn(0);
  assert.deepEqual(look(50), ["done", "review"]);
  assert.equal(seen(50)!.host, "francois");
  assert.match(seen(50)!.place!, /\(francois\)$/);
  const first = seen(50)!.id;
  pid = LIVE2;
  ev("SessionStart", 10 * MIN, { source: "resume" });
  assert.deepEqual(look(10 * MIN), ["done", "review"], "nothing asked yet: the review still stands");
  ev("UserPromptSubmit", 10 * MIN + 5);
  assert.deepEqual(look(10 * MIN + 5), ["working", null]);
  const mine = orphanAgents(new Set(), T + 10 * MIN + 5).filter((a) => a.sessionId === id);
  assert.deepEqual(mine.map((a) => a.id), [first]);
  ev("Stop", 10 * MIN + 10);
  ev("SessionEnd", 10 * MIN + 11);
  assert.deepEqual(look(10 * MIN + 20), ["done", null], "this turn changed nothing");
});

test("a question left by a turn stays a decision after the process ended", () => {
  ev("UserPromptSubmit", 0);
  ev("Stop", 10, { last_assistant_message: "Which one?" });
  ev("SessionEnd", 11);
  assert.deepEqual(look(20), ["done", "decision"]);
});

test("interrupted: SessionEnd during a turn, idle and nothing pending", () => {
  ev("UserPromptSubmit", 0);
  ev("PreToolUse", 1, { tool_name: "Bash" });
  ev("PermissionRequest", 2, { tool_name: "Bash" });
  assert.deepEqual(look(3), ["blocked", "permission"]);
  ev("SessionEnd", 4);
  assert.deepEqual(look(5), ["idle", null]);
  assert.ok(seen(4 + HOSTED.quietMs - 1));
  assert.equal(seen(4 + HOSTED.quietMs), undefined);
});

test("killed at work, or while a permission waits: idle 5 s after its last event, still visible", () => {
  for (const asks of [false, true]) {
    id = `${asks ? "1" : "2"}${id.slice(1)}`;
    pid = dead();
    ev("UserPromptSubmit", 0);
    ev("PreToolUse", 1, { tool_name: "Bash" });
    if (asks) ev("PermissionRequest", 1, { tool_name: "Bash" });
    assert.equal(look(1 + HOSTED.deadGraceMs - 1)![0], asks ? "blocked" : "working", "its last events may still be on their way");
    assert.deepEqual(look(1 + HOSTED.deadGraceMs), ["idle", null]);
    assert.equal(hookSessions(T + 10_000).find((s) => s.sessionId === id)!.doing, null);
    assert.ok(seen(1 + HOSTED.quietMs - 1), "counted from its last event, not from when it was noticed");
    assert.equal(seen(1 + HOSTED.quietMs), undefined);
  }
});

test("a process that dies after its Stop, without SessionEnd, leaves the review in place", () => {
  pid = dead();
  ev("UserPromptSubmit", 0);
  edit(1);
  ev("Stop", 10);
  assert.deepEqual(look(MIN), ["done", "review"]);
});

test("killed, then resumed before anyone noticed: the old turn is interrupted, not still at work", () => {
  pid = LIVE;
  ev("UserPromptSubmit", 0);
  pid = LIVE2;
  ev("SessionStart", 100, { source: "compact" });
  assert.equal(look(100)![0], "working", "a compaction interrupts nothing");
  pid = LIVE;
  ev("SessionStart", 200, { source: "resume" });
  assert.deepEqual(look(200), ["idle", null]);
});

test("SessionStart overtaken by its own prompt doesn't stop the turn (no clock)", () => {
  pid = LIVE;
  ev("UserPromptSubmit", 0);
  ev("SessionStart", 1, { source: "resume" });
  assert.equal(look(2)![0], "working");
});

test("how long it stays: 12 h with a wait or a live process at work, else 30 min", () => {
  turn(0);
  assert.deepEqual(look(40 + HOSTED.waitingMs - 1), ["done", "review"]);
  assert.equal(seen(40 + HOSTED.waitingMs), undefined);

  id = `3${id.slice(1)}`; // finished, nothing to review
  ev("UserPromptSubmit", 0);
  ev("StopFailure", 1);
  assert.deepEqual(look(HOSTED.quietMs), ["done", null]);
  assert.equal(seen(1 + HOSTED.quietMs), undefined);

  id = `4${id.slice(1)}`; // at work, process alive
  pid = LIVE;
  ev("UserPromptSubmit", 0);
  assert.equal(look(11 * HOUR)![0], "working");
  assert.equal(seen(12 * HOUR + 1), undefined);

  id = `5${id.slice(1)}`; // at work, process unknown
  pid = undefined;
  ev("UserPromptSubmit", 0);
  assert.equal(look(29 * MIN)![0], "working");
  assert.equal(seen(30 * MIN), undefined);

  id = `6${id.slice(1)}`; // asks, process unknown
  ev("UserPromptSubmit", 0);
  ev("PermissionRequest", 1, { tool_name: "Bash" });
  assert.deepEqual(look(11 * HOUR), ["blocked", "permission"]);
});

test("/compact between two turns: working, then the review again", () => {
  turn(0);
  pid = LIVE2;
  ev("SessionStart", 100, { source: "resume" });
  ev("PreCompact", 101);
  assert.equal(look(102)![0], "working");
  ev("SessionStart", 103, { source: "compact" });
  ev("SessionEnd", 104);
  assert.deepEqual(look(105), ["done", "review"]);
});

// --- late events -----------------------------------------------------------------------------------

for (const withClock of [true, false]) {
  test(`SessionEnd before its turn's Stop: idle, then done with its review (${withClock ? "clock" : "process id"})`, () => {
    clock = withClock;
    pid = LIVE;
    ev("UserPromptSubmit", 0);
    edit(1);
    ev("SessionEnd", 20, {}, 12);
    assert.deepEqual(look(20), ["idle", null]);
    ev("Stop", 21, {}, 10);
    assert.deepEqual(look(22), ["done", "review"]);
    // The last tool's event, later still: dropped, as is anything else from that process.
    assert.equal(ev("PostToolUse", 5000, { tool_name: "Edit" }, 9), false);
    assert.equal(ev("PermissionRequest", 5000, { tool_name: "Edit" }, 9), false);
    assert.equal(ingestHook({ session_id: id, hook_event_name: "SubagentStop", agent_id: "a" }, { host, pid: String(pid), at: clock ? ns(T + 9) : undefined }, T + 5000), false);
    assert.deepEqual(look(5001), ["done", "review"]);
    assert.equal(seen(5001)!.activeAt, T + 21, "a dropped event doesn't make it last longer");
  });

  test(`the next turn is open: the previous process's Stop and SessionEnd don't end it (${withClock ? "clock" : "process id"})`, () => {
    clock = withClock;
    pid = LIVE;
    ev("UserPromptSubmit", 0);
    pid = LIVE2;
    ev("UserPromptSubmit", 100);
    pid = LIVE;
    assert.equal(ev("Stop", 110, {}, 50), false);
    assert.equal(ev("SessionEnd", 111, {}, 51), false);
    assert.equal(ev("PostToolUse", 112, { tool_name: "Bash" }, 49), false);
    assert.equal(look(113)![0], "working");
    pid = LIVE2;
    ev("Stop", 120);
    ev("SessionEnd", 121);
    assert.deepEqual(look(122), ["done", null]);
  });
}

test("a Stop older than the turn's opening is dropped, even after a SessionEnd", () => {
  clock = true;
  ev("UserPromptSubmit", 100);
  ev("SessionEnd", 120);
  assert.equal(ev("Stop", 130, {}, 90), false);
  assert.deepEqual(look(131), ["idle", null]);
});

test("the same process takes the session up again: its events count", () => {
  pid = LIVE;
  turn(0);
  ev("UserPromptSubmit", 100);
  ev("PreToolUse", 101, { tool_name: "Bash" });
  assert.equal(look(102)![0], "working");
});

test("a background subagent that ends after its turn leaves the session done", () => {
  pid = LIVE;
  ev("UserPromptSubmit", 0);
  ev("PreToolUse", 1, { agent_id: "bg", tool_name: "Read" });
  ev("Stop", 2);
  ev("PostToolUse", 3, { agent_id: "bg", tool_name: "Read" });
  assert.equal(look(3)![0], "working");
  ev("SubagentStop", 4, { agent_id: "bg" });
  assert.equal(look(5)![0], "done");
});

// --- the host, said again by each event ------------------------------------------------------------

test("without HAMEAU_HOST: hidden at SessionEnd, removed when its process dies, no host field", () => {
  host = undefined;
  turn(0);
  assert.equal(seen(50), undefined);
  id = `7${id.slice(1)}`;
  pid = dead();
  ev("UserPromptSubmit", 0);
  assert.equal(seen(1), undefined);
  id = `8${id.slice(1)}`;
  pid = undefined;
  ev("UserPromptSubmit", 0);
  assert.ok(!("host" in seen(1)!));
  assert.match(seen(1)!.place!, /\(hors hôte\)$/);
});

test("resumed in a plain terminal: an ordinary session from its first event there", () => {
  pid = LIVE;
  turn(0);
  host = undefined;
  pid = LIVE2;
  ev("SessionStart", 100, { source: "resume" });
  assert.deepEqual(look(100), ["idle", null]);
  assert.ok(!("host" in seen(100)!));
  // The application's last Stop, very late: not this terminal's.
  host = "francois";
  pid = LIVE;
  assert.equal(ev("Stop", 101), false);
  assert.ok(!("host" in seen(101)!));
  host = undefined;
  pid = LIVE2;
  ev("SessionEnd", 110);
  assert.equal(seen(111), undefined);
});

test("subagent events leave the host as it is; another application takes it over", () => {
  ev("UserPromptSubmit", 0);
  host = undefined;
  ev("PreToolUse", 1, { agent_id: "a", tool_name: "Read" });
  assert.equal(seen(1)!.host, "francois");
  host = "autre app";
  ev("UserPromptSubmit", 2);
  assert.equal(seen(2)!.host, "autre app");
});

// --- herdr -----------------------------------------------------------------------------------------

const pane = (sessionId: string | null) => ({
  id: "herdr:p1",
  source: "herdr" as const,
  sessionId,
  label: null,
  title: "p1",
  subtitle: "",
  status: "idle" as const,
  cwd: null,
  group: { key: "w", label: "w", order: 0 },
  place: "w › 1",
  caps: { prompt: true, keys: true, terminal: true, focus: true },
  activeAt: null,
});
const inPane = (event: string, t: number, agent?: string) =>
  ingestHook({ session_id: id, hook_event_name: event }, { host, pane: "p1", agent }, T + t);
const merged = (sessionId: string | null, t: number, hired = new Map<string, string>()) =>
  mergeHooks([pane(sessionId)], hired, T + t).agents.filter((a) => a.source === "herdr" || a.sessionId === id);

test("in a herdr pane: one agent, herdr's, readable but not answered from here", () => {
  inPane("UserPromptSubmit", 0);
  const [a, ...rest] = merged(id, 1);
  assert.equal(rest.length, 0);
  assert.deepEqual([a!.id, a!.host, a!.status, a!.place], ["herdr:p1", "francois", "working", "w › 1"]);
  assert.deepEqual(a!.caps, { prompt: false, keys: false, terminal: true, focus: true });
  // As long as herdr lists the pane, whatever the durations; then on its own, where they apply.
  inPane("Stop", 10);
  assert.equal(merged(id, 13 * HOUR)[0]!.host, "francois");
  assert.deepEqual(mergeHooks([], new Map(), T + 20).agents.filter((x) => x.sessionId === id).map((x) => x.id), [`session:${id}`]);
  assert.deepEqual(mergeHooks([], new Map(), T + 13 * HOUR).agents.filter((x) => x.sessionId === id), []);
});

test("in a herdr pane: a killed turn is settled before the pane shows it", () => {
  pid = dead();
  ev("UserPromptSubmit", 0);
  assert.equal(merged(id, 10_000)[0]!.status, "idle");
});

test("a pane id only inherited from the application claims nothing when herdr knows its session", () => {
  inPane("UserPromptSubmit", 0);
  const two = merged("ffffffff-0000-4000-8000-000000000000", 1);
  assert.deepEqual(two.map((a) => [a.id, a.host ?? null]), [["herdr:p1", null], [`session:${id}`, "francois"]]);
  assert.equal(two[0]!.caps.prompt, true);
  // herdr doesn't say which session runs there, or Hameau hired it: it is the pane's.
  assert.deepEqual(merged(null, 1).map((a) => a.id), ["herdr:p1"]);
  inPane("PreToolUse", 2, "hire:x");
  assert.deepEqual(merged("ffffffff-0000-4000-8000-000000000000", 3, new Map([["herdr:p1", "hire:x"]])).map((a) => a.id), ["herdr:p1"]);
});

// --- the state -------------------------------------------------------------------------------------

test("state: host and read-only reason, same first name across turns, piloted hides the wait, never published", async () => {
  const live = new Live({ host: { kind: "herdr", version: () => null, list: async () => [] } as never, changed: () => {} });
  const agent = async () => {
    await live.refresh();
    return live.state.agents.find((a) => a.sessionId === id);
  };
  turn(0);
  const a = (await agent())!;
  assert.deepEqual([a.host, a.status, a.wait?.kind, a.readOnlyCode], ["francois", "done", "review", "host"]);
  assert.match(a.readOnly!, /dans francois/);
  ev("SessionStart", 50, { source: "resume" });
  ev("UserPromptSubmit", 51);
  const b = (await agent())!;
  assert.deepEqual([b.id, b.first, b.status], [a.id, a.first, "working"]);
  const building = toBuilding([b], { name: "x", secret: "s", direct: true, ticketPrefixes: ["HAM"] });
  assert.ok(!JSON.stringify(building).includes("francois"));
  ev("Stop", 60);
  declare(id, { control: "piloted", host: "elsewhere" });
  const c = (await agent())!;
  assert.deepEqual([c.host, c.status, c.wait], ["francois", "idle", null]);
  host = undefined;
  ev("UserPromptSubmit", 70);
  assert.ok(!("host" in (await agent())!));
  settleHosted(T + HOUR); // ordinary sessions aren't concerned
  assert.equal(hookSessions(T + 71).find((s) => s.sessionId === id)!.status, "working");
});
