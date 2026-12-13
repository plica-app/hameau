// What the tests share between systems (no test here). macOS and Linux run the `sh` hook and command
// against a Unix socket, and "private" is a mode; Windows runs their Node versions against a named
// pipe, and "private" is an access list. A test says what must hold, this file says how to check it.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import type http from "node:http";
import path from "node:path";
import { requireProof } from "./pipe.ts";
import { WINDOWS, privateProblem } from "./private.ts";

export { WINDOWS };

/** For a test that means nothing under Windows: why, and where the same guarantee is checked there. */
export const posixOnly = (reason: string) => ({ skip: WINDOWS ? reason : false });

const HOOKS = path.resolve(import.meta.dirname, "..", "hooks");
/** The hook and the `hameau` command this system installs, and what runs them. */
export const HOOK = path.join(HOOKS, WINDOWS ? "hameau-hook.mjs" : "hameau-hook.sh");
export const COMMAND = path.join(HOOKS, WINDOWS ? "hameau.mjs" : "hameau");
export const INTERPRETER = WINDOWS ? process.execPath : "/bin/sh";

/** Only this user can open this file (0600) or folder (0700). Windows: docs/spec/local-api.md, "Private files under Windows". */
export function assertPrivate(p: string, what = p): void {
  if (WINDOWS) return assert.equal(privateProblem(p), null, what);
  const st = fs.statSync(p);
  assert.equal(st.mode & 0o777, st.isDirectory() ? 0o700 : 0o600, what);
}

const icacls = (...args: string[]) => execFileSync(path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "icacls.exe"), args, { stdio: "pipe" });
/** Everyone. An identifier, never a name: names change with the system's language. */
const EVERYONE = "*S-1-1-0";

/** Lets every account of the machine read this file or folder. */
export function openToOthers(p: string): void {
  const dir = fs.statSync(p).isDirectory();
  if (WINDOWS) icacls(p, "/grant", `${EVERYONE}:${dir ? "(OI)(CI)" : ""}R`);
  else fs.chmodSync(p, dir ? 0o755 : 0o644);
}

/** Makes a folder refuse new files, as a full or read-only disk does. Returns what puts it back. */
export function readOnlyDir(dir: string): () => void {
  if (WINDOWS) {
    icacls(dir, "/deny", `${EVERYONE}:(WD)`);
    return () => void icacls(dir, "/remove:d", EVERYONE);
  }
  fs.chmodSync(dir, 0o500);
  return () => fs.chmodSync(dir, 0o700);
}

const newAddress = () => ({ v: 1 as const, pipe: `\\\\.\\pipe\\hameau-${crypto.randomBytes(16).toString("hex")}`, key: crypto.randomBytes(32).toString("base64url"), pid: process.pid });

/** A made-up daemon on this system's local transport, where the hook and the command look for it. */
export async function listenLocal(server: http.Server, file: string): Promise<void> {
  if (!WINDOWS) return new Promise((r) => void server.listen(file, () => r()));
  const address = newAddress();
  requireProof(server, () => address);
  await new Promise<void>((r) => server.listen(address.pipe, r));
  fs.writeFileSync(file, JSON.stringify(address));
}

/** What a daemon that was killed leaves behind: a file whose process is gone, and nobody answering. */
export function leaveStaleSocket(file: string): void {
  if (WINDOWS) {
    const gone = spawnSync(process.execPath, ["-e", ""]).pid;
    return fs.writeFileSync(file, JSON.stringify({ ...newAddress(), pid: gone }));
  }
  const listen = `require("net").createServer().listen(${JSON.stringify(file)}, () => process.kill(process.pid, "SIGKILL"))`;
  spawnSync(process.execPath, ["-e", listen], { timeout: 10_000 });
  assert.ok(fs.lstatSync(file).isSocket(), "no socket was opened");
}
