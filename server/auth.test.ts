import crypto from "node:crypto";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WINDOWS, assertPrivate, openToOthers, posixOnly, readOnlyDir } from "./testkit.ts";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-auth-"));
process.env.HAMEAU_TOKEN_FILE = path.join(tmp, "default-token");
const { LocalAuth, SESSION_MAX_AGE_MS, gate, readToken, sameSecret, tokenProblem, writeToken } = await import("./auth.ts");
const { ensurePrivateDir, tightenPrivateFiles, writeFileAtomic } = await import("./files.ts");
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

let n = 0;
const fresh = () => {
  const file = path.join(tmp, `cfg-${++n}`, "token");
  return { file, auth: new LocalAuth(file, () => {}) };
};
const mode = (f: string) => fs.statSync(f).mode & 0o777;
const PORT = 7499;
const req = (headers: Record<string, string>, pathname = "/api/state", method = "GET") => ({ method, pathname, headers: { host: `127.0.0.1:${PORT}`, ...headers } });

test("first start: the token file is created, private, and holds 32 random bytes", () => {
  const { file, auth } = fresh();
  assertPrivate(file);
  const token = fs.readFileSync(file, "utf8").trim();
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(auth.current(), token);
  assert.equal(readToken(file), token);
  // A new folder is private too.
  assertPrivate(path.dirname(file));
});

test("an existing token is kept across restarts", () => {
  const { file, auth } = fresh();
  const again = new LocalAuth(file, () => {});
  assert.equal(again.current(), auth.current());
});

test("a token readable by other accounts is replaced, not just tightened", () => {
  const { file, auth } = fresh();
  const before = auth.current();
  openToOthers(file);
  assert.match(tokenProblem(file)!, WINDOWS ? /^ouvert à d'autres comptes \(S-1-1-0\)$/ : /^lisible par d'autres comptes$/);
  assert.equal(readToken(file), null);
  const after = auth.current();
  assert.notEqual(after, before);
  assertPrivate(file);
});

test("a malformed or deleted token file is replaced", () => {
  const { file, auth } = fresh();
  fs.writeFileSync(file, "short\n", { mode: 0o600 });
  const a = auth.current();
  assert.match(a, /^[A-Za-z0-9_-]{43}$/);
  fs.rmSync(file);
  const b = auth.current();
  assert.notEqual(a, b);
  assert.ok(fs.existsSync(file));
});

test("token check: right, wrong, missing, different length", () => {
  const { auth } = fresh();
  assert.ok(auth.checkToken(auth.current()));
  assert.ok(!auth.checkToken(undefined));
  assert.ok(!auth.checkToken(""));
  assert.ok(!auth.checkToken(auth.current().slice(0, -1)));
  assert.ok(!auth.checkToken(auth.current() + "x"));
  assert.ok(sameSecret("abc", "abc"));
  assert.ok(!sameSecret("abc", "abd"));
});

test("sessions: valid until the token rotates or the daemon restarts; the token file alone signs none", () => {
  const { file, auth } = fresh();
  const s = auth.issueSession();
  assert.ok(auth.checkSession(s));
  assert.ok(!new LocalAuth(file, () => {}).checkSession(s), "a restart ends sessions: their key lived in memory only");
  // What a program that reads the token file could make: refused.
  const signed = `${Date.now()}.${crypto.randomBytes(16).toString("base64url")}`;
  const forged = `${signed}.${crypto.createHmac("sha256", auth.current()).update(`hameau-session:${signed}`).digest("base64url")}`;
  assert.ok(!auth.checkSession(forged), "a session signed with the token alone is refused");
  assert.ok(!auth.checkSession(s.slice(0, -2) + "AA"));
  assert.ok(!auth.checkSession("garbage"));
  assert.ok(!auth.checkSession(auth.current()), "the raw token is not a session");
  assert.match(s, /^\d{13}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/);
  auth.rotate();
  assert.ok(!auth.checkSession(s), "rotation ends every session");
});

test("sessions expire after 7 days; the date can't be changed without breaking the signature", () => {
  const { auth } = fresh();
  const now = Date.now();
  const s = auth.issueSession(now);
  assert.ok(auth.checkSession(s, now + SESSION_MAX_AGE_MS - 1000));
  assert.ok(!auth.checkSession(s, now + SESSION_MAX_AGE_MS + 1000), "older than 7 days");
  const [, id, mac] = s.split(".");
  assert.ok(!auth.checkSession(`${now + 3600_000}.${id}.${mac}`, now + SESSION_MAX_AGE_MS + 1000), "a later date breaks the signature");
  assert.ok(!auth.checkSession(auth.issueSession(now + 10 * 60_000), now), "issued in the future");
});

