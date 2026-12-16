import { test } from "node:test";
import assert from "node:assert/strict";
import { splitAttachments } from "./attachments.ts";

test("an attachment is previewable when the service's uploads folder holds it, wherever that folder is", () => {
  const msg = "Regarde [Image #1]\n[Image #1] : /data/hh/uploads/20261205-171200-a1b2c3-maquette.png\n[Fichier #2] : /tmp/notes.md";
  const { text, attachments } = splitAttachments(msg, "/data/hh/uploads");
  assert.equal(text, "Regarde [Image #1]");
  assert.equal(attachments[0]!.upload, "20261205-171200-a1b2c3-maquette.png");
  assert.equal(attachments[0]!.label, "maquette.png");
  assert.equal(attachments[1]!.upload, null);
  // A sub-folder or a look-alike prefix is not the uploads folder.
  assert.equal(splitAttachments("[Image #1] : /data/hh/uploads/x/a.png", "/data/hh/uploads/").attachments[0]!.upload, null);
  assert.equal(splitAttachments("[Image #1] : /data/hh/uploads-old/a.png", "/data/hh/uploads").attachments[0]!.upload, null);
});

test("without the folder (older service), the default location is still recognised", () => {
  assert.equal(splitAttachments("[Image #1] : /Users/a/.cache/hameau/uploads/a.png").attachments[0]!.upload, "a.png");
});

test("a Windows uploads folder: either separator, any case, spaces in the profile's name", () => {
  const dir = "C:\\Users\\Ada Lovelace\\.cache\\hameau\\uploads";
  const name = "20261205-171200-a1b2c3-maquette.png";
  const one = (p: string, d?: string) => splitAttachments("Vois [Image #1]\n[Image #1] : " + p, d).attachments[0]!;
  assert.deepEqual(one(dir + "\\" + name, dir), { path: dir + "\\" + name, ref: "[Image #1]", upload: name, label: "maquette.png", image: true });
  assert.equal(one("c:/users/ada lovelace/.cache/hameau/uploads/" + name, dir + "\\").upload, name);
  assert.equal(one(dir + "\\" + name).upload, name, "older service");
  assert.equal(one(dir + "\\x\\" + name, dir).upload, null);
  assert.equal(one(dir + "-old\\" + name, dir).upload, null);
  assert.equal(one(dir + "\\..\\" + name, dir).upload, null);
  assert.equal(one("D:\\notes\\a.md", dir).label, "a.md");
});
