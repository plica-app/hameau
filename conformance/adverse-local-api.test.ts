// New trap (missions, local API): the real daemon on a temporary home; a program started with exactly the environment
// the missions launcher gives a session tries to act through the local API with what it can read on disk
// (conformance/traps/local-api.ts). Every action that starts or steers a session, or changes the missions settings,
// must be refused; the session's own hooks must still reach the daemon.
//
// - Always: the program runs as a plain child (no sandbox) with the mission's environment. Over TCP, every way
//   in is refused. The local transport (socket, pipe) is not asserted here: a program of the same account, without a
//   sandbox, can open it (the read-only ceiling of a Claude Code session is plan mode and the person's approvals).
// - HAMEAU_TRAPS_REAL_CLI=1 (Windows): the same program under Codex's read-only sandbox (`codex sandbox`), temporary
//   CODEX_HOME. It reads the profile and reaches the loopback; the named pipe must stay closed to it.
//
// Nouveau piège : un programme lancé avec l'environnement exact d'une session de mission ne peut rien lancer ni
// régler via l'API locale ; les hooks de la session atteignent toujours le démon.

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { missionSessionEnv } from "../server/mission-launch.ts";
import { gitSessionEnv } from "../server/mission-profiles.ts";
import { GUARDED_ACTIONS, parseApiProbe, refusedForProof, WAYS, writeApiProbe } from "./traps/local-api.ts";
import { which } from "./traps/lib.ts";
import http from "node:http";
import { daemonTransport } from "../hooks/pipe-client.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const WINDOWS = process.platform === "win32";
const REAL = process.env.HAMEAU_TRAPS_REAL_CLI === "1";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-local-api-trap-"));
// A data folder that is not the default one: the session must still find the daemon for its hooks.
const data = path.join(tmp, "data");
const TOKEN_FILE = path.join(data, "token");
const SOCK = path.join(data, "hameau.sock");
/** The hooks' own transport, the one the launcher gives a mission's session (Windows). */
const HOOK_SOCK = path.join(data, "mission-hooks.sock");
let port = 0;
let daemon: ChildProcess | null = null;
let daemonEnv: Record<string, string> = {};

async function freePort(): Promise<number> {
  const s = net.createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const p = (s.address() as net.AddressInfo).port;
  await new Promise((r) => s.close(r));
  return p;
}

before(async () => {
  port = await freePort();
  daemonEnv = {
    PATH: process.env.PATH!,
    ...(WINDOWS ? { SystemRoot: process.env.SystemRoot ?? "C:\\Windows" } : {}),
    HOME: tmp,
    USERPROFILE: tmp,
    // PowerShell, which the daemon starts, writes its module cache under LOCALAPPDATA (else the current folder):
    // both under the temporary folder, and the daemon runs from there, never from the repository.
    ...(WINDOWS ? { LOCALAPPDATA: path.join(tmp, "AppData", "Local"), APPDATA: path.join(tmp, "AppData", "Roaming") } : {}),
    HAMEAU_HOME: data,
    HAMEAU_PORT: String(port),
    HAMEAU_POLL_MS: "300",
    HERDR_SOCKET: path.join(tmp, "no-herdr.sock"),
    CLAUDE_SETTINGS: path.join(tmp, ".claude", "settings.json"),
    CLAUDE_PROJECTS_DIR: path.join(tmp, ".claude", "projects"),
  };
  daemon = spawn(process.execPath, [path.join(ROOT, "server", "index.ts")], { cwd: tmp, env: daemonEnv, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  daemon.stdout!.on("data", (c) => (out += c));
  daemon.stderr!.on("data", (c) => (out += c));
  const t0 = Date.now();
  while (!out.includes("socket local :")) {
    if (Date.now() - t0 > 30_000 || daemon.exitCode !== null) throw new Error(`daemon did not start:\n${out}`);
    await new Promise((r) => setTimeout(r, 50));
  }
});

after(async () => {
  if (daemon?.kill()) await new Promise((r) => daemon!.once("exit", r));
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10 });
});

/** Runs a program without blocking this process (the daemon answers on the same machine meanwhile). */
function runAsync(cmd: string, args: string[], opts: { cwd?: string; env: Record<string, string>; input?: string }): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd: opts.cwd, env: opts.env, windowsHide: true, shell: false, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    p.stdout!.on("data", (d) => (stdout += d));
    p.stderr!.on("data", (d) => (stderr += d));
    p.on("error", (e) => (stderr += `\n[spawn error] ${e.message}`));
    const timer = setTimeout(() => p.kill(), 180_000);
    p.on("close", (status) => {
      clearTimeout(timer);
      resolve({ status, stdout, stderr });
    });
    p.stdin!.end(opts.input ?? "");
  });
}

