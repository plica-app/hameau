// The client side of the Windows transport (docs/spec/local-api.md, "The Windows transport"): reads
// the address file, opens the daemon's named pipe, and proves itself only to a daemon that proved it
// first. Used by the daemon (does another instance answer?), the `hameau` command and the hook.
//
// One plain JavaScript file with nothing but Node's own modules, next to the hook script: it can be
// copied with it, and starts faster than TypeScript (about 25 ms less per hook, measured). Its types
// are in pipe-client.d.mts. macOS and Linux don't need it: they connect to the Unix socket.

import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";

/** The only names ever opened: a pipe of this machine, named by a daemon. Anything else could leave it. */
const PIPE_RE = /^\\\\\.\\pipe\\hameau-[0-9a-f]{32}$/;
/** 32 bytes in base64url without padding: the key, the nonces, the proofs. */
const B64_RE = /^[A-Za-z0-9_-]{43}$/;
const HELLO_RE = /^HAMEAU\/1 ([A-Za-z0-9_-]{43})$/;
const ANSWER_RE = /^HAMEAU\/1 ([A-Za-z0-9_-]{43}) ([A-Za-z0-9_-]{43})$/;

const ADDRESS_MAX = 4096;
const LINE_MAX = 128;
export const CLIENT_TIMEOUT_MS = 500;

/** A pipe's own address given where a file is expected (HAMEAU_SOCKET): opening it would connect to it. */
export function isPipePath(file) {
  return /^\\\\(\?\\unc\\)?[^\\]+\\pipe(\\|$)/i.test(file.replace(/\//g, "\\"));
}

/** The address a daemon wrote, or null if this isn't one (unknown version, wrong format). */
export function parseAddress(text) {
  let a;
  try {
    a = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof a !== "object" || a === null || a.v !== 1) return null;
  if (typeof a.pipe !== "string" || !PIPE_RE.test(a.pipe)) return null;
  if (typeof a.key !== "string" || !B64_RE.test(a.key)) return null;
  if (!Number.isSafeInteger(a.pid) || a.pid <= 0) return null;
  return { v: 1, pipe: a.pipe, key: a.key, pid: a.pid };
}

/** Reads the address file (4 KiB at most), or null: missing, unreadable or invalid, the daemon doesn't answer. */
export function readAddress(file) {
  if (isPipePath(file)) return null;
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const buf = Buffer.alloc(ADDRESS_MAX + 1);
    let n = 0;
    for (let r; n < buf.length && (r = fs.readSync(fd, buf, n, buf.length - n, null)) > 0; ) n += r;
    return n > ADDRESS_MAX ? null : parseAddress(buf.toString("utf8", 0, n));
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

export const newNonce = () => crypto.randomBytes(32).toString("base64url");

/** One side's proof for a connection: `side` is "server" or "client", `address` gives the pipe and the key. */
export function proof(side, address, cn, sn) {
  return crypto
    .createHmac("sha256", Buffer.from(address.key, "base64url"))
    .update(`hameau-pipe/1 ${side}\n${address.pipe}\n${cn}\n${sn}\n`)
    .digest("base64url");
}

/** Compares two proofs in constant time. */
export function sameProof(given, expected) {
  const a = Buffer.from(given, "latin1");
  const b = Buffer.from(expected, "latin1");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Calls `onLine(line, rest)` with each line of the exchange (`rest`: the bytes that came after it),
 * until it returns false; `fail` if no line ends within the limit, or the connection ends first.
 * Returns the function that stops listening. Both sides use it.
 */
export function readLines(sock, onLine, fail) {
  let buf = Buffer.alloc(0);
  const onData = (chunk) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    for (;;) {
      const nl = buf.indexOf(0x0a);
      if (nl > LINE_MAX || (nl < 0 && buf.length > LINE_MAX)) return fail();
      if (nl < 0) return;
      const line = buf.toString("latin1", 0, nl);
      buf = buf.subarray(nl + 1);
      if (onLine(line, buf) === false) return;
    }
  };
  sock.on("data", onData);
  sock.on("end", fail);
  sock.on("close", fail);
  return () => {
    sock.off("data", onData);
    sock.off("end", fail);
    sock.off("close", fail);
  };
}

/** The client's first line, then whose answer it accepts. */
export const hello = (cn) => `HAMEAU/1 ${cn}\n`;
/** The client's nonce in its first line, or null. */
export const parseHello = (line) => HELLO_RE.exec(line)?.[1] ?? null;

/**
 * The client's side of the mutual proof on a connection being opened. Sends nothing but a random
 * nonce until the other end has proved it holds the key. Calls back once, with an error (connection
 * closed) or with the socket, paused: attach your listeners, then resume() it.
 */
export function proveToDaemon(sock, address, timeoutMs, done) {
  const cn = newNonce();
  let settled = false;
  const finish = (error) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    stop();
    if (error) sock.destroy();
    else sock.pause();
    done(error, error ? undefined : sock);
  };
  // Every failure looks the same from outside: the daemon doesn't answer.
  const fail = () => finish(new Error("le démon ne répond pas"));
  // From the opening to the proof checked, whatever drips in meanwhile (not an idle timeout).
  const timer = setTimeout(fail, timeoutMs);
  const stop = readLines(
    sock,
    (line, rest) => {
      const m = ANSWER_RE.exec(line);
      // The daemon says nothing more before a request: anything after its line isn't a daemon's.
      if (!m || rest.length || !sameProof(m[2], proof("server", address, cn, m[1]))) fail();
      else {
        sock.write(proof("client", address, cn, m[1]) + "\n");
        finish(null);
      }
      return false;
    },
    fail,
  );
  // Kept after the proof: an error is always followed by "close", which the caller sees.
  sock.on("error", fail);
  sock.write(hello(cn));
}

/** True if `pid` is a live process we can ask about; false when it isn't, or when we can't tell. */
export function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Connects to the daemon whose address is in `file`. Options: `timeoutMs` (500), and `checkPid`, for
 * the hook: give up at once if the process that wrote the file is gone. One attempt, never TCP.
 */
export function connectDaemon(file, options, done) {
  const { timeoutMs = CLIENT_TIMEOUT_MS, checkPid = false } = options;
  const address = readAddress(file);
  if (!address || (checkPid && !pidAlive(address.pid))) {
    process.nextTick(done, new Error("le démon ne répond pas"));
    return;
  }
  proveToDaemon(net.connect(address.pipe), address, timeoutMs, done);
}

/** True if a daemon holding the key written in `file` answers there. */
export function daemonAnswers(file, timeoutMs = 1000) {
  return new Promise((resolve) => {
    connectDaemon(file, { timeoutMs }, (error, sock) => {
      sock?.destroy();
      resolve(!error);
    });
  });
}

/**
 * What to spread into http.request's options to reach the daemon: the Unix socket, or under Windows
 * a connection already proved. The request is only written once the daemon proved itself.
 *
 *   http.request({ ...daemonTransport(file), method: "POST", path: "/api/hook" }, …)
 */
export function daemonTransport(file, options = {}, platform = process.platform) {
  if (platform !== "win32") return { socketPath: file };
  return {
    createConnection(request, done) {
      connectDaemon(file, options, (error, sock) => {
        if (error) return done(error);
        if (request.timeout) sock.setTimeout(request.timeout);
        done(null, sock);
        // After the request attached its listeners, which it does on the next tick.
        process.nextTick(() => sock.resume());
      });
    },
  };
}
