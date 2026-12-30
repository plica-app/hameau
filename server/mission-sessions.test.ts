// The sessions Hameau started for missions (the cap, the "mission" origin in the hamlet).

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Agent } from "../shared/protocol.ts";

// Never the real ~/.config/hameau nor ~/.claude: set before the modules that read them are loaded.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-ms-home-"));
process.env.HOME = tmp;
process.env.USERPROFILE = tmp;
process.env.HAMEAU_HOME = path.join(tmp, "data");
process.env.CLAUDE_SETTINGS = path.join(tmp, "claude", "settings.json");
process.env.CLAUDE_PROJECTS_DIR = path.join(tmp, "claude", "projects");
const { MissionSessions } = await import("./mission-sessions.ts");
const { orphanAgents, ingestHook, setMissionOrigin } = await import("./sources/hooks.ts");
const { scoped, toBuilding } = await import("./publish.ts");

const T = "0123456789abcdef0123456789abcdef";

test("running: only sessions whose process is alive; kept across a restart in the private file", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "hameau-ms-")), "missions-sessions.json");
  const alive = new Set([10]);
  const s = new MissionSessions(file, (pid) => alive.has(pid));
  s.add({ token: T, pid: 10, ticket: "DEMO-1", provider: "claude", startedAt: 1, cwd: "C:\\wt" });
  s.add({ token: "f".repeat(32), pid: 11, ticket: "DEMO-2", provider: "codex", startedAt: 2, cwd: "C:\\wt" });
  assert.deepEqual(s.running().map((x) => x.pid), [10]);
  const again = new MissionSessions(file, (pid) => alive.has(pid));
  assert.deepEqual(again.running().map((x) => x.ticket), ["DEMO-1"]);
  alive.clear();
  assert.equal(again.running().length, 0);
});

test("byAgentId: only `mission:<token>` of a session Hameau started; a made-up id is nothing", () => {
  const s = new MissionSessions(null, () => true);
  s.add({ token: T, pid: 1, ticket: "DEMO-1", provider: "claude", startedAt: 1, cwd: "C:\\wt" });
  assert.equal(s.byAgentId(`mission:${T}`)?.ticket, "DEMO-1");
  assert.equal(s.byAgentId(`mission:${"a".repeat(32)}`), null);
  assert.equal(s.byAgentId(T), null);
  assert.equal(s.byAgentId(null), null);
});

test("a damaged file is an empty list, never a crash", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "hameau-ms-")), "x.json");
  fs.writeFileSync(file, '[{"token":"../x","pid":-1}, 3, null]');
  assert.deepEqual(new MissionSessions(file, () => true).running(), []);
});

test("the hamlet shows a session started for a mission like the others, with origin \"mission\"; any other id without", () => {
  const s = new MissionSessions(null, () => true);
  s.add({ token: T, pid: 1, ticket: "DEMO-1", provider: "claude", startedAt: 1, cwd: "C:\\wt" });
  setMissionOrigin((id) => !!s.byAgentId(id));
  try {
    const now = Date.now();
    ingestHook({ hook_event_name: "SessionStart", session_id: "11111111-1111-1111-1111-111111111111", cwd: os.tmpdir() }, { agent: `mission:${T}` }, now);
    ingestHook({ hook_event_name: "SessionStart", session_id: "22222222-2222-2222-2222-222222222222", cwd: os.tmpdir() }, { agent: `mission:${"b".repeat(32)}` }, now);
    const agents = orphanAgents(new Set(), now);
    const a = agents.find((x) => x.sessionId === "11111111-1111-1111-1111-111111111111");
    const b = agents.find((x) => x.sessionId === "22222222-2222-2222-2222-222222222222");
    assert.equal(a?.origin, "mission");
    assert.equal(b?.origin, undefined, "HAMEAU_AGENT_ID set by hand is not a mission");
    assert.equal(a?.source, "hooks", "shown like the other sessions the hooks report");
  } finally {
    setMissionOrigin(() => false);
  }
});

