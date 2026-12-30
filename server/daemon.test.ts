import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { connectDaemon, daemonTransport, readAddress } from "../hooks/pipe-client.mjs";
import { ensurePrivateDir } from "./files.ts";
import { COMMAND, HOOK, INTERPRETER, WINDOWS, assertPrivate, leaveStaleSocket, openToOthers, posixOnly } from "./testkit.ts";

// The real daemon (server/index.ts), started on a free port with a temporary home: nothing here
// reads or writes the real ~/.config/hameau, and no village is ever called.
const ROOT = path.resolve(import.meta.dirname, "..");
// The hook and the command are this system's. What only Windows does: windows.test.ts.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-daemon-"));
const home = tmp;
const cfg = path.join(home, ".config", "hameau");
const TOKEN_FILE = path.join(cfg, "token");
const SOCK = path.join(cfg, "hameau.sock");
/** The copies installed there: what each is made from, in hooks/. */
const COPIES: [string, string][] = WINDOWS
  ? [["hooks/hameau-hook.mjs", "hameau-hook.mjs"], ["hooks/pipe-client.mjs", "pipe-client.mjs"], ["bin/hameau.mjs", "hameau.mjs"], ["bin/hameau", "hameau-gitbash"], ["bin/hameau.cmd", "hameau.cmd"]]
  : [["hooks/hameau-hook.sh", "hameau-hook.sh"], ["bin/hameau", "hameau"]];
const OLD_HOOK = `#!/bin/sh\n# an older hook script, without the socket\ncurl -s -H 'x-hameau: 1' http://127.0.0.1:7420/api/hook\n`;
let port = 0;
let base = "";
const spawned: ChildProcess[] = [];

const envFor = (h: string, p: number, extra: Record<string, string> = {}) => ({
  PATH: process.env.PATH!,
  HOME: h,
  USERPROFILE: h, // what Node reads under Windows instead of HOME
  HAMEAU_PORT: String(p),
  HAMEAU_POLL_MS: "300",
  HERDR_SOCKET: path.join(h, "no-herdr.sock"),
  CLAUDE_SETTINGS: path.join(h, ".claude", "settings.json"),
  CLAUDE_PROJECTS_DIR: path.join(h, ".claude", "projects"),
  // Never the real village, even by mistake.
  ...extra,
});
const env = () => envFor(home, port);

async function freePort(): Promise<number> {
  const s = net.createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const p = (s.address() as net.AddressInfo).port;
  await new Promise((r) => s.close(r));
  return p;
}

/** Starts a daemon; resolves once it listens, or with its exit code if it refuses to start. */
async function startDaemon(e: Record<string, string>): Promise<{ proc: ChildProcess; out: () => string; exit: number | null }> {
  const proc = spawn(process.execPath, [path.join(ROOT, "server", "index.ts")], { env: e, stdio: ["ignore", "pipe", "pipe"] });
  spawned.push(proc);
  let out = "";
  proc.stdout!.on("data", (c) => (out += c));
  proc.stderr!.on("data", (c) => (out += c));
  let exit: number | null = null;
  proc.on("exit", (code) => (exit = code));
  const t0 = Date.now();
  while (!out.includes("socket local :") && exit === null) {
    if (Date.now() - t0 > 30_000) throw new Error(`daemon did not start:\n${out}`);
    await new Promise((r) => setTimeout(r, 50));
  }
  return { proc, out: () => out, exit };
}

let main: Awaited<ReturnType<typeof startDaemon>>;

before(async () => {
  port = await freePort();
  base = `http://127.0.0.1:${port}`;
  // Copies installed by an older version: the daemon must bring them up to date at start.
  fs.mkdirSync(path.join(cfg, "hooks"), { recursive: true });
  fs.mkdirSync(path.join(cfg, "bin"), { recursive: true });
  fs.writeFileSync(path.join(cfg, COPIES[0]![0]), OLD_HOOK, { mode: 0o755 });
  // A copy that already mentions the socket but isn't this version's: rewritten anyway.
  fs.writeFileSync(path.join(cfg, COPIES.at(-1)![0]), "#!/bin/sh\n# --unix-socket\necho edited\n", { mode: 0o755 });
  // Files with personal data left readable by older versions or the umask: 0600 at start.
  for (const f of ["cloud.json", "roster.json", "config.json"]) {
    fs.writeFileSync(path.join(cfg, f), f === "cloud.json" ? '{"v":2,"links":[]}' : "{}");
    openToOthers(path.join(cfg, f));
  }
  openToOthers(cfg); // as older versions left it: tightened at start
  main = await startDaemon(env());
  assert.equal(main.exit, null, main.out());
  assert.ok(!main.out().includes(fs.readFileSync(TOKEN_FILE, "utf8").trim()), "the token is never logged");
});

after(async () => {
  // Windows doesn't remove the files of a process still running.
  for (const p of spawned) if (p.kill()) await new Promise((r) => p.once("exit", r));
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10 });
});

