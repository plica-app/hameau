// Conformance, missions side (docs/spec/missions.md): a real daemon, a link left by an earlier
// version, and a fake team server over https://127.0.0.1 that serves missions and gives its owner.
// Nothing may change on that link until the person acts on the machine; once they do, what is
// announced fits the strict schema and holds no path.

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bureau, request, startDaemon, until, type Daemon } from "./lib.ts";
import { TEST_CA, startFakeServer, type FakeServer } from "./fake-server.ts";

const OWNER = "u_conformanceOwner01";
const TOKEN = "hmu_" + crypto.randomBytes(18).toString("base64url");
let d: Daemon;
let srv: FakeServer;
let tmp = "";
let cloudFile = "";
let before0 = "";
let started = 0;
const folder = () => path.join(tmp, "Client-Secret-Corp", "payments-api");
/** These tests start their own daemon, with a link file prepared beforehand: never one given from outside. */
const SKIP = process.env.HAMEAU_CONFORMANCE_SOCKET ? "needs a daemon it starts itself (HAMEAU_CONFORMANCE_SOCKET is set)" : false;

before(async () => {
  if (SKIP) return;
  srv = await startFakeServer({ tls: true, me: { missions: 1, owner: OWNER } });
  srv.tokens.add(TOKEN); // linked before this version: the server already knows the device
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-conf-missions-"));
  fs.mkdirSync(folder(), { recursive: true });
  cloudFile = path.join(tmp, "cloud.json");
  // Exactly what an earlier version wrote, the "direct" option on.
  const link = { id: "k1Link", url: srv.url, token: TOKEN, name: "Atelier", secret: crypto.randomBytes(32).toString("base64url"), scope: { include: [path.join(tmp, "Client-Secret-Corp")], exclude: [] }, direct: true, costs: true };
  before0 = JSON.stringify({ v: 2, links: [link] }, null, 2) + "\n";
  fs.writeFileSync(cloudFile, before0, { mode: 0o600 });
  started = Date.now();
  d = await startDaemon({ HAMEAU_CLOUD_FILE: cloudFile, NODE_EXTRA_CA_CERTS: TEST_CA });
});
after(async () => {
  await d?.stop();
  await srv?.close();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10 });
});

const state = async () => (await request(d, "GET", "/api/state")).json() as { missions: { halted: boolean; consent: number; links: { id: string; on: boolean; supported: boolean; workspaces: unknown[] }[] } };
const missionRoutes = () => srv.received.filter((r) => r.path.startsWith("/v1/capabilities") || r.path.startsWith("/v1/missions"));

test("an existing link, after the update: nothing changes until the person acts", { skip: SKIP }, async () => {
  // The daemon talks to the server (https://, test certificate): it reads /v1/me and publishes.
  await until("asked /v1/me", () => srv.received.find((r) => r.path === "/v1/me" && r.auth === `Bearer ${TOKEN}`), 20_000);
  await until("a building published", () => srv.received.find((r) => r.path === "/v1/building"), 20_000);
  const s = await until("the server says it serves missions", async () => {
    const st = await state();
    return st.missions?.links[0]?.supported ? st : null;
  });
  assert.deepEqual(
    s.missions.links.map((l) => [l.id, l.on, l.workspaces.length]),
    [["k1Link", false, 0]],
  );
  // Past the capabilities publisher's first pass (10 s after start) and a few publishing rounds.
  await new Promise((r) => setTimeout(r, Math.max(0, started + 13_000 - Date.now())));
  assert.deepEqual(missionRoutes(), [], "no /v1/capabilities, no /v1/missions");
  assert.equal(fs.readFileSync(cloudFile, "utf8"), before0, "the link's file is byte for byte as it was");
  assert.equal(fs.existsSync(path.join(d.home, ".config", "hameau", "missions.json")), false);
  for (const r of srv.received) assert.equal(r.problem, null, `${r.path}: ${r.problem}`);
});

test("turned on, on the machine: the capabilities fit the strict schema and hold no path; off withdraws them", { skip: SKIP }, async () => {
  // A tool where its installer puts it (nothing is ever run: only its presence is read).
  for (const name of ["claude", "claude.exe"]) {
    fs.mkdirSync(path.join(d.home, ".local", "bin"), { recursive: true });
    fs.writeFileSync(path.join(d.home, ".local", "bin", name), "");
  }
  const consent = (await request(d, "POST", "/api/action", { action: "missions_consent" })).json() as { result: { version: number; text: { fr: string; en: string } } };
  assert.match(consent.result.text.en, /R4/);
  const wrong = await request(d, "POST", "/api/action", { action: "missions_enable", link: "k1Link", consent: consent.result.version + 1 });
  assert.equal(wrong.status, 400);
  assert.equal((wrong.json() as { code: string }).code, "missionsConsent");
  const on = await request(d, "POST", "/api/action", { action: "missions_enable", link: srv.url, consent: consent.result.version });
  assert.equal(on.status, 200, on.text);
  // The folders: from the Bureau only, never over the socket alone.
  const viaSocket = await request(d, "POST", "/api/action", { action: "missions_workspace", link: "k1Link", path: folder(), prefixes: ["DEMO"], providers: ["claude", "codex"], francois: true });
  assert.equal(viaSocket.status, 403, viaSocket.text);
  const ws = await (await bureau(d))("POST", "/api/action", { action: "missions_workspace", link: "k1Link", path: folder(), prefixes: ["DEMO"], providers: ["claude", "codex"], francois: true });
  assert.equal(ws.status, 200, ws.text);

  // V1 launches on Windows only: elsewhere no tool is offered, so no folder is announced.
  if (process.platform !== "win32") {
    const none = await until("an empty announcement", () => srv.received.find((r) => r.path === "/v1/capabilities"), 20_000);
    assert.equal(none.problem, null, none.problem ?? "");
    assert.equal(none.body, '{"v":1,"workspaces":[]}');
    const stop = await request(d, "POST", "/api/action", { action: "missions_disable", link: "k1Link" });
    assert.equal(stop.status, 200, stop.text);
    return;
  }

  const sent = await until("capabilities announced", () => srv.received.find((r) => r.path === "/v1/capabilities" && r.body.includes('"workspaces":[{')), 20_000);
  assert.equal(sent.problem, null, sent.problem ?? "");
  assert.equal(sent.auth, `Bearer ${TOKEN}`);
  const body = JSON.parse(sent.body) as { workspaces: { label: string; prefixes: string[]; providers: string[]; francois: boolean }[] };
  assert.deepEqual(body.workspaces.map((w) => [w.label, w.prefixes, w.providers, w.francois]), [["Workspace 1", ["DEMO"], ["claude"], false]]);
  for (const secret of [tmp, folder(), "Client-Secret-Corp", "payments-api", d.home, "\\\\", "/"]) assert.ok(!sent.body.includes(secret), secret);
  // Missions on: the daemon asks for requests, over https:// only, with the device token.
  const asked = await until("asked for missions", () => srv.received.find((r) => r.path === "/v1/missions"), 20_000);
  assert.equal(asked.auth, `Bearer ${TOKEN}`);

  const off = await request(d, "POST", "/api/action", { action: "missions_disable", link: "k1Link" });
  assert.equal(off.status, 200, off.text);
  const withdrawn = await until("capabilities withdrawn", () => srv.received.find((r) => r.path === "/v1/capabilities" && r.body === '{"v":1,"workspaces":[]}'), 20_000);
  assert.equal(withdrawn.problem, null);
  for (const r of srv.received) assert.equal(r.problem, null, `${r.path}: ${r.problem}`);
});
