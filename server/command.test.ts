import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { COMMAND, HOOK, INTERPRETER, WINDOWS, leaveStaleSocket, listenLocal, posixOnly } from "./testkit.ts";

// The `hameau` command and the hook script, run for real against fake daemons: one on this system's
// local transport (the current daemon), one on TCP (an older daemon, or an impostor). The sh scripts
// on macOS and Linux, their Node versions under Windows: the same contract. What only concerns the
// Windows ones (their installation, cmd, the pipe) is in windows-tools.test.ts.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-command-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10 }));
const SESSION = "0000000c-0000-0000-0000-000000000000";
// A token in the usual place: the scripts must never read it, nor send it anywhere.
const TOKEN = "T0KEN".repeat(9).slice(0, 43);
const HOME = path.join(tmp, "home");
fs.mkdirSync(path.join(HOME, ".config", "hameau"), { recursive: true, mode: 0o700 });
fs.writeFileSync(path.join(HOME, ".config", "hameau", "token"), TOKEN + "\n", { mode: 0o600 });
let n = 0;

interface Seen {
  via: "socket" | "tcp";
  url: string;
  headers: http.IncomingHttpHeaders;
  raw: string;
}

interface Fake {
  socket?: boolean;
  tcp?: boolean;
  answer?: (s: Seen) => [number, string];
}

async function run(script: string, args: string[], fake: Fake, env: Record<string, string> = {}, stdin?: string) {
  const sock = path.join(tmp, `d${++n}.sock`);
  const seen: Seen[] = [];
  /** Every byte that reached the TCP port, raw: an impostor's view. */
  let tcpBytes = "";
  let tcpConnections = 0;
  const servers: (http.Server | net.Server)[] = [];
  const handler = (via: Seen["via"]) => (req: http.IncomingMessage, res: http.ServerResponse) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const s = { via, url: req.url ?? "", headers: req.headers, raw: body };
      seen.push(s);
      const [status, text] = fake.answer?.(s) ?? [200, '{"ok":true}'];
      res.writeHead(status).end(text);
    });
  };
  if (fake.socket) {
    const s = http.createServer(handler("socket"));
    await listenLocal(s, sock);
    servers.push(s);
  }
  let port = 1; // nothing listens there
  if (fake.tcp) {
    const h = http.createServer(handler("tcp"));
    const s = net.createServer((c) => {
      tcpConnections++;
      c.on("data", (d) => (tcpBytes += d.toString("latin1")));
      h.emit("connection", c);
    });
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    port = (s.address() as net.AddressInfo).port;
    servers.push(s, h);
  } else {
    const s = net.createServer();
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    port = (s.address() as net.AddressInfo).port;
    await new Promise((r) => s.close(r)); // free: connection refused
  }
  const t0 = Date.now();
  const out = await new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    const p = execFile(
      INTERPRETER,
      [script, ...args],
      { cwd: tmp, env: { PATH: process.env.PATH!, HOME, USERPROFILE: HOME, HAMEAU_PORT: String(port), HAMEAU_SOCKET: sock, CLAUDE_CODE_SESSION_ID: SESSION, ...env } },
      (err, stdout, stderr) => resolve({ code: err ? Number((err as { code?: number }).code ?? 1) : 0, stdout, stderr }),
    );
    // A script that refuses its options exits before reading stdin: writing to it then fails (EPIPE).
    p.stdin!.on("error", () => {});
    p.stdin!.end(stdin ?? "");
  });
  const ms = Date.now() - t0;
  // The hook sends in the background: give it a moment to arrive.
  if (script === HOOK) for (let i = 0; i < (fake.socket ? 40 : 6); i++) {
    if (seen.length) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  for (const s of servers) s.close();
  const form = seen[0] ? new URLSearchParams(seen[0].raw) : null;
  return { ...out, seen, form, tcpBytes, tcpConnections, ms };
}

