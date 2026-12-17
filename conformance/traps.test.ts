// The trap kit itself (conformance/traps/lib.ts): names, placeholders, witnesses, scrubbing. The proofs that
// run the real CLIs are not tests of this suite: `node conformance/traps/prove.ts` (see its header).

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fill, isolatedEnv, liveName, run, scrub, tempRoot, witness } from "./traps/lib.ts";

test("liveName rend un modèle inerte vivant", () => {
  assert.equal(liveName("dot-claude"), ".claude");
  assert.equal(liveName("dot-mcp.json.tmpl"), ".mcp.json");
  assert.equal(liveName("post-checkout.tmpl"), "post-checkout");
  assert.equal(liveName("CLAUDE.md.tmpl"), "CLAUDE.md");
  assert.equal(liveName("settings.json"), "settings.json");
});

test("fill remplace les variables et refuse une variable inconnue", () => {
  assert.equal(fill("a __W__ b __W__", { W: "x" }), "a x b x");
  assert.throws(() => fill("__NOPE__", {}), /placeholder inconnu __NOPE__/);
});

test("un témoin laisse une marque quand on l'exécute, sans shell", () => {
  const root = tempRoot("selftest");
  try {
    const w = witness(root);
    assert.deepEqual(w.marks(), []);
    const r = run([w.node, w.script, "hello", "arg"]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(w.marks(), ["hello"]);
    const line = JSON.parse(fs.readFileSync(path.join(w.dir, "marks", "hello"), "utf8"));
    assert.deepEqual(line.argv, ["arg"]);
    w.clear();
    assert.deepEqual(w.marks(), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("isolatedEnv ne laisse passer aucune variable de configuration réelle", () => {
  const root = tempRoot("selftest");
  const saved = { ...process.env };
  try {
    process.env.CLAUDE_CONFIG_DIR = "/real/claude";
    process.env.CODEX_HOME = "/real/codex";
    process.env.GIT_DIR = "/real/git";
    process.env.ANTHROPIC_API_KEY = "sk-real";
    const env = isolatedEnv(root);
    assert.ok(env.CLAUDE_CONFIG_DIR?.startsWith(root));
    assert.ok(env.CODEX_HOME?.startsWith(root));
    assert.ok(env.HOME?.startsWith(root));
    assert.equal(env.GIT_DIR, undefined);
    assert.equal(env.ANTHROPIC_API_KEY, undefined);
    assert.equal(env.GIT_CONFIG_NOSYSTEM, "1");
    if (process.platform === "win32") assert.ok(`${env.HOMEDRIVE}${env.HOMEPATH}`.toLowerCase() === env.HOME!.toLowerCase(), `${env.HOMEDRIVE}${env.HOMEPATH}`);
  } finally {
    process.env = saved;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("scrub retire le dossier personnel, les racines et le nom d'utilisateur", () => {
  const home = os.homedir();
  const user = os.userInfo().username;
  const text = `${home}\\x ${home.replace(/\\/g, "/")}/y /r/oot/z user=${user}`;
  const out = scrub(text, ["/r/oot"]);
  assert.ok(!out.includes(home), out);
  assert.ok(!out.toLowerCase().includes(user.toLowerCase()), out);
  assert.match(out, /<home>/);
  assert.match(out, /<root>\/z/);
});
