// The suite's own plumbing: giving it a daemon already running (HAMEAU_CONFORMANCE_SOCKET).

import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { addressProblem, request, startDaemon } from "./lib.ts";

const own = process.env.HAMEAU_CONFORMANCE_SOCKET;
after(() => {
  if (own === undefined) delete process.env.HAMEAU_CONFORMANCE_SOCKET;
  else process.env.HAMEAU_CONFORMANCE_SOCKET = own;
});

test("HAMEAU_CONFORMANCE_SOCKET: another daemon, by its socket or its address file; nothing is written in the real home", async () => {
  const running = await startDaemon();
  process.env.HAMEAU_CONFORMANCE_SOCKET = running.socket;
  const given = await startDaemon().catch(async (e) => {
    await running.stop();
    throw e;
  });
  try {
    assert.equal(given.socket, running.socket);
    assert.equal((await request(given, "GET", "/api/health")).status, 200);
    assert.notEqual(given.home, os.homedir());
    assert.ok(path.isAbsolute(given.scope("work")), "the daemon's ~ isn't known here");
  } finally {
    await given.stop();
    assert.equal((await request(running, "GET", "/api/health")).status, 200, "not ours to stop");
    await running.stop();
  }
});

test("under Windows, what isn't an address file is refused at once, and why", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-conf-lib-"));
  const file = path.join(dir, "hameau.sock");
  const pipe = `\\\\.\\pipe\\hameau-${"a".repeat(32)}`;
  assert.match(addressProblem(pipe, true)!, /fichier d'adresse/);
  assert.match(addressProblem(file, true)!, /le démon tourne-t-il/);
  fs.writeFileSync(file, JSON.stringify({ v: 1, pipe, key: "k".repeat(43), pid: 1 }));
  assert.equal(addressProblem(file, true), null);
  assert.equal(addressProblem("/run/hameau.sock", false), null, "a Unix socket: nothing to read");
  fs.rmSync(dir, { recursive: true });
});
