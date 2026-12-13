// Conformance, local side: the declarations (docs/spec/declarations.md) and the daemon's local API
// (docs/spec/local-api.md), checked against the published JSON Schemas on a running daemon.

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { assertSchema, firstEvent, hookFixture, request, startDaemon, until, type Daemon } from "./lib.ts";

const SESSION = "c0ffee00-0000-4000-8000-000000000001";
const MANAGER = "c0ffee00-0000-4000-8000-000000000002";
let d: Daemon;
let cwd = "";

before(async () => {
  d = await startDaemon();
  cwd = path.join(d.home, "work", "demo-project");
  fs.mkdirSync(cwd, { recursive: true });
});
after(() => d?.stop());

type State = { protocol: string; agents: { id: string; sessionId: string | null; status: string; team: string | null; control: string; mission: { title: string; fields: [string, string][] } | null; source: string; wait?: { kind: string } | null; host?: string; first: string; readOnlyCode?: string; caps: { prompt: boolean; keys: boolean } }[] };
const state = async () => {
  const r = await request(d, "GET", "/api/state");
  assert.equal(r.status, 200);
  const s = r.json() as State;
  assertSchema("HameauState", s);
  return s;
};
const agentOf = async (session: string) => (await state()).agents.find((a) => a.sessionId === session);
const hook = async (name: string, headers: Record<string, string> = {}) => {
  const r = await request(d, "POST", "/api/hook", hookFixture(name, { session: SESSION, cwd }), headers);
  assert.equal(r.status, 200, r.text);
};

test("GET /api/health: open, versions, schema", async () => {
  const r = await request(d, "GET", "/api/health");
  assert.equal(r.status, 200);
  const h = r.json() as { protocol: string };
  assertSchema("HealthResponse", h);
  assert.match(h.protocol, /^1\.\d+$/, "this suite checks protocol 1.x");
});

test("GET /api/status: a valid summary that agrees with the health check", async () => {
  const r = await request(d, "GET", "/api/status");
  assert.equal(r.status, 200);
  const s = r.json() as { protocol: string; http: boolean; port: number | null };
  assertSchema("StatusResponse", s);
  const h = (await request(d, "GET", "/api/health")).json() as { protocol: string; http: boolean };
  assert.equal(s.protocol, h.protocol);
  assert.equal(s.http, h.http);
  assert.equal(s.port === null, !s.http);
});

test("GET /api/state and the first event of /api/events: the same state, valid", async () => {
  const s = await state();
  assert.equal(s.protocol, ((await request(d, "GET", "/api/health")).json() as { protocol: string }).protocol);
  const ev = await firstEvent(d);
  assert.equal(ev.event, "state");
  assert.match(ev.contentType, /^text\/event-stream/);
  assertSchema("HameauState", ev.data);
});

test("hooks: a session seen by its hooks only appears, read-only, and follows its events", async () => {
  await hook("SessionStart");
  const a = await until("the session appears", () => agentOf(SESSION));
  assert.equal(a.source, "hooks");
  await hook("UserPromptSubmit");
  await until("working", async () => (await agentOf(SESSION))?.status === "working");
  await hook("PreToolUse");
  await hook("Notification");
  const blocked = await until("blocked on a permission", async () => {
    const x = await agentOf(SESSION);
    return x?.status === "blocked" ? x : null;
  });
  assert.equal(blocked.wait?.kind, "permission");
  await hook("PostToolUse");
  await hook("Stop");
  await until("done", async () => (await agentOf(SESSION))?.status === "done");
});

test("sessions with a host application: the turn counts, not the process", async (t) => {
  const { protocol } = (await request(d, "GET", "/api/health")).json() as { protocol: string };
  if (protocol === "1.0") return t.skip("added in protocol 1.1");
  assert.ok(!("host" in (await agentOf(SESSION))!), "no host without x-hameau-host");
  const session = "c0ffee00-0000-4000-8000-000000000003";
  // UTF-8 bytes, as the hook script sends them.
  const headers = { "x-hameau-host": Buffer.from(`  Éditeur\t${"x".repeat(60)}`).toString("latin1") };
  const name = `Éditeur ${"x".repeat(32)}`;
  const send = async (fixture: string, h = headers) => assert.equal((await request(d, "POST", "/api/hook", hookFixture(fixture, { session, cwd }), h)).status, 200);
  const is = (status: string, wait: string | null) =>
    until(`${status}, wait ${wait}`, async () => {
      const a = await agentOf(session);
      return a?.status === status && (a.wait?.kind ?? null) === wait ? a : null;
    });

  for (const f of ["SessionStart", "UserPromptSubmit", "PermissionRequest.edit"]) await send(f);
  const asks = await is("blocked", "permission");
  assert.equal(asks.host, name, "cleaned, 40 characters at most");
  assert.deepEqual([asks.readOnlyCode, asks.caps.prompt, asks.caps.keys], ["host", false, false]);
  for (const f of ["PostToolUse.edit", "Stop", "SessionEnd"]) await send(f);
  const rests = await is("done", "review");

  await send("SessionStart.resume");
  await send("UserPromptSubmit");
  const again = await is("working", null);
  assert.deepEqual([again.id, again.first], [rests.id, rests.first], "the same agent");
  await send("SessionEnd"); // no Stop: interrupted
  await is("idle", null);

  // Resumed in a plain terminal: an ordinary session, hidden at its end.
  await send("SessionStart.resume", {} as typeof headers);
  await until("no host any more", async () => {
    const a = await agentOf(session);
    return !!a && !("host" in a);
  });
  await send("SessionEnd", {} as typeof headers);
  await until("hidden", async () => !(await agentOf(session)));
});

