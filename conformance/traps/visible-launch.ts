// Visible launch from the Hameau service, Windows (MI-7, PLIC-27; question 6 of PLIC-26, left open by launch.ts).
//
// The real situation, not a stand-in for it: a temporary scheduled task of this user, shaped like the service's
// (InteractiveToken, least privilege, `conhost.exe --headless` → node), runs a parent that calls the SHIPPED launch
// path (server/windows-launch.ts → server/native/hameau-launch.cs, compiled by ensureLauncher()). The launched
// program is a stand-in (a copy of node.exe, in a folder whose path holds spaces and accents), never a real CLI.
// It records the argv it received, whether it has a terminal, its environment's names, and which top-level windows
// show its unique title (find-window.cs: visible, not minimised, not cloaked) — whatever process hosts them
// (conhost, or Windows Terminal as the default terminal application).
//
// Repeated: the spike's mechanism worked "sometimes"; this one must work every time. Control arm: Node's own
// detached spawn from the same parent (no console, no window), so that the window finder is shown to say "no".

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { cscPath, ensureLauncher } from "../../server/windows-launch.ts";
import { missionBrief } from "../../server/mission-launch.ts";
import { claudeNeutralArgs, codexNeutralArgs } from "../../server/mission-profiles.ts";
import { runPowerShell } from "../../server/private.ts";
import { HOSTILE_ARGS, PERCENT_ARG } from "./launch.ts";
import { Report, tempRoot } from "./lib.ts";

export const REPEAT = 10;
/** What conhost.exe alters (launch.ts, section 3), and line breaks: must reach the session intact here. */
export const TRICKY_ARGS = [PERCENT_ARG, "%USERNAME%", "%%", "line\nbreak", "carriage\rreturn", "tab\there", "after"];

const STANDIN = `import fs from "node:fs";
import { spawnSync } from "node:child_process";
const [out, ...args] = process.argv.slice(2);
const marker = "hameau-visible-" + process.pid + "-" + Math.random().toString(36).slice(2, 10);
process.title = marker;
let windows = [];
for (let i = 0; i < 20; i++) {
  await new Promise((r) => setTimeout(r, 500));
  const f = spawnSync(process.env.TRAP_FINDER, [marker], { encoding: "utf8" });
  windows = String(f.stdout).split(/\\r?\\n/).filter(Boolean).map((l) => JSON.parse(l));
  if (windows.some((w) => w.visible && !w.minimised && !w.cloaked)) break;
}
fs.writeFileSync(out, JSON.stringify({ args, stdinTTY: !!process.stdin.isTTY, stdoutTTY: !!process.stdout.isTTY, columns: process.stdout.columns ?? null, env: Object.keys(process.env).sort(), windows: windows.map(({ title, ...w }) => w) }, null, 2));
setTimeout(() => process.exit(7), 1000);
`;

/** The parent, as the service: a node process under a headless console, started by the task. */
const PARENT = `import fs from "node:fs";
import { spawn } from "node:child_process";
const spec = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const { openConsole } = await import(spec.module);
const log = [];
// Its own console: there (a TTY), and shown in no window — the headless console of the service.
const own = "hameau-parent-" + process.pid + "-" + Math.random().toString(36).slice(2, 10);
process.title = own;
await new Promise((r) => setTimeout(r, 1500));
const { spawnSync } = await import("node:child_process");
const windows = String(spawnSync(spec.finder, [own], { encoding: "utf8" }).stdout).split(/\\r?\\n/).filter(Boolean).map((l) => JSON.parse(l)).map(({ title, ...w }) => w);
fs.writeFileSync(spec.dir + "/parent.json", JSON.stringify({ stdinTTY: !!process.stdin.isTTY, stdoutTTY: !!process.stdout.isTTY, windows }));
for (const c of spec.cases) {
  const t0 = Date.now();
  if (c.control) {
    const p = spawn(c.exe, c.args, { detached: true, stdio: "ignore", env: c.env, cwd: c.cwd, windowsHide: false, shell: false });
    p.unref();
    for (let i = 0; i < 240 && !fs.existsSync(c.out); i++) await new Promise((r) => setTimeout(r, 250));
    log.push({ name: c.name, control: true, ms: Date.now() - t0 });
    continue;
  }
  const s = openConsole(spec.helper, { exe: c.exe, args: c.args, cwd: c.cwd, env: c.env });
  const started = await s.started;
  const ended = await Promise.race([s.ended, new Promise((r) => setTimeout(() => r("timeout"), 60000))]);
  log.push({ name: c.name, started: started.ok ? "pid" : started.reason, ended, ms: Date.now() - t0 });
}
fs.writeFileSync(spec.dir + "/done.json", JSON.stringify(log, null, 2));
process.exit(0);
`;

const TASK_PS = `
$ErrorActionPreference = 'Stop'
$s = New-Object -ComObject Schedule.Service; $s.Connect(); $root = $s.GetFolder('\\')
if ($env:OP -eq 'run') { [void]$root.RegisterTask($env:NAME, $env:XML, 6, $null, $null, 3); [void]$root.GetTask($env:NAME).Run($null); 'ok' }
if ($env:OP -eq 'delete') { try { $root.DeleteTask($env:NAME, 0) } catch {}; 'ok' }
`;