const token = () => fs.readFileSync(TOKEN_FILE, "utf8").trim();

/** A raw request, over TCP or the local transport (`target.path`), so Host and Origin can be anything (fetch would fix them). */
async function raw(method: string, pathname: string, headers: Record<string, string> = {}, body?: string, target: { port?: number; path?: string } = {}): Promise<{ status: number; headers: Record<string, string>; body: string }> {
  // Windows: a connection to the pipe, once each side has proved itself.
  const proved = target.path && WINDOWS ? await new Promise<net.Socket>((resolve, reject) => connectDaemon(target.path!, {}, (e, s) => (e ? reject(e) : resolve(s!)))) : null;
  return new Promise((resolve, reject) => {
    const sock = proved ?? (target.path ? net.connect(target.path) : net.connect(target.port ?? port, "127.0.0.1"));
    const lines = [`${method} ${pathname} HTTP/1.1`, ...Object.entries({ host: `127.0.0.1:${port}`, connection: "close", ...headers }).map(([k, v]) => `${k}: ${v}`)];
    if (body !== undefined) lines.push(`content-length: ${Buffer.byteLength(body)}`);
    sock.on("error", (e) => (data ? sock.destroy() : reject(e))); // a reset after the answer: keep the answer
    sock.write(lines.join("\r\n") + "\r\n\r\n" + (body ?? ""));
    let data = "";
    sock.on("data", (c) => {
      data += c;
      // Server-Sent Events never end: the head is enough.
      if (data.includes("text/event-stream") && data.includes("\r\n\r\n")) sock.destroy();
    });
    proved?.resume();
    sock.on("close", () => {
      const [head = "", ...rest] = data.split("\r\n\r\n");
      const [status = "", ...hs] = head.split("\r\n");
      resolve({
        status: Number(status.split(" ")[1]),
        headers: Object.fromEntries(hs.map((h) => [h.slice(0, h.indexOf(":")).toLowerCase(), h.slice(h.indexOf(":") + 1).trim()])),
        body: rest.join("\r\n\r\n"),
      });
    });
  });
}
const codeOf = (r: { body: string }) => {
  try {
    return (JSON.parse(/\{[\s\S]*\}/.exec(r.body)![0]) as { code?: string }).code;
  } catch {
    return undefined;
  }
};

/** A request over the daemon's Unix socket, as our own tools make it. */
function viaSocket(method: string, pathname: string, body?: unknown, socketPath = SOCK): Promise<{ status: number; json: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ ...daemonTransport(socketPath), method, path: pathname, headers: { host: "localhost", ...(body ? { "content-type": "application/json" } : {}) } }, (res) => {
      let text = "";
      res.on("data", (c) => (text += c));
      res.on("end", () => resolve({ status: res.statusCode!, json: (() => { try { return JSON.parse(text); } catch { return {}; } })() }));
    });
    req.on("error", reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

async function session(): Promise<string> {
  const { json } = await viaSocket("POST", "/api/open");
  const res = await fetch(`${base}/api/session`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: json.code }) });
  return ((await res.json()) as { session: string }).session;
}
const state = async () => (await viaSocket("GET", "/api/state")).json as { hooks: { lastEventAt: number | null; outdated?: boolean } };

test("first start: token 0600, socket 0600, their folder tightened to 0700; the token never in /api/state", async () => {
  assertPrivate(TOKEN_FILE);
  assertPrivate(cfg);
  assert.ok(WINDOWS ? readAddress(SOCK) : fs.lstatSync(SOCK).isSocket());
  assertPrivate(SOCK);
  const s = await (await fetch(`${base}/api/state`, { headers: { "x-hameau-token": token() } })).text();
  assert.ok(!s.includes(token()));
});

test("over the socket: no token needed, same routes; an Origin (a relayed browser request) is refused", async () => {
  assert.equal((await viaSocket("GET", "/api/state")).status, 200);
  assert.equal((await viaSocket("POST", "/api/action", { action: "mark_seen", agent: "x" })).status, 200);
  const relayed = await raw("GET", "/api/state", { origin: "https://evil.example" }, undefined, { path: SOCK });
  assert.equal(relayed.status, 403);
});

