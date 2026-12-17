// Talking to Francois for missions (docs/spec/missions.md, "Hameau and Francois: mission.offer").
// MI-5 (PLIC-25). Hameau and Francois share no code: this is Hameau's side of the written contract.
//
// - Address: under Windows the named pipe \\.\pipe\<app id>-<user name>; elsewhere the Unix socket
//   <app id>.sock in $XDG_RUNTIME_DIR when it exists and belongs to the user, else in ~/.francois.
// - Before a single byte is sent, on the connection that carries the request, Hameau checks who serves
//   it (invariant 15). Windows: Node can't ask, so Windows' own PowerShell opens the pipe at the
//   identification level (the server can't act as this user), reads the server's process id from the
//   handle, compares its token's user and its session with this one, then relays the one exchange on
//   that same handle (open question 4: the spec's proposal). Unix: the socket and its folder must belong
//   to this user, the folder closed to group and others, no link followed.
// - Any failure there: nothing is sent, `untrusted`. Francois not there: `unavailable`. Hameau never
//   starts Francois.
// - Framing: a hello line, one request line, one response line (64 KiB read at most); Francois's error
//   message is never shown or kept, only its code.

import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import type { MissionProvider } from "../shared/protocol.ts";
import { OFFER_STATES, type FrancoisProbe, type FrancoisRoute, type OfferAnswer, type OfferState } from "./mission-route.ts";

/** The app id of a release build of Francois. */
export const FRANCOIS_APP_ID = "com.francois.desktop";
export const FRANCOIS_LIMITS = { maxResponseBytes: 64 * 1024, connectMs: 2_000, answerMs: 5_000 } as const;

export type FrancoisAddress = { kind: "pipe"; name: string } | { kind: "socket"; path: string };

/**
 * Where Francois's CLI server is, by the spec's rule. HAMEAU_FRANCOIS_ADDRESS (a pipe name under
 * Windows, a socket path elsewhere) replaces it, for tests and development builds of Francois: the
 * owner check applies all the same.
 */
export function francoisAddress(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env, home = os.homedir(), user = safeUser()): FrancoisAddress {
  const given = env.HAMEAU_FRANCOIS_ADDRESS;
  if (given) return platform === "win32" ? { kind: "pipe", name: given } : { kind: "socket", path: given };
  if (platform === "win32") return { kind: "pipe", name: `\\\\.\\pipe\\${FRANCOIS_APP_ID}-${user}` };
  const xdg = env.XDG_RUNTIME_DIR;
  if (xdg && path.isAbsolute(xdg)) {
    const st = fs.lstatSync(xdg, { throwIfNoEntry: false });
    if (st?.isDirectory() && (typeof process.getuid !== "function" || st.uid === process.getuid())) return { kind: "socket", path: path.join(xdg, `${FRANCOIS_APP_ID}.sock`) };
  }
  return { kind: "socket", path: path.join(home, ".francois", `${FRANCOIS_APP_ID}.sock`) };
}

function safeUser(): string {
  try {
    return os.userInfo().username;
  } catch {
    return "";
  }
}

/** What one exchange gave: the response line, or why there is none. */
export type Exchange = { ok: true; line: string } | { ok: false; why: "absent" | "untrusted" | "busy" | "timeout" | "broken" };

/** The Unix check (spec, "Checking who serves the pipe"): socket and folder ours, folder closed to others. */
export function socketProblem(file: string, uid = typeof process.getuid === "function" ? process.getuid() : -1): "absent" | "untrusted" | null {
  const st = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!st) return "absent";
  const dir = fs.lstatSync(path.dirname(file), { throwIfNoEntry: false });
  if (!st.isSocket() || !dir?.isDirectory()) return "untrusted";
  if (st.uid !== uid || dir.uid !== uid) return "untrusted";
  if ((dir.mode & 0o022) !== 0) return "untrusted";
  return null;
}

