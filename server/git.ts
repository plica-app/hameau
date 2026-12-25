// The git branch of a working folder, read from the files (no `git` process): walk up to the
// `.git` entry, read HEAD. A worktree has a `.git` file ("gitdir: <path>") instead of a folder.
// Cached by HEAD's modification time, so a refresh costs a few stat calls. A detached HEAD or no
// repository means no branch. The branch name stays in this module: callers only get the ticket key.
// Also where a worktree stands in its main checkout, so a village's scope covers the worktrees of
// the projects it includes, wherever they were created.

import fs from "node:fs";
import path from "node:path";
import { inScope, pathKey, type Scope } from "../shared/scope.ts";
import { ticketKeysOf } from "../shared/ticket.ts";

const cache = new Map<string, { mtimeMs: number; branch: string | null }>();

/** The directory holding HEAD for a folder inside a repository, or null. */
function gitDirOf(cwd: string): string | null {
  let dir = path.resolve(cwd);
  for (let i = 0; i < 64; i++) {
    const dotgit = path.join(dir, ".git");
    let st: fs.Stats | null = null;
    try {
      st = fs.statSync(dotgit);
    } catch {
      /* not here */
    }
    if (st?.isDirectory()) return dotgit;
    if (st?.isFile()) {
      try {
        const m = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(dotgit, "utf8"));
        if (m) return path.resolve(dir, m[1]!);
      } catch {
        /* unreadable */
      }
      return null;
    }
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
  return null;
}

/** Current branch name of the repository around `cwd`; null when detached or not in a repository. */
export function branchOf(cwd: string | null | undefined): string | null {
  if (!cwd) return null;
  const gitDir = gitDirOf(cwd);
  if (!gitDir) return null;
  const head = path.join(gitDir, "HEAD");
  try {
    const { mtimeMs } = fs.statSync(head);
    const hit = cache.get(head);
    if (hit && hit.mtimeMs === mtimeMs) return hit.branch;
    const m = /^ref:\s*refs\/heads\/(.+?)\s*$/.exec(fs.readFileSync(head, "utf8"));
    const branch = m ? m[1]! : null;
    cache.set(head, { mtimeMs, branch });
    return branch;
  } catch {
    return null;
  }
}

/** The folder holding the `.git` entry around `cwd` (the working tree's root), or null. */
function workTreeRootOf(cwd: string): string | null {
  let dir = path.resolve(cwd);
  for (let i = 0; i < 64; i++) {
    try {
      fs.statSync(path.join(dir, ".git"));
      return dir;
    } catch {
      /* not here */
    }
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
  return null;
}

const samePath = (a: string, b: string) => pathKey(path.resolve(a)) === pathKey(path.resolve(b));

/**
 * When `cwd` is inside a linked worktree (`git worktree add`, wherever it lives), the same place in
 * the repository's main checkout: `~/wt/acme-feat/web` -> `~/dev/acme/web`. Null otherwise.
 * The worktree must be one git knows: its admin folder (`<main>/.git/worktrees/<name>`) points back
 * at this very `.git` file, so a hand-written `.git` file can't claim another repository, and a
 * submodule (also a `.git` file) or a bare repository (no main checkout) gives null.
 */
export function mainCheckoutOf(cwd: string | null | undefined): string | null {
  if (!cwd) return null;
  try {
    const root = workTreeRootOf(cwd);
    if (!root) return null;
    const dotgit = path.join(root, ".git");
    if (!fs.statSync(dotgit).isFile()) return null;
    const m = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(dotgit, "utf8"));
    if (!m) return null;
    const admin = path.resolve(root, m[1]!);
    const back = fs.readFileSync(path.join(admin, "gitdir"), "utf8").trim();
    if (!back || !samePath(path.resolve(admin, back), dotgit)) return null;
    const common = path.resolve(admin, fs.readFileSync(path.join(admin, "commondir"), "utf8").trim());
    if (path.basename(common) !== ".git" || !fs.statSync(common).isDirectory()) return null;
    const main = path.dirname(common);
    if (samePath(main, root)) return null;
    const rel = path.relative(root, path.resolve(cwd));
    return rel ? path.join(main, rel) : main;
  } catch {
    return null;
  }
}

/**
 * The publication scope, for a folder that may be a worktree: in scope where it is, or where it
 * stands in its main checkout. An exclude covering where it really is still wins, so excluding the
 * worktrees' folder keeps them out.
 */
export function inScopeOrWorktree(
  cwd: string | null | undefined,
  scope: Scope,
  home: string,
  mainOf: (cwd: string) => string | null = mainCheckoutOf,
): boolean {
  if (!cwd) return false;
  if (inScope(cwd, scope, home)) return true;
  const main = mainOf(cwd);
  if (!main || !inScope(main, scope, home)) return false;
  return !scope.exclude.length || !inScope(cwd, { include: scope.exclude, exclude: [] }, home);
}

/** Every ticket key the branch a folder is on may stand for (first = the plain first match). */
export function ticketsOf(cwd: string | null | undefined): string[] {
  return ticketKeysOf(branchOf(cwd));
}
