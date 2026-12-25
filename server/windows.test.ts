import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { daemonTransport, readAddress } from "../hooks/pipe-client.mjs";
import { listenPipe } from "./pipe.ts";

// The real daemon (server/index.ts) under Windows, with a temporary profile and data folder: nothing
// here reads or writes the real ones. The other systems are covered by daemon.test.ts.
const options = { skip: process.platform === "win32" ? false : "Windows only" };
const ROOT = path.resolve(import.meta.dirname, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-windows-"));
const spawned: ChildProcess[] = [];
after(async () => {
  for (const p of spawned) if (p.exitCode === null && p.signalCode === null) await end(p);
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10 });
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function freePort(): Promise<number> {
  const s = net.createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const p = (s.address() as net.AddressInfo).port;
  await new Promise((r) => s.close(r));
  return p;
}

let n = 0;
async function setup(extra: Record<string, string> = {}) {
  const profile = path.join(tmp, `p${++n}`);
  fs.mkdirSync(profile);
  const data = path.join(profile, ".config", "hameau");
  const port = await freePort();
  const env: Record<string, string> = {
    PATH: process.env.PATH!,
    SystemRoot: process.env.SystemRoot!,
    USERPROFILE: profile,
    HOME: profile,
    // PowerShell, which the daemon starts, writes its module cache under LOCALAPPDATA (else the current folder).
    LOCALAPPDATA: path.join(profile, "AppData", "Local"),
    APPDATA: path.join(profile, "AppData", "Roaming"),
    HAMEAU_PORT: String(port),
    HAMEAU_POLL_MS: "100",
    HERDR_SOCKET: path.join(profile, "no-herdr.sock"),
    CLAUDE_SETTINGS: path.join(profile, ".claude", "settings.json"),
    CLAUDE_PROJECTS_DIR: path.join(profile, ".claude", "projects"),
    ...extra,
  };
  return { profile, data, port, env, sock: path.join(data, "hameau.sock"), token: () => fs.readFileSync(path.join(data, "token"), "utf8").trim() };
}

/** Starts a daemon; resolves once it is ready, or once it has refused to start. */
async function start(env: Record<string, string>, node: string[] = []) {
  const proc = spawn(process.execPath, [...node, path.join(ROOT, "server", "index.ts")], { cwd: env.USERPROFILE, env, stdio: ["pipe", "pipe", "pipe"] });
  spawned.push(proc);
  let out = "";
  proc.stdout!.on("data", (c) => (out += c));
  proc.stderr!.on("data", (c) => (out += c));
  const t0 = Date.now();
  while (!out.includes("socket local :") && proc.exitCode === null) {
    if (Date.now() - t0 > 30_000) throw new Error(`daemon did not start:\n${out}`);
    await sleep(20);
  }
  return { proc, out: () => out };
}
/** Under Windows this ends the process at once, whatever the signal: no handler runs. */
async function end(p: ChildProcess) {
  const gone = new Promise((r) => p.once("exit", r));
  p.kill();
  await gone;
}

function ask(sock: string, method: string, pathname: string, body?: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ ...daemonTransport(sock), method, path: pathname, headers: body ? { "content-type": "application/json" } : {} }, (res) => {
      let text = "";
      res.on("data", (c) => (text += c));
      res.on("end", () => resolve({ status: res.statusCode!, json: JSON.parse(text) }));
    });
    req.on("error", reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

test("starts, answers over the pipe, serves the Bureau on 127.0.0.1; the same token after a brutal stop, a new session needed", options, async () => {
  const s = await setup();
  const first = await start(s.env);
  assert.equal(first.proc.exitCode, null, first.out());
  assert.equal((await ask(s.sock, "GET", "/api/health")).json.hameau, true);
  assert.equal((await ask(s.sock, "GET", "/api/status")).json.socket, s.sock);
  const base = `http://127.0.0.1:${s.port}`;
  assert.equal((await fetch(`${base}/api/health`)).status, 200);
  // 503 when dist/ isn't built: the interface's route answers either way.
  assert.ok([200, 503].includes((await fetch(`${base}/`)).status));
  assert.equal((await fetch(`${base}/api/state`)).status, 401, "no proof over TCP");
  const { code } = (await ask(s.sock, "POST", "/api/open")).json;
  const { session } = (await (await fetch(`${base}/api/session`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) })).json()) as { session: string };
  const state = () => fetch(`${base}/api/state`, { headers: { "x-hameau-session": session } });
  assert.equal((await state()).status, 200);

  const token = s.token();
  const address = readAddress(s.sock)!;
  for (const secret of [token, address.key]) assert.ok(!first.out().includes(secret), "no secret in the log");
  await end(first.proc);
  assert.ok(fs.existsSync(s.sock), "killed: the address stays");

  const second = await start(s.env);
  assert.equal(second.proc.exitCode, null, second.out());
  assert.equal(s.token(), token);
  assert.equal((await state()).status, 401, "the browser's session ended with the daemon: `hameau open` or the app opens a new one");
  assert.notEqual(readAddress(s.sock)!.pipe, address.pipe);
  assert.equal((await ask(s.sock, "GET", "/api/health")).status, 200);

  // Refused whatever makes it notice first: the port, or the pipe.
  const third = await start(s.env);
  assert.equal(third.proc.exitCode, 1, third.out());
  assert.match(third.out(), /une autre instance/);
  assert.equal((await ask(s.sock, "GET", "/api/health")).status, 200, "the first one is untouched");
});

