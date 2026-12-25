// Hameau's side of mission.offer (docs/spec/missions.md, "Hameau and Francois"): the address, the owner
// check before any byte, the framing. A fake Francois on a random pipe or socket name: never the real
// one, so no real Francois ever gets an offer from these tests.

import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { FrancoisClient, francoisAddress, parseHelper, socketProblem, transportFor, type Exchange, type FrancoisAddress } from "./francois.ts";

const WIN = process.platform === "win32";

test("the address follows the spec's rule", () => {
  assert.deepEqual(francoisAddress("win32", {}, "C:\\Users\\a", "ana"), { kind: "pipe", name: "\\\\.\\pipe\\com.francois.desktop-ana" });
  assert.deepEqual(francoisAddress("linux", {}, "/home/a", "ana"), { kind: "socket", path: path.join("/home/a", ".francois", "com.francois.desktop.sock") });
  assert.deepEqual(francoisAddress("linux", { XDG_RUNTIME_DIR: "relative" }, "/home/a", "ana"), { kind: "socket", path: path.join("/home/a", ".francois", "com.francois.desktop.sock") });
  assert.deepEqual(francoisAddress("win32", { HAMEAU_FRANCOIS_ADDRESS: "\\\\.\\pipe\\x" }, "C:\\Users\\a", "ana"), { kind: "pipe", name: "\\\\.\\pipe\\x" });
});

test("the helper's answer: anything unexpected is untrusted (fail closed)", () => {
  assert.deepEqual(parseHelper("OK " + Buffer.from('{"id":1}').toString("base64") + "\r\n"), { ok: true, line: '{"id":1}' });
  assert.deepEqual(parseHelper("ABSENT\r\n"), { ok: false, why: "absent" });
  assert.deepEqual(parseHelper("UNTRUSTED user\r\n"), { ok: false, why: "untrusted" });
  for (const bad of ["", "Add-Type : error", "OK not base64!", "ok abc"]) assert.deepEqual(parseHelper(bad), { ok: false, why: "untrusted" }, bad);
});

/** A fake Francois: records what it got, answers with `answer(request)`. */
async function fakeFrancois(answer: (req: Record<string, unknown>) => unknown): Promise<{ addr: FrancoisAddress; got: string[]; close: () => Promise<void> }> {
  const got: string[] = [];
  let addr: FrancoisAddress;
  if (WIN) addr = { kind: "pipe", name: `\\\\.\\pipe\\hameau-test-${crypto.randomBytes(8).toString("hex")}` };
  else {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-fr-"));
    fs.chmodSync(dir, 0o700);
    addr = { kind: "socket", path: path.join(dir, "f.sock") };
  }
  const server = net.createServer((sock) => {
    let buf = "";
    sock.on("data", (c) => {
      buf += c.toString("utf8");
      const lines = buf.split("\n");
      if (lines.length < 3) return;
      got.push(lines[0]!, lines[1]!);
      sock.end(JSON.stringify(answer(JSON.parse(lines[1]!))) + "\n");
    });
    sock.on("error", () => {});
  });
  await new Promise<void>((r) => server.listen(addr.kind === "pipe" ? addr.name : addr.path, r));
  return { addr: addr!, got, close: () => new Promise((r) => server.close(() => r())) };
}

test("served by this user: version, then an offer with exactly its five params", { timeout: 120_000 }, async () => {
  const f = await fakeFrancois((req) => (req.method === "version" ? { id: 1, result: { version: "9.9.9", missions: 1 } } : { id: 1, result: { offerId: (req.params as { offerId: string }).offerId, state: "awaitingApproval" } }));
  try {
    const c = new FrancoisClient(transportFor(f.addr));
    assert.equal(await c.probe(), "ok");
    assert.equal(c.answers(), true);
    const offerId = crypto.randomUUID();
    assert.deepEqual(await c.offer({ offerId, ticket: "DEMO-1", provider: "claude", cwd: "E:\\dev\\x", ttlMs: 598_000 }), { ok: true, state: "awaitingApproval" });
    assert.deepEqual(JSON.parse(f.got[0]!), { protocol: 1 }, "hello first, no caller");
    const offer = JSON.parse(f.got[3]!);
    assert.equal(offer.method, "mission.offer");
    assert.deepEqual(Object.keys(offer.params).sort(), ["cwd", "offerId", "provider", "ticket", "ttlMs"]);
  } finally {
    await f.close();
  }
});

