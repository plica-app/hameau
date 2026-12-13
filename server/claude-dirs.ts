// Claude Code's configuration folders on this machine: ~/.claude, and one more for each account started
// with its own CLAUDE_CONFIG_DIR (Francois does that for each account added to it).
//
// Where the others come from:
// - a session says where its conversation is (`transcript_path`, in every hook event). Once checked,
//   its `projects` folder is remembered (paths.claudeProjects), so that its conversations and its
//   consumption are still found after a restart;
// - the folders the user named to `hooks install` (paths.claudeDirs), so that uninstalling finds them.
//
// ~/.claude/projects is read as it always was. In the others, links are not followed.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathKey } from "../shared/scope.ts";
import { isRecord, readJsonCached, writeFileAtomic } from "./files.ts";
import { expandHome, paths } from "./paths.ts";

/** The default account's conversations. */
export const PROJECTS = process.env.CLAUDE_PROJECTS_DIR || path.join(os.homedir(), ".claude", "projects");
const SESSION_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WINDOWS = process.platform === "win32";
/** Folders and sessions remembered, at most: the oldest go first. */
const MAX_DIRS = 50;
const MAX_REPORTED = 2000;

/** What a path really is, to compare two of them (links, letter case and short names under Windows). */
function realKey(p: string): string {
  try {
    return pathKey(fs.realpathSync.native(p));
  } catch {
    return pathKey(path.resolve(p));
  }
}
export const samePlace = (a: string, b: string) => realKey(a) === realKey(b);

/** Is this transcript in the default account's folder? */
export const inDefaultAccount = (transcript: string) => samePlace(path.dirname(path.dirname(transcript)), PROJECTS);

/** Reaches `p` without going through any link. */
export function linkFree(p: string): boolean {
  try {
    return fs.realpathSync(p) === p;
  } catch {
    return false;
  }
}

/** A folder Claude Code uses as its configuration: it holds one of its files. Never the home folder itself, where ~/.claude.json is. */
export function isConfigDir(dir: string): boolean {
  if (samePlace(dir, os.homedir())) return false;
  return ["settings.json", ".claude.json"].some((f) => fs.statSync(path.join(dir, f), { throwIfNoEntry: false })?.isFile());
}

/**
 * A full local path without `..`. Decided on the text alone: under Windows, merely looking at
 * \\host\share would send this account's credentials to that host.
 */
function plainLocalPath(v: unknown): v is string {
  if (typeof v !== "string" || v.length > 4096 || /[\u0000-\u001f]/.test(v)) return false;
  if (WINDOWS ? !/^[a-z]:[\\/][^:]*$/i.test(v) : !v.startsWith("/")) return false;
  // Windows drops the dots and spaces that end a name: ".. " may be taken for "..".
  return !v.split(WINDOWS ? /[\\/]/ : "/").some((s) => s === ".." || (WINDOWS && /[. ]$/.test(s)));
}

// ---------------------------------------------------------------------------
// transcript_path
// ---------------------------------------------------------------------------

/** <configuration>/projects/<project>/<session>.jsonl, from the text alone; null for anything else. */
function transcriptShape(v: unknown, sessionId: string): string | null {
  if (!SESSION_RE.test(sessionId) || !plainLocalPath(v)) return null;
  const p = path.normalize(v);
  if (path.basename(p).toLowerCase() !== `${sessionId.toLowerCase()}.jsonl`) return null;
  const projects = path.dirname(path.dirname(p));
  return path.basename(projects) === "projects" && path.dirname(projects) !== projects ? p : null;
}

/**
 * The file to read for this `transcript_path`, or null when it isn't there or is not what it claims:
 * a regular file named after the session, in the `projects` folder of a Claude configuration, with no
 * link from `projects` down (the configuration folder itself may be reached through one).
 */
export function checkTranscript(v: unknown, sessionId: string): string | null {
  const p = transcriptShape(v, sessionId);
  if (!p) return null;
  const project = path.dirname(p);
  const config = path.dirname(path.dirname(project));
  try {
    if (!fs.lstatSync(p).isFile()) return null;
    const real = path.join(fs.realpathSync(config), "projects", path.basename(project), path.basename(p));
    if (fs.realpathSync(p) !== real) return null;
    if (inDefaultAccount(p)) return p;
    return isConfigDir(path.dirname(path.dirname(path.dirname(real)))) ? real : null;
  } catch {
    return null; // not written yet, or not readable
  }
}

