import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";

// The hook and the `hameau` command Windows runs, installed for real in a made-up profile, against
// fake daemons that ask for the mutual proof. The sh scripts of macOS and Linux: command.test.ts.
const WIN = process.platform === "win32";
const options = { skip: WIN ? false : "Windows only" };
const HOOKS = path.resolve(import.meta.dirname, "..", "hooks");
const CLI = path.resolve(import.meta.dirname, "cli.ts");
// A space, an accent, an apostrophe, a percent sign, an ampersand: what a path may hold.
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hameau-tools é & 100% l'")));
after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10 }));
const HOME = path.join(tmp, "home");
const DATA = path.join(HOME, ".config", "hameau");
const LOCAL_BIN = path.join(HOME, ".local", "bin");
const SETTINGS = path.join(HOME, ".claude", "settings.json");
fs.mkdirSync(LOCAL_BIN, { recursive: true });
const NODE_DIR = path.dirname(process.execPath);
const SYSTEM32 = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32");
const ENV: Record<string, string> = {
  PATH: [LOCAL_BIN, NODE_DIR, SYSTEM32].join(";"),
  PATHEXT: ".COM;.EXE;.BAT;.CMD",
  SystemRoot: process.env.SystemRoot ?? "",
  ComSpec: path.join(SYSTEM32, "cmd.exe"),
  USERPROFILE: HOME,
  HOME,
  CLAUDE_SETTINGS: SETTINGS,
  HAMEAU_SERVICE_NAME: "Hameau-test-none", // never this account's real task
};
const SESSION = "0000000c-0000-0000-0000-000000000000";
const TOKEN = "T0KEN".repeat(9).slice(0, 43);

const THEIRS = {
  model: "x",
  hooks: {
    PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: "C:/Users/x/other.cmd || echo {}", timeout: 10 }] }],
    Stop: [{ hooks: [{ type: "prompt", prompt: "Is the task done?" }] }, { hooks: [] }],
    SubagentStart: [{ hooks: [{ type: "command", command: "C:/node.exe", args: ["D:/tools/hook.mjs", "hameau"] }] }],
    TeammateIdle: [],
  },
};

interface Result {
  code: number;
  stdout: string;
  stderr: string;
  ms: number;
}
function run(file: string, args: string[], env: Record<string, string> = {}, stdin: string | Buffer = "", cwd = tmp): Promise<Result> {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const p = execFile(file, args, { cwd, env: { ...ENV, ...env } }, (err, stdout, stderr) => resolve({ code: err ? Number((err as { code?: number }).code ?? 1) : 0, stdout, stderr, ms: Date.now() - t0 }));
    p.stdin!.on("error", () => {});
    p.stdin!.end(stdin);
  });
}
const cli = (args: string[], env = {}) => run(process.execPath, [CLI, ...args], env);
/** As cmd runs what a person types. */
const cmd = (line: string, env = {}, cwd = tmp): Promise<Result> =>
  new Promise((resolve) => {
    const t0 = Date.now();
    execFile(line, { cwd, env: { ...ENV, ...env }, shell: ENV.ComSpec }, (err, stdout, stderr) => resolve({ code: err ? Number((err as { code?: number }).code ?? 1) : 0, stdout, stderr, ms: Date.now() - t0 }));
  });

interface Seen {
  url: string;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}
let n = 0;
/** A daemon that answers on its pipe, whose address is in the returned file. */
async function daemon(answer: (s: Seen) => [number, string] = () => [200, '{"ok":true}'], opts: { silent?: boolean } = {}) {
  const { requireProof } = await import("./pipe.ts");
  const seen: Seen[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const s = { url: req.url ?? "", headers: req.headers, body: Buffer.concat(chunks) };
      seen.push(s);
      if (opts.silent) return;
      const [status, text] = answer(s);
      res.writeHead(status).end(text);
    });
  });
  const address = { v: 1 as const, pipe: `\\\\.\\pipe\\hameau-${crypto.randomBytes(16).toString("hex")}`, key: crypto.randomBytes(32).toString("base64url"), pid: process.pid };
  requireProof(server, () => address);
  await new Promise<void>((r) => server.listen(address.pipe, r));
  const dir = path.join(tmp, `d${++n}`);
  fs.mkdirSync(dir);
  const file = path.join(dir, "hameau.sock");
  fs.writeFileSync(file, JSON.stringify(address));
  return { file, dir, address, seen, close: () => (server.close(), server.closeAllConnections()) };
}

