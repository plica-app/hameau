import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { assertPrivate } from "./testkit.ts";

// What comes from outside the daemon's own code: a terminal screen, a file sent from the browser.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-uploads-"));
const uploads = path.join(tmp, "uploads"); // made by the first upload, private
// Temporary files of this test are removed when it ends.
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
process.env.HAMEAU_UPLOADS = uploads;
const { parseChoices } = await import("./choices.ts");
const { readUpload, saveUpload, UploadError } = await import("./uploads.ts");

test("choices: a permission dialog with its cursor", () => {
  const screen = ["some output", "", " Do you want to proceed?", " ❯ 1. Yes", "   2. Yes, and don't ask again for this command", "   3. No, and tell Claude what to do differently (esc)", ""].join("\n");
  assert.deepEqual(parseChoices(screen), {
    question: "Do you want to proceed?",
    options: [
      { key: "1", label: "Yes" },
      { key: "2", label: "Yes, and don't ask again for this command" },
      { key: "3", label: "No, and tell Claude what to do differently (esc)" },
    ],
  });
});

test("choices: a plain numbered list (no cursor) or a broken sequence is not a dialog", () => {
  assert.deepEqual(parseChoices("Steps:\n1. build\n2. test\n"), { question: null, options: [] });
  assert.deepEqual(parseChoices("Pick:\n❯ 1. a\n  3. c\n"), { question: null, options: [] });
  assert.deepEqual(parseChoices(""), { question: null, options: [] });
});

test("uploads: saved privately under a fresh name, read back by that name only", async () => {
  const saved = await saveUpload(Buffer.from("hello"), "../../etc/notes.txt", "text/plain");
  assert.equal(path.dirname(saved.path), uploads);
  assert.match(saved.name, /^\d{8}-\d{6}-[0-9a-f]{6}-notes\.txt$/);
  assertPrivate(uploads);
  assertPrivate(saved.path);
  assert.equal((await readUpload(saved.name))!.data.toString(), "hello");
  for (const bad of ["../roster.json", "..%2Froster.json", "a/b.png", ".hidden", "x"]) assert.equal(await readUpload(bad), null, bad);
});

test("uploads: refused when empty or of a type an agent should not be handed", async () => {
  await assert.rejects(saveUpload(Buffer.alloc(0), "a.txt", "text/plain"), UploadError);
  await assert.rejects(saveUpload(Buffer.from("x"), "run.exe", "application/octet-stream"), UploadError);
});
