// Writing small state files safely: never a half-written file, never a symlink replaced by a copy,
// never a private file made readable by others.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { WINDOWS, createPrivateFile, ensurePrivateDirWindows, isMovedPrivateFile, tightenPrivateFilesWindows } from "./private.ts";

/**
 * Writes `text` to `file` atomically (temporary file, then rename). A symlink is followed, so its
 * target is updated and the link stays (dotfiles setups). The file keeps its permissions; a new file
 * gets `mode`. `mode` given and `force`: applied even to an existing file. `closed`: under Windows,
 * the file gets entries of its own, closed to others, instead of its folder's rights.
 */
export function writeFileAtomic(file: string, text: string | Uint8Array, opts: { mode?: number; force?: boolean; closed?: boolean } = {}): void {
  forgetCached(file);
  let target = file;
  try {
    target = fs.realpathSync(file);
  } catch {
    /* does not exist yet */
  }
  const existing = fs.statSync(target, { throwIfNoEntry: false });
  const mode = opts.force && opts.mode !== undefined ? opts.mode : existing ? existing.mode & 0o777 : (opts.mode ?? 0o644);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  // Unpredictable name, exclusive creation: never follows a symlink planted at the temporary path
  // ("wx" fails if anything already exists there, a symlink included).
  const tmp = `${target}.tmp-${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
  try {
    // Windows: a file inherits its folder's rights; a private one placed elsewhere gets its own first.
    const own = WINDOWS && (opts.closed || isMovedPrivateFile(file));
    if (own) createPrivateFile(tmp);
    fs.writeFileSync(tmp, text, { mode, flag: own ? "r+" : "wx" });
    fs.chmodSync(tmp, mode); // the mode given to writeFileSync goes through the umask
    rename(tmp, target);
    forgetCached(target);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") fs.rmSync(tmp, { force: true });
    throw e;
  }
}

/** Windows refuses to replace a file another process has open (the daemon, an antivirus): tried again for 0.5 s. */
function rename(from: string, to: string): void {
  for (let left = WINDOWS ? 25 : 0; ; left--) {
    try {
      return fs.renameSync(from, to);
    } catch (e) {
      if (!left || !["EPERM", "EACCES", "EBUSY"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e;
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  }
}

/** A JSON object (not null, not an array): what every state file holds at its top level. */
export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Makes sure `dir` is a private folder of this user: created 0700 if missing. An existing one must be
 * a real folder owned by this user, else this throws. One others could read or write is tightened to
 * 0700 (it holds the token and the socket); returns "wasWritable" when others could write to it, so
 * the caller replaces what may have been swapped or read (the token). Throws if the chmod fails.
 * Windows has no such modes: "wasOpen" there, whatever others could do (server/private.ts).
 */
export function ensurePrivateDir(dir: string): "ok" | "tightened" | "wasWritable" | "wasOpen" {
  if (WINDOWS) return ensurePrivateDirWindows(dir);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = fs.lstatSync(dir);
  if (!st.isDirectory()) throw new Error(`${dir} n'est pas un dossier`);
  if (typeof process.getuid === "function" && st.uid !== process.getuid()) throw new Error(`${dir} appartient à un autre compte`);
  if (!(st.mode & 0o077)) return "ok";
  try {
    fs.chmodSync(dir, 0o700);
  } catch (e) {
    throw new Error(`${dir} est ouvert aux autres comptes et ne peut pas être resserré (${(e as Error).message}) : chmod 700 "${dir}"`);
  }
  return st.mode & 0o022 ? "wasWritable" : "tightened";
}

/**
 * Files holding secrets or personal data (device tokens, names, missions): made 0600 if others could
 * read them, as long as they belong to this user. Returns the files tightened. Under Windows, throws
 * if one can't be (server/private.ts).
 */
export function tightenPrivateFiles(files: string[]): string[] {
  if (WINDOWS) return tightenPrivateFilesWindows(files);
  const done: string[] = [];
  for (const f of files) {
    try {
      const st = fs.statSync(f);
      if (!st.isFile() || !(st.mode & 0o077)) continue;
      if (typeof process.getuid === "function" && st.uid !== process.getuid()) continue;
      fs.chmodSync(f, 0o600);
      done.push(f);
    } catch {
      /* missing or not ours: nothing to do */
    }
  }
  return done;
}

// ---------------------------------------------------------------------------
// Small files read on every refresh or publish tick (cloud.json, config.json, settings.json)
// ---------------------------------------------------------------------------

interface Cached {
  key: string;
  text: string | null;
  json?: { value: unknown };
}
const cache = new Map<string, Cached>();

/** How many times a cached file was really read from disk (for the tests). */
export const cacheStats = { reads: 0 };

/** What identifies a version of the file without reading it: a rename (our atomic writes, most editors) changes the inode. */
function statKey(file: string): string {
  try {
    const st = fs.statSync(file);
    return `${st.ino}:${st.mtimeMs}:${st.size}`;
  } catch {
    return "missing";
  }
}

/** Forgets what was read of `file`: the next read goes to the disk (called by every write here). */
export function forgetCached(file: string) {
  cache.delete(file);
}

function entry(file: string): Cached {
  const key = statKey(file);
  const hit = cache.get(file);
  if (hit && hit.key === key) return hit;
  let text: string | null = null;
  if (key !== "missing") {
    cacheStats.reads++;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      text = null;
    }
  }
  const fresh: Cached = { key, text };
  cache.set(file, fresh);
  return fresh;
}

/**
 * The file's text, or null if it is missing or unreadable. Read once, then again only when the file
 * changes (one stat per call instead of a read and a parse) or after a write through this module.
 */
export function readTextCached(file: string): string | null {
  return entry(file).text;
}

/**
 * The file's JSON, parsed once per version of the file; undefined if missing, unreadable or not
 * JSON. A copy each time: a caller that edits what it got (then writes it back) can't change what
 * the next caller reads.
 */
export function readJsonCached(file: string): unknown {
  const e = entry(file);
  if (!e.json) {
    let value: unknown;
    try {
      value = e.text === null ? undefined : JSON.parse(e.text);
    } catch {
      value = undefined;
    }
    e.json = { value };
  }
  return e.json.value === undefined ? undefined : structuredClone(e.json.value);
}