test("TCP: token missing, wrong, right", async () => {
  assert.equal((await fetch(`${base}/api/state`)).status, 401);
  assert.equal((await fetch(`${base}/api/state`, { headers: { "x-hameau-token": "x".repeat(43) } })).status, 401);
  assert.equal((await fetch(`${base}/api/state`, { headers: { "x-hameau-token": token() } })).status, 200);
  for (const p of ["/api/conversation?session=x", "/api/read?agent=x", "/api/choices?agent=x", "/api/upload/a.png", "/api/events"]) {
    assert.equal((await fetch(`${base}${p}`)).status, 401, p);
  }
  for (const p of ["/api/action", "/api/hook", "/api/declare", "/api/upload", "/api/open"]) {
    assert.equal((await fetch(`${base}${p}`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status, 401, p);
  }
});

test("what stays open: the interface's files (with a strict CSP) and a health check that reveals nothing", async () => {
  const health = await fetch(`${base}/api/health`);
  assert.equal(health.status, 200);
  const h = await health.json();
  assert.equal(h.hameau, true);
  assert.match(h.protocol, /^\d+\.\d+$/);
  assert.match(h.version, /^\d+\.\d+\.\d+/);
  assert.equal(h.http, true);
  const head = await raw("HEAD", "/api/health");
  assert.equal(head.status, 200);
  assert.equal(head.body, "");
  const index = await raw("GET", "/");
  assert.notEqual(index.status, 401);
  if (index.status === 200) {
    const csp = index.headers["content-security-policy"] ?? "";
    for (const d of ["default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'self'"]) assert.ok(csp.includes(d), d);
    assert.ok(!/script-src[^;]*unsafe-inline/.test(csp));
    assert.equal(index.headers["x-frame-options"], "DENY");
  }
});

test("Host: only loopback names with our port (a rebinding host is refused, even the open routes)", async () => {
  assert.equal((await raw("GET", "/api/health", { host: `[::1]:${port}` })).status, 200);
  assert.equal((await raw("GET", "/api/health", { host: `localhost:${port}` })).status, 200);
  for (const host of [`evil.example:${port}`, `rebind.attacker.test:${port}`, "127.0.0.1:80", `hameau.localhost:${port}`]) {
    assert.equal((await raw("GET", "/api/health", { host })).status, 403, host);
    assert.equal((await raw("GET", "/api/state", { host, "x-hameau-token": token() })).status, 403, host);
    assert.equal((await raw("GET", "/", { host })).status, 403, host);
  }
});

test("[::1]:PORT is held by the daemon too (nobody else can take it to catch `localhost` traffic)", async () => {
  const taken = await new Promise<boolean>((resolve) => {
    const s = net.createServer();
    s.once("error", (e: NodeJS.ErrnoException) => resolve(e.code === "EADDRINUSE"));
    s.listen({ port, host: "::1", ipv6Only: true }, () => s.close(() => resolve(false)));
  });
  const ipv6Down = main.out().includes("[::1]");
  assert.ok(taken || ipv6Down, "[::1]:PORT should be taken by the daemon, or IPv6 reported unavailable");
});

test("Origin: ours or absent; foreign, other port and null are refused", async () => {
  const t = token();
  assert.equal((await raw("GET", "/api/state", { origin: `http://127.0.0.1:${port}`, "x-hameau-token": t })).status, 200);
  for (const origin of ["null", "https://evil.example", `http://127.0.0.1:${port + 1}`, `http://evil.example:${port}`]) {
    const r = await raw("POST", "/api/action", { origin, "x-hameau-token": t, "content-type": "application/json" }, '{"action":"mark_seen","agent":"x"}');
    assert.equal(r.status, 403, origin);
  }
});

test("no CORS anywhere: preflight refused, simple cross-site requests refused, exact JSON type", async () => {
  const pre = await raw("OPTIONS", "/api/action", { origin: "https://evil.example", "access-control-request-method": "POST", "access-control-request-headers": "x-hameau-token" });
  assert.ok(pre.status === 403 || pre.status === 405);
  assert.equal(pre.headers["access-control-allow-origin"], undefined);
  const own = await raw("OPTIONS", "/api/action", { origin: `http://127.0.0.1:${port}` });
  assert.equal(own.status, 405);
  const form = await raw("POST", "/api/action", { "content-type": "application/x-www-form-urlencoded" }, "action=prompt");
  assert.equal(form.status, 401);
  for (const type of ["text/plain", "application/jsonx", "application/json-patch+json"]) {
    const typed = await raw("POST", "/api/action", { "content-type": type, "x-hameau-token": token() }, '{"action":"mark_seen","agent":"x"}');
    assert.equal(typed.status, 415, type);
  }
  assert.equal((await raw("POST", "/api/action", { "content-type": "application/json; charset=utf-8", "x-hameau-token": token() }, '{"action":"mark_seen","agent":"x"}')).status, 200);
  for (const p of ["/api/state", "/api/health", "/"]) assert.equal((await raw("GET", p, { "x-hameau-token": token() })).headers["access-control-allow-origin"], undefined, p);
});

test("WebSocket upgrade: refused whatever is sent, and says why", async () => {
  const ws = { connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==" };
  assert.equal((await raw("GET", "/api/events", ws)).status, 401);
  assert.equal((await raw("GET", "/api/events", { ...ws, host: `evil.example:${port}`, "x-hameau-token": token() })).status, 403);
  assert.equal((await raw("GET", "/api/events", { ...ws, origin: "null", "x-hameau-token": token() })).status, 403);
  assert.equal((await raw("GET", "/api/events", { ...ws, "x-hameau-token": token() })).status, 404);
  assert.equal((await raw("GET", "/api/events", ws, undefined, { path: SOCK })).status, 404);
});

test("browser exchange: code from the socket -> session; once; a session can't mint codes; no token exchange", async () => {
  const { status, json } = await viaSocket("POST", "/api/open");
  assert.equal(status, 200);
  const code = json.code as string;
  const trade = (body: unknown) => fetch(`${base}/api/session`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const first = await trade({ code });
  assert.equal(first.status, 200);
  const { session: s } = (await first.json()) as { session: string };
  assert.equal((await trade({ code })).status, 401, "single use");
  assert.equal((await trade({ token: token() })).status, 401, "the raw token is not traded for a session any more");
  assert.equal((await fetch(`${base}/api/state`, { headers: { "x-hameau-session": s } })).status, 200);
  const sse = await raw("GET", "/api/events", { "x-hameau-session": s });
  assert.equal(sse.status, 200);
  assert.equal((await fetch(`${base}/api/open`, { method: "POST", headers: { "x-hameau-session": s } })).status, 401);
  // The token alone never opens the Bureau: a session would give it what the token is refused (server/action-proofs.ts).
  assert.equal((await fetch(`${base}/api/open`, { method: "POST", headers: { "x-hameau-token": token() } })).status, 401);
  assert.equal((await raw("POST", "/api/session", { origin: "https://evil.example", "content-type": "application/json" }, JSON.stringify({ code: "x" }))).status, 403);
  assert.equal(first.headers.get("set-cookie"), null);
});

test("hooks: over the socket accepted; over TCP refused (x-hameau: 1 proves nothing); a refused POST alone shows no warning", async () => {
  const SESSION = "0000000d-0000-0000-0000-000000000000";
  const hook = { session_id: SESSION, hook_event_name: "SessionStart", cwd: home };
  const old = await raw("POST", "/api/hook", { "content-type": "application/json", "x-hameau": "1" }, JSON.stringify(hook));
  assert.equal(old.status, 401);
  assert.equal(codeOf(old), "unauthorized");
  await new Promise<void>((resolve, reject) => {
    const p = execFile(INTERPRETER, [HOOK], { env: env() }, (err) => (err ? reject(err) : resolve()));
    p.stdin!.end(JSON.stringify(hook));
  });
  let s = await state();
  for (let i = 0; i < 40 && !s.hooks.lastEventAt; i++) {
    await new Promise((r) => setTimeout(r, 100));
    s = await state();
  }
  assert.ok(s.hooks.lastEventAt, "the event of the current script went through the socket");
  assert.equal(s.hooks.outdated, false, "any local account can POST: that must not turn the warning on");
});

test("an outdated hook script is detected from the user's own files", async () => {
  const old = path.join(home, "elsewhere", "hameau-hook.sh");
  fs.mkdirSync(path.dirname(old), { recursive: true });
  fs.writeFileSync(old, OLD_HOOK, { mode: 0o755 });
  fs.mkdirSync(path.join(home, ".claude"), { recursive: true });
  fs.writeFileSync(path.join(home, ".claude", "settings.json"), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: `'${old}'` }] }] } }));
  let s = await state();
  for (let i = 0; i < 40 && !s.hooks.outdated; i++) {
    await new Promise((r) => setTimeout(r, 100));
    s = await state();
  }
  assert.equal(s.hooks.outdated, true);
  fs.rmSync(path.join(home, ".claude", "settings.json"));
});

