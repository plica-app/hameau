// Shared pieces of the conformance suite: a daemon to talk to, requests over its Unix socket
// (under Windows, its pipe), and validators built from the published JSON Schemas (docs/spec/schema/),
// never from the TypeScript types: a client or a server in another language checks itself against
// exactly these files.
//
// By default the suite starts this repository's daemon (server/index.ts) with a temporary home. To
// check another implementation of the daemon, start it yourself and give its socket:
//   HAMEAU_CONFORMANCE_SOCKET=/path/to/hameau.sock npm run conformance
// Under Windows it is the address file the daemon writes, never the pipe's own name: the suite needs
// the key in that file (docs/spec/local-api.md, "The address file"). In PowerShell:
//   $env:HAMEAU_CONFORMANCE_SOCKET = "$HOME\.config\hameau\hameau.sock"; npm run conformance

import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import AjvModule from "ajv";
import { daemonTransport, isPipePath, readAddress } from "../hooks/pipe-client.mjs";

export const ROOT = path.resolve(import.meta.dirname, "..");
const SCHEMAS = path.join(ROOT, "docs", "spec", "schema");

type Validate = ((data: unknown) => boolean) & { errors?: unknown };
const Ajv = (AjvModule as unknown as { default?: typeof AjvModule }).default ?? AjvModule;
const ajv = new (Ajv as unknown as new (o: object) => { compile: (s: object) => Validate })({ strict: false, allErrors: true });
const cache = new Map<string, Validate>();

/** Throws, with the schema's own words, when `data` is not a valid `type`. */
export function assertSchema(type: string, data: unknown): void {
  let v = cache.get(type);
  if (!v) {
    v = ajv.compile(JSON.parse(fs.readFileSync(path.join(SCHEMAS, `${type}.schema.json`), "utf8")));
    cache.set(type, v);
  }
  if (!v(data)) throw new Error(`${type} non conforme : ${JSON.stringify(v.errors, null, 2)}\n${JSON.stringify(data).slice(0, 2000)}`);
}

export interface Daemon {
  socket: string;
  /** A temporary folder for the suite's own files: the home of the daemon it started, not of one it was given. */
  home: string;
  /** `home`, as a folder to publish. */
  scope: (folder: string) => string;
  stop: () => void | Promise<void>;
  log: () => string;
}

async function freePort(): Promise<number> {
  const s = net.createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const p = (s.address() as net.AddressInfo).port;
  await new Promise((r) => s.close(r));
  return p;
}

/** Why the suite can't use this address, or null: a wrong one would only time out, test after test. */
export function addressProblem(given: string, windows = process.platform === "win32"): string | null {
  if (!windows) return null;
  if (isPipePath(given)) return `${given} est le nom d'un pipe : donne le fichier d'adresse que le démon écrit (hameau.sock), il contient la clé`;
  return readAddress(given) ? null : `${given} n'est pas un fichier d'adresse (absent, ou version inconnue) : le démon tourne-t-il ?`;
}