/** Installed once, as a person does it, then used by the tests below. */
let installed: Promise<Result> | undefined;
function install(): Promise<Result> {
  return (installed ??= (async () => {
    fs.mkdirSync(path.dirname(SETTINGS), { recursive: true });
    fs.writeFileSync(SETTINGS, `\uFEFF${JSON.stringify(THEIRS, null, 2)}`);
    return cli(["hooks", "install"]);
  })());
}
type Entry = { type: string; command: string; args: string[]; timeout: number; async: boolean };
const ourEntry = (): Entry => {
  const all = JSON.parse(fs.readFileSync(SETTINGS, "utf8")).hooks.Stop as { hooks: Entry[] }[];
  return all.at(-1)!.hooks[0]!;
};
/** The hook, exactly as settings.json says to run it. */
async function hook(payload: string | Buffer, env: Record<string, string> = {}) {
  await install();
  const e = ourEntry();
  return run(e.command, e.args, env, payload);
}
const silent = (r: Result) => assert.deepEqual([r.code, r.stdout, r.stderr], [0, "", ""]);

test("install: an entry Claude Code starts without a shell, one per event, whatever is in the path", options, async () => {
  const r = await install();
  assert.equal(r.code, 0, r.stderr);
  const { HOOK_EVENTS } = await import("./sources/install.ts");
  const s = JSON.parse(fs.readFileSync(SETTINGS, "utf8"));
  const script = path.join(DATA, "hooks", "hameau-hook.mjs");
  for (const event of HOOK_EVENTS) assert.deepEqual(s.hooks[event].at(-1), { hooks: [{ type: "command", command: process.execPath, args: [script], timeout: 5, async: true }] }, event);
  assert.deepEqual(fs.readdirSync(path.join(DATA, "hooks")).sort(), ["hameau-hook.mjs", "pipe-client.mjs"]);
  // Again: replaced, not added.
  const before = fs.readFileSync(SETTINGS, "utf8");
  assert.equal((await cli(["hooks", "install"])).code, 0);
  assert.equal(fs.readFileSync(SETTINGS, "utf8"), before);
  assert.match((await cli(["hooks", "status"])).stdout, /^installés/);
});

test("the hook: the same bytes, the headers in UTF-8, a 19-digit clock", options, async () => {
  const d = await daemon();
  // Accents, emojis, quotes, a lone surrogate's escape, and spacing a JSON parser would have lost.
  const payload = `{ "session_id":"${SESSION}", "hook_event_name":"UserPromptSubmit","prompt":"L'été \\"spécial\\" 🎉👩‍💻 $(x) %PATH% \\ud83d\\n"}\n`;
  const t0 = Date.now();
  const r = await hook(payload, {
    HAMEAU_SOCKET: d.file,
    HAMEAU_MISSION: "Titre caché 🎉\r\nx-hameau-team: injectée\u0007",
    HAMEAU_HOST: "mon\r\nappli é",
    HAMEAU_AGENT_ID: "a1",
    HERDR_PANE_ID: "p1",
    HAMEAU_ROLE: "agent",
    HAMEAU_CONTROL: "piloted",
    HAMEAU_MANAGER: "m1",
    CLAUDE_PID: "4242",
  });
  d.close();
  silent(r);
  assert.equal(d.seen.length, 1);
  const { url, headers, body } = d.seen[0]!;
  assert.equal(url, "/api/hook");
  assert.equal(body.toString("utf8"), payload);
  const utf8 = (h: string) => Buffer.from(String(headers[`x-hameau-${h}`]), "latin1").toString("utf8");
  assert.equal(utf8("mission"), "Titre caché 🎉x-hameau-team: injectée");
  assert.equal(utf8("host"), "monappli é");
  assert.deepEqual(["agent", "pane", "pid", "role", "control", "manager"].map(utf8), ["a1", "p1", "4242", "agent", "piloted", "m1"]);
  assert.equal(headers["x-hameau-team"], undefined, "nothing injected, nothing empty sent");
  assert.equal(headers["x-hameau-token"], undefined);
  const at = String(headers["x-hameau-at"]);
  assert.match(at, /^\d{19}$/);
  const ms = Number(BigInt(at) / 1_000_000n);
  assert.ok(ms >= t0 - 50 && ms <= t0 + r.ms + 50, "the moment the hook started");
});

