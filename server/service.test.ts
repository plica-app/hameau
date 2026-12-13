import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// scripts/service.sh writes launchd agents (macOS). `plist` prints them without writing or loading
// anything: herdr is optional, and HAMEAU_HTTP passes through to the daemon.
const SCRIPT = path.resolve(import.meta.dirname, "..", "scripts", "service.sh");
const zsh = ["/bin/zsh", "/usr/bin/zsh"].find((p) => fs.existsSync(p));
const needsZsh = { skip: zsh ? false : process.platform === "win32" ? "launchd (macOS); the daemon without herdr, and HAMEAU_HTTP=off: windows.test.ts" : "zsh absent" };
const home = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-service-"));
after(() => fs.rmSync(home, { recursive: true, force: true }));
const PATH = `/usr/bin:/bin:${path.dirname(process.execPath)}`;
const plist = (env: Record<string, string>) => execFileSync(zsh!, [SCRIPT, "plist"], { env: { HOME: home, PATH, ...env }, encoding: "utf8" });

test("without herdr: only Hameau's agent, nothing that starts herdr", needsZsh, () => {
  const out = plist({ HERDR_BIN: path.join(home, "no-herdr") });
  assert.deepEqual([...out.matchAll(/<key>Label<\/key><string>([^<]+)</g)].map((m) => m[1]), ["local.hameau"]);
  assert.ok(!out.includes("herdr-server.sh"));
});

test("with herdr: both agents", needsZsh, () => {
  const fake = path.join(home, "herdr");
  fs.writeFileSync(fake, "#!/bin/sh\n", { mode: 0o755 });
  const out = plist({ HERDR_BIN: fake });
  assert.deepEqual([...out.matchAll(/<key>Label<\/key><string>([^<]+)</g)].map((m) => m[1]), ["local.herdr.server", "local.hameau"]);
});

test("HAMEAU_HTTP=off reaches the daemon; no default server address is ever written", needsZsh, () => {
  const out = plist({ HERDR_BIN: path.join(home, "no-herdr"), HAMEAU_HTTP: "off" });
  assert.match(out, /<key>HAMEAU_HTTP<\/key><string>off<\/string>/);
  assert.ok(!/HAMEAU_VILLAGE_URL|https:\/\//.test(out.replace(/http:\/\/www\.apple\.com[^"]*/g, "")));
});

test("whatever the system: the script names no server address", () => {
  const text = fs.readFileSync(SCRIPT, "utf8").replace(/http:\/\/www\.apple\.com[^"]*/g, "");
  assert.doesNotMatch(text, /HAMEAU_VILLAGE_URL|https?:\/\//);
});