test("sessions with a host application: a killed turn doesn't stay at work", async (t) => {
  const { protocol } = (await request(d, "GET", "/api/health")).json() as { protocol: string };
  if (protocol === "1.0") return t.skip("added in protocol 1.1");
  const session = "c0ffee00-0000-4000-8000-000000000004";
  const gone = spawnSync(process.execPath, ["-e", ""]).pid;
  await request(d, "POST", "/api/hook", hookFixture("UserPromptSubmit", { session, cwd }), { "x-hameau-host": "francois", "x-hameau-pid": String(gone) });
  await until("working", async () => (await agentOf(session))?.status === "working");
  await until("idle once its process is known to be dead", async () => (await agentOf(session))?.status === "idle");
});

test("declarations by environment: the hook's x-hameau-* headers", async () => {
  await hook("UserPromptSubmit", { "x-hameau-team": "conformance", "x-hameau-control": "piloted", "x-hameau-manager": MANAGER, "x-hameau-mission": "Spec check" });
  const a = await until("declared by headers", async () => {
    const x = await agentOf(SESSION);
    return x?.team === "conformance" ? x : null;
  });
  assert.equal(a.control, "piloted");
  assert.equal(a.mission?.title, "Spec check");
});

test("POST /api/declare: JSON and form, fields, clear, forget", async () => {
  const json = { session: SESSION, title: "Recette 1.1", status: "en recette", link: "https://tickets.example/DEMO-1", fields: { Branche: "feat/x" }, team: "conf-team" };
  assertSchema("DeclareRequest", json);
  const r = await request(d, "POST", "/api/declare", json);
  assert.equal(r.status, 200, r.text);
  assertSchema("DeclareResponse", r.json());
  const a = await until("mission declared", async () => {
    const x = await agentOf(SESSION);
    return x?.mission?.title === "Recette 1.1" ? x : null;
  });
  assert.equal(a.team, "conf-team");
  assert.ok(a.mission!.fields.some(([k, v]) => k === "Branche" && v === "feat/x"));

  const form = new URLSearchParams([["session", SESSION], ["title", "Par formulaire"], ["field", "Lot=2"]]).toString();
  const f = await request(d, "POST", "/api/declare", form, { "content-type": "application/x-www-form-urlencoded" });
  assert.equal(f.status, 200, f.text);
  await until("form declared", async () => (await agentOf(SESSION))?.mission?.title === "Par formulaire");

  const c = await request(d, "POST", "/api/declare", { session: SESSION, clear_mission: true });
  assert.equal(c.status, 200);
  await until("mission cleared", async () => (await agentOf(SESSION))?.mission?.title !== "Par formulaire");

  const bad = await request(d, "POST", "/api/declare", { title: "no session" });
  assert.equal(bad.status, 400);
  assertSchema("ErrorResponse", bad.json());

  const g = await request(d, "POST", "/api/declare", { session: SESSION, forget: true });
  assert.equal(g.status, 200);
  await until("forgotten", async () => (await agentOf(SESSION))?.team !== "conf-team");
});

test("POST /api/action: valid shapes, answers and errors as the spec says", async () => {
  const lang = { action: "set_lang", lang: "en" };
  assertSchema("Action", lang);
  const r = await request(d, "POST", "/api/action", lang);
  assert.equal(r.status, 200, r.text);
  assertSchema("ActionResponse", r.json());
  await until("lang in the state", async () => ((await state()) as unknown as { lang?: string }).lang === "en");

  // No default server: an address is required to link.
  const noUrl = await request(d, "POST", "/api/action", { action: "village_login", scope: { include: ["~"], exclude: [] } });
  assert.equal(noUrl.status, 400);
  const e = noUrl.json() as { code?: string };
  assertSchema("ErrorResponse", e);
  assert.equal(e.code, "serverUrlMissing");

  // An agent seen by its hooks only can't be driven.
  const s = await state();
  const ro = s.agents.find((a) => a.source === "hooks");
  if (ro) {
    const p = await request(d, "POST", "/api/action", { action: "prompt", agent: ro.id, text: "hello" });
    assert.equal(p.status, 400);
    assertSchema("ErrorResponse", p.json());
  }

  const unknown = await request(d, "POST", "/api/action", { action: "nope" });
  assert.equal(unknown.status, 400);
  const json = await request(d, "POST", "/api/action", "action=set_lang", { "content-type": "application/x-www-form-urlencoded" });
  assert.equal(json.status, 415, "actions take JSON only");
});

test("GET /api/choices and /api/conversation answer with their documented shapes", async () => {
  const s = await state();
  const a = s.agents[0];
  if (a) {
    const c = await request(d, "GET", `/api/choices?agent=${encodeURIComponent(a.id)}`);
    assert.equal(c.status, 200);
    assertSchema("ChoicesResponse", c.json());
  }
  const none = await request(d, "GET", `/api/conversation?session=${SESSION}`);
  assert.ok(none.status === 404 || none.status === 200);
  if (none.status === 200) assertSchema("ConversationResponse", none.json());
  else assertSchema("ErrorResponse", none.json());
});

test("no proof over TCP, no CORS: what the spec promises about access", async () => {
  // Over the socket everything above worked without a token. Over TCP, without one, a protected route is refused.
  const log = d.log();
  const port = /127\.0\.0\.1:(\d+)/.exec(log)?.[1];
  if (!port) return; // an external daemon: its port is not known here
  const r = await fetch(`http://127.0.0.1:${port}/api/state`);
  assert.equal(r.status, 401);
  const pre = await fetch(`http://127.0.0.1:${port}/api/state`, { method: "OPTIONS", headers: { origin: "https://evil.example" } });
  assert.notEqual(pre.status, 200);
});