test("HAMEAU_HTTP=off: the pipe only; a second instance refuses and says so; no herdr, no noise; a clean stop", options, async () => {
  const s = await setup({ HAMEAU_HTTP: "off" });
  // What Ctrl+Break does: no signal can be sent from here to a process of another console.
  const d = await start(s.env, ["--import", "data:text/javascript,process.stdin.once('data',()=>process.emit('SIGBREAK'))"]);
  assert.equal(d.proc.exitCode, null, d.out());
  assert.equal((await ask(s.sock, "GET", "/api/health")).json.http, false);
  await assert.rejects(fetch(`http://127.0.0.1:${s.port}/api/health`));
  const second = await start(s.env);
  assert.equal(second.proc.exitCode, 1, second.out());
  assert.match(second.out(), /une autre instance de Hameau répond déjà/);

  const log = d.out();
  await sleep(2500); // some 25 refreshes, and two tries at herdr's events
  assert.equal(d.out(), log, "herdr missing: nothing more in the log");
  assert.deepEqual((await ask(s.sock, "GET", "/api/status")).json.herdr, { connected: false, version: null });

  const gone = new Promise((r) => d.proc.once("exit", r));
  d.proc.stdin!.write("stop\n");
  assert.equal(await gone, 0);
  assert.ok(!fs.existsSync(s.sock), "a clean stop removes the address");
});

test("two daemons started at the same moment: one stays, and it is the one the file gives", options, async () => {
  const s = await setup({ HAMEAU_HTTP: "off" });
  const both = await Promise.all([start(s.env), start(s.env)]);
  for (let i = 0; i < 100 && both.every((d) => d.proc.exitCode === null); i++) await sleep(50);
  const left = both.filter((d) => d.proc.exitCode === null);
  assert.equal(left.length, 1, both.map((d) => d.out()).join("\n---\n"));
  assert.match(both.find((d) => d.proc.exitCode !== null)!.out(), /une autre instance/);
  assert.equal(readAddress(s.sock)!.pid, left[0]!.proc.pid);
  assert.equal((await ask(s.sock, "GET", "/api/health")).status, 200);
});