test("the hook: a large event arrives whole", options, async () => {
  const d = await daemon();
  const payload = JSON.stringify({ session_id: SESSION, hook_event_name: "PreToolUse", tool_input: { content: "é".repeat(1_500_000) } });
  silent(await hook(payload, { HAMEAU_SOCKET: d.file }));
  d.close();
  assert.ok(d.seen[0]!.body.equals(Buffer.from(payload)));
});

test("the hook's clock: events started one after the other keep their order", options, async () => {
  const d = await daemon();
  for (let i = 0; i < 5; i++) await hook(`{"i":${i}}`, { HAMEAU_SOCKET: d.file });
  d.close();
  const at = d.seen.map((s) => BigInt(String(s.headers["x-hameau-at"])));
  for (let i = 1; i < at.length; i++) assert.ok(at[i]! > at[i - 1]!);
});

test("daemon stopped, crashed, or an impostor in its place: the hook says nothing, sends nothing, ends with 0", options, async () => {
  const payload = JSON.stringify({ session_id: SESSION, hook_event_name: "PreToolUse", tool_input: { command: "cat secrets" } });
  // Someone on the TCP port, and someone holding the pipe's name.
  let tcp = 0;
  const port = net.createServer((c) => (tcp++, c.destroy()));
  await new Promise<void>((r) => port.listen(0, "127.0.0.1", r));
  const HAMEAU_PORT = String((port.address() as net.AddressInfo).port);
  const address = { v: 1, pipe: `\\\\.\\pipe\\hameau-${crypto.randomBytes(16).toString("hex")}`, key: crypto.randomBytes(32).toString("base64url"), pid: process.pid };
  let connections = 0;
  let bytes = "";
  const impostor = net.createServer((c) => {
    connections++;
    c.on("error", () => {});
    c.on("data", (b) => {
      bytes += b.toString("latin1");
      c.write(`HAMEAU/1 ${"A".repeat(43)} ${"A".repeat(43)}\n`);
    });
  });
  await new Promise<void>((r) => impostor.listen(address.pipe, r));
  const dir = path.join(tmp, "impostor");
  fs.mkdirSync(dir);
  const file = path.join(dir, "hameau.sock");
  const env = { HAMEAU_SOCKET: file, HAMEAU_PORT };
  try {
    silent(await hook(payload, env)); // no file: stopped cleanly
    fs.writeFileSync(file, "{ not an address");
    silent(await hook(payload, env));
    const gone = spawn(process.execPath, ["-e", ""]);
    await new Promise((r) => gone.once("exit", r));
    fs.writeFileSync(file, JSON.stringify({ ...address, pid: gone.pid }));
    silent(await hook(payload, env)); // crashed: the file stays, its process is gone
    assert.equal(connections, 0);
    fs.writeFileSync(file, JSON.stringify(address));
    const r = await hook(payload, env); // the number was reused, the name too
    silent(r);
    assert.ok(r.ms < 1500, `${r.ms} ms`);
    assert.equal(connections, 1);
    assert.match(bytes, /^HAMEAU\/1 [\w-]{43}\n$/, "a random nonce, nothing else");
    silent(await hook(payload, { ...env, HAMEAU_SOCKET: "\\\\.\\pipe\\hameau" }));
    const c = await run(process.execPath, [path.join(DATA, "bin", "hameau.mjs"), "mission", "clear"], { ...env, CLAUDE_CODE_SESSION_ID: SESSION });
    assert.equal(c.code, 1);
    assert.match(c.stderr, /^Hameau ne répond pas \(socket .*\) : lancez-le ou mettez-le à jour/);
    assert.equal(tcp, 0, "never the TCP port");
  } finally {
    impostor.close();
    port.close();
  }
});

