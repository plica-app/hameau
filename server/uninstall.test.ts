import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { linkWindowsCommand } from "./sources/windows-install.ts";
import { WINDOWS } from "./testkit.ts";

// `npm run uninstall`, against a made-up installation in a temporary HOME. The CLI is only ever run
// with --dry-run or without confirmation here: no launchd agent is ever touched.
const ROOT = path.resolve(import.meta.dirname, "..");
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hameau-uninstall-")));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const home = path.join(tmp, "home");
const cfg = path.join(home, ".config", "hameau");
const settings = path.join(home, ".claude", "settings.json");
const localBin = path.join(home, ".local", "bin");
/** What runs the command from ~/.local/bin: a link, or under Windows two files (windows-install.ts). */
const links = (WINDOWS ? ["hameau", "hameau.cmd"] : ["hameau"]).map((f) => path.join(localBin, f));

function fakeInstall() {
  fs.mkdirSync(path.join(cfg, "bin"), { recursive: true });
  fs.mkdirSync(path.join(cfg, "hooks"), { recursive: true });
  fs.writeFileSync(path.join(cfg, "token"), "T".repeat(43));
  const command = path.join(cfg, "bin", WINDOWS ? "hameau.cmd" : "hameau");
  const hook = path.join(cfg, "hooks", WINDOWS ? "hameau-hook.mjs" : "hameau-hook.sh");
  fs.writeFileSync(command, "");
  fs.writeFileSync(hook, "");
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  const ours = WINDOWS ? { type: "command", command: process.execPath, args: [hook] } : { type: "command", command: `'${hook}'` };
  const theirs = { type: "command", command: "/usr/local/bin/my-own-hook" };
  fs.writeFileSync(settings, JSON.stringify({ env: { A: "1" }, hooks: { Stop: [{ hooks: [ours] }, { hooks: [theirs] }] } }));
  fs.writeFileSync(`${settings}.hameau-backup-2026-12-01T10-00-00-000Z`, "{}");
  fs.mkdirSync(localBin, { recursive: true });
  if (WINDOWS) linkWindowsCommand(command, localBin, home);
  else fs.symlinkSync(command, links[0]!);
  fs.mkdirSync(path.join(home, ".cache", "hameau", "uploads"), { recursive: true });
  fs.writeFileSync(path.join(home, ".cache", "hameau", "uploads", "20261201-100000-abcdef.png"), "x");
  fs.mkdirSync(path.join(home, "Library", "Logs", "hameau"), { recursive: true });
  fs.mkdirSync(path.join(home, "AppData", "Local", "hameau", "logs"), { recursive: true });
  fs.mkdirSync(path.join(home, "AppData", "Roaming"));
  fs.mkdirSync(path.join(home, ".claude", "projects"), { recursive: true });
}
fakeInstall();
const snapshot = () => {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const f of fs.readdirSync(d).sort()) {
      if (d.includes("AppData") && f === "Microsoft") continue; // Windows PowerShell's own cache
      const p = path.join(d, f);
      out.push(p.slice(home.length));
      if (fs.lstatSync(p).isDirectory()) walk(p);
    }
  };
  walk(home);
  return out.join("\n") + fs.readFileSync(settings, "utf8");
};

const cli = (args: string[]) =>
  new Promise<{ code: number; out: string }>((resolve) => {
    const env = { PATH: process.env.PATH!, HOME: home, USERPROFILE: home, CLAUDE_SETTINGS: settings, HAMEAU_SERVICE_NAME: "Hameau-test-none" };
    const p = execFile(process.execPath, [path.join(ROOT, "server", "cli.ts"), "uninstall", ...args], { env }, (err, stdout, stderr) => resolve({ code: err ? ((err as { code?: number }).code ?? 1) : 0, out: stdout + stderr }));
    p.stdin!.end();
  });

test("--dry-run: lists everything Hameau put here, removes nothing", async () => {
  const before = snapshot();
  const r = await cli(["--dry-run"]);
  assert.equal(r.code, 0, r.out);
  for (const want of [settings, `${settings}.hameau-backup-2026-12-01T10-00-00-000Z`, ...links, cfg, path.join(home, ".cache", "hameau", "uploads"), path.join(home, ".cache", "hameau"), path.join(home, "Library", "Logs", "hameau"), ...(WINDOWS ? [path.join(home, "AppData", "Local", "hameau")] : [])]) {
    assert.ok(r.out.includes(want), `${want} listed:\n${r.out}`);
  }
  assert.ok(!r.out.includes(path.join(home, ".claude", "projects")), "transcripts are never listed");
  assert.match(r.out, /rien n'a été retiré/);
  assert.equal(snapshot(), before, "nothing moved");
});

test("no terminal and no --yes: refuses, removes nothing", async () => {
  const before = snapshot();
  const r = await cli([]);
  assert.notEqual(r.code, 0);
  assert.match(r.out, /relance avec --yes/);
  assert.equal(snapshot(), before);
});

test("the plan: launchd agents first when present; someone else's `hameau` link is left alone", async () => {
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  process.env.HOME = home;
  process.env.USERPROFILE = home; // what Node reads under Windows instead of HOME
  process.env.CLAUDE_SETTINGS = settings;
  process.env.HAMEAU_SERVICE_NAME = "Hameau-test-none"; // never this account's real task
  try {
    const agents = path.join(home, "Library", "LaunchAgents");
    fs.mkdirSync(agents, { recursive: true });
    fs.writeFileSync(path.join(agents, "local.hameau.plist"), "<plist/>");
    for (const l of links) fs.rmSync(l);
    const link = links.at(-1)!;
    const someoneElses = "@C:\\other\\hameau.exe %*\r\n";
    if (WINDOWS) fs.writeFileSync(link, someoneElses);
    else fs.symlinkSync("/usr/local/bin/other-hameau", link);
    const { uninstallPlan, runUninstall } = await import("./uninstall.ts");
    const plan = uninstallPlan(ROOT);
    assert.equal(plan[0]!.kind, "service");
    assert.ok(!plan.some((s) => s.kind === "remove" && s.path === link), "not our link");
    // Run every step but the service one (never launchctl from a test).
    const failed = runUninstall(plan.filter((s) => s.kind !== "service"), () => {});
    assert.equal(failed, 0);
    assert.ok(!fs.existsSync(cfg) && !fs.existsSync(path.join(home, ".cache", "hameau")) && !fs.existsSync(path.join(home, "Library", "Logs", "hameau")));
    if (WINDOWS) assert.ok(!fs.existsSync(path.join(home, "AppData", "Local", "hameau")), "the logs of the Windows service");
    const left = JSON.parse(fs.readFileSync(settings, "utf8"));
    assert.deepEqual(left.env, { A: "1" });
    assert.deepEqual(left.hooks.Stop, [{ hooks: [{ type: "command", command: "/usr/local/bin/my-own-hook" }] }], "the other hooks stay");
    if (WINDOWS) assert.equal(fs.readFileSync(link, "utf8"), someoneElses);
    else assert.equal(fs.readlinkSync(link), "/usr/local/bin/other-hameau");
    assert.ok(fs.existsSync(path.join(home, ".claude", "projects")));
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
