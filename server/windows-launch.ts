// Missions without Francois, Windows: opening the session in a new, visible console (MI-7, PLIC-27).
// docs/spec/missions-launch-matrix.md, section 6, and the proof conformance/traps/visible-launch.ts.
//
// The Hameau service runs under `conhost --headless`; Node can't ask for a new console nor for a shown
// window. A small helper does (server/native/hameau-launch.cs): CreateProcessW with CREATE_NEW_CONSOLE and
// SW_SHOWNORMAL, the program by absolute path, the argv as a vector, an explicit environment.
//
// No binary in the repository: the helper is compiled on the machine, from that one source file, by the C#
// compiler that ships with Windows (.NET Framework 4, %SystemRoot%\Microsoft.NET\Framework64\v4.0.30319),
// into Hameau's private folder, under a name that holds the source's hash. Nothing else is ever compiled,
// and the compiler is called by absolute path, without a shell.

import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { mkdirPrivate } from "./private.ts";

export const LAUNCHER_SOURCE = path.join(import.meta.dirname, "native", "hameau-launch.cs");

/** The C# compiler of .NET Framework 4, part of Windows 10 and 11. */
export function cscPath(systemRoot = process.env.SystemRoot || "C:\\Windows"): string {
  return path.win32.join(systemRoot, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
}

/** Where the compiled helper lives: `<dir>\hameau-launch-<12 hex of the source's SHA-256>.exe`. */
export function launcherPath(dir: string, source = LAUNCHER_SOURCE): string {
  const hash = crypto.createHash("sha256").update(fs.readFileSync(source)).digest("hex").slice(0, 12);
  return path.join(dir, `hameau-launch-${hash}.exe`);
}

/**
 * The helper, compiled once into `dir` (private). Returns its path, or null when it can't be built (no
 * compiler: then missions without Francois are `unsupported`). About a second, once; never blocks the daemon.
 */
export async function ensureLauncher(dir: string, opts: { source?: string; csc?: string } = {}): Promise<string | null> {
  const source = opts.source ?? LAUNCHER_SOURCE;
  let target: string;
  try {
    target = launcherPath(dir, source);
  } catch {
    return null;
  }
  if (isRegularFile(target)) return target;
  const csc = opts.csc ?? cscPath();
  if (!isRegularFile(csc)) return null;
  try {
    mkdirPrivate(dir);
    const tmp = `${target}.${process.pid}.tmp.exe`;
    await new Promise<void>((resolve, reject) =>
      execFile(csc, ["-nologo", "-noconfig", "-target:winexe", "-optimize+", "-r:System.dll", "-r:System.Core.dll", `-out:${tmp}`, source], { windowsHide: true, timeout: 60_000, shell: false }, (e) => (e ? reject(e) : resolve())),
    );
    fs.renameSync(tmp, target);
    return isRegularFile(target) ? target : null;
  } catch {
    return null;
  }
}

/** What the helper starts. Every field is local; nothing here comes from a request but the ticket key, inside `args`. */
export interface ConsoleSpec {
  /** Absolute path of a regular `.exe`. */
  exe: string;
  args: string[];
  cwd: string;
  /** The whole environment of the session (nothing is inherited). */
  env: Record<string, string>;
}

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");

/** The helper's argument vector: base64 only, nothing a console host or a parser could alter. */
export function helperArgs(spec: ConsoleSpec): string[] {
  const env = Object.entries(spec.env).map(([k, v]) => b64(`${k}=${v}`));
  return ["v1", b64(spec.exe), b64(spec.cwd), String(env.length), ...env, ...spec.args.map(b64)];
}

/** Why an argv can't be launched by the helper; null when it can. Checked again by the helper itself. */
export function consoleSpecProblem(spec: ConsoleSpec): string | null {
  if (!path.win32.isAbsolute(spec.exe) || spec.exe.startsWith("\\\\") || path.win32.normalize(spec.exe) !== spec.exe) return "program";
  if (!/\.exe$/i.test(spec.exe) || spec.exe.includes('"')) return "program";
  if (!path.win32.isAbsolute(spec.cwd)) return "cwd";
  for (const a of [spec.exe, spec.cwd, ...spec.args, ...Object.keys(spec.env), ...Object.values(spec.env)]) if (a.includes("\0")) return "nul";
  for (const k of Object.keys(spec.env)) if (!k || k.includes("=")) return "environment";
  return null;
}

export interface ConsoleSession {
  /** The session's process id once it started, or why not. */
  started: Promise<{ ok: true; pid: number } | { ok: false; reason: string }>;
  /** Its exit code; null when Hameau can't know (the helper was cut off). */
  ended: Promise<number | null>;
}

/**
 * Starts `spec` in a new visible console through `helper`. The helper is detached (outside Node's job), so
 * that a restart of Hameau should not end a session (not proved). Its only output is read: `started`,
 * `exit`, `error`.
 */
export function openConsole(helper: string, spec: ConsoleSpec): ConsoleSession {
  const problem = consoleSpecProblem(spec);
  if (problem) return { started: Promise.resolve({ ok: false, reason: problem }), ended: Promise.resolve(null) };
  const child = spawn(helper, helperArgs(spec), { detached: true, stdio: ["ignore", "pipe", "ignore"], windowsHide: true, shell: false });
  let out = "";
  let resolveStarted!: (v: { ok: true; pid: number } | { ok: false; reason: string }) => void;
  let resolveEnded!: (v: number | null) => void;
  const started = new Promise<{ ok: true; pid: number } | { ok: false; reason: string }>((r) => (resolveStarted = r));
  const ended = new Promise<number | null>((r) => (resolveEnded = r));
  const lines = () => out.split(/\r?\n/);
  child.stdout!.setEncoding("utf8");
  child.stdout!.on("data", (d: string) => {
    if (out.length < 4096) out += d;
    for (const l of lines()) {
      const s = /^started (\d{1,10})$/.exec(l);
      if (s) resolveStarted({ ok: true, pid: Number(s[1]) });
      const e = /^error (\w{1,20}) (-?\d{1,12})$/.exec(l);
      if (e) resolveStarted({ ok: false, reason: `${e[1]}:${e[2]}` });
      const x = /^exit (\d{1,12})$/.exec(l);
      if (x) resolveEnded(Number(x[1]));
    }
  });
  child.on("error", () => resolveStarted({ ok: false, reason: "spawn" }));
  child.on("close", () => {
    resolveStarted({ ok: false, reason: "helper" });
    resolveEnded(null);
  });
  child.unref();
  return { started, ended };
}

function isRegularFile(p: string): boolean {
  try {
    const st = fs.lstatSync(p);
    return st.isFile();
  } catch {
    return false;
  }
}