test("the hook gives up after 2 s: a daemon that never answers, an input that never ends; a missing file is silent too", options, async () => {
  const d = await daemon(undefined, { silent: true });
  const slow = await hook("{}", { HAMEAU_SOCKET: d.file });
  silent(slow);
  assert.equal(d.seen.length, 1);
  assert.ok(slow.ms > 1500 && slow.ms < 3500, `${slow.ms} ms`);
  d.close();
  const e = ourEntry();
  const t0 = Date.now();
  const p = spawn(e.command, e.args, { env: ENV, stdio: ["pipe", "pipe", "pipe"] });
  p.stdin.write("{");
  assert.equal(await new Promise((r) => p.once("exit", r)), 0);
  assert.ok(Date.now() - t0 < 3500);
  const alone = path.join(tmp, "alone");
  fs.mkdirSync(alone);
  fs.copyFileSync(e.args[0]!, path.join(alone, "hameau-hook.mjs"));
  silent(await run(e.command, [path.join(alone, "hameau-hook.mjs")], {}, "{}"));
});

test("`where hameau` finds hameau.cmd, which runs the command and gives back its exit code", options, async () => {
  const r = await install();
  const link = path.join(LOCAL_BIN, "hameau.cmd");
  assert.ok(r.stdout.includes(`Commande hameau : ${link}`), r.stdout);
  const where = await cmd("where hameau");
  assert.equal(where.code, 0, where.stderr);
  assert.ok(where.stdout.split(/\r?\n/).some((l) => l.endsWith("\\.local\\bin\\hameau.cmd")), where.stdout);

  const summary = { hameau: true, protocol: "1.1", version: "0.6.0", http: false, port: null, socket: "C:\\x\\hameau.sock", herdr: { connected: false, version: null }, hooks: { installed: true, outdated: false, lastEventAt: 1 }, agents: { total: 2, working: 1, blocked: 1, done: 0, idle: 0, readOnly: 2 }, servers: [{ url: "https://team.example" }] };
  const d = await daemon(() => [200, JSON.stringify(summary)]);
  const json = await cmd("hameau status --json", { HAMEAU_SOCKET: d.file });
  assert.equal(json.code, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout), summary);
  const human = await cmd("hameau status", { HAMEAU_SOCKET: d.file });
  for (const want of [/^Hameau 0\.6\.0 \(protocole 1\.1\) : en marche/, /Bureau +coupé \(HAMEAU_HTTP=off\)/, /herdr +absent/, /hooks +installés/, /agents +2 \(au travail 1, en attente 1, en lecture seule 2\)/, /relié à +https:\/\/team\.example/]) assert.match(human.stdout, want);
  d.close();
  assert.ok(d.seen.every((s) => s.url === "/api/status"));

  const down = await cmd("hameau status --json");
  assert.equal(down.code, 1);
  assert.deepEqual(JSON.parse(down.stdout), { hameau: false, socket: path.join(DATA, "hameau.sock") });
  assert.equal((await cmd("hameau status")).code, 1);
  assert.equal((await cmd("hameau mission --title")).code, 2);
  assert.equal((await cmd("hameau whoami")).code, 1);
  assert.equal((await cmd("hameau whoami", { CLAUDE_CODE_SESSION_ID: SESSION })).stdout.trim(), SESSION);
  const usage = await cmd("hameau");
  assert.equal(usage.code, 0);
  assert.match(usage.stdout, /hameau mission clear/);
});