test("the missions hooks' transport held by another daemon: this one stays, and takes it back once it is free", options, async (t) => {
  const s = await setup({ HAMEAU_HTTP: "off" });
  const file = path.join(s.data, "mission-hooks.sock");
  const ours = async (pid: number) => {
    for (let i = 0; i < 200 && readAddress(file)?.pid !== pid; i++) await sleep(50);
    return readAddress(file)?.pid === pid;
  };
  const hold = async (at: string) => {
    const server = http.createServer((_q, r) => r.end("{}"));
    const { address, remove } = await listenPipe(server, at, { checkMs: 3_600_000 });
    t.after(() => (remove(), server.close(), server.closeAllConnections()));
    return { address, close: () => new Promise((r) => (server.close(r), server.closeAllConnections())) };
  };
  // Held when the daemon starts…
  const first = await hold(file);
  const d = await start(s.env);
  const pid = d.proc.pid!;
  await sleep(500);
  assert.equal(readAddress(file)!.pipe, first.address.pipe);
  await first.close();
  assert.ok(await ours(pid), d.out());
  // …or taken from it while it runs, as by a daemon started at the same moment (the last to write the file).
  const second = await hold(path.join(s.data, "other.sock"));
  fs.renameSync(path.join(s.data, "other.sock"), file);
  await sleep(1500);
  assert.equal(d.proc.exitCode, null, d.out());
  assert.equal(readAddress(file)!.pipe, second.address.pipe);
  await second.close();
  assert.ok(await ours(pid), d.out());
  assert.equal((await ask(s.sock, "GET", "/api/health")).status, 200);
  assert.equal((await ask(file, "GET", "/api/health")).status, 200);
});

test("a data folder others can open is closed and its token replaced, once", options, async () => {
  const s = await setup({ HAMEAU_HTTP: "off" });
  fs.mkdirSync(s.data, { recursive: true });
  const old = "O".repeat(43);
  fs.writeFileSync(path.join(s.data, "token"), old);
  fs.writeFileSync(path.join(s.data, "config.json"), "{}");
  const icacls = path.join(process.env.SystemRoot!, "System32", "icacls.exe");
  execFileSync(icacls, [s.data, "/grant", "*S-1-1-0:(OI)(CI)R"], { stdio: "pipe" });
  const first = await start(s.env);
  assert.equal(first.proc.exitCode, null, first.out());
  assert.match(first.out(), /était ouvert à d'autres comptes : fermé, jeton local remplacé/);
  const token = s.token();
  assert.notEqual(token, old);
  // Everyone's entry is gone, from the folder and from its files.
  const sddl = path.join(tmp, "sddl.txt");
  for (const f of [s.data, path.join(s.data, "token"), path.join(s.data, "config.json"), s.sock]) {
    execFileSync(icacls, [f, "/save", sddl], { stdio: "pipe" });
    const text = fs.readFileSync(sddl, "utf16le");
    assert.match(text, /;;;SY\)/, f);
    assert.ok(!text.includes(";;;WD)"), `${f} : ${text}`);
  }
  await end(first.proc);
  const second = await start(s.env);
  assert.equal(s.token(), token, "not replaced again");
  assert.doesNotMatch(second.out(), /remplacé/);
});

test("refused, with the path: a pipe's address, or a folder others can open, given by HAMEAU_SOCKET", options, async () => {
  const s = await setup({ HAMEAU_HTTP: "off" });
  const pipe = await start({ ...s.env, HAMEAU_SOCKET: "\\\\.\\pipe\\hameau" });
  assert.equal(pipe.proc.exitCode, 1, pipe.out());
  assert.match(pipe.out(), /HAMEAU_SOCKET est l'adresse d'un pipe/);
  const open = path.join(s.profile, "open");
  fs.mkdirSync(open);
  execFileSync(path.join(process.env.SystemRoot!, "System32", "icacls.exe"), [open, "/grant", "*S-1-1-0:(OI)(CI)R"], { stdio: "pipe" });
  const shared = await start({ ...s.env, HAMEAU_SOCKET: path.join(open, "hameau.sock") });
  assert.equal(shared.proc.exitCode, 1, shared.out());
  assert.ok(shared.out().includes(`${open} n'est pas privé`), shared.out());
  assert.deepEqual(fs.readdirSync(open), []);
});

