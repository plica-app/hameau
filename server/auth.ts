// The local token: what proves a request to the daemon comes from this user, not from another
// account of the machine nor from a web page the user happens to visit.
//
// - A random secret in ~/.config/hameau/token (HAMEAU_TOKEN_FILE), mode 0600, created at the first
//   start. Whoever can read that file is this user (or root): that is the boundary.
//   Windows has no modes: the owner and the access list say the same thing there (server/private.ts).
// - Our own tools never send it over TCP: whatever listens on 127.0.0.1:PORT while the daemon is
//   down (another account can) would catch it. The hook script, the `hameau` command, `npm run open`
//   and the desktop app talk to the daemon over its Unix socket (~/.config/hameau/hameau.sock, in a
//   0700 folder, socket 0600): there the file permission is the authentication (server/socket.ts).
//   The token is still accepted over TCP in `x-hameau-token`, for a user's own scripts (README), for
//   what reads and for the harmless actions only.
// - The browser never holds it. It gets a one-time code (60 s, single use) through the address the
//   command or the app opens (`/#open=<code>`: a fragment never reaches a server log), trades it for
//   a session (POST /api/session) and keeps that session in localStorage, which is per origin, port
//   included. No cookie: cookies are not isolated by port, so a session cookie for 127.0.0.1 would
//   also be sent to any other server on 127.0.0.1 the browser visits, including one run by another
//   account of the machine.
// - A session is `<issued>.<id>.<HMAC(token + start key, issued.id)>`. The start key is drawn at each
//   start of the daemon and never leaves its memory: reading the token file is not enough to make a
//   session, and a session ends with the daemon (`hameau open` or the app opens a new one). It expires
//   after 7 days, and it dies with the token: rotating the token (`npm run token:rotate`, "Déconnecter
//   tous les navigateurs", or deleting the file) ends every session and every pending code at once.
// - The token over TCP is a weaker proof than the socket or a session: what starts or steers a session,
//   and the missions settings, are refused with it (server/action-proofs.ts).

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ensurePrivateDir, writeFileAtomic } from "./files.ts";
import { paths } from "./paths.ts";
import { WINDOWS, fileProblemWindows } from "./private.ts";

export const TOKEN_FILE = paths.token();

/** What a token looks like: base64url, 32 to 128 characters (ours are 43: 32 random bytes). */
const TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/;
const SESSION_RE = /^(\d{13})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/;
export const SESSION_MAX_AGE_MS = 7 * 24 * 3600_000;
/** How long the daemon keeps a token in memory only (disk full, read-only) before trying to write it again. */
const RETRY_WRITE_MS = 60_000;
const CODE_TTL_MS = 60_000;
const MAX_CODES = 32;

export const newToken = () => crypto.randomBytes(32).toString("base64url");

/** Writes a fresh token (atomically, 0600 even over an existing file) and returns it. */
export function writeToken(file = TOKEN_FILE): string {
  const token = newToken();
  // Its folder must be this user's and closed to others (it also holds the socket).
  ensurePrivateDir(path.dirname(file));
  writeFileAtomic(file, token + "\n", { mode: 0o600, force: true });
  return token;
}

/**
 * Why the token file can't be trusted as it is, or null if it can: missing, not a token, readable
 * or writable by other accounts, or owned by someone else.
 */
export function tokenProblem(file = TOKEN_FILE): string | null {
  let st: fs.Stats;
  try {
    st = fs.statSync(file);
  } catch {
    return "absent";
  }
  if (!st.isFile()) return "pas un fichier";
  if (WINDOWS) {
    const problem = fileProblemWindows(file);
    if (problem) return problem;
  } else if (st.mode & 0o077) return "lisible par d'autres comptes";
  if (typeof process.getuid === "function" && st.uid !== process.getuid()) return "appartient à un autre compte";
  const text = fs.readFileSync(file, "utf8").trim();
  return TOKEN_RE.test(text) ? null : "contenu invalide";
}

/** The token if the file holds a trustworthy one (see tokenProblem), else null. Never logged. */
export function readToken(file = TOKEN_FILE): string | null {
  try {
    return tokenProblem(file) ? null : fs.readFileSync(file, "utf8").trim();
  } catch {
    return null;
  }
}

/** What tells one version of the token file from another. Under Windows, a change of its access list too. */
const versionOf = (st: fs.Stats) => `${st.ino}:${st.mtimeMs}:${st.size}:${WINDOWS ? st.ctimeMs : st.mode}`;

/** Compares two secrets in constant time (hashing first: equal lengths whatever was sent). */
export function sameSecret(given: string, expected: string): boolean {
  const a = crypto.createHash("sha256").update(given).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b) && given.length === expected.length;
}