test("a node planted in the current folder is never run by hameau.cmd", options, async () => {
  await install();
  const repo = path.join(tmp, "planted");
  fs.mkdirSync(repo);
  fs.writeFileSync(path.join(repo, "node.cmd"), "@echo PLANTED\r\n");
  const r = await cmd("hameau whoami", { CLAUDE_CODE_SESSION_ID: SESSION }, repo);
  assert.equal(r.stdout.trim(), SESSION);
});

test("mission and forget: values as given, the same errors as the sh command", options, async () => {
  await install();
  const script = path.join(DATA, "bin", "hameau.mjs");
  const d = await daemon();
  const env = { HAMEAU_SOCKET: d.file, CLAUDE_CODE_SESSION_ID: SESSION };
  const title = `L'été "spécial" 🎉 $(x) & %PATH%\nligne 2`;
  const r = await run(process.execPath, [script, "mission", "--title", title, "--field", "Branche=feat/x=y", "--field", "B=2"], env);
  assert.deepEqual([r.code, r.stdout, r.stderr], [0, '{"ok":true}\n', ""]);
  const form = (i: number) => new URLSearchParams(d.seen[i]!.body.toString());
  assert.equal(d.seen[0]!.url, "/api/declare");
  assert.equal(form(0).get("title"), title);
  assert.deepEqual(form(0).getAll("field"), ["Branche=feat/x=y", "B=2"]);
  assert.equal(form(0).get("session"), SESSION);
  await run(process.execPath, [script, "mission", "clear"], env);
  await run(process.execPath, [script, "forget", "--session", "other-session"], env);
  assert.equal(form(1).get("clear_mission"), "1");
  assert.deepEqual([form(2).get("forget"), form(2).get("session")], ["1", "other-session"]);
  for (const [args, code, message] of [
    [["mission", "--title"], 2, /valeur manquante après --title/],
    [["mission", "--nope"], 2, /option inconnue : --nope/],
    [["link", "--include", "x"], 2, /adresse du serveur d'équipe/],
    [["link", "https://s.example"], 2, /choisis les dossiers/],
    [["link", "https://s.example", "--include", "x\ny"], 2, /caractère de contrôle refusé/],
  ] as const) {
    const bad = await run(process.execPath, [script, ...args], env);
    assert.equal(bad.code, code, args.join(" "));
    assert.match(bad.stderr, message);
  }
  assert.match((await run(process.execPath, [script, "mission", "clear"], { HAMEAU_SOCKET: d.file })).stderr, /pas de session/);
  assert.equal(d.seen.length, 3, "a refused command asks nothing");
  d.close();
  for (const s of d.seen) assert.ok(!JSON.stringify(s.headers).includes("x-hameau-token"));
});

test("in Git Bash, `hameau` runs the same command, and a text that starts with / stays as it is", { skip: options.skip || (fs.existsSync("C:\\Program Files\\Git\\bin\\bash.exe") ? false : "no Git Bash here") }, async () => {
  await install();
  const d = await daemon();
  const r = await run("C:\\Program Files\\Git\\bin\\bash.exe", ["-c", `hameau mission --title "/login échoue" --link https://x.example/1 && hameau status >/dev/null`], { HAMEAU_SOCKET: d.file, CLAUDE_CODE_SESSION_ID: SESSION });
  d.close();
  assert.equal(r.code, 0, r.stderr);
  const form = new URLSearchParams(d.seen[0]!.body.toString());
  assert.deepEqual([form.get("title"), form.get("link")], ["/login échoue", "https://x.example/1"]);
});

/** NODE_OPTIONS that write down in `log` every program a script starts, instead of starting it. */
function spyOn(log: string): string {
  const spy = `import cp from "node:child_process"; import fs from "node:fs"; import { syncBuiltinESMExports } from "node:module";
    const note = (file, args, o) => fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ file, args, page: o?.env?.HAMEAU_PAGE ?? null, env: JSON.stringify(o?.env ?? {}) }) + "\\n");
    cp.spawnSync = (...a) => (note(...a), { status: 0 }); cp.spawn = (...a) => (note(...a), { unref() {} });
    for (const f of ["exec", "execSync", "execFile", "execFileSync", "fork"]) cp[f] = (...a) => { note(f, a); throw new Error("not expected"); };
    syncBuiltinESMExports();`;
  return `--import data:text/javascript,${encodeURIComponent(spy).replace(/'/g, "%27")}`;
}

test("no program is started, so no value is ever on a command line: the hook, mission, forget, status", options, async () => {
  await install();
  const log = path.join(tmp, "none.jsonl");
  const d = await daemon((s) => [200, s.url === "/api/status" ? '{"hameau":true,"agents":{},"hooks":{}}' : '{"ok":true}']);
  const env = { HAMEAU_SOCKET: d.file, CLAUDE_CODE_SESSION_ID: SESSION, HAMEAU_MISSION: "Titre caché", NODE_OPTIONS: spyOn(log) };
  // The spy does see what a script starts.
  await run(process.execPath, ["-e", "require('node:child_process').spawnSync('x', ['y'])"], env);
  assert.match(fs.readFileSync(log, "utf8"), /"file":"x"/);
  fs.rmSync(log);
  silent(await hook(JSON.stringify({ session_id: SESSION, hook_event_name: "Stop" }), env));
  const script = path.join(DATA, "bin", "hameau.mjs");
  for (const args of [["mission", "--title", "Mission secrète"], ["forget"], ["status"]]) assert.equal((await run(process.execPath, [script, ...args], env)).code, 0, args[0]);
  d.close();
  assert.deepEqual(d.seen.map((s) => s.url), ["/api/hook", "/api/declare", "/api/declare", "/api/status"]);
  assert.ok(!fs.existsSync(log), "nothing started");
});

test("link: the code, then the confirmation; a refusal says why", options, async () => {
  await install();
  const script = path.join(DATA, "bin", "hameau.mjs");
  const link = ["link", "https://s.example", "--include", "~\\dev\\é", "--exclude", "E:\\rh", "--name", "Le grenier"];
  let polls = 0;
  const d = await daemon((s) => {
    if (s.url === "/api/action") return [200, JSON.stringify({ ok: true, result: { code: "ABCD-1234", uri: "https://s.example/device?code=ABCD-1234" } })];
    return [200, JSON.stringify({ village: ++polls < 2 ? { links: [], pending: { code: "x" }, error: null } : { links: [{ url: "https://s.example" }], pending: null, error: null } })];
  });
  const r = await run(process.execPath, [script, ...link], { HAMEAU_SOCKET: d.file, HAMEAU_LINK_POLL_S: "0" });
  d.close();
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Code : ABCD-1234\nSaisis-le sur : https:\/\/s\.example\/device\?code=ABCD-1234/);
  assert.match(r.stdout, /Machine reliée à https:\/\/s\.example/);
  assert.deepEqual(JSON.parse(d.seen[0]!.body.toString()), { action: "village_login", url: "https://s.example", name: "Le grenier", scope: { include: ["~\\dev\\é"], exclude: ["E:\\rh"] } });

  const no = await daemon((s) => (s.url === "/api/action" ? [200, '{"ok":true,"result":{"code":"C","uri":"https://s.example/d"}}'] : [200, '{"village":{"links":[],"pending":null,"error":"code expiré"}}']));
  const expired = await run(process.execPath, [script, ...link], { HAMEAU_SOCKET: no.file, HAMEAU_LINK_POLL_S: "0" });
  no.close();
  assert.deepEqual([expired.code, expired.stderr.trim()], [1, "liaison non faite : code expiré"]);
  const refuses = await daemon(() => [400, '{"code":"insecureVillage"}']);
  const refused = await run(process.execPath, [script, ...link], { HAMEAU_SOCKET: refuses.file });
  refuses.close();
  assert.deepEqual([refused.code, /le démon refuse \(400\)/.test(refused.stderr)], [1, true]);
});

