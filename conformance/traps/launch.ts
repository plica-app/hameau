// Launch without Francois (question 6 of the launch matrix), Windows: the Hameau service runs as a scheduled task of the
// person (InteractiveToken) under `conhost --headless`, so a session must get a NEW, visible console. No shell,
// no .cmd/.bat, no `wt.exe` (it splits its command line on `;`), the program by absolute path.
//
// A stand-in program (node.exe running a script) records the argv it received and the console it is attached to;
// a parent started under `conhost --headless`, like the service, launches it the way the launcher does. The window shows
// for a few seconds on the desktop.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Report, run, slash, tempRoot, which } from "./lib.ts";
import { grokBinary } from "./grok.ts";

/** Arguments that a shell, `cmd /c`, a .cmd shim or `wt.exe` would split, expand or eat. No `%`: see below. */
export const HOSTILE_ARGS = ["plain", "two words", "semi;colon", "a & b", "pipe|x", 'quo"te', "caret^x", "back\\slash\\", "", "new-tab ; split-pane", "--flag=$(whoami)", "!bang!", "é ü 日本"];

/** conhost.exe expands `%VAR%` in the command line it is given: the launcher refuses any argument holding `%`. */
export const PERCENT_ARG = "100%PATH%";

/** The launcher's guard: an argv conhost would alter is refused (`unsupported`), never launched. */
export function conhostSafe(argv: string[]): boolean {
  return argv.every((a) => !a.includes("%") && !/[\r\n\0]/.test(a));
}

/**
 * The spike's candidate, NOT what ships: the launcher uses its own helper (server/windows-launch.ts, proof in
 * visible-launch.ts). conhost.exe (absolute path, System32), no shell, with the tool's absolute path and argv after it. conhost opens a new visible console window in the person's session and runs the command
 * line it received; Node quotes each argument (MSVC rules) and the tool parses them back.
 */
export function windowsLaunchArgv(toolExe: string, args: string[]): string[] {
  const conhost = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "conhost.exe");
  return [conhost, toolExe, ...args];
}

/** A visible main window whose title holds the marker: Process.MainWindowHandle only returns visible windows. */
const FIND_PS1 = `param([string]$marker)
Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -like "*$marker*" } | ForEach-Object { "$($_.ProcessName) visible title=$($_.MainWindowTitle)" }
`;

const STANDIN = `import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
const [out, ...args] = process.argv.slice(2);
fs.writeFileSync(out + ".started", String(process.pid));
process.on("uncaughtException", (e) => { fs.writeFileSync(out + ".standin-err", String(e && e.stack || e)); process.exit(1); });
// A unique title for this console: if a visible window shows it, the person sees the session.
const marker = "hameau-traps-" + process.pid;
process.title = marker;
await new Promise((r) => setTimeout(r, 2500));
let window = null;
if (process.platform === "win32") {
  const ps = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(path.dirname(process.argv[1]), "find-window.ps1"), marker], { encoding: "utf8" });
  window = String(ps.stdout).trim() || null;
}
fs.writeFileSync(out, JSON.stringify({ args, stdinTTY: !!process.stdin.isTTY, stdoutTTY: !!process.stdout.isTTY, columns: process.stdout.columns ?? null, window }, null, 2));
setTimeout(() => process.exit(0), 3000);
`;

/** The parent: like the service, a node process under a headless console, launching the stand-in. */
const PARENT = `import { spawn } from "node:child_process";
import fs from "node:fs";
// The argv to launch comes in a JSON file, so that nothing but this spawn quotes it.
const [variant, spec] = process.argv.slice(2);
// (an ordinary parent waits for nothing: the child is detached)
const { out, argv } = JSON.parse(fs.readFileSync(spec, "utf8"));
const [prog, ...args] = argv;
const opts = variant === "node-detached" ? { detached: true, stdio: "ignore", windowsHide: false } : { detached: true, stdio: "ignore", windowsHide: false };
const c = spawn(prog, args, { ...opts, shell: false });
c.on("error", (e) => fs.writeFileSync(out + ".err", String(e)));
c.unref();
setTimeout(() => process.exit(0), 6000);
`;