/** One exchange on a Unix socket, after the check. */
function exchangeSocket(file: string, lines: string, timeoutMs: number): Promise<Exchange> {
  const problem = socketProblem(file);
  if (problem) return Promise.resolve({ ok: false, why: problem });
  return new Promise((resolve) => {
    const sock = net.connect({ path: file });
    let buf = Buffer.alloc(0);
    let done = false;
    const end = (r: Exchange) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sock.destroy();
      resolve(r);
    };
    const timer = setTimeout(() => end({ ok: false, why: "timeout" }), timeoutMs);
    sock.on("connect", () => sock.write(lines));
    sock.on("data", (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      const nl = buf.indexOf(10);
      if (nl >= 0) return end({ ok: true, line: buf.subarray(0, nl).toString("utf8") });
      if (buf.length > FRANCOIS_LIMITS.maxResponseBytes) end({ ok: false, why: "broken" });
    });
    sock.on("error", (e: NodeJS.ErrnoException) => end({ ok: false, why: e.code === "ENOENT" || e.code === "ECONNREFUSED" ? "absent" : "broken" }));
    sock.on("close", () => end({ ok: false, why: "broken" }));
  });
}

/**
 * The Windows helper: opens the pipe at the identification level, checks its server's user and session,
 * then sends the lines and reads one line back on that same handle. Its only output is one line:
 * OK <base64 of the response line>, or ABSENT, BUSY, UNTRUSTED <why>, TIMEOUT, BROKEN.
 */
export const PIPE_HELPER = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Text;
using System.Runtime.InteropServices;
using System.Security.Principal;
using Microsoft.Win32.SafeHandles;
public static class HameauFrancoisPipe {
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern SafeFileHandle CreateFileW(string name, uint access, uint share, IntPtr sa, uint disposition, uint flags, IntPtr template);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool GetNamedPipeServerProcessId(SafeFileHandle pipe, out uint pid);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool CloseHandle(IntPtr h);
  [DllImport("advapi32.dll", SetLastError = true)]
  static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool ProcessIdToSessionId(uint pid, out uint session);
  [DllImport("kernel32.dll")]
  static extern uint GetCurrentProcessId();

