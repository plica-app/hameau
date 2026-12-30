// The store of mission ids already seen (docs/spec/missions.md, "Ids already seen"): survives a
// restart, bounded, private, and refuses everything when it can't be trusted.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SEEN_LIMITS, SeenStore, StoreError, type SeenEntry } from "./mission-seen.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "hameau-seen-"));
const ID = "Yq0f7Xb2LmN4pR8sT1uV";
const entry = (id = ID, receivedAt = 1_000): SeenEntry => ({ id, receivedAt, status: "received", acked: false, workspace: "k3Jx9QwErTyUiOpAsDfGhJ", ticket: "DEMO-137", provider: "claude", francois: false });

test("an id seen is still seen after a restart, with its receipt time and status", () => {
  const file = path.join(tmp(), "missions-seen.json");
  let now = 1_000;
  const a = new SeenStore(file, () => now);
  assert.equal(a.broken, false);
  a.add("L1", entry());
  a.update("L1", ID, { status: "pending", acked: true });
  now = 5_000;
  const b = new SeenStore(file, () => now);
  assert.deepEqual(b.get("L1", ID), { ...entry(), status: "pending", acked: true });
  assert.equal(b.get("L2", ID), null, "ids are per link");
  if (process.platform !== "win32") assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test("the same id twice is refused (never two entries)", () => {
  const s = new SeenStore(path.join(tmp(), "s.json"));
  s.add("L1", entry());
  assert.throws(() => s.add("L1", entry()), StoreError);
  assert.equal(s.entries().length, 1);
});

test("kept 24 hours after receipt, then forgotten", () => {
  const file = path.join(tmp(), "s.json");
  let now = 1_000;
  const s = new SeenStore(file, () => now);
  s.add("L1", entry());
  now = 1_000 + SEEN_LIMITS.keepMs - 1;
  assert.ok(new SeenStore(file, () => now).get("L1", ID));
  now = 1_000 + SEEN_LIMITS.keepMs;
  assert.equal(new SeenStore(file, () => now).get("L1", ID), null);
});

test("2,000 ids per link at most: past that, refused rather than evicting a young one", () => {
  const file = path.join(tmp(), "s.json");
  const seen = Array.from({ length: SEEN_LIMITS.maxPerLink }, (_, i) => ({ ...entry(`id${String(i).padStart(14, "0")}`), receivedAt: 1_000 }));
  fs.writeFileSync(file, JSON.stringify({ v: 1, links: { L1: { seen, refusals: 0, invalid: [] } }, cards: [] }));
  const s = new SeenStore(file, () => 2_000);
  assert.equal(s.hasRoom("L1"), false);
  assert.throws(() => s.add("L1", entry("zzzzzzzzzzzzzzzzzzzz")), /full/);
  assert.ok(s.get("L1", seen[0]!.id), "nothing evicted");
  assert.equal(s.hasRoom("L2"), true, "per link");
});

test("a damaged or unreadable file: broken, every add refused, until it reads again", () => {
  const dir = tmp();
  const file = path.join(dir, "s.json");
  for (const bad of ["{", "null", "[]", '{"v":2,"links":{},"cards":[]}', JSON.stringify({ v: 1, links: { L1: { seen: [{ id: "short" }], refusals: 0, invalid: [] } }, cards: [] })]) {
    fs.writeFileSync(file, bad);
    const s = new SeenStore(file);
    assert.equal(s.broken, true, bad);
    assert.throws(() => s.add("L1", entry()), StoreError, bad);
  }
  // A folder in its place: can't be read.
  const asDir = path.join(dir, "d.json");
  fs.mkdirSync(asDir);
  assert.equal(new SeenStore(asDir).broken, true);
  // Repaired: usable again.
  fs.rmSync(file);
  const s = new SeenStore(file);
  s.load();
  assert.equal(s.broken, false);
  s.add("L1", entry());
});

test("a write that fails: not remembered, and broken until a write goes through", () => {
  const dir = tmp();
  const file = path.join(dir, "sub", "s.json");
  fs.writeFileSync(path.join(dir, "sub"), "a file where the folder should be");
  const s = new SeenStore(file);
  assert.throws(() => s.add("L1", entry()), StoreError);
  assert.equal(s.get("L1", ID), null);
  assert.equal(s.broken, true);
});

test("caps: cards per rolling hour, refusals in a row, invalid requests in 24 hours, all on disk", () => {
  const file = path.join(tmp(), "s.json");
  let now = 10_000_000;
  const s = new SeenStore(file, () => now);
  s.addCard();
  now += 30 * 60_000;
  s.addCard();
  s.setRefusals("L1", 2);
  assert.equal(s.addInvalid("L1"), 1);
  assert.equal(s.addInvalid("L1"), 2);
  const r = new SeenStore(file, () => now);
  assert.equal(r.cardsInLastHour(), 2);
  assert.equal(r.refusals("L1"), 2);
  assert.equal(r.refusals("L2"), 0);
  now += 31 * 60_000;
  assert.equal(r.cardsInLastHour(), 1, "the first one is more than an hour old");
  now += SEEN_LIMITS.invalidWindowMs;
  assert.equal(r.addInvalid("L1"), 1, "older invalid requests no longer count");
  r.resetCounters("L1");
  assert.equal(new SeenStore(file, () => now).refusals("L1"), 0);
});

test("removing a link removes its entries", () => {
  const file = path.join(tmp(), "s.json");
  const s = new SeenStore(file, () => 2_000);
  s.add("L1", entry());
  s.add("L2", entry());
  s.removeLink("L1");
  const r = new SeenStore(file, () => 2_000);
  assert.equal(r.get("L1", ID), null);
  assert.ok(r.get("L2", ID));
});