export function proveLaunch(): Report {
  const root = tempRoot("launch");
  const r = new Report("launch", [root]);
  r.log("# Lancement sans François / launch without Francois (Q6)");
  r.log(`os: ${process.platform} ${process.arch}`);
  if (process.platform !== "win32") {
    r.log("This proof is written for Windows; see the matrix for the macOS and Linux procedure.");
    r.expect("running on Windows", false);
    return r;
  }
  const standin = path.join(root, "standin.mjs");
  const parent = path.join(root, "parent.mjs");
  fs.writeFileSync(standin, STANDIN);
  fs.writeFileSync(path.join(root, "find-window.ps1"), FIND_PS1);
  fs.writeFileSync(parent, PARENT);
  const conhost = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "conhost.exe");

  r.section("Résolution des binaires / binary resolution (absolute path of a real executable, never a shim)");
  const bins = { claude: which("claude"), codex: which("codex"), grok: grokBinary() };
  for (const [k, v] of Object.entries(bins)) r.log(`${k}: ${v ? slash(v) : "not found"}`);
  const grokCmd = (process.env.PATH ?? "").split(path.delimiter).map((d) => path.join(d, "grok.cmd")).find((p) => fs.existsSync(p));
  r.log(`grok on PATH is a shim: ${grokCmd ? slash(grokCmd) : "(none)"} → .cmd → node → bootstrap → <GROK_HOME>/bin/grok.exe`);
  if (grokCmd) {
    const viaCmd = spawnSync(grokCmd, ["--version"], { encoding: "utf8", shell: false });
    r.log(`spawn("${path.basename(grokCmd)}") without a shell: ${viaCmd.error ? `refused by Node (${(viaCmd.error as NodeJS.ErrnoException).code})` : `ran (status ${viaCmd.status})`}`);
    r.expect("Node refuses to run a .cmd without a shell (so a shim can never be the launched program)", !!viaCmd.error);
  }
  for (const [k, v] of Object.entries(bins)) if (v) r.expect(`${k}: resolved to an .exe`, v.toLowerCase().endsWith(".exe"));

  // The parent must start under conhost --headless as the service does; Start-Process is only how this proof
  // creates that situation (the service's scheduled task does it in production).
  const startHeadless = (variant: string, out: string, argv: string[]) => {
    const spec = `${out}.spec.json`;
    fs.writeFileSync(spec, JSON.stringify({ out, argv }));
    const q = (a: string) => `'${a.replace(/'/g, "''")}'`;
    const list = ["--headless", process.execPath, parent, variant, spec].map((a) => q(`"${a}"`)).join(",");
    return run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", `Start-Process -FilePath ${q(conhost)} -ArgumentList @(${list}) -WindowStyle Hidden`], { timeout: 30_000 });
  };
  const waitFor = (f: string) => {
    for (let i = 0; i < 120 && !fs.existsSync(f) && !fs.existsSync(f + ".err"); i++) spawnSync(process.execPath, ["-e", "setTimeout(()=>{},250)"]);
    spawnSync(process.execPath, ["-e", "setTimeout(()=>{},500)"]);
    return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : fs.existsSync(f + ".err") ? { error: fs.readFileSync(f + ".err", "utf8") } : null;
  };

  r.section("1. spawn(tool, { detached: true }) from the headless service — Node's own detached mode");
  const o1 = path.join(root, "node-detached.json");
  startHeadless("node-detached", slash(o1), [process.execPath, standin, slash(o1), ...HOSTILE_ARGS]);
  const g1 = waitFor(o1);
  r.log(JSON.stringify(g1, null, 2));
  r.expect("node detached: argv exact", JSON.stringify(g1?.args) === JSON.stringify(HOSTILE_ARGS));
  r.expect("node detached: NO console at all (DETACHED_PROCESS): unusable for an interactive session", g1 && !g1.stdinTTY && !g1.stdoutTTY);

  r.section("2a. spawn(conhost.exe, [tool.exe, ...argv]) from the headless service context");
  const o2 = path.join(root, "conhost-headless.json");
  startHeadless("conhost", slash(o2), windowsLaunchArgv(process.execPath, [standin, slash(o2), ...HOSTILE_ARGS]));
  const g2h = waitFor(o2);
  r.log(g2h ? JSON.stringify(g2h, null, 2) : "the session did not start (no output within the wait)");
  r.log(`FINDING: from a parent attached to a headless console, conhost.exe with ignored stdio ${g2h ? "started the session this time" : "exited without starting the session this time"} (not reproducible from run to run); visible window: ${g2h?.window ?? "none"}`);

  r.section("2b. the same spawn from an ordinary (non-headless) parent: argv and terminal");
  const o2b = path.join(root, "conhost.json");
  fs.writeFileSync(`${o2b}.spec.json`, JSON.stringify({ out: slash(o2b), argv: windowsLaunchArgv(process.execPath, [standin, slash(o2b), ...HOSTILE_ARGS]) }));
  run([process.execPath, parent, "conhost", `${o2b}.spec.json`], { timeout: 30_000, windowsHide: false });
  const g2 = waitFor(o2b);
  r.log(JSON.stringify(g2, null, 2));
  r.log(g2 ? `argv exact: ${JSON.stringify(g2.args) === JSON.stringify(HOSTILE_ARGS)}; TTY: ${g2.stdinTTY && g2.stdoutTTY}` : "FINDING: the session did not start either: conhost.exe only runs the command when its parent has a real (non-headless) console");
  r.log(`conhost: visible window holding the session's title: ${g2?.window ?? "none found"} — this proof's own parent chain is hidden, and Node only passes SW_SHOWDEFAULT, which inherits it`);
  r.expect("node detached: no visible window", !g1?.window);
  r.log("NOT PROVED: a launch from the service that opens a VISIBLE terminal. The launcher needs a mechanism that forces a shown window (CreateProcessW with CREATE_NEW_CONSOLE and STARTUPINFO SW_SHOWNORMAL, e.g. a small native helper) and a proof of it.");

  r.section("3. Hazard: conhost expands %VAR% in its command line");
  const o3 = path.join(root, "percent.json");
  fs.writeFileSync(`${o3}.spec.json`, JSON.stringify({ out: slash(o3), argv: windowsLaunchArgv(process.execPath, [standin, slash(o3), PERCENT_ARG, "after"]) }));
  run([process.execPath, parent, "conhost", `${o3}.spec.json`], { timeout: 30_000, windowsHide: false });
  const g3 = waitFor(o3);
  const got3: string[] = g3?.args ?? [];
  r.log(g3 ? `sent ${JSON.stringify([PERCENT_ARG, "after"])}, received ${got3.length} argument(s), first = ${JSON.stringify((got3[0] ?? "").slice(0, 40))}…` : "(the session did not start from this parent, see 2b; the expansion was observed from a parent with a console, see the matrix)");
  r.expect("guard: the launcher refuses an argv holding %", !conhostSafe([PERCENT_ARG]) && conhostSafe(HOSTILE_ARGS));
  r.log("");
  r.log(`result: ${r.failures.length === 0 ? "PARTIAL — shims refused, .exe resolution, Node's detached mode unusable, % guard: proved; a visible launch from the service: NOT proved (conhost starts the session only sometimes, never in a window found visible)" : `NOT PROVED (${r.failures.length} failure(s))`}`);
  if (!process.env.KEEP_TRAPS) fs.rmSync(root, { recursive: true, force: true });
  return r;
}