const xml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);

/** The service's shape (server/windows-service.ts, taskXml): InteractiveToken, least privilege, conhost --headless. */
function proofTaskXml(sid: string, node: string, parent: string, spec: string, cwd: string): string {
  const conhost = path.win32.join(process.env.SystemRoot || "C:\\Windows", "System32", "conhost.exe");
  return `<Task version="1.3" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <Principals><Principal id="Author"><UserId>${xml(sid)}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries><ExecutionTimeLimit>PT30M</ExecutionTimeLimit><Priority>5</Priority></Settings>
  <Actions Context="Author"><Exec><Command>${xml(conhost)}</Command><Arguments>${xml(`--headless "${node}" "${parent}" "${spec}"`)}</Arguments><WorkingDirectory>${xml(cwd)}</WorkingDirectory></Exec></Actions>
</Task>`;
}

export async function proveVisibleLaunch(): Promise<Report> {
  const root = tempRoot("visible");
  const r = new Report("visible-launch", [root]);
  r.log("# Lancement visible depuis le service / visible launch from the service (MI-7, PLIC-27)");
  r.log(`os: ${process.platform} ${process.arch}`);
  if (process.platform !== "win32") {
    r.expect("running on Windows", false);
    return r;
  }
  const taskName = `Hameau-proof-visible-${crypto.randomBytes(4).toString("hex")}`;
  try {
    const delegation = spawnSync(path.join(process.env.SystemRoot!, "System32", "reg.exe"), ["query", "HKCU\\Console\\%%Startup", "/v", "DelegationTerminal"], { encoding: "utf8" });
    const term = /\{[0-9A-F-]{36}\}/i.exec(delegation.stdout)?.[0] ?? "(not set)";
    r.log(`default terminal application (HKCU\\Console\\%%Startup DelegationTerminal): ${term}${term === "{00000000-0000-0000-0000-000000000000}" ? " = let Windows decide (Windows Terminal when installed)" : ""}`);
    r.log(`C# compiler: ${fs.existsSync(cscPath()) ? "present (.NET Framework 4, part of Windows)" : "ABSENT"}`);

    r.section("1. The shipped helper, compiled on this machine (ensureLauncher)");
    const helper = await ensureLauncher(path.join(root, "bin"));
    r.expect("the helper compiles from server/native/hameau-launch.cs", !!helper, helper ? path.basename(helper) : "");
    if (!helper) return r;
    const finder = path.join(root, "find-window.exe");
    const fc = spawnSync(cscPath(), ["-nologo", "-target:exe", `-out:${finder}`, path.join(import.meta.dirname, "native", "find-window.cs")], { encoding: "utf8" });
    r.expect("the proof's window finder compiles", fc.status === 0 && fs.existsSync(finder), fc.stdout.trim());

    // The stand-in: a copy of node.exe under a path with spaces and accents.
    const spaced = path.join(root, "dossier avec espaces é");
    fs.mkdirSync(spaced);
    const exe = path.join(spaced, "stand in.exe");
    fs.copyFileSync(process.execPath, exe);
    const standin = path.join(spaced, "standin.mjs");
    fs.writeFileSync(standin, STANDIN);
    const cwd = path.join(root, "wt");
    fs.mkdirSync(cwd);
    const env = { SystemRoot: process.env.SystemRoot!, TEMP: path.join(root, "tmp"), TMP: path.join(root, "tmp"), TRAP_FINDER: finder, TRAP_EXPLICIT: "yes" };
    fs.mkdirSync(env.TEMP);

    const cases: { name: string; out: string; exe: string; args: string[]; cwd: string; env: Record<string, string>; sent: string[]; control?: true }[] = [];
    const add = (name: string, sent: string[], control = false) => {
      const out = path.join(root, `${name}.json`);
      cases.push({ name, out, exe, args: [standin, out, ...sent], cwd, env, sent, ...(control ? { control: true as const } : {}) });
    };
    add("control-node-detached", HOSTILE_ARGS, true);
    for (let i = 1; i <= REPEAT; i++) add(`helper-${i}`, HOSTILE_ARGS);
    add("helper-tricky", TRICKY_ARGS);
    // The real shapes of the two allowed cells (the stand-in receives them instead of the tool).
    add("argv-claude", [...claudeNeutralArgs([path.join(root, "home", ".claude", "projects")], [path.join(root, "home", ".claude", "plugins")], fs.realpathSync.native(process.execPath))!, missionBrief("DEMO-137", "fr")]);
    add("argv-codex", [...codexNeutralArgs([cwd, spaced]), missionBrief("DEMO-137", "en")]);

    const parent = path.join(root, "parent.mjs");
    fs.writeFileSync(parent, PARENT);
    const spec = path.join(root, "spec.json");
    fs.writeFileSync(spec, JSON.stringify({ dir: root, module: pathToFileURL(path.join(import.meta.dirname, "..", "..", "server", "windows-launch.ts")).href, helper, finder, cases }));

    r.section(`2. A temporary scheduled task shaped like the service runs the parent (${cases.length} launches)`);
    const sid = spawnSync(path.join(process.env.SystemRoot!, "System32", "whoami.exe"), ["/user", "/fo", "csv", "/nh"], { encoding: "utf8" }).stdout.split(",").at(-1)!.replace(/"/g, "").trim();
    const taskXml = proofTaskXml(sid, process.execPath, parent, spec, root);
    r.log("task: InteractiveToken, LeastPrivilege, conhost.exe --headless <node> parent.mjs spec.json (unique name, deleted at the end)");
    const reg = runPowerShell(TASK_PS, { OP: "run", NAME: taskName, XML: taskXml }, 60_000);
    r.expect("the task is registered and started", /ok/.test(reg.stdout), /ok/.test(reg.stdout) ? "" : reg.stderr.trim().slice(0, 300));
    const done = path.join(root, "done.json");
    const deadline = Date.now() + (cases.length * 70 + 60) * 1000;
    const t0 = Date.now();
    // A parent that never says it started (a script error...) ends the wait after 90 s.
    while (!fs.existsSync(done) && Date.now() < deadline && (fs.existsSync(path.join(root, "parent.json")) || Date.now() - t0 < 90_000)) spawnSync(process.execPath, ["-e", "setTimeout(()=>{},1000)"]);
    const parentInfo = fs.existsSync(path.join(root, "parent.json")) ? JSON.parse(fs.readFileSync(path.join(root, "parent.json"), "utf8")) : null;
    r.log(`parent (the service's place): ${JSON.stringify(parentInfo)}`);
    r.expect("the parent ran under the task, in a console nobody sees (headless: a TTY, no window shows it)", !!parentInfo && parentInfo.stdoutTTY && !parentInfo.windows.some((w: { visible: boolean }) => w.visible));
    const log = fs.existsSync(done) ? (JSON.parse(fs.readFileSync(done, "utf8")) as { name: string; started?: string; ended?: unknown; ms: number }[]) : [];
    r.expect("the parent finished every launch", log.length === cases.length);

    r.section("3. Results, launch by launch");
    let visible = 0;
    let exact = 0;
    for (const c of cases) {
      const got = fs.existsSync(c.out) ? JSON.parse(fs.readFileSync(c.out, "utf8")) : null;
      const l = log.find((x) => x.name === c.name);
      const shown = got?.windows?.filter((w: { visible: boolean; minimised: boolean; cloaked: boolean }) => w.visible && !w.minimised && !w.cloaked) ?? [];
      const argvOk = JSON.stringify(got?.args) === JSON.stringify(c.sent);
      r.log(`### ${c.name}`);
      r.log(JSON.stringify({ parent: l ?? null, session: got ? { ...got, args: argvOk ? "(exact)" : got.args } : null }, null, 2));
      if (c.control) {
        r.expect("control (Node detached): argv exact", argvOk);
        r.expect("control (Node detached): no terminal and no window found — the finder does say no", !!got && !got.stdinTTY && !got.stdoutTTY && shown.length === 0);
        continue;
      }
      if (argvOk) exact++;
      if (shown.length > 0 && got?.stdinTTY && got?.stdoutTTY) visible++;
      r.expect(`${c.name}: started, then reported its exit code (7)`, l?.started === "pid" && l?.ended === 7);
      r.expect(`${c.name}: argv received exactly as sent`, argvOk);
      r.expect(`${c.name}: a terminal (stdin and stdout are a TTY)`, !!got?.stdinTTY && !!got?.stdoutTTY);
      r.expect(`${c.name}: a visible window shows the session (not minimised, not cloaked)`, shown.length > 0, shown.map((w: { process: string; class: string }) => `${w.process}/${w.class}`).join(", "));
      r.expect(`${c.name}: the environment is exactly the one given`, JSON.stringify(got?.env) === JSON.stringify(Object.keys(env).sort()), JSON.stringify(got?.env));
    }
    r.log("");
    r.log(`summary: ${visible}/${cases.length - 1} launches visible with a terminal; ${exact}/${cases.length - 1} argv exact (including %, line breaks and the two allowed cells' real argv: no console host parses the command line)`);
    r.log("limit: proved with this machine's default terminal application (above). With the classic console host (conhost) as the default, the same call is the textbook case but was NOT replayed here (the setting was not changed).");
    r.log(`result: ${r.failures.length === 0 ? "PROVED — a visible, interactive launch from the service's context, argv as a vector, no shell" : `NOT PROVED (${r.failures.length} failure(s))`}`);
  } finally {
    runPowerShell(TASK_PS, { OP: "delete", NAME: taskName }, 60_000);
    if (!process.env.KEEP_TRAPS) fs.rmSync(root, { recursive: true, force: true, maxRetries: 10 });
  }
  return r;
}
