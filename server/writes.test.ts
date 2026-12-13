import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WINDOWS, assertPrivate } from "./testkit.ts";

// Every file the daemon writes goes through writeFileAtomic (server/files.ts): an unpredictable
// temporary name, a symlink followed, private files 0600 whatever was there before.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-writes-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const real = path.join(tmp, "dotfiles", "account.json");
fs.mkdirSync(path.dirname(real), { recursive: true });
fs.writeFileSync(real, "{}", { mode: 0o644 });
fs.chmodSync(real, 0o644);
process.env.HAMEAU_ACCOUNT_FILE = path.join(tmp, "cfg", "account.json");
// The dotfiles setup: the file is a link. Windows: its folder is a junction, since a link to a file
// needs a privilege there.
const link = WINDOWS ? path.join(tmp, "cfg") : process.env.HAMEAU_ACCOUNT_FILE;
if (WINDOWS) fs.symlinkSync(path.dirname(real), link, "junction");
else {
  fs.mkdirSync(path.join(tmp, "cfg"));
  fs.symlinkSync(real, link);
}
// A link planted at the old fixed temporary name must not be followed (Windows: a hard link).
const victim = path.join(tmp, "victim");
fs.writeFileSync(victim, "untouched");
const planted = `${process.env.HAMEAU_ACCOUNT_FILE}.tmp`;
(WINDOWS ? fs.linkSync : fs.symlinkSync)(victim, planted);
process.env.HAMEAU_CLOUD_FILE = path.join(tmp, "cfg", "cloud.json");
process.env.HAMEAU_UPLOADS = path.join(tmp, "uploads");

const { refreshAccount } = await import("./account.ts");
const { saveUpload } = await import("./uploads.ts");

test("account.json: written atomically through its symlink, 0600, never through a planted temporary name", async () => {
  await refreshAccount();
  assert.ok(fs.lstatSync(link).isSymbolicLink(), "the link stays a link");
  assertPrivate(real);
  assert.deepEqual(JSON.parse(fs.readFileSync(real, "utf8")), {});
  assert.equal(fs.readFileSync(victim, "utf8"), "untouched");
  fs.rmSync(planted);
  assert.deepEqual(fs.readdirSync(path.dirname(real)), ["account.json"], "no temporary file left");
});

test("an upload: 0600, nothing left beside it", async () => {
  const saved = await saveUpload(Buffer.from("bonjour"), "note.txt", "text/plain");
  assertPrivate(saved.path);
  assert.equal(fs.readFileSync(saved.path, "utf8"), "bonjour");
  assert.deepEqual(fs.readdirSync(process.env.HAMEAU_UPLOADS!), [saved.name]);
});