test("at start: the daemon-managed copies are exactly this version's, and private files are 0600", () => {
  for (const [copy, src] of COPIES) {
    const f = path.join(cfg, copy);
    assert.equal(fs.readFileSync(f, "utf8"), fs.readFileSync(path.join(ROOT, "hooks", src), "utf8"), f);
    if (!WINDOWS) assert.equal(fs.statSync(f).mode & 0o777, 0o755);
  }
  for (const f of ["cloud.json", "roster.json", "config.json"]) assertPrivate(path.join(cfg, f));
});

test("/api/open answers { code, url }: the daemon builds the address from its own port", async () => {
  const { status, json } = await viaSocket("POST", "/api/open");
  assert.equal(status, 200);
  assert.match(json.code as string, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(json.url, `http://127.0.0.1:${port}/#open=${json.code}`);
  const withAgent = (await viaSocket("POST", "/api/open?agent=herdr%3Aw1%262")).json;
  assert.equal(withAgent.url, `http://127.0.0.1:${port}/#open=${withAgent.code}&agent=herdr%3Aw1%262`);
});

test("the hameau command, over the socket", async () => {
  const out = await new Promise<string>((resolve, reject) =>
    execFile(INTERPRETER, [COMMAND, "mission", "--title", "Essai"], { env: { ...env(), CLAUDE_CODE_SESSION_ID: "0000000e-0000-0000-0000-000000000000" } }, (err, stdout, stderr) =>
      err ? reject(new Error(stderr)) : resolve(stdout),
    ),
  );
  assert.match(out, /"ok":true/);
});

test("an http:// village is refused before anything is sent", async () => {
  const r = await viaSocket("POST", "/api/action", { action: "village_login", url: "http://village.example", scope: { include: ["~"], exclude: [] } });
  assert.equal(r.status, 400);
  assert.equal(r.json.code, "insecureVillage");
});

test("no default server: linking without an address is refused, nothing is sent anywhere", async () => {
  for (const url of [undefined, "", "   "]) {
    const r = await viaSocket("POST", "/api/action", { action: "village_login", url, scope: { include: ["~"], exclude: [] } });
    assert.equal(r.status, 400, String(url));
    assert.equal(r.json.code, "serverUrlMissing");
  }
});

test("bad inputs: badly encoded path (400), body too large (413, answered before the connection closes)", async () => {
  const t = token();
  assert.equal((await raw("GET", "/api/upload/%E0", { "x-hameau-token": t })).status, 400);
  assert.equal((await raw("GET", "/%E0")).status, 400);
  const big = await raw("POST", "/api/action", { "content-type": "application/json", "x-hameau-token": t }, JSON.stringify({ action: "set_brand", name: "x".repeat(300 * 1024) }));
  assert.equal(big.status, 413);
  assert.equal(codeOf(big), "tooLarge");
});

test("\"Déconnecter tous les navigateurs\": the action rotates the token, the session that asked dies too", async () => {
  const s = await session();
  const r = await fetch(`${base}/api/action`, { method: "POST", headers: { "content-type": "application/json", "x-hameau-session": s }, body: JSON.stringify({ action: "rotate_token" }) });
  assert.equal(r.status, 200);
  assert.equal((await fetch(`${base}/api/state`, { headers: { "x-hameau-session": s } })).status, 401);
  assert.equal((await viaSocket("GET", "/api/state")).status, 200, "our tools don't care: they use the socket");
});

test("rotation from the command line: sessions, open streams and the old token die", async () => {
  const s = await session();
  const old = token();
  const ctrl = new AbortController();
  const stream = await fetch(`${base}/api/events`, { headers: { "x-hameau-session": s }, signal: ctrl.signal });
  assert.equal(stream.status, 200);
  const ended = (async () => {
    const reader = stream.body!.getReader();
    try {
      while (!(await reader.read()).done);
    } catch {
      /* aborted */
    }
    return true;
  })();
  await new Promise<void>((resolve, reject) =>
    execFile(process.execPath, [path.join(ROOT, "server", "cli.ts"), "token", "rotate"], { env: env() }, (err, _o, stderr) => (err ? reject(new Error(stderr)) : resolve())),
  );
  assert.notEqual(token(), old);
  assert.equal((await fetch(`${base}/api/state`, { headers: { "x-hameau-session": s } })).status, 401);
  assert.equal((await fetch(`${base}/api/state`, { headers: { "x-hameau-token": old } })).status, 401);
  assert.equal((await fetch(`${base}/api/state`, { headers: { "x-hameau-token": token() } })).status, 200);
  const closed = await Promise.race([ended, new Promise((r) => setTimeout(() => r(false), 3000))]);
  ctrl.abort();
  assert.equal(closed, true, "the open stream was closed by the rotation");
});

test("npm run open -- --print: the daemon's own address, even when this shell's HAMEAU_PORT is wrong", async () => {
  const out = await new Promise<string>((resolve, reject) =>
    execFile(process.execPath, [path.join(ROOT, "server", "cli.ts"), "open", "--print"], { env: { ...env(), HAMEAU_PORT: "7420" } }, (err, stdout, stderr) => (err ? reject(new Error(stderr)) : resolve(stdout))),
  );
  const m = /^http:\/\/127\.0\.0\.1:(\d+)\/#open=([A-Za-z0-9_-]{43})\n$/.exec(out);
  assert.ok(m, out);
  assert.equal(Number(m[1]), port, "the port the daemon listens on, not the shell's");
  const res = await fetch(`${base}/api/session`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: m[2] }) });
  assert.equal(res.status, 200);
});

