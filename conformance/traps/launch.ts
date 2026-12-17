// Launch without Francois (question 6 of PLIC-26), Windows: the Hameau service runs as a scheduled task of the
// person (InteractiveToken) under `conhost --headless`, so a session must get a NEW, visible console. No shell,
// no .cmd/.bat, no `wt.exe` (it splits its command line on `;`), the program by absolute path.
//
// A stand-in program (node.exe running a script) records the argv it received and the console it is attached to;
// a parent started under `conhost --headless`, like the service, launches it the way MI-7 will. The window shows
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
 * How MI-7 starts a session on Windows: conhost.exe (absolute path, System32), no shell, with the tool's absolute
 * path and argv after it. conhost opens a new visible console window in the person's session and runs the command
 * line it received; Node quotes each argument (MSVC rules) and the tool parses them back.
 */
export function windowsLaunchArgv(toolExe: string, args: string[]): string[] {
  const conhost = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "conhost.exe");
  return [conhost, toolExe, ...args];
}

const STANDIN = `import fs from "node:fs";
import { spawnSync } from "node:child_process";
const [out, ...args] = process.argv.slice(2);
let host = null;
if (process.platform === "win32") {
  const ps = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
    "$p = Get-Process -Id " + process.ppid + " -ErrorAction SilentlyContinue; if ($p) { $p.ProcessName + ' window=' + [int64]$p.MainWindowHandle }"], { encoding: "utf8" });
  host = String(ps.stdout).trim() || null;
}
fs.writeFileSync(out, JSON.stringify({ args, stdinTTY: !!process.stdin.isTTY, stdoutTTY: !!process.stdout.isTTY, columns: process.stdout.columns ?? null, host }, null, 2));
setTimeout(() => process.exit(0), 3000);
`;

/** The parent: like the service, a node process under a headless console, launching the stand-in. */
const PARENT = `import { spawn } from "node:child_process";
import fs from "node:fs";
// The argv to launch comes in a JSON file, so that nothing but this spawn quotes it.
const [variant, spec] = process.argv.slice(2);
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
  r.log("# Lancement sans François / launch without Francois (PLIC-26 Q6)");
  r.log(`os: ${process.platform} ${process.arch}`);
  if (process.platform !== "win32") {
    r.log("This proof is written for Windows; see the matrix for the macOS and Linux procedure.");
    r.expect("running on Windows", false);
    return r;
  }
  const standin = path.join(root, "standin.mjs");
  const parent = path.join(root, "parent.mjs");
  fs.writeFileSync(standin, STANDIN);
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

  r.section("2. MI-7: spawn(conhost.exe, [tool.exe, ...argv]) from the headless service");
  const o2 = path.join(root, "conhost.json");
  startHeadless("conhost", slash(o2), windowsLaunchArgv(process.execPath, [standin, slash(o2), ...HOSTILE_ARGS]));
  const g2 = waitFor(o2);
  r.log(JSON.stringify(g2, null, 2));
  r.expect(`conhost: argv received exactly as sent (${HOSTILE_ARGS.length} hostile arguments: ; & | " ^ \\ empty, spaces, unicode)`, JSON.stringify(g2?.args) === JSON.stringify(HOSTILE_ARGS));
  r.expect("conhost: the session has a real terminal (stdin and stdout are a TTY)", g2?.stdinTTY === true && g2?.stdoutTTY === true);
  r.log(`conhost: console host = ${g2?.host} (a non-zero window handle is a visible window; with Windows Terminal as the default terminal the window may belong to it instead)`);

  r.section("3. Hazard: conhost expands %VAR% in its command line");
  const o3 = path.join(root, "percent.json");
  startHeadless("conhost", slash(o3), windowsLaunchArgv(process.execPath, [standin, slash(o3), PERCENT_ARG, "after"]));
  const g3 = waitFor(o3);
  const got3: string[] = g3?.args ?? [];
  r.log(`sent ${JSON.stringify([PERCENT_ARG, "after"])}, received ${got3.length} argument(s), first = ${JSON.stringify((got3[0] ?? "").slice(0, 40))}…`);
  r.expect("FINDING conhost: %PATH% is expanded (and re-split on spaces): an argument with % is altered", JSON.stringify(got3) !== JSON.stringify([PERCENT_ARG, "after"]));
  r.expect("guard: the launcher refuses an argv holding %", !conhostSafe([PERCENT_ARG]) && conhostSafe(HOSTILE_ARGS));
  r.log("");
  r.log(`result: ${r.failures.length === 0 ? "PROVED" : `NOT PROVED (${r.failures.length} failure(s))`}`);
  if (!process.env.KEEP_TRAPS) fs.rmSync(root, { recursive: true, force: true });
  return r;
}