test("Francois's errors: the code only, never its message", { timeout: 120_000 }, async () => {
  const f = await fakeFrancois(() => ({ id: 1, error: { code: "MISSION_DISABLED", message: "<b>click here</b>" } }));
  try {
    const c = new FrancoisClient(transportFor(f.addr));
    assert.deepEqual(await c.offer({ offerId: crypto.randomUUID(), ticket: "DEMO-1", provider: "claude", cwd: "x", ttlMs: 1000 }), { ok: false, error: "MISSION_DISABLED" });
  } finally {
    await f.close();
  }
});

test("a Francois without missions, or absent: unavailable; Hameau starts nothing", { timeout: 120_000 }, async () => {
  const f = await fakeFrancois(() => ({ id: 1, result: { version: "1.0.0" } }));
  try {
    assert.equal(await new FrancoisClient(transportFor(f.addr)).probe(), "unavailable");
  } finally {
    await f.close();
  }
  const gone: FrancoisAddress = WIN ? { kind: "pipe", name: `\\\\.\\pipe\\hameau-test-absent-${crypto.randomBytes(8).toString("hex")}` } : { kind: "socket", path: path.join(os.tmpdir(), `absent-${crypto.randomBytes(8).toString("hex")}.sock`) };
  const c = new FrancoisClient(transportFor(gone));
  assert.equal(await c.probe(), "unavailable");
  assert.equal(c.answers(), false);
});

test("a check that can't be made, or fails: untrusted, and nothing sent", async () => {
  let sent = 0;
  const untrusted = new FrancoisClient(async (): Promise<Exchange> => (sent++, { ok: false, why: "untrusted" }));
  assert.equal(await untrusted.probe(), "untrusted");
  assert.deepEqual(await untrusted.offer({ offerId: crypto.randomUUID(), ticket: "DEMO-1", provider: "claude", cwd: "x", ttlMs: 1000 }), { ok: false, error: "UNTRUSTED" });
  assert.equal(sent, 2);
  // A pipe name that isn't one: refused before PowerShell runs.
  assert.deepEqual(await transportFor({ kind: "pipe", name: "\\\\server\\pipe\\x" })("x\n", 1000), { ok: false, why: "untrusted" });
});

test("Unix: socket and folder must be this user's, the folder closed to others", { skip: WIN ? "Unix sockets" : false }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-fr-"));
  fs.chmodSync(dir, 0o700);
  const file = path.join(dir, "f.sock");
  assert.equal(socketProblem(file), "absent");
  fs.writeFileSync(file, "");
  assert.equal(socketProblem(file), "untrusted", "a file, not a socket");
  fs.rmSync(file);
  const server = net.createServer(() => {});
  await new Promise<void>((r) => server.listen(file, r));
  try {
    assert.equal(socketProblem(file), null);
    fs.chmodSync(dir, 0o777);
    assert.equal(socketProblem(file), "untrusted");
    assert.equal(socketProblem(file, 12345), "untrusted", "another user's");
  } finally {
    server.close();
  }
});

test("an answer for another offer, or a state outside the list, is not taken", async () => {
  const c = new FrancoisClient(async (): Promise<Exchange> => ({ ok: true, line: JSON.stringify({ id: 1, result: { offerId: "other", state: "started" } }) }));
  assert.deepEqual(await c.wait(crypto.randomUUID(), 1000), { ok: false, error: "UNAVAILABLE" });
  const d = new FrancoisClient(async (): Promise<Exchange> => ({ ok: true, line: JSON.stringify({ id: 1, result: { offerId: "x", state: "launchedEverything" } }) }));
  assert.deepEqual(await d.wait("x", 1000), { ok: false, error: "UNAVAILABLE" });
});

test("a connection refused before the request (id -1): CLI_BUSY is tried once more, then unavailable", async () => {
  let calls = 0;
  const busy = new FrancoisClient(async (): Promise<Exchange> => (calls++, { ok: true, line: JSON.stringify({ id: -1, error: { code: "CLI_BUSY", message: "too many" } }) }));
  assert.equal(await busy.probe(), "unavailable");
  assert.equal(calls, 2);
  const once = new FrancoisClient(async (): Promise<Exchange> => (calls++ === 2 ? { ok: true, line: JSON.stringify({ id: -1, error: { code: "CLI_BUSY", message: "x" } }) } : { ok: true, line: JSON.stringify({ id: 1, result: { app: "1", protocol: 1, missions: 1 } }) }));
  assert.equal(await once.probe(), "ok");
  // A result can't come with id -1.
  const odd = new FrancoisClient(async (): Promise<Exchange> => ({ ok: true, line: JSON.stringify({ id: -1, result: { missions: 1 } }) }));
  assert.equal(await odd.probe(), "unavailable");
});
