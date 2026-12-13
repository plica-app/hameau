// The daemon's side of the Windows transport: a named pipe with a random name and key, written in a
// private file, and the mutual proof each connection starts with. The rules, and why they hold, are
// in docs/spec/local-api.md ("The Windows transport"); the client's side is hooks/pipe-client.mjs.

import crypto from "node:crypto";
import fs from "node:fs";
import type http from "node:http";
import type net from "node:net";
import path from "node:path";
import { daemonAnswers, isPipePath, newNonce, parseHello, proof, readAddress, readLines, sameProof, type Address } from "../hooks/pipe-client.mjs";
import { ensurePrivateDir } from "./files.ts";
import { createPrivateFile, isMovedPrivateFile } from "./private.ts";

export const PROOF_TIMEOUT_MS = 2000;
export const PENDING_MAX = 64;
const NAME_TRIES = 5;

/**
 * Puts the proof in front of an HTTP server: a connection reaches it only once the other end proved
 * it holds the key. Until then nothing is parsed as HTTP, and any failure closes without a word.
 */
export function requireProof(server: http.Server, address: () => Pick<Address, "pipe" | "key">, { timeoutMs = PROOF_TIMEOUT_MS, pendingMax = PENDING_MAX } = {}): void {
  const serve = server.listeners("connection") as ((sock: net.Socket) => void)[];
  server.removeAllListeners("connection");
  let pending = 0;
  server.on("connection", (sock: net.Socket) => {
    if (pending >= pendingMax) return void sock.destroy();
    pending++;
    const secret = address();
    const sn = newNonce();
    let cn: string | null = null;
    let settled = false;
    const settle = () => {
      if (settled) return false;
      settled = true;
      pending--;
      clearTimeout(timer);
      stop();
      return true;
    };
    const fail = () => {
      if (settle()) sock.destroy();
    };
    const timer = setTimeout(fail, timeoutMs);
    const stop = readLines(
      sock,
      (line, rest) => {
        if (cn === null) {
          cn = parseHello(line);
          if (cn === null) {
            fail();
            return false;
          }
          sock.write(`HAMEAU/1 ${sn} ${proof("server", secret, cn, sn)}\n`);
          return;
        }
        if (!sameProof(line, proof("client", secret, cn, sn))) {
          fail();
          return false;
        }
        settle();
        sock.off("error", fail);
        // What followed the proof in the same read is already HTTP.
        sock.pause();
        if (rest.length) sock.unshift(rest);
        for (const fn of serve) fn.call(server, sock);
        sock.resume();
        return false;
      },
      fail,
    );
    sock.on("error", fail);
  });
}

const draw = (): Address => ({
  v: 1,
  pipe: `\\\\.\\pipe\\hameau-${crypto.randomBytes(16).toString("hex")}`,
  key: crypto.randomBytes(32).toString("base64url"),
  pid: process.pid,
});

/** Listens on this name; false if someone already holds it. */
function listen(server: http.Server, pipe: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const onError = (e: NodeJS.ErrnoException) => {
      server.off("listening", onListening);
      if (e.code === "EADDRINUSE") resolve(false);
      else reject(e);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve(true);
    };
    server.once("error", onError);
    server.once("listening", onListening);
    // Default access rights: never readableAll nor writableAll.
    server.listen(pipe);
  });
}

/** Windows refuses to replace a file someone has open: tried again every 50 ms, 2 s at most. */
async function replaceFile(from: string, to: string): Promise<void> {
  for (const until = Date.now() + 2000; ; ) {
    try {
      return fs.renameSync(from, to);
    } catch (e) {
      if (!["EPERM", "EACCES", "EBUSY"].includes((e as NodeJS.ErrnoException).code ?? "") || Date.now() >= until) throw e;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
}

async function writeAddress(file: string, address: Address): Promise<void> {
  const tmp = `${file}.tmp-${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
  try {
    // In the data folder it inherits that folder's rights; elsewhere it gets its own, before the key is in it.
    if (isMovedPrivateFile(file)) createPrivateFile(tmp);
    else fs.closeSync(fs.openSync(tmp, "wx"));
    fs.writeFileSync(tmp, JSON.stringify(address) + "\n", { flag: "r+" });
    await replaceFile(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

export interface PipeOptions {
  /** How often to check that the file still gives our address. */
  checkMs?: number;
  /** Another daemon took the file and proved it: this one must exit. */
  onReplaced?: () => void;
  log?: (msg: string) => void;
  /** For the tests: the name and key to try next. */
  draw?: () => Address;
}

/** Opens the pipe for `server` and writes its address in `file`. Returns what removes it at exit. */
export async function listenPipe(server: http.Server, file: string, opts: PipeOptions = {}): Promise<{ address: Address; remove: () => void }> {
  const { checkMs = 2000, onReplaced = () => {}, log = (m) => console.error(m) } = opts;
  if (isPipePath(file)) {
    throw new Error("HAMEAU_SOCKET est l'adresse d'un pipe : sous Windows, donne le chemin d'un fichier, où Hameau écrit l'adresse qu'il a tirée");
  }
  ensurePrivateDir(path.dirname(file));
  if (await daemonAnswers(file)) throw new Error(`une autre instance de Hameau répond déjà sur ${file}`);

  let address = (opts.draw ?? draw)();
  requireProof(server, () => address);
  for (let i = 1; !(await listen(server, address.pipe)); i++) {
    if (i >= NAME_TRIES) throw new Error(`${NAME_TRIES} noms de pipe tirés, tous déjà pris`);
    address = (opts.draw ?? draw)();
  }
  await writeAddress(file, address);

  // Two daemons started at the same moment: the last to write the file stays, the other leaves. A
  // file deleted or damaged meanwhile is written again, or no tool would find this daemon any more.
  let checking = false;
  let failed = false;
  let removed = false;
  const check = async () => {
    if (checking) return;
    checking = true;
    try {
      const now = readAddress(file);
      if (now?.pipe === address.pipe && now.key === address.key) return;
      const taken = !!now && now.pipe !== address.pipe && (await daemonAnswers(file));
      if (removed) return;
      if (taken) {
        clearInterval(timer);
        return onReplaced();
      }
      await writeAddress(file, address);
      failed = false;
    } catch (e) {
      if (!failed) log(`adresse du pipe non réécrite (${file}) : ${(e as Error).message}, nouvel essai toutes les ${Math.round(checkMs / 1000)} s`);
      failed = true;
    } finally {
      checking = false;
    }
  };
  const timer = setInterval(() => void check(), checkMs);

  return {
    address,
    remove: () => {
      removed = true;
      clearInterval(timer);
      try {
        if (readAddress(file)?.pipe === address.pipe) fs.unlinkSync(file);
      } catch {
        /* already gone: a file left behind is harmless */
      }
    },
  };
}
