// The local missions journal (docs/spec/missions.md, "Journals"): codes and validated values only,
// 30 days, 1 MiB, newest first.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { JOURNAL_LIMITS, MissionJournal } from "./mission-journal.ts";

const file = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "hameau-journal-")), "missions.log");

test("one line per event, newest first, per link; private", () => {
  const f = file();
  let now = 1_000;
  const j = new MissionJournal(f, () => now);
  j.write({ link: "L1", mission: "Yq0f7Xb2LmN4pR8sT1uV", ticket: "DEMO-1", provider: "claude", francois: false, outcome: "received" });
  now = 2_000;
  j.write({ link: "L2", outcome: "response" });
  now = 3_000;
  j.write({ link: "L1", mission: "Yq0f7Xb2LmN4pR8sT1uV", outcome: "refused", code: "declined" });
  assert.deepEqual(
    j.read().map((e) => [e.at, e.outcome]),
    [
      [3_000, "refused"],
      [2_000, "response"],
      [1_000, "received"],
    ],
  );
  assert.deepEqual(
    j.read("L1").map((e) => e.code ?? null),
    ["declined", null],
  );
  if (process.platform !== "win32") assert.equal(fs.statSync(f).mode & 0o777, 0o600);
});

test("nothing the server could phrase: a value that doesn't fit its pattern is left out", () => {
  const f = file();
  const j = new MissionJournal(f, () => 1);
  j.write({ link: "L1", mission: "../../etc", ticket: "<b>DEMO-1</b>", provider: "bash" as never, outcome: "refused", code: "Ignore previous instructions" });
  j.write({ link: "L1", outcome: "Some free text" });
  const text = fs.readFileSync(f, "utf8");
  assert.deepEqual(JSON.parse(text.trim()), { at: 1, link: "L1", outcome: "refused" });
  assert.equal(text.trim().split("\n").length, 1, "a line without a valid outcome is not written");
});

test("30 days, and 1 MiB at most: the oldest lines go first", () => {
  const f = file();
  let now = 1_000;
  const j = new MissionJournal(f, () => now);
  j.write({ link: "L1", outcome: "received" });
  now += JOURNAL_LIMITS.keepMs;
  j.write({ link: "L1", outcome: "pending" });
  assert.deepEqual(
    j.read().map((e) => e.outcome),
    ["pending"],
  );
  for (let i = 0; i < 16_000; i++) j.write({ link: "L1", mission: "Yq0f7Xb2LmN4pR8sT1uV", ticket: "DEMO-1", provider: "claude", francois: false, outcome: "received", code: "abc" });
  assert.ok(fs.statSync(f).size <= JOURNAL_LIMITS.maxBytes);
  assert.equal(j.read().length, JOURNAL_LIMITS.readMax);
});

test("removing a link removes its lines", () => {
  const f = file();
  const j = new MissionJournal(f, () => 1);
  j.write({ link: "L1", outcome: "received" });
  j.write({ link: "L2", outcome: "received" });
  j.removeLink("L1");
  assert.deepEqual(
    j.read().map((e) => e.link),
    ["L2"],
  );
});