/** The daemon under test: the one given by HAMEAU_CONFORMANCE_SOCKET, or this repository's. */
/** `opts.home`: start in that home again (a restart), and leave it in place when stopped. */
export async function startDaemon(extra: Record<string, string> = {}, opts: { home?: string } = {}): Promise<Daemon> {
  const given = process.env.HAMEAU_CONFORMANCE_SOCKET;
  const home = opts.home ?? fs.mkdtempSync(path.join(os.tmpdir(), "hameau-conf-"));
  const clean = () => (opts.home ? undefined : fs.rmSync(home, { recursive: true, force: true, maxRetries: 10 }));
  if (given) {
    const problem = addressProblem(given);
    if (problem) {
      clean();
      throw new Error(`HAMEAU_CONFORMANCE_SOCKET : ${problem}`);
    }
    return { socket: given, home, scope: (f) => path.join(home, f), stop: clean, log: () => "" };
  }
  const data = path.join(home, ".config", "hameau");
  const env = {
    PATH: process.env.PATH!,
    HOME: home,
    USERPROFILE: home, // what Node reads under Windows instead of HOME
    HAMEAU_HOME: data,
    HAMEAU_PORT: String(await freePort()),
    HAMEAU_POLL_MS: "300",
    HERDR_SOCKET: path.join(home, "no-herdr.sock"),
    CLAUDE_SETTINGS: path.join(home, ".claude", "settings.json"),
    CLAUDE_PROJECTS_DIR: path.join(home, ".claude", "projects"),
    // Never the real Francois of this machine: an address nobody serves, unless a test gives its own.
    HAMEAU_FRANCOIS_ADDRESS: process.platform === "win32" ? `\\\\.\\pipe\\hameau-conformance-absent-${path.basename(home)}` : path.join(home, "no-francois.sock"),
    ...extra,
  };
  const proc: ChildProcess = spawn(process.execPath, [path.join(ROOT, "server", "index.ts")], { env, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  proc.stdout!.on("data", (c) => (out += c));
  proc.stderr!.on("data", (c) => (out += c));
  let exit: number | null = null;
  proc.on("exit", (c) => (exit = c));
  const socket = path.join(data, "hameau.sock");
  const t0 = Date.now();
  while (!fs.existsSync(socket) || !out.includes("socket local :")) {
    if (exit !== null || Date.now() - t0 > 30_000) throw new Error(`le démon n'a pas démarré :\n${out}`);
    await new Promise((r) => setTimeout(r, 50));
  }
  return {
    socket,
    home,
    scope: (f) => `~/${f}`,
    log: () => out,
    stop: async () => {
      // Windows doesn't remove the files of a process still running.
      if (proc.kill()) await new Promise((r) => proc.once("exit", r));
      clean();
    },
  };
}

export interface Answer {
  status: number;
  headers: http.IncomingHttpHeaders;
  text: string;
  json: () => unknown;
}

/** One request over the daemon's Unix socket, or its pipe under Windows (no token: the socket's permission, or the mutual proof, is enough). */
export function request(d: Daemon, method: string, pathname: string, body?: unknown, headers: Record<string, string> = {}): Promise<Answer> {
  const payload = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = http.request(
      // 5 s for the pipe's mutual proof (the hook's 500 ms is too short for a daemon just restarted while the rest of
      // the suite runs alongside: seen as "le démon ne répond pas" before any change of this branch).
      { ...daemonTransport(d.socket, { timeoutMs: 5_000 }), method, path: pathname, headers: { ...(payload !== undefined && typeof body !== "string" ? { "content-type": "application/json" } : {}), ...headers } },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (text += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text, json: () => JSON.parse(text) }));
      },
    );
    req.on("error", reject);
    // Bytes: with a string, Node would write the headers in UTF-8 too, and they are latin1 on the wire.
    req.end(payload === undefined ? undefined : Buffer.from(payload));
  });
}

/**
 * A request as the Bureau makes it: over TCP with a session, opened with a one-time code the socket hands out
 * (what `hameau open` does). Some actions take nothing else (server/action-proofs.ts).
 */
export async function bureau(d: Daemon): Promise<(method: string, pathname: string, body?: unknown) => Promise<Answer>> {
  const opened = await request(d, "POST", "/api/open");
  if (opened.status !== 200) throw new Error(`POST /api/open : ${opened.status} ${opened.text}`);
  const { code, url } = opened.json() as { code: string; url: string };
  const base = new URL(url).origin;
  const res = await fetch(`${base}/api/session`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
  const { session } = (await res.json()) as { session: string };
  return async (method, pathname, body) => {
    const r = await fetch(base + pathname, { method, headers: { "x-hameau-session": session, ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    return { status: r.status, headers: Object.fromEntries(r.headers) as http.IncomingHttpHeaders, text, json: () => JSON.parse(text) };
  };
}

/** The first event of the state stream (GET /api/events), then the stream is closed. */
export function firstEvent(d: Daemon): Promise<{ event: string; data: unknown; contentType: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ ...daemonTransport(d.socket), method: "GET", path: "/api/events" }, (res) => {
      let buf = "";
      res.setEncoding("utf8");
      res.on("data", (c) => {
        buf += c;
        const end = buf.indexOf("\n\n");
        if (end < 0) return;
        const block = buf.slice(0, end);
        const event = /^event: (.*)$/m.exec(block)?.[1] ?? "message";
        const data = JSON.parse(block.split("\n").filter((l) => l.startsWith("data: ")).map((l) => l.slice(6)).join("\n"));
        req.destroy();
        resolve({ event, data, contentType: String(res.headers["content-type"]) });
      });
    });
    req.on("error", (e) => (e.message.includes("aborted") || e.message.includes("socket hang up") ? undefined : reject(e)));
    req.end();
  });
}

/** Waits until `check` returns something truthy, or fails after `ms`. */
export async function until<T>(what: string, check: () => Promise<T | null | undefined | false> | T | null | undefined | false, ms = 15_000): Promise<T> {
  const t0 = Date.now();
  for (;;) {
    const v = await check();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`délai dépassé : ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** A Claude Code hook payload from conformance/fixtures/hooks, with the session and folder filled in. */
export function hookFixture(name: string, vars: { session: string; cwd: string }): Record<string, unknown> {
  const raw = fs.readFileSync(path.join(import.meta.dirname, "fixtures", "hooks", `${name}.json`), "utf8");
  return JSON.parse(raw.replaceAll("{{session}}", vars.session).replaceAll("{{cwd}}", JSON.stringify(vars.cwd).slice(1, -1)));
}