const noToken = (r: { seen: Seen[]; tcpBytes: string }) => {
  for (const s of r.seen) {
    assert.equal(s.headers["x-hameau-token"], undefined);
    assert.ok(!JSON.stringify(s).includes(TOKEN), "the token must never be sent");
  }
  assert.ok(!r.tcpBytes.includes(TOKEN));
};

test("values arrive exactly as given, over the socket: quotes, dollars, ampersands", async () => {
  const title = `L'été "spécial" $(echo nope) & co`;
  const r = await run(COMMAND, ["mission", "--title", title, "--field", "Branche=feat/x=y", "--status", "en recette"], { socket: true, tcp: true });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(
    r.seen.map((s) => [s.via, s.url]),
    [["socket", "/api/declare"]],
    "nothing over TCP when the socket is there",
  );
  assert.equal(r.form!.get("title"), title);
  assert.equal(r.form!.get("field"), "Branche=feat/x=y");
  assert.equal(r.form!.get("status"), "en recette");
  assert.equal(r.form!.get("session"), SESSION);
  noToken(r);
});

test("a value spanning several lines is sent whole, and none of its lines is ever run", async () => {
  const bin = path.join(tmp, "bin");
  fs.mkdirSync(bin, { recursive: true });
  const marker = path.join(tmp, "ran");
  if (WINDOWS) fs.writeFileSync(path.join(bin, "pwned.cmd"), `@echo ran> "${marker}"\r\n`);
  else fs.writeFileSync(path.join(bin, "pwned"), `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o755 });
  const title = "Titre\npwned";
  const r = await run(COMMAND, ["mission", "--title", title], { socket: true }, { PATH: `${bin}${path.delimiter}${process.env.PATH}` });
  assert.ok(!fs.existsSync(marker), "a line of the title was run as a command");
  assert.equal(r.form!.get("title"), title);
});

test("forget, clear, and an option without its value", async () => {
  assert.equal((await run(COMMAND, ["forget"], { socket: true })).form!.get("forget"), "1");
  assert.equal((await run(COMMAND, ["mission", "clear"], { socket: true })).form!.get("clear_mission"), "1");
  const missing = await run(COMMAND, ["mission", "--title"], { socket: true });
  assert.notEqual(missing.code, 0);
  assert.equal(missing.form, null);
});

test("the scripts never read the token, never eval", () => {
  // Every system's, on every system.
  for (const f of ["hameau", "hameau-hook.sh", "hameau.mjs", "hameau-hook.mjs", "hameau.cmd", "hameau-gitbash"].map((n) => path.join(path.dirname(HOOK), n))) {
    const text = fs.readFileSync(f, "utf8");
    assert.ok(!text.includes("x-hameau-token"), f);
    assert.ok(!/HAMEAU_TOKEN_FILE|\.config\/hameau\/token|["'`]token["'`]/.test(text), `${f} must not read the token file`);
    // The two others only start hameau.mjs.
    if (!/hameau\.cmd$|gitbash$/.test(f)) assert.ok(text.includes(f.endsWith(".mjs") ? "pipe-client.mjs" : "--unix-socket"), f);
    assert.ok(!/(^|[;&|(]) *eval |\beval\(|new Function/m.test(text), "no eval");
  }
});

test("IMPOSTOR: daemon down, someone listens on the TCP port: the command, the hook and open never connect to it", async () => {
  const cmd = await run(COMMAND, ["mission", "clear"], { tcp: true });
  assert.notEqual(cmd.code, 0);
  assert.match(cmd.stderr, /Hameau ne répond pas \(socket .*\) : lancez-le ou mettez-le à jour/);
  const hook = await run(HOOK, [], { tcp: true }, {}, JSON.stringify({ session_id: SESSION, hook_event_name: "PreToolUse", tool_input: { command: "cat secrets" } }));
  assert.equal(hook.code, 0);
  assert.equal(hook.stdout + hook.stderr, "", "the hook stays silent");
  const open = await run(COMMAND, ["open"], { tcp: true });
  assert.notEqual(open.code, 0);
  for (const r of [cmd, hook, open]) {
    assert.equal(r.tcpConnections, 0, "no connection at all to the TCP port");
    assert.equal(r.seen.length, 0);
  }
});

test("a socket file nobody answers on (daemon crashed): the hook drops the event silently and fast, the command says so", async () => {
  const stale = path.join(tmp, "stale.sock");
  leaveStaleSocket(stale);
  const hook = await run(HOOK, [], { tcp: true }, { HAMEAU_SOCKET: stale }, JSON.stringify({ session_id: SESSION, hook_event_name: "Stop" }));
  assert.equal(hook.code, 0);
  assert.equal(hook.stdout + hook.stderr, "");
  assert.ok(hook.ms < 1500, `hook took ${hook.ms} ms`);
  assert.equal(hook.tcpConnections, 0);
  const cmd = await run(COMMAND, ["forget"], { tcp: true }, { HAMEAU_SOCKET: stale });
  assert.notEqual(cmd.code, 0);
  assert.match(cmd.stderr, /Hameau ne répond pas/);
  assert.equal(cmd.tcpConnections, 0);
});

test("nothing listens anywhere: the hook stays silent and fast, the command says Hameau does not answer", async () => {
  const hook = await run(HOOK, [], {}, {}, JSON.stringify({ session_id: SESSION, hook_event_name: "Stop" }));
  assert.equal(hook.code, 0);
  assert.equal(hook.stdout + hook.stderr, "");
  assert.ok(hook.ms < 1500, `hook took ${hook.ms} ms`);
  const cmd = await run(COMMAND, ["forget"], {});
  assert.notEqual(cmd.code, 0);
  assert.match(cmd.stderr, /Hameau ne répond pas/);
});

test("the hook goes over the socket when it is there", async () => {
  const payload = JSON.stringify({ session_id: SESSION, hook_event_name: "PreToolUse" });
  const r = await run(HOOK, [], { socket: true, tcp: true }, { HAMEAU_MISSION: "M", HAMEAU_HOST: "francois" }, payload);
  assert.deepEqual(
    r.seen.map((s) => s.via),
    ["socket"],
  );
  assert.equal(r.seen[0]!.raw, payload);
  assert.equal(r.seen[0]!.headers["x-hameau-mission"], "M");
  assert.equal(r.seen[0]!.headers["x-hameau-host"], "francois");
  // When the event happened, for the daemon to put late events back in order (review A2): the
  // script's clock in nanoseconds where `date` has them, else whatever `date` printed (ignored).
  const at = String(r.seen[0]!.headers["x-hameau-at"] ?? "");
  assert.match(at, /^\d{10}/);
  if (/^\d{19}$/.test(at)) assert.ok(Math.abs(Number(at.slice(0, 13)) - Date.now()) < 60_000);
  noToken(r);
});

test("open: asks a one-time code over the socket, never puts it on a command line", posixOnly("a made-up `open` in sh, and the page's mode; windows-tools.test.ts, \"open: the code is in a page next to the address file…\""), async () => {
  const bin = path.join(tmp, "openbin");
  fs.mkdirSync(bin, { recursive: true });
  const log = path.join(tmp, "open-args");
  fs.writeFileSync(path.join(bin, "open"), `#!/bin/sh\nprintf '%s' "$1" > '${log}'\ncat "$1" > '${log}.page'\n`, { mode: 0o755 });
  const code = "C".repeat(43);
  // The daemon listens on 7477 while this shell says HAMEAU_PORT=<another>: the address is the daemon's.
  const url = `http://127.0.0.1:7477/#open=${code}`;
  const r = await run(COMMAND, ["open"], { socket: true, tcp: true, answer: (s) => (s.url === "/api/open" && s.via === "socket" ? [200, JSON.stringify({ code, url })] : [401, "{}"]) }, { PATH: `${bin}:${process.env.PATH}`, TMPDIR: tmp });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(
    r.seen.map((s) => [s.via, s.url]),
    [["socket", "/api/open"]],
  );
  const arg = fs.readFileSync(log, "utf8");
  assert.ok(!arg.includes(code), "the code must not be an argument of `open`");
  assert.ok(fs.readFileSync(`${log}.page`, "utf8").includes(`location.replace("${url}")`), "exactly the daemon's address");
  assert.equal(fs.statSync(arg).mode & 0o077, 0, "the page is private");
  noToken(r);
});

test("open: an address that isn't the daemon's loopback one-time address is refused", async () => {
  for (const url of ["http://evil.example/#open=" + "C".repeat(43), "javascript:alert(1)", 'http://127.0.0.1:7420/#open=x");alert(1);//']) {
    const r = await run(COMMAND, ["open"], { socket: true, answer: () => [200, JSON.stringify({ code: "C".repeat(43), url })] }, { TMPDIR: tmp });
    assert.notEqual(r.code, 0, url);
    assert.match(r.stderr, /adresse d'ouverture invalide/);
  }
});

test("nothing but fixed options on curl's command line: values travel on stdin or a file descriptor", posixOnly("curl's arguments; without curl: windows-tools.test.ts, \"no program is started, so no value is ever on a command line…\""), async () => {
  // A curl that writes down its arguments, then does the real work.
  const bin = path.join(tmp, "spybin");
  fs.mkdirSync(bin, { recursive: true });
  const argsLog = path.join(tmp, "curl-args");
  const real = (await import("node:child_process")).execFileSync("/bin/sh", ["-c", "command -v curl"]).toString().trim();
  fs.writeFileSync(path.join(bin, "curl"), `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a"; done >> '${argsLog}'\nexec '${real}' "$@"\n`, { mode: 0o755 });
  const PATH = `${bin}:${process.env.PATH}`;
  const title = "Mission secrète client-x";
  const cmd = await run(COMMAND, ["mission", "--title", title, "--team", "équipe-y", "--field", "Branche=feat/z"], { socket: true }, { PATH });
  assert.equal(cmd.code, 0, cmd.stderr);
  assert.equal(cmd.form!.get("title"), title, "the value still arrives whole");
  assert.equal(cmd.form!.get("field"), "Branche=feat/z");
  const hook = await run(HOOK, [], { socket: true }, { PATH, HAMEAU_MISSION: "Titre caché\nx-hameau-team: injectée", HAMEAU_TEAM: "équipe-y", HAMEAU_HOST: "mon\r\nappli é" }, JSON.stringify({ session_id: SESSION, hook_event_name: "Stop" }));
  assert.equal(hook.seen[0]!.headers["x-hameau-mission"], Buffer.from("Titre cachéx-hameau-team: injectée").toString("latin1"), "line breaks removed: no header injection");
  assert.equal(hook.seen[0]!.headers["x-hameau-team"], Buffer.from("équipe-y").toString("latin1"));
  assert.equal(hook.seen[0]!.headers["x-hameau-host"], Buffer.from("monappli é").toString("latin1"));
  const args = fs.readFileSync(argsLog, "utf8").split("\n").filter(Boolean);
  const fixed = new Set(["-s", "-m", "2", "3", "--connect-timeout", "1", "-o", "/dev/null", "-w", "\\n%{http_code}", "%{http_code}", "--unix-socket", "-X", "POST", "-H", "--data-binary", "@-", "@/dev/fd/3", "content-type: application/json", "content-type: application/x-www-form-urlencoded", "http://localhost/api/hook", "http://localhost/api/declare"]);
  const odd = args.filter((a) => !fixed.has(a) && !a.endsWith(".sock"));
  assert.deepEqual(odd, [], `unexpected curl arguments: ${odd.join(" | ")}`);
  for (const v of [title, "équipe-y", "Branche", SESSION, "Titre caché", "monappli"]) assert.ok(!args.some((a) => a.includes(v)), v);
});

test("link: asks the daemon over the socket, prints the code, waits for the link; values go on stdin", async () => {
  const dir = `~/dev/"quoted" \\ dir`;
  let polls = 0;
  const r = await run(COMMAND, ["link", "https://server.example", "--include", dir, "--exclude", "/x/rh", "--name", "Le grenier"], {
    socket: true,
    answer: (s) => {
      if (s.url === "/api/action") return [200, JSON.stringify({ code: "ABCD-1234", uri: "https://server.example/device?code=ABCD-1234" })];
      polls++;
      return [200, JSON.stringify(polls < 2 ? { village: { links: [], pending: { code: "ABCD-1234", url: "https://server.example" }, error: null } } : { village: { links: [{ id: "x", url: "https://server.example" }], pending: null, error: null } })];
    },
  }, { HAMEAU_LINK_POLL_S: "0" });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Code : ABCD-1234/);
  assert.match(r.stdout, /https:\/\/server\.example\/device\?code=ABCD-1234/);
  assert.match(r.stdout, /Machine reliée à https:\/\/server\.example/);
  assert.ok(r.seen.every((s) => s.via === "socket"));
  assert.equal(r.seen[0]!.url, "/api/action");
  assert.deepEqual(JSON.parse(r.seen[0]!.raw), { action: "village_login", url: "https://server.example", name: "Le grenier", scope: { include: [dir], exclude: ["/x/rh"] } });
  assert.ok(r.seen.slice(1).every((s) => s.url === "/api/state"));
  noToken(r);
});

test("link: no default server, no folder, a refused link, a control character", async () => {
  const none = await run(COMMAND, ["link", "--include", "/x"], { socket: true });
  assert.equal(none.code, 2);
  assert.match(none.stderr, /adresse du serveur d'équipe/);
  assert.equal(none.seen.length, 0, "nothing asked without an address");
  const noDir = await run(COMMAND, ["link", "https://server.example"], { socket: true });
  assert.equal(noDir.code, 2);
  assert.equal(noDir.seen.length, 0);
  const ctrl = await run(COMMAND, ["link", "https://server.example", "--include", "/x\ny"], { socket: true });
  assert.equal(ctrl.code, 2);
  assert.equal(ctrl.seen.length, 0);
  const refused = await run(COMMAND, ["link", "http://server.example", "--include", "/x"], {
    socket: true,
    answer: () => [400, JSON.stringify({ error: "adresse du village refusée", code: "insecureVillage" })],
  });
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /le démon refuse \(400\)/);
  const expired = await run(COMMAND, ["link", "https://server.example", "--include", "/x"], {
    socket: true,
    answer: (s) => (s.url === "/api/action" ? [200, '{"code":"C","uri":"https://server.example/d"}'] : [200, '{"village":{"links":[],"pending":null,"error":"code expiré, recommence"}}']),
  }, { HAMEAU_LINK_POLL_S: "0" });
  assert.equal(expired.code, 1);
  assert.match(expired.stderr, /liaison non faite : code expiré, recommence/);
});

test("missions: off, resume and disable are one action each, over the socket", async () => {
  for (const [args, body, said] of [
    [["missions", "off"], { action: "missions_halt", halted: true }, /Interrupteur d'urgence enclenché/],
    [["missions", "resume"], { action: "missions_halt", halted: false }, /Aucun serveur n'est rallumé/],
    [["missions", "disable", 'https://server.example/"x'], { action: "missions_disable", link: 'https://server.example/"x' }, /Missions refusées/],
  ] as const) {
    const r = await run(COMMAND, [...args], { socket: true, tcp: true });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, said);
    assert.deepEqual(r.seen.map((s) => [s.via, s.url]), [["socket", "/api/action"]]);
    assert.deepEqual(JSON.parse(r.seen[0]!.raw), body);
    noToken(r);
  }
});

test("missions enable: only a person in a terminal; nothing is asked or changed otherwise", async () => {
  // The tests run the command with pipes, as an agent's shell or another program would.
  const r = await run(COMMAND, ["missions", "enable", "https://server.example"], { socket: true }, {}, "oui\n");
  assert.equal(r.code, 1);
  assert.match(r.stderr, /dans un terminal, ou dans le Bureau/);
  assert.equal(r.seen.length, 0);
  const none = await run(COMMAND, ["missions", "enable"], { socket: true });
  assert.equal(none.code, 2);
  assert.equal(none.seen.length, 0);
  const ctrl = await run(COMMAND, ["missions", "disable", "https://x\ny"], { socket: true });
  assert.equal(ctrl.code, 2);
  assert.equal(ctrl.seen.length, 0);
  const unknown = await run(COMMAND, ["missions", "everywhere"], { socket: true });
  assert.equal(unknown.code, 2);
  assert.equal(unknown.seen.length, 0);
});

test("missions status: the switch and each server, from the state", async () => {
  const state = {
    village: { links: [{ id: "a1", url: "https://one.example" }, { id: "b2", url: "https://two.example" }], pending: null, error: null },
    missions: { halted: false, limits: { sessions: 1, cardsPerHour: 6, refusals: 3 }, consent: 1, tools: {}, links: [{ id: "a1", on: true, supported: true, alert: null, workspaces: [{ id: "k3Jx9QwErTyUiOpAsDfGhJ", label: "x" }] }, { id: "b2", on: false, supported: false, alert: null, workspaces: [] }] },
  };
  const r = await run(COMMAND, ["missions"], { socket: true, answer: () => [200, JSON.stringify(state)] });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /interrupteur d'urgence relâché/);
  assert.match(r.stdout, /https:\/\/one\.example\s+acceptées/);
  assert.match(r.stdout, /https:\/\/two\.example\s+refusées/);
  const old = await run(COMMAND, ["missions", "status"], { socket: true, answer: () => [200, JSON.stringify({ village: state.village })] });
  assert.equal(old.code, 1);
  assert.match(old.stderr, /ne connaît pas les missions/);
});

test("status: nothing running says so and fails, in both formats; it never touches the TCP port", async () => {
  const human = await run(COMMAND, ["status"], { tcp: true });
  assert.equal(human.code, 1);
  assert.match(human.stdout, /Hameau ne tourne pas/);
  const json = await run(COMMAND, ["status", "--json"], { tcp: true });
  assert.equal(json.code, 1);
  assert.equal(JSON.parse(json.stdout).hameau, false);
  assert.equal(human.tcpConnections + json.tcpConnections, 0);
});

test("status: herdr absent, socket-only mode, a linked server, read from the daemon's summary", async () => {
  const summary = { hameau: true, protocol: "1.0", version: "0.6.0", http: false, port: null, socket: "/s.sock", herdr: { connected: false, version: null }, hooks: { installed: true, outdated: false, lastEventAt: 1 }, agents: { total: 2, working: 1, blocked: 1, done: 0, idle: 0, readOnly: 2 }, servers: [{ url: "https://team.example", name: "x", published: 2, refused: null }] };
  const r = await run(COMMAND, ["status"], { socket: true, answer: () => [200, JSON.stringify(summary)] });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Hameau 0\.6\.0 \(protocole 1\.0\) : en marche/);
  assert.match(r.stdout, /Bureau +coupé \(HAMEAU_HTTP=off\)/);
  assert.match(r.stdout, /herdr +absent/);
  assert.match(r.stdout, /hooks +installés/);
  assert.match(r.stdout, /agents +2 \(au travail 1, en attente 1, en lecture seule 2\)/);
  assert.match(r.stdout, /relié à +https:\/\/team\.example/);
  assert.deepEqual(r.seen.map((s) => [s.via, s.url]), [["socket", "/api/status"]]);
});