test("open: the code is in a page next to the address file, on no command line; another address is refused", options, async () => {
  await install();
  const code = "C".repeat(43);
  const url = `http://127.0.0.1:7477/#open=${code}`;
  // Every program the command starts is written down instead.
  const log = path.join(tmp, "started.jsonl");
  const NODE_OPTIONS = spyOn(log);
  for (const args of [[path.join(DATA, "bin", "hameau.mjs"), "open"], [CLI, "open"]]) {
    fs.rmSync(log, { force: true });
    const d = await daemon(() => [200, JSON.stringify({ code, url })]);
    const r = await run(process.execPath, args, { HAMEAU_SOCKET: d.file, NODE_OPTIONS });
    d.close();
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(d.seen.map((s) => s.url), ["/api/open"]);
    const started = fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { file: string; args: string[]; page: string | null; env: string });
    assert.ok(started.every((s) => !JSON.stringify(s).includes(code)), "never an argument, never in the environment");
    const opener = started.find((s) => s.page)!;
    assert.ok(opener.file.toLowerCase().startsWith(SYSTEM32.toLowerCase()), opener.file);
    assert.equal(path.dirname(path.dirname(opener.page!)), d.dir);
    assert.ok(fs.readFileSync(opener.page!, "utf8").includes(`location.replace("${url}")`));
    assert.ok(!(r.stdout + r.stderr).includes(code));
  }
  for (const bad of ["http://evil.example/#open=" + code, "javascript:alert(1)", 'http://127.0.0.1:7420/#open=x");alert(1);//']) {
    const d = await daemon(() => [200, JSON.stringify({ code, url: bad })]);
    const r = await run(process.execPath, [path.join(DATA, "bin", "hameau.mjs"), "open"], { HAMEAU_SOCKET: d.file, NODE_OPTIONS });
    d.close();
    assert.equal(r.code, 1);
    assert.match(r.stderr, /adresse d'ouverture invalide/);
  }
});