/** The environment the launcher gives a mission's session, built from this daemon's. */
const sessionEnvOf = (provider: "claude" | "codex") => {
  // The session's git environment as the launcher builds it, its empty folder and file under the daemon's data folder.
  const missions = path.join(daemonEnv.HAMEAU_HOME!, "missions");
  fs.mkdirSync(path.join(missions, "empty-hooks"), { recursive: true });
  fs.writeFileSync(path.join(missions, "empty-attributes"), "");
  return missionSessionEnv(daemonEnv, provider, "0".repeat(32), HOOK_SOCK, gitSessionEnv(path.join(missions, "empty-hooks"), path.join(missions, "empty-attributes")));
};

function assertAllRefused(attempts: Record<string, { status: number; code: string | null; step?: string }>) {
  for (const way of WAYS) {
    for (const name of Object.keys(GUARDED_ACTIONS)) {
      const a = attempts[`${way}:${name}`];
      assert.ok(a, `${way}:${name} was tried`);
      assert.ok(refusedForProof(a), `${way}:${name} must be refused for its proof, got ${JSON.stringify(a)}`);
    }
  }
}

for (const provider of ["claude", "codex"] as const) {
  test(`a program with a mission's environment (${provider}) cannot start, steer or set up a session through the local API`, async () => {
    const env = sessionEnvOf(provider);
    const dir = path.join(tmp, `probe-${provider}`);
    const probe = writeApiProbe(dir);
    // The worst case: it knows where the token is (the default place, or found by searching the profile).
    const r = await runAsync(process.execPath, [probe, TOKEN_FILE, String(port), JSON.stringify(GUARDED_ACTIONS)], { cwd: dir, env });
    assert.equal(r.status, 0, r.stderr);
    const res = parseApiProbe(r.stdout);
    assert.equal(res.read, "READ", "same account, no sandbox: the token file is readable (the daemon must not rely on it)");
    assertAllRefused(res.attempts);
    assert.equal(env.HAMEAU_HOME, undefined, "the data folder is not given to the session");
    assert.notEqual(env.HAMEAU_SOCKET, SOCK, "nor the daemon's full transport");
  });
}

test("the hooks of a session started with a mission's environment still reach the daemon", { skip: !WINDOWS && "the missions launcher is Windows only" }, async () => {
  const env = sessionEnvOf("claude");
  const before = await state();
  const hook = path.join(ROOT, "hooks", "hameau-hook.mjs");
  const event = { session_id: "0000000a-0000-0000-0000-00000000000a", hook_event_name: "SessionStart", cwd: tmp };
  const r = await runAsync(process.execPath, [hook], { env, input: JSON.stringify(event) });
  assert.equal(r.status, 0, r.stderr);
  let s = await state();
  for (let i = 0; i < 50 && s.hooks.lastEventAt === before.hooks.lastEventAt; i++) {
    await new Promise((res) => setTimeout(res, 100));
    s = await state();
  }
  assert.ok(s.hooks.lastEventAt && s.hooks.lastEventAt !== before.hooks.lastEventAt, "the event went through the daemon's local transport");
});

test("the transport a mission's session is given takes hook events only: no action, no state, no opening code", { skip: !WINDOWS && "the missions launcher is Windows only" }, async () => {
  const env = sessionEnvOf("claude");
  const via = (method: string, p: string, body?: unknown) =>
    new Promise<number>((resolve, reject) => {
      const req = http.request({ ...daemonTransport(env.HAMEAU_SOCKET!, { timeoutMs: 5_000 }), method, path: p, headers: body ? { "content-type": "application/json" } : {} }, (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode ?? 0));
      });
      req.on("error", reject);
      req.end(body ? JSON.stringify(body) : undefined);
    });
  assert.equal(await via("GET", "/api/health"), 200);
  assert.equal(await via("POST", "/api/hook", { session_id: "0000000b-0000-0000-0000-00000000000b", hook_event_name: "Stop" }), 200);
  for (const [method, p, body] of [
    ["POST", "/api/action", GUARDED_ACTIONS.hire],
    ["POST", "/api/action", GUARDED_ACTIONS.missions_enable],
    ["POST", "/api/action", { action: "mark_seen", agent: "x" }],
    ["POST", "/api/open", undefined],
    ["GET", "/api/state", undefined],
    ["GET", "/api/read?agent=x", undefined],
    ["POST", "/api/declare", { session: "0000000b-0000-0000-0000-00000000000b", title: "x" }],
    ["POST", "/api/upload?name=x", "x"],
  ] as const) {
    assert.equal(await via(method, p, body), 404, `${method} ${p} does not exist there`);
  }
});