test("a mission session no hook reports (Codex) still shows in the hamlet, read-only, origin \"mission\", until a hook claims it", () => {
  const s = new MissionSessions(null, () => true);
  const cwd = path.join(os.tmpdir(), "hameau-missions", "DEMO-9-abcdef01");
  s.add({ token: "c".repeat(32), pid: 1, ticket: "DEMO-9", provider: "codex", startedAt: 5, cwd });
  setMissionOrigin(
    (id) => !!s.byAgentId(id),
    () => s.running().map((x) => ({ agentId: `mission:${x.token}`, cwd: x.cwd, provider: x.provider, startedAt: x.startedAt })),
  );
  try {
    const now = Date.now();
    const a = orphanAgents(new Set(), now).find((x) => x.id === `mission:${"c".repeat(32)}`);
    assert.ok(a);
    assert.equal(a.origin, "mission");
    assert.equal(a.status, "unknown");
    assert.deepEqual(a.caps, { prompt: false, keys: false, terminal: false, focus: false });
    assert.match(a.place ?? "", /\(Codex\)$/);
    // Its hooks speak (Claude Code): the hook session takes its place, no double.
    ingestHook({ hook_event_name: "SessionStart", session_id: "33333333-3333-3333-3333-333333333333", cwd }, { agent: `mission:${"c".repeat(32)}` }, now);
    const all = orphanAgents(new Set(), now).filter((x) => x.origin === "mission" && x.cwd === cwd);
    assert.equal(all.length, 1);
    assert.equal(all[0]!.sessionId, "33333333-3333-3333-3333-333333333333");
  } finally {
    setMissionOrigin(() => false);
  }
});

test("a quiet mission session (no event for long, its pid unknown) stays shown while its process runs", () => {
  const s = new MissionSessions(null, () => true);
  const tok = "d".repeat(32);
  s.add({ token: tok, pid: 1, ticket: "DEMO-3", provider: "claude", startedAt: 1, cwd: os.tmpdir() });
  setMissionOrigin(
    (id) => !!s.byAgentId(id),
    () => s.running().map((x) => ({ agentId: `mission:${x.token}`, cwd: x.cwd, provider: x.provider, startedAt: x.startedAt })),
  );
  try {
    const then = Date.now() - 3 * 3600_000;
    ingestHook({ hook_event_name: "SessionStart", session_id: "44444444-4444-4444-4444-444444444444", cwd: os.tmpdir() }, { agent: `mission:${tok}` }, then);
    const shown = orphanAgents(new Set(), Date.now()).filter((x) => x.origin === "mission" && (x.sessionId === "44444444-4444-4444-4444-444444444444" || x.id === `mission:${tok}`));
    assert.equal(shown.length, 1);
    assert.equal(shown[0]!.sessionId, "44444444-4444-4444-4444-444444444444");
  } finally {
    setMissionOrigin(() => false);
  }
});

test("a mission's worktree is published with its repository, as an ordinary agent; excluding ~/hameau-missions keeps it out", (t) => {
  if (spawnSync("git", ["--version"]).status !== 0) return t.skip("git isn't installed");
  // As git writes it: no short name (RUNNER~1), no link (/var on macOS).
  const base = fs.realpathSync.native(tmp);
  const repo = path.join(base, "dev", "api");
  const cwd = path.join(base, "hameau-missions", "DEMO-1-abcdef01");
  fs.mkdirSync(repo, { recursive: true });
  const git = (...args: string[]) => {
    const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: repo, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  };
  git("init", "-q");
  git("commit", "-q", "--allow-empty", "-m", "x");
  git("worktree", "add", "--no-track", "-b", "mission/DEMO-1", cwd, "HEAD");

  const agent = { id: "s1", first: "Lou", status: "working", cwd, interns: [], origin: "mission" } as unknown as Agent;
  const inScope = scoped([agent], { include: [repo], exclude: [] });
  assert.equal(inScope.length, 1);
  assert.equal(scoped([agent], { include: [path.join(base, "dev", "other")], exclude: [] }).length, 0);
  assert.equal(scoped([agent], { include: [repo], exclude: [path.join(base, "hameau-missions")] }).length, 0);
  // Where it comes from stays on the machine.
  const sent = JSON.stringify(toBuilding(inScope, { name: "x", secret: "s", direct: false }));
  assert.doesNotMatch(sent, /mission|origin/);
});
