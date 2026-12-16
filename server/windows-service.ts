// Hameau as a service under Windows: what scripts/service.sh does with launchd on macOS. A scheduled
// task of this user starts it when they log on, with their ordinary rights (no elevation, neither to
// install it nor to run it). Nothing here runs on macOS or Linux.
//
//   task -> conhost --headless (a console nobody sees) -> scripts/windows-service-run.ts (supervise,
//   below: the log, and a new daemon when one ends) -> server/index.ts
//
// The settings and the log folder are in the task itself, encoded: its arguments can only be changed
// by this user and the administrators, and nothing depends on HAMEAU_HOME to be found again.

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readAddress } from "../hooks/pipe-client.mjs";
import { httpEnabled } from "./mode.ts";
import { mkdirPrivate, runPowerShell } from "./private.ts";
import { nodePath } from "./sources/windows-install.ts";

const RUNNER = "windows-service-run.ts";

/** Kept when they are set at install, as scripts/service.sh does, plus where Claude Code's files are. */
const SETTINGS = [
  "HAMEAU_HOME",
  "HAMEAU_HTTP",
  "HAMEAU_MISSIONS",
  "HAMEAU_PIN_SPACE",
  "HAMEAU_HIRE_SPACE",
  "HAMEAU_CONFIG",
  "HAMEAU_TOKEN_FILE",
  "HAMEAU_SOCKET",
  "CLAUDE_SETTINGS",
  "CLAUDE_PROJECTS_DIR",
];

/** What the task hands to the service. */
export interface Payload {
  env: Record<string, string>;
  logs: string;
  /** The profile it was installed from: `npm run uninstall` in another one (the tests) leaves it alone. */
  home: string;
}

/** %LOCALAPPDATA%, from the profile: another profile (the tests) never reaches this one's. */
export const logFolder = () => path.join(os.homedir(), "AppData", "Local", "hameau", "logs");

export function payloadOf(env: NodeJS.ProcessEnv): Payload {
  const kept: Record<string, string> = { HAMEAU_PORT: env.HAMEAU_PORT || "7420" };
  for (const name of SETTINGS) if (env[name]) kept[name] = env[name];
  return { env: kept, logs: logFolder(), home: os.homedir() };
}

/** Base64url: nothing to quote, whatever the paths hold, and nothing the Task Scheduler would expand. */
export const encode = (p: Payload) => Buffer.from(JSON.stringify(p)).toString("base64url");

/** The last argument of the task, or null when it isn't one of ours. */
export function decode(args: string): Payload | null {
  try {
    const p = JSON.parse(Buffer.from(args.trim().split(/\s+/).at(-1)!, "base64url").toString()) as Payload;
    return p && typeof p.logs === "string" && typeof p.home === "string" && p.env && Object.values(p.env).every((v) => typeof v === "string") ? p : null;
  } catch {
    return null;
  }
}

/** Where the service's tools find it: HAMEAU_SOCKET or HAMEAU_HOME as it was given to it. */
export const socketOf = (p: Payload) => p.env.HAMEAU_SOCKET || path.join(p.env.HAMEAU_HOME || path.join(os.homedir(), ".config", "hameau"), "hameau.sock");

// ---------------------------------------------------------------------------
// The task
// ---------------------------------------------------------------------------

const xml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);

/**
 * The task. It belongs to this user, who is the only one it starts for. The Task Scheduler's own
 * "restart on failure" doesn't see a failure through conhost: the second trigger starts the service
 * again, 5 minutes at most after it was killed, and does nothing while it runs (IgnoreNew). A task has
 * a time limit, stops on battery and has a low priority unless it says otherwise.
 */