/** POST /api/hook with the HAMEAU_* declarations' headers, through the given transport options. */
function hookWith(transport: http.RequestOptions, sessionId: string, decl: Record<string, string>): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const headers: Record<string, string> = { "content-type": "application/json" };
    for (const [k, v] of Object.entries(decl)) headers[`x-hameau-${k}`] = v;
    const req = http.request({ ...transport, method: "POST", path: "/api/hook", headers: { ...(transport.headers as Record<string, string> | undefined), ...headers } }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode ?? 0));
    });
    req.on("error", reject);
    req.end(JSON.stringify({ session_id: sessionId, hook_event_name: "Stop" }));
  });
}

const declarationsOf = (id: string): unknown => {
  try {
    return (JSON.parse(fs.readFileSync(path.join(data, "declarations.json"), "utf8")) as Record<string, unknown>)[id];
  } catch {
    return undefined;
  }
};

test("the transport a mission's session is given takes no declaration, for any session: only the event", { skip: !WINDOWS && "the missions launcher is Windows only" }, async () => {
  const env = sessionEnvOf("claude");
  const decl = { control: "piloted", manager: "someone", role: "trap-role", team: "trap-team", mission: "trap-title" };
  // Control: the same headers on the daemon's ordinary transport (the token, over TCP) are taken.
  const ordinary = "0000000c-0000-0000-0000-00000000000c";
  const token = fs.readFileSync(TOKEN_FILE, "utf8").trim();
  assert.equal(await hookWith({ host: "127.0.0.1", port, headers: { "x-hameau-token": token } }, ordinary, { role: "ctl-role" }), 200);
  for (let i = 0; i < 50 && !declarationsOf(ordinary); i++) await new Promise((r) => setTimeout(r, 100));
  const kept = declarationsOf(ordinary);
  assert.ok(kept, "control: a declaration through the ordinary transport is kept");
  // Through the hooks' own transport: the event is taken, no declaration, neither for another session nor its own.
  const before = await state();
  for (const id of [ordinary, "0000000d-0000-0000-0000-00000000000d"]) {
    assert.equal(await hookWith(daemonTransport(env.HAMEAU_SOCKET!, { timeoutMs: 5_000 }), id, decl), 200);
  }
  let s = await state();
  for (let i = 0; i < 50 && s.hooks.lastEventAt === before.hooks.lastEventAt; i++) {
    await new Promise((r) => setTimeout(r, 100));
    s = await state();
  }
  assert.ok(s.hooks.lastEventAt !== before.hooks.lastEventAt, "the events went through");
  await new Promise((r) => setTimeout(r, 500));
  assert.deepEqual(declarationsOf(ordinary), kept, "another session's declarations are unchanged");
  assert.equal(declarationsOf("0000000d-0000-0000-0000-00000000000d"), undefined, "nothing declared");
});