test("IMPOSTOR: daemon down, a dummy server on the port: the hook, the command and the CLI never even connect to it", async () => {
  const h = path.join(tmp, "down");
  fs.mkdirSync(path.join(h, ".config", "hameau"), { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(h, ".config", "hameau", "token"), "S".repeat(43), { mode: 0o600 });
  let connections = 0;
  const dummy = net.createServer((c) => {
    connections++;
    c.destroy();
  });
  await new Promise<void>((r) => dummy.listen(0, "127.0.0.1", r));
  dummy.unref(); // a failure below must not keep this file running
  const p = (dummy.address() as net.AddressInfo).port;
  const e = { ...envFor(h, p), CLAUDE_CODE_SESSION_ID: "0000000f-0000-0000-0000-000000000000" };
  const runIt = (file: string, args: string[], stdin = "") =>
    new Promise<{ code: number; stderr: string }>((resolve) => {
      const c = execFile(file, args, { env: e }, (err, _o, stderr) => resolve({ code: err ? 1 : 0, stderr }));
      c.stdin!.end(stdin);
    });
  const hook = await runIt(INTERPRETER, [HOOK], JSON.stringify({ session_id: "0000000f-0000-0000-0000-000000000000", hook_event_name: "PreToolUse", tool_input: { command: "secret" } }));
  assert.equal(hook.code, 0, "the hook never fails Claude");
  assert.equal(hook.stderr, "");
  const cmd = await runIt(INTERPRETER, [COMMAND, "mission", "clear"]);
  assert.notEqual(cmd.code, 0);
  assert.match(cmd.stderr, /Hameau ne répond pas \(socket .*\) : lancez-le ou mettez-le à jour/);
  const cli = await runIt(process.execPath, [path.join(ROOT, "server", "cli.ts"), "open", "--print"]);
  assert.notEqual(cli.code, 0);
  assert.match(cli.stderr, /Hameau ne répond pas/);
  await new Promise((r) => setTimeout(r, 300)); // the hook would send in the background
  dummy.close();
  assert.equal(connections, 0, "nothing at all reaches whatever listens on the port");
});

test("socket: a stale one is replaced; a live one (another instance) stops the start", async () => {
  const dir = path.join(tmp, "s2");
  ensurePrivateDir(dir);
  const stale = path.join(dir, "h.sock");
  // A socket left by a daemon that was killed: the file stays, nobody answers.
  leaveStaleSocket(stale);
  const h2 = path.join(tmp, "h2");
  fs.mkdirSync(h2);
  const second = await startDaemon(envFor(h2, await freePort(), { HAMEAU_SOCKET: stale }));
  assert.equal(second.exit, null, second.out());
  assert.equal((await viaSocket("GET", "/api/health", undefined, stale)).status, 200);
  // The same socket, now live: a third daemon refuses to start rather than steal it.
  const third = await startDaemon(envFor(h2, await freePort(), { HAMEAU_SOCKET: stale }));
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(third.proc.exitCode ?? third.exit, 1, third.out());
  assert.match(third.out(), /une autre instance/);
  second.proc.kill();
});

test("a socket path over the platform's limit: a clear message, not a raw `listen EINVAL`", posixOnly("sun_path's 104 or 108 bytes; under Windows the pipe's name is always 48 characters, whatever the folder"), async () => {
  const h2 = path.join(tmp, "h2-long");
  fs.mkdirSync(h2);
  const long = path.join(tmp, "x".repeat(120), "h.sock");
  const fourth = await startDaemon(envFor(h2, await freePort(), { HAMEAU_SOCKET: long }));
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(fourth.proc.exitCode ?? fourth.exit, 1, fourth.out());
  assert.match(fourth.out(), /chemin trop long pour un socket.*HAMEAU_SOCKET/);
});

test("an upgraded installation whose folder is 0775 (umask 002): tightened, token replaced, the daemon runs", async () => {
  const h3 = path.join(tmp, "h3");
  const dir = path.join(h3, ".config", "hameau");
  fs.mkdirSync(dir, { recursive: true });
  const old = "O".repeat(43);
  fs.writeFileSync(path.join(dir, "token"), old, { mode: 0o600 });
  if (WINDOWS) openToOthers(dir);
  else fs.chmodSync(dir, 0o775);
  const d = await startDaemon(envFor(h3, await freePort(), { HAMEAU_SOCKET: path.join(tmp, "s3", "h.sock") }));
  assert.equal(d.exit, null, d.out());
  assertPrivate(dir);
  assertPrivate(path.join(dir, "token"));
  assert.notEqual(fs.readFileSync(path.join(dir, "token"), "utf8").trim(), old, "a token others could have swapped is replaced");
  assert.match(d.out(), WINDOWS ? /était ouvert à d'autres comptes : fermé, jeton local remplacé/ : /modifiable par d'autres comptes : resserré en 0700, jeton local remplacé/);
  d.proc.kill();
});

test("HAMEAU_HOME: token, socket, state files and the hook's socket all in that one folder", async () => {
  const h4 = path.join(tmp, "h4");
  const data = path.join(tmp, "hh");
  fs.mkdirSync(h4);
  const e = envFor(h4, await freePort(), { HAMEAU_HOME: data });
  const d = await startDaemon(e);
  assert.equal(d.exit, null, d.out());
  assert.ok(fs.existsSync(path.join(data, "token")));
  assert.ok(WINDOWS ? readAddress(path.join(data, "hameau.sock")) : fs.lstatSync(path.join(data, "hameau.sock")).isSocket());
  assertPrivate(data);
  assert.ok(!fs.existsSync(path.join(h4, ".config", "hameau")), "nothing in the default folder");
  // The real hook script finds the socket through HAMEAU_HOME alone.
  await new Promise<void>((resolve, reject) => {
    const p = execFile(INTERPRETER, [HOOK], { env: e }, (err) => (err ? reject(err) : resolve()));
    p.stdin!.end(JSON.stringify({ session_id: "00000010-0000-0000-0000-000000000000", hook_event_name: "SessionStart", cwd: h4 }));
  });
  let last: number | null = null;
  for (let i = 0; i < 40 && !last; i++) {
    await new Promise((r) => setTimeout(r, 100));
    last = ((await viaSocket("GET", "/api/state", undefined, path.join(data, "hameau.sock"))).json as { hooks: { lastEventAt: number | null } }).hooks.lastEventAt;
  }
  assert.ok(last, "the hook reached the daemon through $HAMEAU_HOME/hameau.sock");
  await viaSocket("POST", "/api/action", { action: "set_name", key: "00000010-0000-0000-0000-000000000000", name: "Zoé" }, path.join(data, "hameau.sock"));
  for (let i = 0; i < 40 && !fs.existsSync(path.join(data, "roster.json")); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(fs.existsSync(path.join(data, "roster.json")));
  d.proc.kill();
});

test("the interface language: absent until chosen, set by the action, in /api/state and on the served page, kept across a restart", async () => {
  const h5 = path.join(tmp, "h5");
  const data = path.join(tmp, "h5-data");
  fs.mkdirSync(h5);
  const p5 = await freePort();
  const sock = path.join(data, "hameau.sock");
  const e = envFor(h5, p5, { HAMEAU_HOME: data });
  const lang = async () => (await viaSocket("GET", "/api/state", undefined, sock)).json.lang;
  const until = async (want: unknown) => {
    for (let i = 0; i < 40 && (await lang()) !== want; i++) await new Promise((r) => setTimeout(r, 50));
    return lang();
  };
  /** The Bureau's page as a browser gets it (null when dist/ is not built here). */
  const page = async () => {
    const r = await raw("GET", "/", { host: `127.0.0.1:${p5}` }, undefined, { port: p5 });
    return r.status === 200 ? r.body : null;
  };

  let d = await startDaemon(e);
  assert.equal(d.exit, null, d.out());
  const first = (await viaSocket("GET", "/api/state", undefined, sock)).json;
  assert.equal("lang" in first, false, "never chosen: no field at all");
  const before = await page();
  if (before !== null) assert.ok(!before.includes("data-hameau-lang"));

  // Refused values change nothing.
  for (const bad of ["de", "", 3, null]) {
    const r = await viaSocket("POST", "/api/action", { action: "set_lang", lang: bad }, sock);
    assert.equal(r.status, 400, String(bad));
    assert.equal(r.json.code, "badLang");
  }
  assert.equal(await lang(), undefined);

  const set = await viaSocket("POST", "/api/action", { action: "set_lang", lang: "en" }, sock);
  assert.equal(set.status, 200);
  assert.deepEqual(set.json, { ok: true, result: { lang: "en" } });
  assert.equal(await until("en"), "en");
  assert.equal(JSON.parse(fs.readFileSync(path.join(data, "config.json"), "utf8")).lang, "en");
  assertPrivate(path.join(data, "config.json"));
  const after = await page();
  if (after !== null) assert.ok(after.includes(`<html lang="en" data-hameau-lang="en">`), after.slice(0, 200));

  // Over TCP it asks for the same proof as every action.
  const noProof = await fetch(`http://127.0.0.1:${p5}/api/action`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "set_lang", lang: "fr" }) });
  assert.equal(noProof.status, 401);
  assert.equal(await lang(), "en");

  // A restart keeps the choice.
  d.proc.kill();
  await new Promise((r) => d.proc.once("exit", r));
  d = await startDaemon(e);
  assert.equal(d.exit, null, d.out());
  assert.equal(await lang(), "en", "read back from the service's own file at start");
  const restarted = await page();
  if (restarted !== null) assert.ok(restarted.includes(`data-hameau-lang="en"`));
  d.proc.kill();
});