/** A session's signature: the token and this start's key (memory only), so the token file alone signs none. */
const mac = (token: string, startKey: Buffer, signed: string) =>
  crypto.createHmac("sha256", Buffer.concat([startKey, Buffer.from(token, "utf8")])).update(`hameau-session:${signed}`).digest("base64url");

/**
 * The daemon's side: holds the current token, re-reads the file when it changes (a rotation from the
 * command line, an edit), and replaces it when it is missing or can't be trusted.
 */
export class LocalAuth {
  readonly file: string;
  private token = "";
  private seen = "";
  private codes = new Map<string, number>();
  /** Drawn at each start, never written anywhere: sessions are signed with it (see mac). */
  private readonly startKey = crypto.randomBytes(32);
  private log: (msg: string) => void;
  private changed: (() => void)[] = [];
  /** Set while the token lives in memory only because the file couldn't be written. */
  private retryAt = 0;

  constructor(file = TOKEN_FILE, log: (msg: string) => void = (m) => console.log(m)) {
    this.file = file;
    this.log = log;
    this.current();
  }

  /**
   * Called when the token changes (rotation, file replaced): what was authenticated before, like an
   * open event stream, must end now. The daemon also calls current() on its refresh tick, so a
   * rotation is noticed within seconds even when no request comes in.
   */
  onChange(fn: () => void) {
    this.changed.push(fn);
  }

  /** The token in force. One stat per call: cheap, and a rotation is seen at the next request. */
  current(): string {
    if (this.retryAt && Date.now() < this.retryAt) return this.token;
    let st: fs.Stats | undefined;
    try {
      st = fs.statSync(this.file, { throwIfNoEntry: false });
    } catch {
      st = undefined;
    }
    const key = st ? versionOf(st) : "";
    if (key && key === this.seen && this.token) return this.token;
    const before = this.token;
    const problem = tokenProblem(this.file);
    if (problem) {
      // A token others could have read is replaced, not just tightened: it may already be known.
      try {
        this.token = writeToken(this.file);
        this.retryAt = 0;
        this.log(problem === "absent" ? `jeton local créé : ${this.file}` : `jeton local remplacé (${problem}) : ${this.file}`);
      } catch (e) {
        // Disk full, read-only home, a folder others can write: keep working with a token in memory
        // (the socket needs none; browser sessions die with the daemon), and try again later.
        // First failure: always a new token in memory. The file was missing (deleted on purpose = a
        // rotation), unreadable, or open to others: in every case the old one must stop working.
        // Later failures keep the same one, so sessions don't die every minute.
        if (!this.retryAt) this.token = newToken();
        this.retryAt = Date.now() + RETRY_WRITE_MS;
        this.log(`jeton local non écrit (${(e as Error).message}) : gardé en mémoire, nouvel essai dans une minute`);
        if (before && before !== this.token) for (const fn of this.changed) fn();
        return this.token;
      }
    } else {
      const next = fs.readFileSync(this.file, "utf8").trim();
      if (this.token && next !== this.token) this.log("jeton local changé : les sessions ouvertes sont fermées");
      this.token = next;
    }
    const after = fs.statSync(this.file, { throwIfNoEntry: false });
    this.seen = after ? versionOf(after) : "";
    this.codes.clear(); // codes belong to the token they were issued under
    if (before && before !== this.token) for (const fn of this.changed) fn();
    return this.token;
  }

  /** New token: every session and pending code dies with the old one. */
  rotate(): void {
    writeToken(this.file);
    this.current();
  }

  checkToken(given: string | undefined): boolean {
    return !!given && sameSecret(given, this.current());
  }

  issueSession(now = Date.now()): string {
    const signed = `${now}.${crypto.randomBytes(16).toString("base64url")}`;
    return `${signed}.${mac(this.current(), this.startKey, signed)}`;
  }

  /** Signed by the current token and this start's key, at most 7 days old (the date is inside what is signed). */
  checkSession(given: string | undefined, now = Date.now()): boolean {
    const m = given ? SESSION_RE.exec(given) : null;
    if (!m) return false;
    const issued = Number(m[1]);
    if (!(issued <= now + 60_000 && now - issued <= SESSION_MAX_AGE_MS)) return false;
    return sameSecret(m[3]!, mac(this.current(), this.startKey, `${m[1]}.${m[2]}`));
  }

  /** A one-time code for the address the command or the app opens. */
  issueCode(now = Date.now()): string {
    this.current();
    for (const [c, exp] of this.codes) if (exp < now) this.codes.delete(c);
    while (this.codes.size >= MAX_CODES) this.codes.delete(this.codes.keys().next().value!);
    const code = crypto.randomBytes(32).toString("base64url");
    this.codes.set(code, now + CODE_TTL_MS);
    return code;
  }

  /** True once per code, within its 60 s. */
  redeemCode(given: string | undefined, now = Date.now()): boolean {
    this.current(); // a rotation since the code was issued clears it
    if (!given) return false;
    for (const [c, exp] of this.codes) {
      if (sameSecret(given, c)) {
        this.codes.delete(c);
        return exp >= now;
      }
    }
    return false;
  }
}