/** Where each session says its conversation is, and whether that was checked. */
const reported = new Map<string, { path: string; known: boolean }>();

/** Takes the `transcript_path` of a hook event. One that can't be a transcript's path is ignored. */
export function reportTranscript(sessionId: string, v: unknown): void {
  const p = transcriptShape(v, sessionId);
  if (!p) return;
  const id = sessionId.toLowerCase();
  const before = reported.get(id);
  const same = before?.path === p && before.known;
  const file = same ? null : checkTranscript(p, id);
  // Not a transcript, or not written yet (the next event tries again): it doesn't replace a checked one.
  const r = same || (before?.known && !file) ? before : { path: p, known: !!file };
  reported.delete(id); // last again
  reported.set(id, r);
  if (reported.size > MAX_REPORTED) reported.delete(reported.keys().next().value!);
  if (file && !inDefaultAccount(file)) rememberProjects(path.dirname(path.dirname(file)));
}

/** The conversation of a session, where the session itself says it is. Checked again at each call. */
export function reportedTranscript(sessionId: string): string | null {
  const r = reported.get(sessionId.toLowerCase());
  return r ? checkTranscript(r.path, sessionId) : null;
}

// ---------------------------------------------------------------------------
// The folders known
// ---------------------------------------------------------------------------

const dirsIn = (json: unknown): string[] => (isRecord(json) && Array.isArray(json.dirs) ? json.dirs.filter((d): d is string => typeof d === "string" && path.isAbsolute(d)) : []);

const write = (file: string, dirs: string[]) => writeFileAtomic(file, JSON.stringify({ dirs }, null, 2) + "\n", { mode: 0o600, force: true });

let seen: string[] | null = null;
/** The `projects` folders sessions were seen in, besides the default one. Only the daemon adds some. */
export function seenProjects(): string[] {
  return (seen ??= dirsIn(readJsonCached(paths.claudeProjects())).filter((d) => plainLocalPath(d) && path.basename(d) === "projects"));
}

function rememberProjects(dir: string): void {
  const known = seenProjects();
  if (known.includes(dir)) return;
  seen = [...known, dir].slice(-MAX_DIRS);
  try {
    write(paths.claudeProjects(), seen);
  } catch {
    /* read-only home: known for this run */
  }
}

/** The folders the user named to `hooks install`, besides the default one. */
export function namedDirs(): string[] {
  return dirsIn(readJsonCached(paths.claudeDirs()));
}

/** Adds or removes a named folder. Throws rather than lose a list it can't read. */
export function setNamed(dir: string, on: boolean): void {
  const file = paths.claudeDirs();
  if (fs.existsSync(file) && !isRecord(readJsonCached(file))) throw new Error(`${file} illisible : corrige-le ou supprime-le, il liste les dossiers où les hooks sont installés`);
  const before = namedDirs();
  const others = before.filter((d) => pathKey(d) !== pathKey(dir));
  if (on ? others.length < before.length : others.length === before.length) return;
  write(file, on ? [...others, dir] : others);
}

/**
 * The other accounts' `projects` folders that exist now, as real paths, each once. A folder that is
 * gone (an account removed, a disk unplugged) is skipped, and comes back with its disk.
 */
export function otherProjects(): string[] {
  const out = new Map<string, string>();
  const mine = realKey(PROJECTS);
  for (const dir of [...seenProjects(), ...namedDirs().map((d) => path.join(d, "projects"))]) {
    try {
      const config = fs.realpathSync(path.dirname(dir));
      const real = path.join(config, "projects");
      if (linkFree(real) && realKey(real) !== mine && isConfigDir(config)) out.set(realKey(real), real);
    } catch {
      /* gone */
    }
  }
  return [...out.values()];
}

/** A folder typed by the user: its full path, or an error that says what is wrong with it. */
export function typedConfigDir(typed: string): string {
  const dir = expandHome(typed);
  // A relative one would start from the repository under `npm run`, not from where the user is.
  if (!path.isAbsolute(dir)) throw new Error(`donne le chemin complet du dossier de configuration : ${typed}`);
  return path.resolve(dir);
}