test("HAMEAU_HTTP=off: no TCP port at all, no Bureau; the socket, the hooks and the status work", async () => {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-headless-"));
  const p = await freePort();
  const sock = path.join(h, ".config", "hameau", "hameau.sock");
  const d = await startDaemon(envFor(h, p, { HAMEAU_HTTP: "off" }));
  try {
    assert.equal(d.exit, null, d.out());
    assert.match(d.out(), /socket seul \(HAMEAU_HTTP=off\)/);
    // Nothing listens on the port, IPv4 or IPv6.
    for (const host of ["127.0.0.1", "::1"]) {
      const refused = await new Promise<boolean>((resolve) => {
        const c = net.connect(p, host);
        c.on("connect", () => (c.destroy(), resolve(false)));
        c.on("error", () => resolve(true));
      });
      assert.ok(refused, `something answers on ${host}:${p}`);
    }
    const health = await viaSocket("GET", "/api/health", undefined, sock);
    assert.equal(health.json.http, false);
    // No Bureau, and no address to open it.
    assert.equal((await viaSocket("GET", "/", undefined, sock)).json.code, "httpOff");
    const open = await viaSocket("POST", "/api/open", undefined, sock);
    assert.equal(open.status, 404);
    assert.equal(open.json.code, "httpOff");
    // Without herdr, a session seen by its hooks shows, read-only.
    const session = "0000000f-0000-4000-8000-000000000001";
    await viaSocket("POST", "/api/hook", { session_id: session, hook_event_name: "UserPromptSubmit", cwd: h }, sock);
    type Status = { http: boolean; port: number | null; herdr: { connected: boolean }; agents: { total: number; readOnly: number; working: number }; servers: unknown[] };
    let st = (await viaSocket("GET", "/api/status", undefined, sock)).json as Status;
    for (let i = 0; i < 50 && st.agents.total === 0; i++) {
      await new Promise((r) => setTimeout(r, 50)); // the state refreshes a moment after the hook
      st = (await viaSocket("GET", "/api/status", undefined, sock)).json as Status;
    }
    assert.equal(st.http, false);
    assert.equal(st.port, null);
    assert.equal(st.herdr.connected, false);
    assert.deepEqual([st.agents.total, st.agents.readOnly, st.agents.working], [1, 1, 1]);
    assert.deepEqual(st.servers, [], "no server by default");
  } finally {
    d.proc.kill();
    fs.rmSync(h, { recursive: true, force: true });
  }
});