test("an open token folder of this user is tightened to 0700 (0775 from a umask of 002), not refused", posixOnly("modes 0775 and 0755; access lists: private.test.ts, \"the data folder: created closed; an open one is closed\""), () => {
  const open = path.join(tmp, "open-dir");
  fs.mkdirSync(open);
  fs.chmodSync(open, 0o775);
  assert.equal(ensurePrivateDir(open), "wasWritable");
  assert.equal(mode(open), 0o700);
  const readable = path.join(tmp, "readable-dir");
  fs.mkdirSync(readable);
  fs.chmodSync(readable, 0o755);
  assert.equal(ensurePrivateDir(readable), "tightened");
  assert.equal(ensurePrivateDir(readable), "ok");
  const file = path.join(tmp, "not-a-dir");
  fs.writeFileSync(file, "");
  assert.throws(() => ensurePrivateDir(file));
  // A token written there is private, whatever the folder was.
  const t = path.join(tmp, "open-dir2", "token");
  fs.mkdirSync(path.dirname(t));
  fs.chmodSync(path.dirname(t), 0o777);
  writeToken(t);
  assert.equal(mode(path.dirname(t)), 0o700);
  assert.equal(mode(t), 0o600);
});

test("tightenPrivateFiles: 0600 for this user's files others could read; missing ones ignored", () => {
  const dir = path.join(tmp, "tighten");
  ensurePrivateDir(dir);
  const a = path.join(dir, "cloud.json");
  const b = path.join(dir, "roster.json");
  fs.writeFileSync(a, "{}");
  openToOthers(a);
  fs.writeFileSync(b, "{}", { mode: 0o600 });
  assert.deepEqual(tightenPrivateFiles([a, b, path.join(dir, "missing.json")]), [a]);
  assertPrivate(a);
});