  public static string Run(string name, string request, int timeoutMs) {
    const uint GENERIC_READ_WRITE = 0x80000000 | 0x40000000;
    const uint OPEN_EXISTING = 3;
    const uint SECURITY_SQOS_PRESENT = 0x00100000;
    const uint SECURITY_IDENTIFICATION = 0x00010000;
    SafeFileHandle h = CreateFileW(name, GENERIC_READ_WRITE, 0, IntPtr.Zero, OPEN_EXISTING, SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION, IntPtr.Zero);
    if (h.IsInvalid) {
      int e = Marshal.GetLastWin32Error();
      return e == 231 ? "BUSY" : "ABSENT";
    }
    try {
      uint pid;
      if (!GetNamedPipeServerProcessId(h, out pid)) return "UNTRUSTED pid";
      IntPtr proc = OpenProcess(0x1000, false, pid); // PROCESS_QUERY_LIMITED_INFORMATION
      if (proc == IntPtr.Zero) return "UNTRUSTED process";
      IntPtr token;
      bool opened = OpenProcessToken(proc, 0x0008 | 0x0002, out token); // TOKEN_QUERY | TOKEN_DUPLICATE
      CloseHandle(proc);
      if (!opened) return "UNTRUSTED token";
      SecurityIdentifier server;
      try {
        using (WindowsIdentity id = new WindowsIdentity(token)) { server = id.User; }
      } finally {
        CloseHandle(token);
      }
      SecurityIdentifier me = WindowsIdentity.GetCurrent().User;
      if (server == null || me == null || !server.Equals(me)) return "UNTRUSTED user";
      uint theirs, mine;
      if (!ProcessIdToSessionId(pid, out theirs) || !ProcessIdToSessionId(GetCurrentProcessId(), out mine) || theirs != mine) return "UNTRUSTED session";

      FileStream fs = new FileStream(h, FileAccess.ReadWrite, 1, false);
      byte[] bytes = Encoding.UTF8.GetBytes(request);
      fs.Write(bytes, 0, bytes.Length);
      fs.Flush();
      MemoryStream buf = new MemoryStream();
      bool line = false;
      System.Threading.Tasks.Task read = System.Threading.Tasks.Task.Run(() => {
        byte[] chunk = new byte[4096];
        while (true) {
          int n = fs.Read(chunk, 0, chunk.Length);
          if (n <= 0) break;
          buf.Write(chunk, 0, n);
          if (Array.IndexOf(chunk, (byte)10, 0, n) >= 0) { line = true; break; }
          if (buf.Length > 65536) break;
        }
      });
      if (!read.Wait(timeoutMs)) return "TIMEOUT";
      if (!line || buf.Length > 65536 + 4096) return "BROKEN";
      byte[] all = buf.ToArray();
      int nl = Array.IndexOf(all, (byte)10);
      if (nl > 65536) return "BROKEN";
      byte[] first = new byte[nl];
      Array.Copy(all, first, nl);
      return "OK " + Convert.ToBase64String(first);
    } finally {
      h.Dispose();
    }
  }
}
'@
$request = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:HAMEAU_FRANCOIS_REQUEST))
[Console]::Out.WriteLine([HameauFrancoisPipe]::Run($env:HAMEAU_FRANCOIS_PIPE, $request, [int]$env:HAMEAU_FRANCOIS_TIMEOUT))
`;

/** Windows PowerShell from the system folder, never the PATH; inputs through the environment only. */
function exchangePipe(name: string, lines: string, timeoutMs: number): Promise<Exchange> {
  if (!/^\\\\\.\\pipe\\[^\\/\r\n\0]{1,200}$/.test(name)) return Promise.resolve({ ok: false, why: "untrusted" });
  const exe = path.win32.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const env: NodeJS.ProcessEnv = { ...process.env, HAMEAU_FRANCOIS_PIPE: name, HAMEAU_FRANCOIS_REQUEST: Buffer.from(lines, "utf8").toString("base64"), HAMEAU_FRANCOIS_TIMEOUT: String(timeoutMs) };
  for (const k of Object.keys(env)) if (k.toLowerCase() === "psmodulepath") delete env[k];
  return new Promise((resolve) => {
    let out = "";
    let settled = false;
    const done = (r: Exchange) => {
      if (settled) return;
      settled = true;
      resolve(r);
    };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(exe, ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(PIPE_HELPER, "utf16le").toString("base64")], { env, windowsHide: true, timeout: timeoutMs + 20_000 });
    } catch {
      // Can't check who serves the pipe: never sent.
      return done({ ok: false, why: "untrusted" });
    }
    child.stdout!.setEncoding("latin1");
    child.stdout!.on("data", (c: string) => {
      if (out.length < 200_000) out += c;
    });
    child.on("error", () => done({ ok: false, why: "untrusted" }));
    child.on("close", () => done(parseHelper(out)));
  });
}

/** The helper's one line. Anything unexpected: untrusted (fail closed). */
export function parseHelper(out: string): Exchange {
  const line = out.split(/\r?\n/).find((l) => l.trim()) ?? "";
  const ok = /^OK ([A-Za-z0-9+/=]*)$/.exec(line.trim());
  if (ok) return { ok: true, line: Buffer.from(ok[1]!, "base64").toString("utf8") };
  if (line.trim() === "ABSENT") return { ok: false, why: "absent" };
  if (line.trim() === "BUSY") return { ok: false, why: "busy" };
  if (line.trim() === "TIMEOUT") return { ok: false, why: "timeout" };
  if (line.trim() === "BROKEN") return { ok: false, why: "broken" };
  return { ok: false, why: "untrusted" };
}

export type Transport = (lines: string, timeoutMs: number) => Promise<Exchange>;

export function transportFor(addr: FrancoisAddress): Transport {
  return addr.kind === "pipe" ? (lines, t) => exchangePipe(addr.name, lines, t) : (lines, t) => exchangeSocket(addr.path, lines, t);
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const CODE_RE = /^[A-Z][A-Z_]{1,40}$/;

/** Francois's CLI protocol over a checked transport. */
export class FrancoisClient implements FrancoisRoute {
  private readonly transport: Transport;
  private readonly now: () => number;
  private last: { at: number; probe: FrancoisProbe } | null = null;

  constructor(transport: Transport, now: () => number = Date.now) {
    this.transport = transport;
    this.now = now;
  }

  /** One call: hello, request, one answer. `result` or an error code; Francois's message is dropped. */
  private async call(method: string, params: Record<string, unknown> | undefined, timeoutMs: number, retried = false): Promise<{ ok: true; result: Record<string, unknown> } | { ok: false; error: string }> {
    const lines = JSON.stringify({ protocol: 1 }) + "\n" + JSON.stringify({ id: 1, method, ...(params ? { params } : {}) }) + "\n";
    const x = await this.transport(lines, timeoutMs);
    if (!x.ok) {
      if (x.why === "busy" && !retried) {
        await new Promise((r) => setTimeout(r, 1_000).unref());
        return this.call(method, params, timeoutMs, true);
      }
      return { ok: false, error: x.why === "untrusted" ? "UNTRUSTED" : x.why === "absent" ? "ABSENT" : "UNAVAILABLE" };
    }
    let msg: unknown;
    try {
      msg = JSON.parse(x.line);
    } catch {
      return { ok: false, error: "UNAVAILABLE" };
    }
    // `id: -1`: Francois refused the connection before reading the request (CLI_BUSY, protocol mismatch).
    if (!isRecord(msg) || !(msg.id === 1 || (msg.id === -1 && isRecord(msg.error)))) return { ok: false, error: "UNAVAILABLE" };
    if (isRecord(msg.error)) {
      const code = typeof msg.error.code === "string" && CODE_RE.test(msg.error.code) ? msg.error.code : "UNAVAILABLE";
      if (code === "CLI_BUSY" && !retried) {
        await new Promise((r) => setTimeout(r, 1_000).unref());
        return this.call(method, params, timeoutMs, true);
      }
      return { ok: false, error: code };
    }
    return isRecord(msg.result) ? { ok: true, result: msg.result } : { ok: false, error: "UNAVAILABLE" };
  }

  async probe(): Promise<FrancoisProbe> {
    const r = await this.call("version", undefined, FRANCOIS_LIMITS.answerMs);
    const probe: FrancoisProbe = r.ok ? (r.result.missions === 1 ? "ok" : "unavailable") : r.error === "UNTRUSTED" ? "untrusted" : "unavailable";
    this.last = { at: this.now(), probe };
    return probe;
  }

  /** The last probe, if recent: whether to announce `francois: true` (open question 9). Never asks. */
  answers(maxAgeMs = 5 * 60_000): boolean {
    return !!this.last && this.last.probe === "ok" && this.now() - this.last.at < maxAgeMs;
  }

  private answer(r: Awaited<ReturnType<FrancoisClient["call"]>>, offerId: string): OfferAnswer {
    if (!r.ok) return { ok: false, error: r.error };
    const state = r.result.state;
    if (r.result.offerId !== offerId || typeof state !== "string" || !(OFFER_STATES as readonly string[]).includes(state)) return { ok: false, error: "UNAVAILABLE" };
    const code = typeof r.result.code === "string" && /^[a-z][a-z_]{1,31}$/.test(r.result.code) ? r.result.code : undefined;
    return { ok: true, state: state as OfferState, ...(r.result.timedOut === true ? { timedOut: true } : {}), ...(code ? { code } : {}) };
  }

  async offer(p: { offerId: string; ticket: string; provider: MissionProvider; cwd: string; ttlMs: number }): Promise<OfferAnswer> {
    // Exactly the five params: no mode, model, account, profile, prompt, branch or base.
    const params = { offerId: p.offerId, ticket: p.ticket, provider: p.provider, cwd: p.cwd, ttlMs: p.ttlMs };
    return this.answer(await this.call("mission.offer", params, FRANCOIS_LIMITS.answerMs), p.offerId);
  }

  async wait(offerId: string, timeoutMs: number): Promise<OfferAnswer> {
    const t = Math.min(540_000, Math.max(1_000, Math.round(timeoutMs)));
    return this.answer(await this.call("mission.wait", { offerId, timeoutMs: t }, t + FRANCOIS_LIMITS.answerMs), offerId);
  }

  async cancel(offerId: string): Promise<OfferAnswer> {
    return this.answer(await this.call("mission.cancel", { offerId }, FRANCOIS_LIMITS.answerMs), offerId);
  }
}