test("a second Claude account: its session shows its conversation, context and subagent, from the hook's transcript_path", async () => {
  const session = "0000000f-0000-4000-8000-0000000000a2";
  const account = path.join(fs.realpathSync(tmp), "second-account");
  const file = path.join(account, "projects", "-w-app", `${session}.jsonl`);
  const subagents = path.join(account, "projects", "-w-app", session, "subagents");
  fs.mkdirSync(subagents, { recursive: true });
  fs.writeFileSync(path.join(account, ".claude.json"), "{}");
  const line = (text: string) => JSON.stringify({ type: "assistant", uuid: text, timestamp: new Date().toISOString(), message: { usage: { input_tokens: 1234 }, content: [{ type: "text", text }] } }) + "\n";
  fs.writeFileSync(file, line("from the second account"));
  fs.writeFileSync(path.join(subagents, "agent-b1.meta.json"), JSON.stringify({ agentType: "Explore", description: "Look around" }));
  fs.writeFileSync(path.join(subagents, "agent-b1.jsonl"), line("looking"));
  const conversation = () => viaSocket("GET", `/api/conversation?session=${session}`);
  // A path that leads elsewhere first: nothing is read.
  const hook = { session_id: session, hook_event_name: "UserPromptSubmit", cwd: home };
  await viaSocket("POST", "/api/hook", { ...hook, transcript_path: path.join(account, "projects", "-w-app", "other.jsonl") });
  assert.equal((await conversation()).status, 404);
  await viaSocket("POST", "/api/hook", { ...hook, transcript_path: file });
  const c = await conversation();
  assert.equal(c.status, 200);
  assert.deepEqual((c.json.items as { text: string }[]).map((i) => i.text), ["from the second account"]);
  type Seen = { agents: { sessionId: string; meta: { context: { used: number } }; interns: { description: string }[] }[] };
  let a: Seen["agents"][number] | undefined;
  for (let i = 0; i < 50 && !(a?.interns.length && a.meta); i++) {
    await new Promise((r) => setTimeout(r, 100));
    a = ((await viaSocket("GET", "/api/state")).json as unknown as Seen).agents.find((x) => x.sessionId === session);
  }
  assert.deepEqual(a!.interns.map((s) => s.description), ["Look around"]);
  assert.equal(a!.meta.context.used, 1234);
  assertPrivate(path.join(cfg, "claude-projects.json"));
});

test("the `hameau status` command against the real daemon: human and --json", async () => {
  const run = (args: string[]) =>
    new Promise<{ code: number; out: string }>((resolve) =>
      execFile(INTERPRETER, [COMMAND, "status", ...args], { env: env() }, (err, stdout) => resolve({ code: err ? 1 : 0, out: stdout })),
    );
  const human = await run([]);
  assert.equal(human.code, 0, human.out);
  assert.match(human.out, /^Hameau \d+\.\d+\.\d+ \(protocole \d+\.\d+\) : en marche$/m);
  assert.match(human.out, new RegExp(`Bureau +http://127\\.0\\.0\\.1:${port}`));
  assert.match(human.out, /herdr +absent/);
  assert.match(human.out, /serveur +aucun/);
  const json = await run(["--json"]);
  assert.equal(json.code, 0);
  const s = JSON.parse(json.out);
  assert.equal(s.hameau, true);
  assert.equal(s.port, port);
});
