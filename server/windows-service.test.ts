import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { readAddress } from "../hooks/pipe-client.mjs";
import { socketAnswers } from "./socket.ts";
import { bureauMissing, decode, encode, openLog, payloadOf, socketOf, taskXml } from "./windows-service.ts";

// The Windows service: the task as it is written, then what it runs, for real, in a temporary profile.
// The task itself is registered only when asked (HAMEAU_TEST_SERVICE=1), under a name of its own: it
// needs a person logged on. launchd, on macOS: service.test.ts.
const WIN = process.platform === "win32";
const windowsOnly = { skip: WIN ? false : "Windows only" };
const ROOT = path.resolve(import.meta.dirname, "..");
// A space, an accent, an apostrophe, a percent sign, an ampersand: what a path may hold.
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hameau-service é & 100% l'")));
const spawned: ChildProcess[] = [];
after(async () => {
  for (const p of spawned) p.kill();
  await sleep(300);
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10 });
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(what: string, ok: () => boolean | Promise<boolean>, ms = 30_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await ok()) return;
  assert.fail(`${what}: not after ${ms} ms`);
}
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const freePort = () =>
  new Promise<number>((resolve) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => resolve(port));
    });
  });

test("the settings present at install are kept, the empty ones aren't", () => {
  const p = payloadOf({ HAMEAU_HOME: "D:\\données é", HAMEAU_HTTP: "off", HAMEAU_PORT: "7555", HAMEAU_SOCKET: "", PATH: "x" });
  assert.deepEqual(p.env, { HAMEAU_PORT: "7555", HAMEAU_HOME: "D:\\données é", HAMEAU_HTTP: "off" });
  assert.equal(payloadOf({}).env.HAMEAU_PORT, "7420");
  assert.deepEqual(decode(`--headless "x" ${encode(p)}`), p);
  assert.match(encode(p), /^[\w-]+$/, "nothing to quote or to expand");
  for (const bad of ["", "x", encode({} as never), Buffer.from("null").toString("base64url")]) assert.equal(decode(bad), null);
  assert.equal(socketOf(p), path.join("D:\\données é", "hameau.sock"));
  assert.equal(socketOf({ ...p, env: { ...p.env, HAMEAU_SOCKET: "E:\\s" } }), "E:\\s");
});

test("the task: at logon, this user, ordinary rights, no window, no time limit; any path", () => {
  const t = { name: "Hameau-x", sid: "S-1-5-21-1", node: "C:\\Program Files\\R&D\\node.exe", root: "D:\\Mes projets\\l'été 100% <x>", payload: payloadOf({}) };
  const xml = taskXml(t);
  for (const want of ["<LogonTrigger><UserId>S-1-5-21-1</UserId>", "<LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel>", "<ExecutionTimeLimit>PT0S<", "<DisallowStartIfOnBatteries>false<", "<StopIfGoingOnBatteries>false<", "<MultipleInstancesPolicy>IgnoreNew<"]) {
    assert.ok(xml.includes(want), want);
  }
  const args = /<Arguments>(.*)<\/Arguments>/.exec(xml)![1]!;
  assert.ok(args.startsWith("--headless &quot;C:\\Program Files\\R&amp;D\\node.exe&quot; &quot;D:\\Mes projets\\l&apos;été 100% &lt;x&gt;\\scripts\\windows-service-run.ts&quot; Hameau-x "), args);
  assert.deepEqual(decode(args), t.payload);
  assert.doesNotMatch(xml, /HighestAvailable|https:/);
  // The Task Scheduler expands these before starting anything.
  for (const root of ["D:\\%TEMP%\\x", "D:\\$(Arg0)"]) assert.throws(() => taskXml({ ...t, root }), /chemin refusé/);
});