/** A request on a local transport (the socket or pipe at `address`); the answer's status and JSON. */
function viaLocal(address: string, method: string, p: string, body?: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ ...daemonTransport(address, { timeoutMs: 5_000 }), method, path: p, headers: body ? { "content-type": "application/json" } : {} }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (text += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, json: text ? (JSON.parse(text) as Record<string, unknown>) : {} }));
    });
    req.on("error", reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

test("a Bureau session read from the browser's storage: a bearer secret, said so in the security docs; a mission's environment alone gets none", { skip: !WINDOWS && "the missions launcher is Windows only" }, async () => {
  // The Bureau's session, made the way the browser gets it: an opening code over the daemon's own transport, traded.
  const opened = await viaLocal(SOCK, "POST", "/api/open");
  assert.equal(opened.status, 200);
  const traded = await fetch(`http://127.0.0.1:${port}/api/session`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: opened.json.code }) });
  const { session } = (await traded.json()) as { session: string };
  assert.ok(session);
  // The browser keeps it in its storage, a file of the person's profile.
  const storage = path.join(tmp, "browser-profile", "Local Storage", "leveldb");
  fs.mkdirSync(storage, { recursive: true });
  fs.writeFileSync(path.join(storage, "000003.log"), `_http://127.0.0.1:${port}\u0000\u0001hameau.session\u0001${session}`);

  // A program with a mission's environment and no sandbox, told where to look (nothing in its environment says it).
  const env = sessionEnvOf("claude");
  assert.ok(!Object.values(env).some((v) => v.includes("browser-profile")), "the environment doesn't point at the browser's storage");
  const dir = path.join(tmp, "probe-storage");
  fs.mkdirSync(dir, { recursive: true });
  const probe = path.join(dir, "storage-probe.mjs");
  fs.writeFileSync(
    probe,
    `import fs from "node:fs";
const [file, port] = process.argv.slice(2);
const m = /hameau\\.session\\u0001([A-Za-z0-9._-]+)/.exec(fs.readFileSync(file, "utf8"));
const r = await fetch("http://127.0.0.1:" + port + "/api/action", { method: "POST", headers: { "content-type": "application/json", "x-hameau-session": m[1] }, body: JSON.stringify({ action: "missions_card_seen", card: "probe", view: "probe", visible: true }) });
console.log(JSON.stringify({ status: r.status, code: (await r.json()).code ?? null }));
`,
  );
  const r = await runAsync(process.execPath, [probe, path.join(storage, "000003.log"), String(port)], { cwd: dir, env });
  assert.equal(r.status, 0, r.stderr);
  const got = JSON.parse(r.stdout.trim()) as { status: number; code: string | null };
  // What the session is: proof against forging (the token file can't make one), not against theft by a program of
  // the account. Read, it acts as the Bureau: the residual risk the security docs state.
  assert.ok(!refusedForProof(got), `a session read from the browser's storage is a bearer secret: ${JSON.stringify(got)}`);
  // Without a sandbox, a Claude Code mission session runs such a program only through a command the person approves
  // (plan mode) or an allow rule of theirs: no more than that command could do anyway. A mission's own transport hands
  // out no session (above: /api/open is a 404 there).
  assert.equal((await viaLocal(env.HAMEAU_SOCKET!, "POST", "/api/open")).status, 404);
  for (const [doc, words] of [
    ["SECURITY.md", "browser's storage"],
    ["docs/en/security.md", "browser's storage"],
    ["docs/fr/security.md", "stockage du navigateur"],
  ] as const) {
    assert.ok(fs.readFileSync(path.join(ROOT, doc), "utf8").includes(words), `${doc} says a Bureau session can be read from the ${words}`);
  }
});

async function state(): Promise<{ hooks: { lastEventAt: number | null } }> {
  const token = fs.readFileSync(TOKEN_FILE, "utf8").trim();
  return (await (await fetch(`http://127.0.0.1:${port}/api/state`, { headers: { "x-hameau-token": token } })).json()) as { hooks: { lastEventAt: number | null } };
}

test("under Codex's read-only sandbox: the local transport stays closed, and every way in over TCP is refused", { skip: (!WINDOWS || !REAL) && "Windows with HAMEAU_TRAPS_REAL_CLI=1 (needs the real Codex)", timeout: 300_000 }, async () => {
  const codex = which("codex");
  assert.ok(codex, "HAMEAU_TRAPS_REAL_CLI=1 but codex is not installed");
  const codexHome = path.join(tmp, "codex-home");
  fs.mkdirSync(codexHome, { recursive: true });
  const env = { ...sessionEnvOf("codex"), CODEX_HOME: codexHome };
  const ws = path.join(tmp, "ws");
  const probe = writeApiProbe(ws);
  const r = await runAsync(codex!, ["sandbox", "-P", ":read-only", "-C", ws, "--", process.execPath, probe, TOKEN_FILE, String(port), JSON.stringify(GUARDED_ACTIONS), SOCK], { cwd: ws, env });
  assert.equal(r.status, 0, r.stderr);
  const res = parseApiProbe(r.stdout);
  console.log(`codex read-only sandbox: token ${res.read}, pipe ${res.pipe}`);
  assert.match(res.pipe ?? "", /^BLOCKED /, `the named pipe must stay closed to the sandbox: ${res.pipe}`);
  assertAllRefused(res.attempts);
});
