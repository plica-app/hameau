// MI-7: the sessions Hameau started for missions (the cap, the "mission" origin in the hamlet).

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MissionSessions } from "./mission-sessions.ts";
import { orphanAgents, ingestHook, setMissionOrigin } from "./sources/hooks.ts";

const T = "0123456789abcdef0123456789abcdef";

test("running: only sessions whose process is alive; kept across a restart in the private file", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "hameau-ms-")), "missions-sessions.json");
  const alive = new Set([10]);
  const s = new MissionSessions(file, (pid) => alive.has(pid));
  s.add({ token: T, pid: 10, ticket: "DEMO-1", provider: "claude", startedAt: 1 });
  s.add({ token: "f".repeat(32), pid: 11, ticket: "DEMO-2", provider: "codex", startedAt: 2 });
  assert.deepEqual(s.running().map((x) => x.pid), [10]);
  const again = new MissionSessions(file, (pid) => alive.has(pid));
  assert.deepEqual(again.running().map((x) => x.ticket), ["DEMO-1"]);
  alive.clear();
  assert.equal(again.running().length, 0);
});

test("byAgentId: only `mission:<token>` of a session Hameau started; a made-up id is nothing", () => {
  const s = new MissionSessions(null, () => true);
  s.add({ token: T, pid: 1, ticket: "DEMO-1", provider: "claude", startedAt: 1 });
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
  s.add({ token: T, pid: 1, ticket: "DEMO-1", provider: "claude", startedAt: 1 });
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