// ---------------------------------------------------------------------------
// The gate every request goes through
// ---------------------------------------------------------------------------

export interface GateRequest {
  method: string;
  pathname: string;
  headers: Record<string, string | string[] | undefined>;
}

export type Gate =
  | { ok: true; auth: "open" | "token" | "session" | "socket" }
  | { ok: false; status: 401 | 403 | 405; error: string; code: string };

/**
 * The only Host values accepted: the loopback names, with our port (against DNS rebinding).
 * `localhost` and `[::1]` only when the daemon also holds [::1]:PORT: otherwise another account
 * could listen there and catch what a browser sends to `localhost`.
 */
export function allowedHosts(port: number, ipv6 = true): Set<string> {
  return new Set(ipv6 ? [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`] : [`127.0.0.1:${port}`]);
}

export interface GateOptions {
  port: number;
  auth: LocalAuth;
  /** The request came over the Unix socket: only this user can connect there. */
  socket?: boolean;
  /** The daemon holds [::1]:PORT too. */
  ipv6?: boolean;
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** Routes anyone on the loopback may reach: the interface's files, a health check that says nothing, and the code exchange. */
export function isOpenRoute(method: string, pathname: string): boolean {
  if ((method === "GET" || method === "HEAD") && !pathname.startsWith("/api/")) return true;
  if ((method === "GET" || method === "HEAD") && pathname === "/api/health") return true;
  return method === "POST" && pathname === "/api/session";
}

export const UPDATE_HOOKS = "réinstalle les hooks : npm run hooks:install (ou Réglages → Installer les hooks)";

/**
 * Host, then Origin, then the token or a session. Pure: the daemon calls it for every request and
 * every upgrade, the tests call it directly.
 */
export function gate(req: GateRequest, { port, auth, socket = false, ipv6 = true }: GateOptions): Gate {
  if (socket) {
    // The socket file is 0600 in a 0700 folder: whoever connects is this user. No browser can reach
    // it, so a request that carries an Origin was relayed by something else: refused.
    if (req.headers.origin !== undefined) return { ok: false, status: 403, error: "forbidden origin", code: "forbiddenOrigin" };
    if (req.method === "OPTIONS") return { ok: false, status: 405, error: "method not allowed", code: "methodNotAllowed" };
    return { ok: true, auth: "socket" };
  }
  const hosts = allowedHosts(port, ipv6);
  const host = (one(req.headers.host) ?? "").toLowerCase();
  if (!hosts.has(host)) return { ok: false, status: 403, error: "forbidden host", code: "forbiddenHost" };
  // A browser always says where a cross-origin request comes from. Absent: curl, the hook, the
  // desktop app's HTTP client, or a same-origin GET. "null" (sandboxed frame, file://) is refused.
  const origin = one(req.headers.origin);
  if (origin !== undefined && !(origin.startsWith("http://") && hosts.has(origin.slice(7).toLowerCase()))) {
    return { ok: false, status: 403, error: "forbidden origin", code: "forbiddenOrigin" };
  }
  // Belt and braces for browsers that send fetch metadata: another site, or another port of
  // 127.0.0.1 (same-site), never reaches the API.
  const site = one(req.headers["sec-fetch-site"]);
  if (req.pathname.startsWith("/api/") && site !== undefined && site !== "same-origin" && site !== "none") {
    return { ok: false, status: 403, error: "forbidden origin", code: "forbiddenOrigin" };
  }
  // No CORS anywhere: a preflight is refused, so a page elsewhere can never send our headers.
  if (req.method === "OPTIONS") return { ok: false, status: 405, error: "method not allowed", code: "methodNotAllowed" };
  if (isOpenRoute(req.method, req.pathname)) return { ok: true, auth: "open" };
  const token = one(req.headers["x-hameau-token"]);
  if (token !== undefined) {
    return auth.checkToken(token)
      ? { ok: true, auth: "token" }
      : { ok: false, status: 401, error: "jeton local refusé (régénéré ?) : relis ~/.config/hameau/token, ou relance `hameau open`", code: "tokenInvalid" };
  }
  const session = one(req.headers["x-hameau-session"]);
  if (session !== undefined) {
    return auth.checkSession(session)
      ? { ok: true, auth: "session" }
      : { ok: false, status: 401, error: "session expirée : rouvre Hameau avec `hameau open` (ou l'app)", code: "sessionInvalid" };
  }
  // Neither: an older script (they only ever used TCP), or something else on the machine. Our own
  // tools use the socket.
  return { ok: false, status: 401, error: "preuve manquante : passe par le socket du service (hameau open, npm run open, l'app) ; un ancien hook se met à jour avec npm run service:restart", code: "unauthorized" };
}
