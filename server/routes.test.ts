import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";

// The route table, stated: a new route, a changed proof or a bigger body limit must change this test
// too. Nothing here touches the real ~/.config/hameau.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-routes-"));
process.env.HOME = tmp;
process.env.USERPROFILE = tmp; // what Node reads under Windows instead of HOME
process.env.HAMEAU_TOKEN_FILE = path.join(tmp, "cfg", "token");
const { ROUTES } = await import("./routes.ts");
const { createHandler, findRoute } = await import("./router.ts");
const { ACTION_PROOFS, actionProofs } = await import("./action-proofs.ts");
const { LocalAuth, isOpenRoute } = await import("./auth.ts");
const { EventStreams } = await import("./sse.ts");
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const KB = 1024;
const MB = 1024 * KB;

test("the route table: method, path, proof, body type and size limit, in the order they are tried", () => {
  const rows = ROUTES.map((r) => [r.method.join(" "), typeof r.path === "string" ? r.path : String(r.path), r.proof.join(" "), r.body ? `${r.body.type} ${r.body.limit}` : "-"]);
  assert.deepEqual(rows, [
    ["GET HEAD", "/api/health", "open", "-"],
    ["POST", "/api/session", "open", `json ${4 * KB}`],
    ["POST", "/api/open", "socket", "-"],
    ["GET", "/api/events", "socket token session", "-"],
    ["GET", "/api/status", "socket token session", "-"],
    ["GET", "/api/state", "socket token session", "-"],
    ["GET", "/api/read", "socket token session", "-"],
    ["GET", "/api/conversation", "socket token session", "-"],
    ["GET", "/api/choices", "socket token session", "-"],
    ["POST", "/api/hook", "socket token session", `json ${4 * MB}`],
    ["POST", "/api/declare", "socket token session", `json-or-form ${64 * KB}`],
    ["POST", "/api/upload", "socket token session", `bytes ${25 * MB}`],
    ["GET", String(/^\/api\/upload\/([\s\S]*)$/), "socket token session", "-"],
    ["POST", "/api/action", "socket token session", `json ${256 * KB}`],
    ["GET HEAD", String(/^(?!\/api\/)/), "open", "-"],
  ]);
});

test("the gate and the table agree on what is open (else the gate would ask a proof, or skip one)", () => {
  const samples = (p: string | RegExp) => (typeof p === "string" ? [p] : String(p).includes("upload") ? ["/api/upload/a.png"] : ["/", "/index.html", "/assets/a.js", "/office/x.glb"]);
  for (const r of ROUTES) {
    for (const method of r.method) {
      for (const p of samples(r.path)) {
        assert.equal(isOpenRoute(method, p), r.proof.includes("open"), `${method} ${p}`);
        assert.equal(findRoute(ROUTES, method, p)?.route, r, `${method} ${p} reaches its own row`);
      }
    }
  }
  // Nothing under /api/ falls to the interface's files, whatever the method.
  for (const m of ["GET", "HEAD", "POST", "PUT", "DELETE"]) assert.equal(findRoute(ROUTES, m, "/api/nope"), null, m);
  assert.equal(findRoute(ROUTES, "HEAD", "/api/state"), null, "HEAD is only open where GET is open");
});

test("the router: a browser session never mints an open code; a route's body type is enforced before its handler", async () => {
  const auth = new LocalAuth(process.env.HAMEAU_TOKEN_FILE!, () => {});
  let acted = 0;
  const app = {
    auth,
    port: 0,
    host: {} as never,
    live: { state: { agents: [] }, schedule: () => {} } as never,
    streams: new EventStreams(),
    act: async () => ++acted,
  };
  const server = http.createServer(createHandler(app as never, { socket: false, ipv6: () => false }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as net.AddressInfo).port;
  app.port = port;
  const call = async (method: string, p: string, headers: Record<string, string> = {}, body?: string) => {
    const res = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers, body });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };
  try {
    const s = auth.issueSession();
    const viaSession = await call("POST", "/api/open", { "x-hameau-session": s });
    assert.equal(viaSession.status, 401);
    assert.equal(viaSession.json.code, "unauthorized");
    assert.equal((await call("POST", "/api/open", { "x-hameau-token": auth.current() })).status, 401, "the token alone never opens the Bureau");
    const typed = await call("POST", "/api/action", { "x-hameau-session": s, "content-type": "text/plain" }, "{}");
    assert.equal(typed.status, 415);
    assert.equal(acted, 0, "refused before the action runs");
    assert.equal((await call("POST", "/api/action", { "x-hameau-session": s, "content-type": "application/json" }, "{}")).status, 200);
    assert.equal(acted, 1);
    assert.equal((await call("PUT", "/api/state", { "x-hameau-session": s })).status, 404);
  } finally {
    server.close();
  }
});

test("each action's proofs: the token never starts or steers a session, nor touches the missions; Start, folders and limits take the Bureau's session only", async () => {
  const auth = new LocalAuth(process.env.HAMEAU_TOKEN_FILE!, () => {});
  const acted: string[] = [];
  const app = {
    auth,
    port: 0,
    host: {} as never,
    live: { state: { agents: [] }, schedule: () => {} } as never,
    streams: new EventStreams(),
    act: async (b: Record<string, unknown>) => void acted.push(String(b.action)),
  };
  const server = http.createServer(createHandler(app as never, { socket: false, ipv6: () => false }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as net.AddressInfo).port;
  app.port = port;
  const post = async (headers: Record<string, string>, action: string) => {
    const res = await fetch(`http://127.0.0.1:${port}/api/action`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ action }) });
    return { status: res.status, code: ((await res.json()) as { code?: string }).code };
  };
  try {
    const harmless = ["focus", "set_name", "mark_seen", "set_brand", "set_lang", "village_rename", "village_logout"];
    const bureau = ["missions_card_start", "missions_card_seen", "missions_workspace", "missions_limits"];
    assert.deepEqual(Object.keys(ACTION_PROOFS).filter((a) => ACTION_PROOFS[a as keyof typeof ACTION_PROOFS].includes("token")).sort(), [...harmless].sort());
    assert.deepEqual(Object.keys(ACTION_PROOFS).filter((a) => !ACTION_PROOFS[a as keyof typeof ACTION_PROOFS].includes("socket")).sort(), [...bureau].sort());
    for (const a of Object.keys(ACTION_PROOFS)) assert.ok(ACTION_PROOFS[a as keyof typeof ACTION_PROOFS].includes("session"), `${a}: the Bureau may do it`);
    const t = { "x-hameau-token": auth.current() };
    const s = { "x-hameau-session": auth.issueSession() };
    for (const a of Object.keys(ACTION_PROOFS)) {
      acted.length = 0;
      const viaToken = await post(t, a);
      if (harmless.includes(a)) assert.equal(viaToken.status, 200, a);
      else assert.deepEqual([viaToken.status, viaToken.code, acted.length], [403, "forbiddenProof", 0], `${a} refused with the token, before it runs`);
      assert.equal((await post(s, a)).status, 200, `${a} with a session`);
    }
    // An action this table doesn't know yet: never with the token.
    assert.equal((await post(t, "some_future_action")).status, 403);
    assert.deepEqual(actionProofs("some_future_action"), ["socket", "session"]);
  } finally {
    server.close();
  }
});
