// Conformance, publication side (docs/spec/publication.md): a real daemon linked to the fake team
// server publishes its building; every request must conform, and nothing private may leave.

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { hookFixture, request, startDaemon, until, type Daemon } from "./lib.ts";
import { startFakeServer, type FakeServer } from "./fake-server.ts";

const SESSION = "c0ffee00-0000-4000-8000-0000000000a1";
const OUTSIDE = "c0ffee00-0000-4000-8000-0000000000a2";
const SECRET_TITLE = "Client confidentiel : refonte";
let d: Daemon;
let srv: FakeServer;
let cwd = "";

before(async () => {
  srv = await startFakeServer();
  d = await startDaemon();
  cwd = path.join(d.home, "work", "demo-137-dashboard");
  fs.mkdirSync(path.join(cwd, ".git"), { recursive: true });
  fs.writeFileSync(path.join(cwd, ".git", "HEAD"), "ref: refs/heads/feature/demo-137-dashboard\n");
  const elsewhere = path.join(d.home, "private");
  fs.mkdirSync(elsewhere, { recursive: true });
  for (const name of ["SessionStart", "UserPromptSubmit", "PreToolUse"]) {
    await request(d, "POST", "/api/hook", hookFixture(name, { session: SESSION, cwd }), { "x-hameau-host": "conformance-app" });
    await request(d, "POST", "/api/hook", hookFixture(name, { session: OUTSIDE, cwd: elsewhere }));
  }
  await request(d, "POST", "/api/declare", { session: SESSION, title: SECRET_TITLE, team: "client-x" });
});
after(async () => {
  await d?.stop();
  await srv?.close();
});

test("linking: the device flow, then /v1/me, with the token as a Bearer", async () => {
  const r = await request(d, "POST", "/api/action", { action: "village_login", url: srv.url, name: "Atelier conformité", scope: { include: [d.scope("work")], exclude: [] } });
  assert.equal(r.status, 200, r.text);
  const res = (r.json() as { result: { code: string; uri: string } }).result;
  assert.ok(res.code && res.uri.startsWith(srv.url));
  await until("linked", async () => {
    const s = (await request(d, "GET", "/api/state")).json() as { village: { links: unknown[] } };
    return s.village.links.length === 1;
  });
  const me = await until("asked /v1/me", () => srv.received.find((x) => x.path === "/v1/me"));
  assert.ok(me.auth && srv.tokens.has(me.auth.slice(7)), "the device token, as a Bearer");
  const acc = await until("account shown", async () => {
    const s = (await request(d, "GET", "/api/state")).json() as { account: { label: string | null } };
    return s.account.label ? s.account : null;
  });
  assert.equal(acc.label, "Conformance server");
});

test("publishing: valid buildings, only the agents in scope, nothing private", async () => {
  const b = await until("a building published", () => srv.received.find((x) => x.path === "/v1/building" && x.body.includes('"agents":[{')), 20_000);
  assert.equal(b.problem, null, b.problem ?? "");
  const building = JSON.parse(b.body) as { name: string; agents: { id: string }[] };
  assert.equal(building.name, "Atelier conformité");
  assert.equal(building.agents.length, 1, "the session outside ~/work is not published");
  for (const x of srv.received.filter((y) => y.method === "POST" && y.path.startsWith("/v1/"))) {
    for (const leak of [SECRET_TITLE, "client-x", SESSION, OUTSIDE, cwd, d.home, "demo-137-dashboard", "npm test", "conformance-app"]) {
      assert.ok(!x.body.includes(leak), `${x.path} leaks ${leak}`);
    }
  }
});

test("every request the server got conforms", () => {
  const bad = srv.received.filter((x) => x.problem);
  assert.deepEqual(bad.map((x) => `${x.path}: ${x.problem}`), []);
  assert.ok(!srv.received.some((x) => x.path === "/v1/costs"), "no consumption numbers without the opt-in");
});

test("unlinking: nothing is sent any more", async () => {
  const s = (await request(d, "GET", "/api/state")).json() as { village: { links: { id: string }[] } };
  const r = await request(d, "POST", "/api/action", { action: "village_logout", link: s.village.links[0]!.id });
  assert.equal(r.status, 200);
  const n = srv.received.length;
  await new Promise((res) => setTimeout(res, 6_000));
  assert.ok(!srv.received.slice(n).some((x) => x.path === "/v1/building"), "a building was sent after unlinking");
});
