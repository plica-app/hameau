import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// cloud.json, config.json and settings.json are asked for at every refresh (2 s) and publish tick:
// read once, then again only after a write or when the file changes on disk.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-cache-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
process.env.HOME = tmp;
process.env.USERPROFILE = tmp; // what Node reads under Windows instead of HOME
process.env.HAMEAU_HOME = path.join(tmp, "cfg");
process.env.CLAUDE_SETTINGS = path.join(tmp, "settings.json");
fs.mkdirSync(process.env.HAMEAU_HOME, { recursive: true });
const CLOUD = path.join(process.env.HAMEAU_HOME, "cloud.json");
const link = (id: string, name: string) => ({ id, url: "https://village.invalid", token: "t", secret: "s", name, scope: { include: ["~"], exclude: [] } });
fs.writeFileSync(CLOUD, JSON.stringify({ v: 2, links: [link("a", "Atelier un")] }));
fs.writeFileSync(path.join(process.env.HAMEAU_HOME, "config.json"), JSON.stringify({ brand: "Enseigne" }));

const { cacheStats } = await import("./files.ts");
const { readLinks, renameLink } = await import("./publish.ts");
const { brand, brandIsDefault } = await import("./brand.ts");
const { hooksInstalled, outdatedHookScripts } = await import("./sources/install.ts");

test("readLinks: one read for many calls; again after our own write and after an edit on disk", () => {
  const before = cacheStats.reads;
  for (let i = 0; i < 100; i++) assert.equal(readLinks()[0]!.name, "Atelier un");
  assert.equal(cacheStats.reads - before, 1);
  // What a caller does with its copy never reaches the next caller.
  readLinks()[0]!.name = "changé";
  assert.equal(readLinks()[0]!.name, "Atelier un");
  renameLink("a", "Atelier deux");
  assert.equal(readLinks()[0]!.name, "Atelier deux");
  assert.equal(cacheStats.reads - before, 2, "re-read once after the write");
  // Another program replaces the file (an editor, a second daemon, the CLI).
  fs.writeFileSync(`${CLOUD}.new`, JSON.stringify({ v: 2, links: [link("b", "Atelier trois")] }));
  fs.renameSync(`${CLOUD}.new`, CLOUD);
  assert.equal(readLinks()[0]!.id, "b");
  fs.rmSync(CLOUD);
  assert.deepEqual(readLinks(), []);
  for (let i = 0; i < 10; i++) readLinks();
  assert.equal(cacheStats.reads - before, 3, "a missing file is not read at all");
});

test("the refresh's other files: config.json and settings.json, once per version", () => {
  const before = cacheStats.reads;
  for (let i = 0; i < 50; i++) {
    assert.equal(brand(), "Enseigne");
    assert.equal(brandIsDefault(), false);
    assert.equal(hooksInstalled(), false);
    assert.deepEqual(outdatedHookScripts(), []);
  }
  // config.json once; settings.json missing: never read.
  assert.equal(cacheStats.reads - before, 1);
  fs.writeFileSync(process.env.CLAUDE_SETTINGS!, JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "'/x/hameau-hook.sh'" }] }] } }));
  for (let i = 0; i < 50; i++) assert.equal(hooksInstalled(), true);
  assert.equal(cacheStats.reads - before, 2);
});
