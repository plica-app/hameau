// MI-7: the local API's Start on the Bureau's card takes a card id and a fingerprint, nothing else.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-mi7-action-"));
process.env.HOME = tmp;
process.env.USERPROFILE = tmp;
process.env.HAMEAU_HOME = path.join(tmp, "data");
const { runAction } = await import("./actions.ts");
const { BadRequest } = await import("./http.ts");

function deps(start: (card: string, fp: string) => boolean) {
  const scheduled: (number | undefined)[] = [];
  const d = {
    host: {},
    live: { state: { agents: [] }, rawAgents: [], schedule: (ms?: number) => void scheduled.push(ms) },
    auth: {},
    hookSource: "",
    costsTick: () => {},
    refreshAccount: () => {},
    missionsInbox: { refuse: () => false, start, journal: () => [], sync: () => {}, reset: () => {} },
  };
  return { d: d as never, scheduled };
}

test("missions_card_start: the card and the fingerprint go to the inbox, and only those", async () => {
  const got: unknown[][] = [];
  const { d, scheduled } = deps((...a) => (got.push(a), true));
  const fp = "a".repeat(64);
  assert.deepEqual(await runAction(d, { action: "missions_card_start", card: "c1", fingerprint: fp, cwd: "C:\\evil", prompt: "x", args: ["--y"] }), { started: true });
  assert.deepEqual(got, [["c1", fp]]);
  assert.deepEqual(scheduled, [0]);
});

test("missions_card_start: a fingerprint that isn't 64 hex characters is a 400, nothing reaches the inbox", async () => {
  const got: unknown[] = [];
  const { d } = deps((...a) => (got.push(a), true));
  for (const fingerprint of [undefined, "", "A".repeat(64), "a".repeat(63), "a".repeat(64) + "\n"]) {
    await assert.rejects(runAction(d, { action: "missions_card_start", card: "c1", fingerprint } as never), (e: unknown) => e instanceof BadRequest);
  }
  assert.deepEqual(got, []);
});