test("disk full or read-only: the daemon keeps a token in memory instead of crashing", () => {
  const dir = path.join(tmp, "readonly");
  ensurePrivateDir(dir);
  const writable = readOnlyDir(dir);
  const logs: string[] = [];
  const auth = new LocalAuth(path.join(dir, "token"), (m) => logs.push(m));
  const t = auth.current();
  assert.match(t, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(auth.checkSession(auth.issueSession()));
  assert.equal(auth.current(), t, "the same token until the next try");
  assert.match(logs.join("\n"), /non écrit \((EACCES|EPERM).*gardé en mémoire/);
  writable();
});

test("a deleted token rotates even when its folder can't be written: a new token in memory", () => {
  const dir = path.join(tmp, "ro-rotate");
  ensurePrivateDir(dir); // 0700, or closed by its access list under Windows
  const file = path.join(dir, "token");
  const auth = new LocalAuth(file, () => {});
  const before = auth.current();
  const s = auth.issueSession();
  let changed = 0;
  auth.onChange(() => changed++);
  fs.rmSync(file);
  const writable = readOnlyDir(dir);
  try {
    assert.notEqual(auth.current(), before, "deleting the file is a rotation");
    assert.ok(!auth.checkSession(s));
    assert.equal(changed, 1);
  } finally {
    writable();
  }
});

test("writeFileAtomic leaves no temporary file and never writes through a planted symlink", () => {
  const dir = path.join(tmp, "atomic");
  fs.mkdirSync(dir);
  const f = path.join(dir, "f");
  writeFileAtomic(f, "one", { mode: 0o600 });
  writeFileAtomic(f, "two");
  assert.equal(fs.readFileSync(f, "utf8"), "two");
  assert.deepEqual(fs.readdirSync(dir), ["f"]);
  // The old predictable name (<file>.tmp-<pid>) is no longer used: a symlink there is left untouched.
  // Windows: a hard link, which any account can make; a symlink needs a privilege.
  const victim = path.join(dir, "victim");
  fs.writeFileSync(victim, "keep");
  (WINDOWS ? fs.linkSync : fs.symlinkSync)(victim, `${f}.tmp-${process.pid}`);
  writeFileAtomic(f, "three");
  assert.equal(fs.readFileSync(victim, "utf8"), "keep");
  assert.equal(fs.readFileSync(f, "utf8"), "three");
});

test("a rotation from another process (the command line) is seen at the next request", () => {
  const { file, auth } = fresh();
  const s = auth.issueSession();
  const other = new LocalAuth(file, () => {});
  other.rotate();
  assert.ok(!auth.checkSession(s));
  assert.equal(auth.current(), other.current());
});

test("a rotation elsewhere is reported once, so open streams can be closed", () => {
  const { file, auth } = fresh();
  let n = 0;
  auth.onChange(() => n++);
  auth.current();
  assert.equal(n, 0);
  new LocalAuth(file, () => {}).rotate();
  auth.current();
  auth.current();
  assert.equal(n, 1);
});

test("one-time codes: once, within 60 s, and not after a rotation", () => {
  const { auth } = fresh();
  const now = Date.now();
  const c = auth.issueCode(now);
  assert.ok(auth.redeemCode(c, now + 1000));
  assert.ok(!auth.redeemCode(c, now + 1000), "single use");
  const late = auth.issueCode(now);
  assert.ok(!auth.redeemCode(late, now + 61_000), "expired");
  const rotated = auth.issueCode();
  auth.rotate();
  assert.ok(!auth.redeemCode(rotated), "rotation clears pending codes");
  assert.ok(!auth.redeemCode(undefined));
});

test("gate: no token, wrong token, right token, session", () => {
  const { auth } = fresh();
  const none = gate(req({}), { port: PORT, auth });
  assert.equal(!none.ok && none.status, 401);
  assert.equal(!none.ok && none.code, "unauthorized");
  const wrong = gate(req({ "x-hameau-token": "x".repeat(43) }), { port: PORT, auth });
  assert.equal(wrong.ok, false);
  assert.equal(!wrong.ok && wrong.code, "tokenInvalid");
  assert.deepEqual(gate(req({ "x-hameau-token": auth.current() }), { port: PORT, auth }), { ok: true, auth: "token" });
  assert.deepEqual(gate(req({ "x-hameau-session": auth.issueSession() }), { port: PORT, auth }), { ok: true, auth: "session" });
  const stale = gate(req({ "x-hameau-session": "a".repeat(22) + "." + "b".repeat(43) }), { port: PORT, auth });
  assert.equal(!stale.ok && stale.code, "sessionInvalid");
});

test("gate: `x-hameau: 1` (what older scripts sent over TCP) proves nothing any more", () => {
  const { auth } = fresh();
  for (const p of ["/api/hook", "/api/declare"]) {
    const g = gate(req({ "x-hameau": "1", "content-type": "application/json" }, p, "POST"), { port: PORT, auth });
    assert.equal(!g.ok && g.status, 401);
    assert.equal(!g.ok && g.code, "unauthorized");
    assert.match(!g.ok ? g.error : "", /socket/);
  }
});

test("gate: Host must be a loopback name with our port (DNS rebinding)", () => {
  const { auth } = fresh();
  const t = auth.current();
  for (const host of [`127.0.0.1:${PORT}`, `localhost:${PORT}`, `[::1]:${PORT}`, `LOCALHOST:${PORT}`]) {
    assert.equal(gate({ method: "GET", pathname: "/api/state", headers: { host, "x-hameau-token": t } }, { port: PORT, auth }).ok, true, host);
  }
  for (const host of ["evil.example:7499", `evil.example:${PORT}`, "127.0.0.1:80", "127.0.0.1", `hameau.localhost:${PORT}`, `0.0.0.0:${PORT}`, ""]) {
    const g = gate({ method: "GET", pathname: "/", headers: { host, "x-hameau-token": t } }, { port: PORT, auth });
    assert.equal(!g.ok && g.status, 403, host);
  }
  const none = gate({ method: "GET", pathname: "/", headers: {} }, { port: PORT, auth });
  assert.equal(!none.ok && none.status, 403);
});

test("gate: Origin must be ours when present; null and other ports refused", () => {
  const { auth } = fresh();
  const t = auth.current();
  const ok = (origin: string) => gate(req({ origin, "x-hameau-token": t }), { port: PORT, auth }).ok;
  assert.ok(ok(`http://127.0.0.1:${PORT}`));
  assert.ok(ok(`http://localhost:${PORT}`));
  assert.ok(ok(`http://[::1]:${PORT}`));
  for (const origin of ["null", "https://evil.example", `http://127.0.0.1:${PORT + 1}`, `https://127.0.0.1:${PORT}`, `http://evil.example:${PORT}`, `http://127.0.0.1:${PORT}.evil.example`]) {
    const g = gate(req({ origin, "x-hameau-token": t }), { port: PORT, auth });
    assert.equal(!g.ok && g.status, 403, origin);
  }
  // Even the open routes: a foreign page can't trade a code it found.
  assert.equal(gate(req({ origin: "https://evil.example" }, "/api/session", "POST"), { port: PORT, auth }).ok, false);
});

test("gate: fetch metadata from another site or another port is refused on the API", () => {
  const { auth } = fresh();
  const t = auth.current();
  assert.ok(gate(req({ "sec-fetch-site": "same-origin", "x-hameau-token": t }), { port: PORT, auth }).ok);
  assert.ok(gate(req({ "sec-fetch-site": "none", "x-hameau-token": t }), { port: PORT, auth }).ok);
  for (const site of ["same-site", "cross-site"]) assert.equal(gate(req({ "sec-fetch-site": site, "x-hameau-token": t }), { port: PORT, auth }).ok, false);
  // A link from elsewhere to the interface itself still loads it (its files are public).
  assert.ok(gate(req({ "sec-fetch-site": "cross-site" }, "/", "GET"), { port: PORT, auth }).ok);
});

test("gate: over the Unix socket the file permission is the proof; a relayed browser request is refused", () => {
  const { auth } = fresh();
  const sock = (headers: Record<string, string>, pathname = "/api/state", method = "GET") => gate({ method, pathname, headers }, { port: PORT, auth, socket: true });
  assert.deepEqual(sock({ host: "localhost" }), { ok: true, auth: "socket" });
  assert.deepEqual(sock({}, "/api/open", "POST"), { ok: true, auth: "socket" });
  assert.equal(sock({ host: "localhost", origin: "https://evil.example" }).ok, false);
  assert.equal(sock({ origin: `http://127.0.0.1:${PORT}` }).ok, false);
  assert.equal(sock({}, "/api/action", "OPTIONS").ok, false);
});

test("gate: without [::1]:PORT, only 127.0.0.1 is accepted as Host and Origin", () => {
  const { auth } = fresh();
  const t = auth.current();
  const g = (host: string, origin?: string) => gate({ method: "GET", pathname: "/api/state", headers: { host, "x-hameau-token": t, ...(origin ? { origin } : {}) } }, { port: PORT, auth, ipv6: false });
  assert.ok(g(`127.0.0.1:${PORT}`).ok);
  assert.equal(g(`localhost:${PORT}`).ok, false);
  assert.equal(g(`[::1]:${PORT}`).ok, false);
  assert.equal(g(`127.0.0.1:${PORT}`, `http://localhost:${PORT}`).ok, false);
});

test("gate: what stays open, and no preflight is ever accepted", () => {
  const { auth } = fresh();
  assert.deepEqual(gate(req({}, "/api/health", "HEAD"), { port: PORT, auth }), { ok: true, auth: "open" });
  assert.deepEqual(gate(req({}, "/", "GET"), { port: PORT, auth }), { ok: true, auth: "open" });
  assert.deepEqual(gate(req({}, "/assets/index.js", "GET"), { port: PORT, auth }), { ok: true, auth: "open" });
  assert.deepEqual(gate(req({}, "/api/health", "GET"), { port: PORT, auth }), { ok: true, auth: "open" });
  assert.deepEqual(gate(req({}, "/api/session", "POST"), { port: PORT, auth }), { ok: true, auth: "open" });
  for (const p of ["/api/state", "/api/events", "/api/conversation", "/api/read", "/api/choices", "/api/upload/x.png", "/api/open"]) {
    assert.equal(gate(req({}, p, "GET"), { port: PORT, auth }).ok, false, p);
  }
  for (const p of ["/api/action", "/api/hook", "/api/declare", "/api/upload", "/api/open", "/"]) {
    assert.equal(gate(req({}, p, "POST"), { port: PORT, auth }).ok, false, p);
  }
  const pre = gate(req({ origin: `http://127.0.0.1:${PORT}`, "access-control-request-method": "POST" }, "/api/action", "OPTIONS"), { port: PORT, auth });
  assert.equal(!pre.ok && pre.status, 405);
});