test("the log: kept within bounds, and one that can't be written stops nothing", () => {
  const dir = path.join(tmp, "logs");
  const log = openLog(dir, 10);
  for (const line of ["first line\n", "second\n", "third\n"]) log(line);
  assert.equal(fs.readFileSync(path.join(dir, "hameau.1.log"), "utf8"), "first line\n");
  assert.equal(fs.readFileSync(path.join(dir, "hameau.log"), "utf8"), "second\nthird\n");
  fs.writeFileSync(path.join(tmp, "file"), "");
  openLog(path.join(tmp, "file", "logs"))("lost\n");
});

test("the Bureau's files are asked for only when it is served", () => {
  assert.equal(bureauMissing(tmp, {}), true);
  assert.equal(bureauMissing(tmp, { HAMEAU_HTTP: "off" }), false);
});

test("npm scripts: nothing cmd can't run", () => {
  const { scripts } = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")) as { scripts: Record<string, string> };
  for (const [name, line] of Object.entries(scripts)) assert.doesNotMatch(line, /^\w+=|\$|'|\.sh\b/, name);
});

const zsh = ["/bin/zsh", "/usr/bin/zsh"].some((p) => fs.existsSync(p));
test("elsewhere, npm run service:* is scripts/service.sh, unchanged", { skip: WIN ? "launchd (macOS)" : zsh ? false : "zsh absent" }, () => {
  const env = { HOME: tmp, PATH: `/usr/bin:/bin:${path.dirname(process.execPath)}`, HERDR_BIN: path.join(tmp, "none"), HAMEAU_HTTP: "off" };
  const run = (file: string, args: string[]) => spawnSync(file, args, { env, encoding: "utf8" });
  for (const [cmd, code] of [["plist", 0], ["wrong", 2]] as const) {
    const sh = run(path.join(ROOT, "scripts", "service.sh"), [cmd]);
    const ts = run(process.execPath, [path.join(ROOT, "scripts", "service.ts"), cmd]);
    assert.equal(sh.status, code, sh.stderr);
    assert.deepEqual([ts.status, ts.stdout, ts.stderr], [sh.status, sh.stdout, sh.stderr]);
  }
});

/** A temporary profile, and the variables that keep a daemon out of the real one. */
async function profile(name: string) {
  const home = path.join(tmp, name);
  fs.mkdirSync(home);
  return {
    home,
    sock: path.join(home, "data", "hameau.sock"),
    vars: {
      HAMEAU_PORT: String(await freePort()),
      HAMEAU_HOME: path.join(home, "data"),
      CLAUDE_SETTINGS: path.join(home, ".claude", "settings.json"),
      CLAUDE_PROJECTS_DIR: path.join(home, ".claude", "projects"),
    } as Record<string, string>,
    system: { PATH: process.env.PATH!, SystemRoot: process.env.SystemRoot ?? "", USERPROFILE: home, HOME: home } as Record<string, string>,
  };
}

test("what the task runs: the daemon with its settings, again when it dies, gone with its supervisor", windowsOnly, async () => {
  const p = await profile("run");
  const payload = encode({ env: { ...p.vars, HAMEAU_HTTP: "off" }, logs: path.join(p.home, "logs"), home: p.home });
  const runner = spawn(process.execPath, [path.join(ROOT, "scripts", "windows-service-run.ts"), "Hameau-test-run", payload], { env: p.system, stdio: "ignore", windowsHide: true });
  spawned.push(runner);
  await until("the daemon answers", () => socketAnswers(p.sock));
  const first = readAddress(p.sock)!.pid;
  process.kill(first);
  await until("another daemon answers", async () => readAddress(p.sock)?.pid !== first && (await socketAnswers(p.sock)), 40_000);
  const second = readAddress(p.sock)!.pid;
  const log = fs.readFileSync(path.join(p.home, "logs", "hameau.log"), "utf8");
  assert.match(log, /HAMEAU_HTTP=off[^]*démon arrêté \(code [^]*relancé dans [^]*HAMEAU_HTTP=off/);
  runner.kill();
  await until("the daemon ends with it", () => !alive(second));
});

test("the real task, under a name of its own: twice, a crash, a restart, then nothing left", { skip: !WIN ? "Windows only" : process.env.HAMEAU_TEST_SERVICE === "1" ? false : "HAMEAU_TEST_SERVICE=1 to register a real task" }, async () => {
  const p = await profile("task");
  // As a release archive has it: no node_modules, the Bureau built.
  const app = path.join(tmp, "Mes projets", "hameau");
  for (const d of ["server", "scripts", "hooks", "shared", "package.json"]) fs.cpSync(path.join(ROOT, d), path.join(app, d), { recursive: true });
  fs.mkdirSync(path.join(app, "dist"));
  fs.writeFileSync(path.join(app, "dist", "index.html"), "<!doctype html>");
  const name = `Hameau-test-${crypto.randomBytes(4).toString("hex")}`;
  const run = (script: string, args: string[], extra: Record<string, string> = {}) => {
    const r = spawnSync(process.execPath, [path.join(app, script), ...args], { cwd: tmp, env: { ...p.system, ...p.vars, HAMEAU_SERVICE_NAME: name, ...extra }, encoding: "utf8" });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  const service = (cmd: string, extra = {}) => run(path.join("scripts", "service.ts"), [cmd], extra);
  const tasks = () => execFileSync(path.join(process.env.SystemRoot!, "System32", "schtasks.exe"), ["/query", "/fo", "csv", "/nh"], { encoding: "latin1" }).split("\n").filter((l) => l.includes(name)).length;
  const bureau = async () => (await fetch(`http://127.0.0.1:${p.vars.HAMEAU_PORT}/`)).status;
  try {
    assert.match(service("status").out, /non installé/);
    assert.equal(service("restart").code, 1);
    const one = service("install");
    assert.equal(one.code, 0, one.out);
    assert.equal(await bureau(), 200);
    const first = readAddress(p.sock)!.pid;
    const two = service("install");
    assert.equal(two.code, 0, two.out);
    assert.ok(tasks() >= 1);
    const status = service("status").out;
    assert.match(status, /service : en marche \(processus \d+\)\n {3}démon {3}: répond \(processus \d+\)/);
    assert.ok(status.includes(`HAMEAU_HOME=${p.vars.HAMEAU_HOME}`));
    assert.ok(!alive(first), "the first one is gone");
    const second = readAddress(p.sock)!.pid;
    process.kill(second);
    await until("back after a crash", async () => readAddress(p.sock)?.pid !== second && (await socketAnswers(p.sock)), 40_000);
    const third = readAddress(p.sock)!.pid;
    const again = service("restart");
    assert.equal(again.code, 0, again.out);
    assert.ok(!alive(third) && readAddress(p.sock)!.pid !== third);
    // Another profile's uninstall doesn't see it; this one's does, and stops it first.
    const other = path.join(tmp, "other");
    fs.mkdirSync(other);
    const cli = path.join("server", "cli.ts");
    assert.doesNotMatch(run(cli, ["uninstall", "--dry-run"], { USERPROFILE: other }).out, /tâche planifiée/);
    const last = readAddress(p.sock)!.pid;
    const gone = run(cli, ["uninstall", "--yes"]);
    assert.equal(gone.code, 0, gone.out);
    assert.match(gone.out, /tâche planifiée/);
    assert.equal(tasks(), 0);
    assert.ok(!alive(last));
    assert.ok(!fs.existsSync(p.vars.HAMEAU_HOME!), "the data folder");
    assert.ok(!fs.existsSync(path.join(p.home, "AppData", "Local", "hameau")), "the logs");
    // `service:uninstall` alone: the task, the address and the logs.
    assert.equal(service("install").code, 0);
    assert.equal(service("uninstall").code, 0);
    assert.equal(tasks(), 0);
    assert.ok(!fs.existsSync(p.sock));
    assert.ok(!fs.existsSync(path.join(p.home, "AppData", "Local", "hameau")));
    assert.match(service("uninstall").out, /n'était pas installé/);
  } finally {
    service("uninstall");
  }
});
