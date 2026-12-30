// `npm run spec:check` must fail as soon as the committed schemas and shared/protocol.ts disagree.

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROOT } from "./lib.ts";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-spec-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const SCRIPT = path.join(ROOT, "scripts", "spec.ts");
const check = (dir: string) => {
  try {
    execFileSync(process.execPath, [SCRIPT, "--check"], { env: { ...process.env, HAMEAU_SPEC_DIR: dir }, stdio: "pipe" });
    return { ok: true, err: "" };
  } catch (e) {
    return { ok: false, err: String((e as { stderr?: Buffer }).stderr) };
  }
};
const copy = (name: string) => {
  const dir = path.join(tmp, name);
  fs.cpSync(path.join(ROOT, "docs", "spec", "schema"), dir, { recursive: true });
  return dir;
};

test("the committed schemas match the types", () => {
  assert.deepEqual(check(path.join(ROOT, "docs", "spec", "schema")), { ok: true, err: "" });
});

test("a schema edited by hand, removed, or one too many: spec:check fails and says which", () => {
  const edited = copy("edited");
  const f = path.join(edited, "PublicBuilding.schema.json");
  const s = JSON.parse(fs.readFileSync(f, "utf8"));
  s.properties.extra = { type: "string" };
  fs.writeFileSync(f, JSON.stringify(s, null, 2) + "\n");
  const a = check(edited);
  assert.equal(a.ok, false);
  assert.match(a.err, /différent des types : PublicBuilding\.schema\.json/);

  const missing = copy("missing");
  fs.rmSync(path.join(missing, "HameauState.schema.json"));
  assert.match(check(missing).err, /manquant : HameauState\.schema\.json/);

  const extra = copy("extra");
  fs.writeFileSync(path.join(extra, "Old.schema.json"), "{}");
  assert.match(check(extra).err, /en trop : Old\.schema\.json/);
});

test("publication and missions payloads are strict, every other schema accepts fields it doesn't list", async () => {
  const { assertSchema } = await import("./lib.ts");
  const me = { login: "lou", account: { label: "Team", url: "https://team.example/account" }, ticketPrefixes: [], costs: 1 };
  // A team server may send more than MeResponse lists (Plica adds machine, entitlements, checkedAt).
  assertSchema("MeResponse", { ...me, machine: "m1", entitlements: ["x"], checkedAt: "2026-12-07T00:00:00Z" });
  const strict = JSON.parse(fs.readFileSync(path.join(ROOT, "docs", "spec", "schema", "PublicCosts.schema.json"), "utf8"));
  assert.equal(strict.additionalProperties, false);
  for (const f of fs.readdirSync(path.join(ROOT, "docs", "spec", "schema"))) {
    // Strict too: what the server sends for missions, and what the daemon answers (docs/spec/missions.md).
    const strictOnes = ["PublicBuilding", "PublicCosts", "PublicCapabilities", "MissionRequest", "MissionsResponse", "MissionStatusBody"];
    if (strictOnes.some((n) => f === `${n}.schema.json`)) continue;
    const text = fs.readFileSync(path.join(ROOT, "docs", "spec", "schema", f), "utf8");
    assert.doesNotMatch(text, /"additionalProperties": false/, f);
  }
});

test("line endings: LF for the sh scripts and the schemas, whatever core.autocrlf says, CRLF for cmd", () => {
  // What git gives at a checkout (.gitattributes), not what an older checkout still holds.
  const git = (...args: string[]) => execFileSync("git", args, { cwd: ROOT }).toString().split("\n").filter(Boolean);
  const files = git("ls-files", "--eol", "hooks", "scripts", "docs/spec/schema").map((l) => {
    const [, index, eol, file] = /^i\/(\S+)\s+w\/\S*\s+attr\/(.*?)\s*\t(.*)$/.exec(l)!;
    return { index, eol: /eol=(\w+)/.exec(eol!)?.[1], file: file! };
  });
  const sh = files.filter((f) => fs.readFileSync(path.join(ROOT, f.file), "utf8").startsWith("#!/"));
  const schemas = files.filter((f) => f.file.endsWith(".schema.json"));
  assert.ok(sh.length >= 7 && schemas.length > 10, `${sh.length} scripts, ${schemas.length} schemas`);
  for (const f of [...sh, ...schemas]) assert.deepEqual([f.index, f.eol], ["lf", "lf"], f.file);
  assert.deepEqual(files.filter((f) => f.file.endsWith(".cmd")).map((f) => [f.index, f.eol]), [["lf", "crlf"]]);
});