export function taskXml(t: { name: string; sid: string; node: string; root: string; payload: Payload }): string {
  const script = path.win32.join(t.root, "scripts", RUNNER);
  // The Task Scheduler would replace them before starting anything.
  const bad = [t.node, script].find((p) => /%[^%]+%|\$\(/.test(p));
  if (bad) throw new Error(`chemin refusé (le Planificateur de tâches y remplacerait %…% ou $(…)) : ${bad}`);
  const conhost = path.win32.join(process.env.SystemRoot || "C:\\Windows", "System32", "conhost.exe");
  return `<Task version="1.3" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>Hameau : garde le démon en marche (npm run service:status, npm run service:uninstall)</Description>
  </RegistrationInfo>
  <Triggers>
    <LogonTrigger><UserId>${xml(t.sid)}</UserId></LogonTrigger>
    <TimeTrigger><Repetition><Interval>PT5M</Interval></Repetition><StartBoundary>2026-01-01T00:00:00</StartBoundary></TimeTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author"><UserId>${xml(t.sid)}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>5</Priority>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${xml(conhost)}</Command>
      <Arguments>${xml(`--headless "${t.node}" "${script}" ${t.name} ${encode(t.payload)}`)}</Arguments>
      <WorkingDirectory>${xml(t.root)}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>`;
}

/** What the Task Scheduler and the process list say of the service. */
export interface TaskState {
  /** Tasks share one list between every account of the machine: the name holds this one's identifier. */
  name: string;
  sid: string;
  installed: boolean;
  arguments: string;
  /** The supervisors (one), and the daemons they started. */
  supervisors: number[];
  daemons: number[];
  /** What `stop` ended. */
  stopped: number[];
}

/**
 * `stop` ends the supervisor, then its daemon, whatever folder they were started from, and waits for
 * the task to be over: a task told to start while it still runs ignores it, and ending the task itself
 * ends conhost but not what it started.
 */
type Op = "stop" | "register" | "start" | "delete";

// COM and not the ScheduledTasks cmdlets: nothing here depends on the language of the system.
const SCRIPT = `
$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
try {
  $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  $name = $env:HAMEAU_SERVICE_NAME; if (-not $name) { $name = 'Hameau-' + $sid }
  $scheduler = New-Object -ComObject Schedule.Service; $scheduler.Connect()
  $root = $scheduler.GetFolder('\\')
  function Get-Task { foreach ($t in $root.GetTasks(1)) { if ($t.Name -eq $name) { return $t } } }
  # A program whose first argument is the script, and the next one the name: never a shell that only quotes them.
  $mine = '^("[^"]*"|\\S+)\\s+"?[A-Za-z\\\\][^"]*\\\\${RUNNER.replace(/\./g, "\\.")}"?\\s+' + [regex]::Escape($name) + '\\s'
  function Get-Running {
    $all = @(Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name, CommandLine, CreationDate)
    $up = @($all | Where-Object { $_.Name -ne 'conhost.exe' -and $_.CommandLine -match $mine })
    $down = @(foreach ($s in $up) { $all | Where-Object { $_.ParentProcessId -eq $s.ProcessId -and $_.CreationDate -ge $s.CreationDate -and $_.Name -ne 'conhost.exe' } })
    return @{ up = @($up | ForEach-Object { [int]$_.ProcessId }); down = @($down | ForEach-Object { [int]$_.ProcessId }) }
  }
  $stopped = @()
  foreach ($op in $env:HAMEAU_SERVICE_OPS.Split(',')) {
    if ($op -eq 'stop') {
      $until = (Get-Date).AddSeconds(15)
      while ($true) {
        $r = Get-Running; $ids = $r.up + $r.down
        foreach ($id in $ids) { $stopped += $id; Stop-Process -Id $id -Force -ErrorAction SilentlyContinue }
        $t = Get-Task
        if ($ids.Count -eq 0 -and (-not $t -or $t.State -ne 4)) { break }
        if ((Get-Date) -gt $until) { throw "le service ne s'arrete pas (processus $($ids -join ', '))" }
        Start-Sleep -Milliseconds 200
      }
    }
    if ($op -eq 'register') { [void]$root.RegisterTask($name, $env:HAMEAU_SERVICE_XML, 6, $null, $null, 3) }
    if ($op -eq 'start') { [void](Get-Task).Run($null) }
    if ($op -eq 'delete' -and (Get-Task)) { $root.DeleteTask($name, 0) }
  }
  $t = Get-Task; $r = Get-Running
  $arguments = ''; if ($t) { $arguments = [string]@($t.Definition.Actions)[0].Arguments }
  $out = @{ name = $name; sid = $sid; installed = [bool]$t; arguments = $arguments; supervisors = $r.up; daemons = $r.down; stopped = $stopped }
  $kind = 'OK '; $text = ConvertTo-Json $out -Compress
} catch {
  $e = $_.Exception; while ($e.InnerException) { $e = $e.InnerException }
  $kind = 'ERR '; $text = $e.Message
}
[Console]::Out.WriteLine($kind + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($text)))
`;

/** Runs the operations in order, then says what is there. HAMEAU_SERVICE_NAME: another task (the tests). */
export function control(ops: Op[], taskXml = ""): TaskState {
  const name = process.env.HAMEAU_SERVICE_NAME ?? "";
  if (!/^[\w.-]*$/.test(name)) throw new Error(`HAMEAU_SERVICE_NAME refusé : ${name}`);
  const r = runPowerShell(SCRIPT, { HAMEAU_SERVICE_NAME: name, HAMEAU_SERVICE_OPS: ops.join(","), HAMEAU_SERVICE_XML: taskXml }, 60_000);
  if (r.error) throw new Error(`Planificateur de tâches injoignable (${r.error.message})`);
  const m = /^(OK|ERR) (\S*)\s*$/m.exec(r.stdout);
  if (!m) throw new Error(`Planificateur de tâches injoignable (PowerShell, code ${r.status})`);
  const text = Buffer.from(m[2]!, "base64").toString("utf8");
  if (m[1] === "ERR") throw new Error(`Planificateur de tâches : ${text.trim()}`);
  return JSON.parse(text) as TaskState;
}

/**
 * Ended at once, a daemon leaves its address file (server/pipe.ts): nobody answers there any more, and
 * this takes it away, unless another daemon has written its own since.
 */
function forgetAddress(p: Payload, stopped: number[]): void {
  const file = socketOf(p);
  const address = readAddress(file);
  if (address && stopped.includes(address.pid)) fs.rmSync(file, { force: true });
}

/** Stops what is installed. Returns what was there. */
export function stopService(ops: Op[] = ["stop"]): TaskState & { payload: Payload | null } {
  const before = control([]);
  const payload = decode(before.arguments);
  const after = control(ops);
  if (payload) forgetAddress(payload, after.stopped);
  return { ...before, stopped: after.stopped, payload };
}

/** Writes the task (over the one that is there) and starts it. `root`: the folder Hameau runs from. */
export function startService(root: string, env: NodeJS.ProcessEnv): Payload {
  const payload = payloadOf(env);
  const { name, sid } = control([]);
  mkdirPrivate(payload.logs);
  // Stopped again: the old task may have started it meanwhile, and the new one would do nothing.
  control(["stop", "register", "start"], taskXml({ name, sid, node: nodePath(), root, payload }));
  return payload;
}

/** The task installed from this profile, or null. On macOS the same holds by where launchd's files are. */
export function installedTask(): string | null {
  const { installed, name, arguments: args } = control([]);
  const home = decode(args)?.home;
  return installed && (home === undefined || home.toLowerCase() === os.homedir().toLowerCase()) ? name : null;
}

/** The log folder, or the one that holds nothing else. Null when there is none. */
export function logsToRemove(logs = logFolder()): string | null {
  if (!fs.existsSync(logs)) return null;
  const parent = path.dirname(logs);
  return path.basename(parent) === "hameau" && fs.readdirSync(parent).length === 1 ? parent : logs;
}

/** Removes the task, what it runs and its logs. Returns false when there was no task. */
export function removeService(): boolean {
  // The task first: its second trigger must not start the service again behind us.
  const was = stopService(["delete", "stop"]);
  for (const logs of new Set([was.payload?.logs, logFolder()])) {
    const dir = logs && logsToRemove(logs);
    if (dir) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  }
  return was.installed;
}

// ---------------------------------------------------------------------------
// The service itself (scripts/windows-service-run.ts)
// ---------------------------------------------------------------------------

/** The log: hameau.log, and the one before it once it is full. Never throws, so a full disk stops nothing. */
export function openLog(dir: string, max = 5 * 1024 * 1024): (text: string | Buffer) => void {
  const file = path.join(dir, "hameau.log");
  return (text) => {
    try {
      fs.mkdirSync(dir, { recursive: true });
      if ((fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0) > max) fs.renameSync(file, path.join(dir, "hameau.1.log"));
      fs.appendFileSync(file, text);
    } catch {
      /* not written: the daemon matters more than its log */
    }
  };
}

/** The Bureau's files are needed only when it is served, as in scripts/hameau.sh. */
export const bureauMissing = (root: string, env: NodeJS.ProcessEnv) => httpEnabled(env) && !fs.existsSync(path.join(root, "dist", "index.html"));

/**
 * Runs the daemon, and runs it again whenever it ends, at most once every `everyMs` (launchd's
 * KeepAlive and ThrottleInterval). Ended itself, it takes the daemon with it: Node puts what it starts
 * in a job that ends with it.
 */
export function supervise(opts: { root: string; args: string[]; env: NodeJS.ProcessEnv; log: (text: string | Buffer) => void; everyMs?: number }): void {
  const { root, args, env, log, everyMs = 10_000 } = opts;
  const say = (text: string) => log(`${new Date().toISOString()} ${text}\n`);
  const run = () => {
    const started = Date.now();
    let over = false;
    const ended = (why: string) => {
      if (over) return;
      over = true;
      const wait = Math.max(0, started + everyMs - Date.now());
      say(`démon arrêté (${why}), relancé dans ${Math.ceil(wait / 1000)} s`);
      setTimeout(run, wait);
    };
    if (bureauMissing(root, env)) return ended(`dist/ absent : lance 'npm run build' dans ${root}`);
    try {
      const p = spawn(process.execPath, args, { cwd: root, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
      p.stdout.on("data", log);
      p.stderr.on("data", log);
      p.on("error", (e) => ended(e.message));
      p.on("exit", (code) => ended(`code ${code}`));
      if (p.pid) say(`démon lancé (processus ${p.pid})`);
    } catch (e) {
      ended((e as Error).message);
    }
  };
  run();
}