test("copies from another version are put back at start, missing ones are not created; what no longer runs is reported", options, async () => {
  const { refreshInstalledCopies, outdatedHookScripts } = await import("./sources/install.ts");
  const dir = path.join(tmp, "copies");
  const targets = { hook: path.join(dir, "hooks", "hameau-hook.mjs"), command: path.join(dir, "bin", "hameau.cmd") };
  fs.mkdirSync(path.dirname(targets.hook), { recursive: true });
  assert.deepEqual(refreshInstalledCopies(HOOKS, targets), []);
  fs.writeFileSync(targets.hook, "// edited");
  assert.deepEqual(refreshInstalledCopies(HOOKS, targets), [path.join(dir, "hooks", "pipe-client.mjs"), targets.hook]);
  assert.deepEqual(refreshInstalledCopies(HOOKS, targets), [], "idempotent");
  assert.ok(!fs.existsSync(targets.command));
  fs.mkdirSync(path.dirname(targets.command));
  fs.writeFileSync(targets.command, "@echo old\r\n");
  assert.equal(refreshInstalledCopies(HOOKS, targets).length, 5);
  assert.ok(!fs.readFileSync(path.join(dir, "bin", "hameau"), "utf8").includes("\r"), "Git Bash wants plain line breaks");

  const file = path.join(dir, "settings.json");
  const settings = (h: object) => fs.writeFileSync(file, JSON.stringify({ hooks: { Stop: [{ hooks: [h] }] } }));
  const entry = { type: "command", command: process.execPath, args: [targets.hook] };
  settings(entry);
  assert.deepEqual(outdatedHookScripts(file), []);
  settings({ ...entry, command: "C:\\gone\\node.exe" });
  assert.deepEqual(outdatedHookScripts(file), [targets.hook]);
  settings({ ...entry, args: [path.join(dir, "gone", "hameau-hook.mjs")] });
  assert.equal(outdatedHookScripts(file).length, 1);
  settings({ type: "command", command: "'/Users/lou/.config/hameau/hooks/hameau-hook.sh'" });
  assert.deepEqual(outdatedHookScripts(file), ["/Users/lou/.config/hameau/hooks/hameau-hook.sh"], "the sh script can't run here");
});

