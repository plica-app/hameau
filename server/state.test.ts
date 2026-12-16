import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WINDOWS, assertPrivate, openToOthers } from "./testkit.ts";

// Hameau's own state files, in a temporary folder: names, declarations, config.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-state-"));
// Temporary files of this test are removed at exit (not in after(): a debounced write may still
// recreate them once the tests are done).
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
process.env.HAMEAU_STATE = path.join(tmp, "roster.json");
process.env.HAMEAU_DECLARATIONS = path.join(tmp, "declarations.json");
process.env.HAMEAU_CONFIG = path.join(tmp, "config.json");
process.env.HAMEAU_CLOUD_FILE = path.join(tmp, "cloud.json");
// Hand-edited or damaged files: valid JSON, wrong shape.
fs.writeFileSync(process.env.HAMEAU_DECLARATIONS, "null");
fs.writeFileSync(process.env.HAMEAU_STATE, JSON.stringify({ names: ["not", "an", "object"], seen: 3 }));

const { declare, getDeclaration } = await import("./declare.ts");
const { applyRoster, nameSubagents, renameAgent } = await import("./roster.ts");
const { brand, setBrand } = await import("./brand.ts");

const SESSION = "0000000a-0000-0000-0000-000000000000";
const mode = (f: string) => fs.statSync(f).mode & 0o777;
const settle = () => new Promise((r) => setTimeout(r, 400)); // saves are debounced (300 ms)
const raw = (id: string) => ({
  id,
  source: "herdr" as const,
  sessionId: null,
  label: null,
  title: id,
  subtitle: "",
  status: "idle" as const,
  cwd: null,
  group: { key: "g", label: "g", order: 0 },
  place: null,
  caps: { prompt: false, keys: false, terminal: false, focus: false },
  activeAt: null,
});

test("a declarations file of the wrong shape is ignored, not fatal", () => {
  assert.equal(getDeclaration(SESSION), null);
  assert.equal(declare(SESSION, { title: "Recette" }), true);
  assert.equal(getDeclaration(SESSION)?.mission?.title, "Recette");
});

test("a roster of the wrong shape starts over, and names survive the next save", async () => {
  const { names } = applyRoster([raw("herdr:p1")]);
  assert.ok(names["pane:p1"]);
  renameAgent("pane:p1", "Gaston");
  await settle();
  assert.equal(JSON.parse(fs.readFileSync(process.env.HAMEAU_STATE!, "utf8")).names["pane:p1"].name, "Gaston");
});

test("state files are readable by this user only (mission titles, team names, first names)", async () => {
  declare(SESSION, { title: "Client confidentiel" });
  renameAgent("pane:p2", "Hortense");
  setBrand("Atelier");
  await settle();
  for (const v of ["HAMEAU_DECLARATIONS", "HAMEAU_STATE", "HAMEAU_CONFIG"]) assertPrivate(process.env[v]!, v);
});

test("a config file the user made keeps the permissions they gave it; under Windows, it is closed at each replacement", () => {
  if (WINDOWS) {
    // docs/spec/local-api.md: a private file placed elsewhere gets its own entries each time.
    openToOthers(process.env.HAMEAU_CONFIG!);
    setBrand("Autre");
    return assertPrivate(process.env.HAMEAU_CONFIG!);
  }
  fs.chmodSync(process.env.HAMEAU_CONFIG!, 0o640);
  setBrand("Autre");
  assert.equal(mode(process.env.HAMEAU_CONFIG!), 0o640);
});

test("a roster key cannot reach the object prototype", () => {
  assert.throws(() => renameAgent("__proto__", "Pirate"));
  assert.equal(({} as Record<string, unknown>).name, undefined);
});

test("a config file holding null gives the default sign, not a broken refresh", () => {
  fs.writeFileSync(process.env.HAMEAU_CONFIG!, "null");
  assert.equal(brand(), "Mon hameau");
});

test("first names: never twice among the agents and interns present, and stable", () => {
  const agents = Array.from({ length: 60 }, (_, i) => raw(`herdr:n${i}`)); // more agents than names
  const { names } = applyRoster(agents);
  const all = Object.values(names);
  assert.equal(new Set(all).size, 60);
  assert.deepEqual(applyRoster(agents).names, names);
  const interns = [{ id: "i1" }, { id: "i2" }].map((x) => ({ ...x, first: "", type: "agent", description: "", depth: 1, background: false, startedAt: 0, lastActivityAt: 0, finished: false, doing: null }));
  nameSubagents(interns, all);
  assert.ok(interns.every((i) => i.first && !all.includes(i.first)));
  assert.notEqual(interns[0]!.first, interns[1]!.first);
});