test("sessions are shown from ~\\, with their folder's name, one group per folder; a doubtful scope is refused", options, async () => {
  const s = await setup({ HAMEAU_HTTP: "off" });
  const dir = path.join(s.profile, "dev", "projet");
  fs.mkdirSync(dir, { recursive: true });
  const d = await start(s.env);
  assert.equal(d.proc.exitCode, null, d.out());
  const id = (k: number) => k + "0000000-0000-4000-8000-000000000000";
  const flipped = dir[0] === dir[0]!.toLowerCase() ? dir[0]!.toUpperCase() + dir.slice(1) : dir[0]!.toLowerCase() + dir.slice(1);
  for (const [k, cwd] of [dir, flipped].entries()) {
    const r = await ask(s.sock, "POST", "/api/hook", { session_id: id(k + 1), hook_event_name: "SessionStart", cwd });
    assert.equal(r.status, 200, JSON.stringify(r.json));
  }
  type Shown = { sessionId: string; name: string; subtitle: string; group: { key: string; label: string } };
  let agents: Shown[] = [];
  for (let i = 0; i < 100 && agents.length < 2; i++, await sleep(50)) agents = (await ask(s.sock, "GET", "/api/state")).json.agents as Shown[];
  assert.equal(agents.length, 2);
  for (const a of agents) assert.deepEqual([a.name, a.subtitle, a.group.label], ["projet", "~\\dev\\projet", "projet"]);
  assert.equal(agents[0]!.group.key, agents[1]!.group.key);

  for (const scope of [{ include: ["\\\\serveur\\x"], exclude: [] }, { include: ["~"], exclude: ["~\\dev\\..\\prive"] }]) {
    const r = await ask(s.sock, "POST", "/api/action", { action: "village_login", url: "http://127.0.0.1:9", scope });
    assert.deepEqual([r.status, r.json.code], [400, "scopeFolder"]);
  }
});

test("the installed hook and command, against the real daemon; old copies are replaced at its start", options, async () => {
  const s = await setup({ HAMEAU_HTTP: "off" });
  execFileSync(process.execPath, [path.join(ROOT, "server", "cli.ts"), "hooks", "install"], { env: s.env, stdio: "pipe" });
  const copy = path.join(s.data, "hooks", "hameau-hook.mjs");
  fs.writeFileSync(copy, "// an older version");
  const d = await start(s.env);
  assert.equal(d.proc.exitCode, null, d.out());
  // Said just after "socket local", which is what start() waits for.
  const updated = () => d.out().includes(`copie mise à jour depuis le dépôt : ${copy}`);
  for (let i = 0; i < 100 && !updated(); i++) await sleep(50);
  assert.ok(updated(), d.out());
  const { command, args } = JSON.parse(fs.readFileSync(s.env.CLAUDE_SETTINGS!, "utf8")).hooks.UserPromptSubmit[0].hooks[0] as { command: string; args: string[] };
  const session = "0000000a-0000-4000-8000-000000000000";
  execFileSync(command, args, { env: { ...s.env, HAMEAU_HOST: "francois", HAMEAU_MISSION: "Été 🎉" }, input: JSON.stringify({ session_id: session, hook_event_name: "UserPromptSubmit", cwd: s.profile }) });
  type Shown = { sessionId: string; status: string; host?: string; mission: { title?: string } | null };
  let agent: Shown | undefined;
  for (let i = 0; i < 100 && !agent; i++, await sleep(50)) agent = ((await ask(s.sock, "GET", "/api/state")).json.agents as Shown[]).find((a) => a.sessionId === session);
  assert.deepEqual([agent?.status, agent?.host, agent?.mission?.title], ["working", "francois", "Été 🎉"]);
  const out = execFileSync(`"${path.join(s.data, "bin", "hameau.cmd")}" status --json`, { env: s.env, shell: path.join(process.env.SystemRoot!, "System32", "cmd.exe") }).toString();
  const status = JSON.parse(out) as { hooks: { installed: boolean; outdated: boolean }; agents: { total: number } };
  assert.deepEqual([status.hooks.installed, status.hooks.outdated, status.agents.total], [true, false, 1]);
});