test("the PATH: nothing written outside it, nothing of someone else's replaced, and what to add is said", options, async () => {
  const { linkWindowsCommand, windowsCommandNote, windowsLinks } = await import("./sources/windows-install.ts");
  const home = path.join(tmp, "path-home");
  const bin = path.join(home, ".local", "bin");
  const command = path.join(home, ".config", "hameau", "bin", "hameau.cmd");
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(path.dirname(command), { recursive: true });
  fs.writeFileSync(command, "");
  const other = path.join(tmp, "other-bin");
  fs.mkdirSync(other);
  // ~/.local/bin isn't in the PATH: a file there would help nobody.
  linkWindowsCommand(command, SYSTEM32, home);
  assert.deepEqual(fs.readdirSync(bin), []);
  assert.match(windowsCommandNote(command, SYSTEM32, home), /pas encore trouvable.*ajoute ce dossier à ton PATH/);
  assert.ok(windowsCommandNote(command, SYSTEM32, home).endsWith(path.dirname(command)));
  // The command's own folder is there already.
  linkWindowsCommand(command, `${bin};"${path.dirname(command)}\\"`, home);
  assert.deepEqual(fs.readdirSync(bin), []);
  assert.equal(windowsCommandNote(command, path.dirname(command), home), `Commande hameau : ${command}`);
  // Someone else's.
  fs.writeFileSync(path.join(bin, "hameau.exe"), "MZ");
  linkWindowsCommand(command, bin, home);
  assert.deepEqual(fs.readdirSync(bin), ["hameau.exe"]);
  assert.match(windowsCommandNote(command, bin, home), /un autre hameau passe avant/);
  fs.rmSync(path.join(bin, "hameau.exe"));
  linkWindowsCommand(command, bin, home);
  assert.deepEqual(windowsLinks(command, home).map((f) => path.basename(f)).sort(), ["hameau", "hameau.cmd"]);
  // Ours, but for another data folder: not this one's to remove.
  assert.deepEqual(windowsLinks(path.join(home, "dev", "bin", "hameau.cmd"), home), []);
  // A data folder cmd can't spell in its code page: said, not written wrong.
  const accented = path.join(home, "données", "bin", "hameau.cmd");
  linkWindowsCommand(accented, bin, home);
  assert.deepEqual(windowsLinks(accented, home), []);
});

test("uninstall: refused while the daemon runs; then everything goes, the other tools' hooks are as before", options, async () => {
  await install();
  // The dated copies the installs made, and a token no tool ever read.
  fs.writeFileSync(path.join(DATA, "token"), TOKEN);
  const d = await daemon();
  fs.copyFileSync(d.file, path.join(DATA, "hameau.sock"));
  const busy = await cli(["uninstall", "--yes"]);
  d.close();
  assert.equal(busy.code, 1);
  assert.match(busy.stderr, /Hameau tourne encore/);
  assert.ok(fs.existsSync(path.join(DATA, "bin", "hameau.cmd")));
  const r = await cli(["uninstall", "--yes"]);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(SETTINGS, "utf8")), THEIRS);
  assert.deepEqual(fs.readdirSync(path.dirname(SETTINGS)), ["settings.json"]);
  assert.ok(!fs.existsSync(DATA));
  assert.deepEqual(fs.readdirSync(LOCAL_BIN), []);
});

test("the page: the address can't close its script, and its folder is the one forgotten later", options, async () => {
  const { openPage } = await import("../hooks/open-page.mjs");
  const dir = path.join(tmp, "page");
  fs.mkdirSync(dir);
  let forgotten = "";
  const { page, opened } = openPage("http://127.0.0.1:1/#open=</script>", dir, { open: () => false, forget: (d) => (forgotten = d) });
  assert.equal(opened, false);
  assert.equal(path.dirname(page), forgotten);
  assert.ok(!fs.readFileSync(page, "utf8").includes("open=</script>"));
});
