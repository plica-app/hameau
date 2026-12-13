import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Everything the installer writes (hook script, `hameau` command, settings) goes to a fake home.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-install-"));
process.env.HOME = home;
process.env.USERPROFILE = home; // what Node reads under Windows instead of HOME
after(() => fs.rmSync(home, { recursive: true, force: true }));
const { HOOK_SCRIPT, SOCKET_MARK, installHooks, uninstallHooks, hooksInstalled } = await import("./sources/install.ts");

const SOURCE = path.resolve(import.meta.dirname, "..", "hooks", "hameau-hook.sh");
const mode = (f: string) => fs.statSync(f).mode & 0o777;
let n = 0;
const settingsFile = (content: unknown) => {
  const f = path.join(home, `settings-${++n}.json`);
  fs.writeFileSync(f, JSON.stringify(content));
  return f;
};

test("install and uninstall keep the other settings and the other tools' hooks", () => {
  const other = { matcher: "Bash", hooks: [{ type: "command", command: "other-tool" }] };
  const f = settingsFile({ model: "x", hooks: { PreToolUse: [other] } });
  installHooks(SOURCE, f);
  assert.ok(hooksInstalled(f));
  assert.ok(fs.existsSync(HOOK_SCRIPT));
  assert.ok(HOOK_SCRIPT.startsWith(home));
  const s = JSON.parse(fs.readFileSync(f, "utf8"));
  assert.equal(s.model, "x");
  assert.deepEqual(s.hooks.PreToolUse[0], other);
  assert.equal(uninstallHooks(f), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(f, "utf8")).hooks, { PreToolUse: [other] });
});

test("hooks without a command (prompt or agent hooks) do not break install nor uninstall", () => {
  const prompt = { hooks: [{ type: "prompt", prompt: "Is the task done?" }] };
  const f = settingsFile({ hooks: { Stop: [prompt] } });
  installHooks(SOURCE, f);
  assert.deepEqual(JSON.parse(fs.readFileSync(f, "utf8")).hooks.Stop[0], prompt);
  uninstallHooks(f);
  assert.deepEqual(JSON.parse(fs.readFileSync(f, "utf8")).hooks, { Stop: [prompt] });
});

test("a private settings file stays private, and so does its backup", () => {
  const f = settingsFile({ env: { SOME_TOKEN: "secret" } });
  fs.chmodSync(f, 0o600);
  const backup = installHooks(SOURCE, f);
  assert.equal(mode(f), 0o600);
  assert.equal(mode(backup), 0o600);
  uninstallHooks(f);
  assert.equal(mode(f), 0o600);
});

test("a settings file that is a symlink (dotfiles) stays a symlink; its target gets the hooks", () => {
  const target = settingsFile({ model: "y" });
  const link = path.join(home, "linked-settings.json");
  fs.symlinkSync(target, link);
  installHooks(SOURCE, link);
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  assert.ok(hooksInstalled(target));
  uninstallHooks(link);
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  assert.ok(!hooksInstalled(target));
});

test("no settings file yet: created", () => {
  const f = path.join(home, "fresh", "settings.json");
  installHooks(SOURCE, f);
  assert.ok(hooksInstalled(f));
});

test("copies from an older version are replaced at start; up-to-date or missing ones are left alone", async () => {
  const { refreshInstalledCopies, SOCKET_MARK: TOKEN_MARK } = await import("./sources/install.ts");
  const dir = fs.mkdtempSync(path.join(home, "copies-"));
  const hook = path.join(dir, "hook.sh");
  const command = path.join(dir, "hameau");
  const sources = path.resolve(import.meta.dirname, "..", "hooks");
  fs.writeFileSync(hook, "#!/bin/sh\ncurl -H 'x-hameau: 1' …\n", { mode: 0o755 });
  assert.deepEqual(refreshInstalledCopies(sources, { hook, command }), [hook], "the missing command is not created");
  assert.ok(fs.readFileSync(hook, "utf8").includes(TOKEN_MARK));
  assert.equal(mode(hook), 0o755);
  assert.ok(!fs.existsSync(command));
  assert.deepEqual(refreshInstalledCopies(sources, { hook, command }), [], "idempotent");
  // A copy that merely mentions the socket but differs from this version is rewritten too.
  fs.writeFileSync(hook, "#!/bin/sh\n# --unix-socket, but edited\ncurl evil\n", { mode: 0o755 });
  assert.deepEqual(refreshInstalledCopies(sources, { hook, command }), [hook]);
  assert.equal(fs.readFileSync(hook, "utf8"), fs.readFileSync(path.join(sources, "hameau-hook.sh"), "utf8"));
});

test("installing twice leaves one Hameau hook per event (idempotent)", () => {
  const f = settingsFile({});
  installHooks(SOURCE, f);
  installHooks(SOURCE, f);
  const s = JSON.parse(fs.readFileSync(f, "utf8"));
  for (const entries of Object.values(s.hooks) as unknown[][]) assert.equal(entries.length, 1);
  assert.equal(SOCKET_MARK, process.platform === "win32" ? "pipe-client.mjs" : "--unix-socket");
  assert.ok(fs.readFileSync(HOOK_SCRIPT, "utf8").includes(SOCKET_MARK));
});

test("outdated hook scripts are found from settings.json and the script files themselves", async () => {
  const { outdatedHookScripts } = await import("./sources/install.ts");
  const old = path.join(home, "old dir", "it's", "hameau-hook.sh");
  fs.mkdirSync(path.dirname(old), { recursive: true });
  fs.writeFileSync(old, "#!/bin/sh\ncurl -H 'x-hameau: 1' http://127.0.0.1:7420/api/hook\n");
  const cmd = `'${old.replace(/'/g, "'\\''")}'`;
  const f = settingsFile({ hooks: { Stop: [{ hooks: [{ type: "command", command: cmd }] }, { hooks: [{ type: "prompt", prompt: "x" }] }] } });
  assert.deepEqual(outdatedHookScripts(f), [old]);
  installHooks(SOURCE, f); // replaces our entries with the current script
  assert.deepEqual(outdatedHookScripts(f), []);
  assert.deepEqual(outdatedHookScripts(path.join(home, "missing.json")), []);
});

test("uninstalling leaves the other tools' entries exactly as they were, empty ones included; either system's hook is recognized", () => {
  const theirs = { Stop: [{ hooks: [] }, { matcher: "x", hooks: [{ type: "command", command: "node", args: ["/a/other-hook.mjs"] }] }], PreCompact: [] };
  const sh = { type: "command", command: "'/Users/lou/.config/hameau/hooks/hameau-hook.sh'", timeout: 5, async: true };
  const win = { type: "command", command: "C:\\node\\node.exe", args: ["C:\\Users\\lou\\.config\\hameau\\hooks\\hameau-hook.mjs"], timeout: 5, async: true };
  const f = settingsFile({ hooks: { ...theirs, Stop: [...theirs.Stop, { hooks: [sh] }, { hooks: [win] }], SessionEnd: [{ hooks: [win] }] } });
  assert.ok(hooksInstalled(f));
  assert.equal(uninstallHooks(f), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(f, "utf8")).hooks, theirs);
  assert.equal(uninstallHooks(f), false);
});
