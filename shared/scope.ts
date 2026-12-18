// Publication scope: which folders' agents may leave the machine towards a given destination.
// Pure and dependency-free, so other products (Plica) can reuse it as is.
//
// Rules:
// - a scope lists folders to include and folders to exclude; a folder covers its subfolders;
// - an agent is in scope when its working folder is under an included folder and under no
//   excluded one (the deepest rule wins, so you can exclude ~/dev/acme/secret inside ~/dev/acme);
// - no include, or no known working folder: not in scope. Nothing leaves by default.
// Paths may start with "~/" (the home folder); comparison is on whole path segments, so
// ~/dev/acme does not cover ~/dev/acme-perso.
//
// The home folder says which rules apply, so the result never depends on the machine that asks:
// "/Users/me" means POSIX paths, "C:\Users\me" means Windows ones. Under Windows:
// - "\" and "/" both separate, case is ignored, only "C:\…", "C:/…", "~\…" and "~/…" are understood;
// - anything else is refused rather than guessed: network and device paths (\\server\…, \\wsl$\…,
//   \\?\…), "C:folder", "\folder", "." and ".." segments, and names Windows would read as another
//   one (trailing dot or space, "name::$INDEX_ALLOCATION");
// - a refused working folder or include is out of scope; a refused exclude puts everything out of
//   scope, since ignoring it would publish the folder it was meant to protect;
// - a short name (SECRET~1) next to an exclude may be the excluded folder, so it counts as it.
// Links, junctions and "subst" drives are not followed, like symbolic links elsewhere.
// This module reads no file: the daemon also asks, for a git worktree, where it stands in its main
// checkout (server/git.ts, inScopeOrWorktree).

export interface Scope {
  include: string[];
  exclude: string[];
}

export const EMPTY_SCOPE: Scope = { include: [], exclude: [] };
/** The whole home folder. */
export const HOME_SCOPE: Scope = { include: ["~"], exclude: [] };

// --- Windows --------------------------------------------------------------------------------

const DRIVE = /^[A-Za-z]:[\\/]/;
const isWindowsHome = (home: string) => DRIVE.test(home) || home.startsWith("\\\\");
/** Characters no Windows name holds (":" opens a stream), or an ending Windows drops. */
const BAD_NAME = /[<>:"|?*\x00-\x1f]|[. ]$/;
const SHORT_NAME = /~\d+(\.[^.]{0,3})?$/;

/** "e:/Dev//x/" -> ["E:", "Dev", "x"]; null when the path is not plainly a folder on a drive. */
function segments(p: string): string[] | null {
  if (!DRIVE.test(p)) return null;
  const [drive = "", ...names] = p.split(/[\\/]+/).filter(Boolean);
  return names.some((n) => BAD_NAME.test(n)) ? null : [drive.toUpperCase(), ...names];
}

/** Same, with "~" as the home folder. */
const segmentsFrom = (p: string, home: string) => segments(/^~(?=$|[\\/])/.test(p) ? home + "\\" + p.slice(1) : p);

const join = (segs: string[]) => (segs.length === 1 ? segs[0] + "\\" : segs.join("\\"));

/**
 * Case folding that never takes two different folders for the same one: only plain pairs (É/é), not
 * the letters Unicode folds but Windows keeps apart (the Kelvin sign and "k").
 */
const fold = (s: string) =>
  [...s].map((c) => (c.length === 1 && c.toLowerCase().toUpperCase() === c ? c.toLowerCase() : c)).join("");
/** The opposite, for excludes: in doubt, the same folder. */
const foldWide = (s: string) => s.normalize("NFC").toUpperCase().toLowerCase().toUpperCase();

const sameName = (a: string, b: string) => fold(a) === fold(b);
const maybeSameName = (a: string, b: string) => foldWide(a) === foldWide(b) || SHORT_NAME.test(a) || SHORT_NAME.test(b);

/** Depth of "folder" if "path" is that folder or below it, else -1. */
function coversWindows(folder: string[], path: string[], same: (a: string, b: string) => boolean): number {
  return folder.length <= path.length && folder.every((n, i) => same(n, path[i]!)) ? folder.length : -1;
}

function inScopeWindows(cwd: string, scope: Scope, home: string): boolean {
  const path = segmentsFrom(cwd, home);
  if (!path) return false;
  const exclude = scope.exclude.map((f) => segmentsFrom(f.trim(), home));
  if (!exclude.every((f) => f !== null)) return false;
  const include = scope.include.map((f) => segmentsFrom(f.trim(), home)).filter((f) => f !== null);
  const inc = Math.max(-1, ...include.map((f) => coversWindows(f, path, sameName)));
  if (inc < 0) return false;
  return Math.max(-1, ...exclude.map((f) => coversWindows(f, path, maybeSameName))) < inc;
}

/**
 * A path to compare or group folders by: one key for "e:/Dev/x" and "E:\dev\X\". Only Windows drive
 * paths change; any other one, POSIX included, is its own key.
 */
export function pathKey(p: string): string {
  const segs = segments(p);
  return segs ? segs.map(fold).join("\\") : p;
}

/** Is "path" this folder, or below it? For grouping; what may be published is inScope's decision. */
export function isUnder(path: string, folder: string): boolean {
  const a = pathKey(path);
  const b = pathKey(folder);
  return a === b || a.startsWith(b + (segments(folder) ? "\\" : "/"));
}

/** The folders of a Windows scope that can't be understood, to refuse them when they are typed. */
export function unreadableFolders(scope: Partial<Scope> | null | undefined, home: string): string[] {
  if (!isWindowsHome(home)) return [];
  return [scope?.include, scope?.exclude]
    .flatMap((xs: unknown) => (Array.isArray(xs) ? xs : []))
    .filter((x): x is string => typeof x === "string" && !!x.trim() && !segmentsFrom(x.trim(), home));
}

// --- Both -----------------------------------------------------------------------------------

/** "~/dev/x/" -> "/Users/me/dev/x"; keeps other absolute paths; trims trailing slashes. */
export function expandPath(p: string, home: string): string {
  let out = p.trim();
  if (isWindowsHome(home)) {
    const segs = segmentsFrom(out, home);
    return segs ? join(segs) : out;
  }
  if (out === "~") out = home;
  else if (out.startsWith("~/")) out = home.replace(/\/+$/, "") + out.slice(1);
  out = out.replace(/\/+/g, "/");
  return out.length > 1 ? out.replace(/\/+$/, "") : out;
}

/** "/Users/me/dev/x" -> "~/dev/x" (Windows: "~\dev\x"), for display and storage. */
export function tildePath(p: string, home: string): string {
  if (isWindowsHome(home)) {
    const segs = segmentsFrom(p.trim(), home);
    const h = segments(home);
    if (!segs) return p.trim();
    return h && coversWindows(h, segs, sameName) >= 0 ? ["~", ...segs.slice(h.length)].join("\\") : join(segs);
  }
  const h = home.replace(/\/+$/, "");
  const e = expandPath(p, home);
  if (e === h) return "~";
  return e.startsWith(h + "/") ? "~" + e.slice(h.length) : e;
}

/** Depth of `folder` if `path` is that folder or below it, else -1. */
function covers(folder: string, path: string): number {
  if (folder === "/") return 0;
  if (path === folder || path.startsWith(folder + "/")) return folder.split("/").length;
  return -1;
}

export function inScope(cwd: string | null | undefined, scope: Scope, home: string): boolean {
  if (!cwd || !scope.include.length) return false;
  if (isWindowsHome(home)) return inScopeWindows(cwd, scope, home);
  const path = expandPath(cwd, home);
  if (!path.startsWith("/")) return false;
  const best = (folders: string[]) => Math.max(-1, ...folders.map((f) => covers(expandPath(f, home), path)));
  const inc = best(scope.include);
  if (inc < 0) return false;
  return best(scope.exclude) < inc;
}

/**
 * Cleans user input: trimmed, "~"-relative where possible, absolute only, no duplicates. A Windows
 * exclude that can't be understood is kept as typed: it blocks the link (see inScope) and shows why.
 */
export function normalizeScope(scope: Partial<Scope> | null | undefined, home: string): Scope {
  if (isWindowsHome(home)) {
    const readable = (x: string) => segmentsFrom(x, home) !== null;
    const tidy = (xs: unknown, keep: (x: string) => boolean) => {
      const out = new Map<string, string>();
      for (const x of Array.isArray(xs) ? xs : []) {
        if (typeof x !== "string" || !x.trim() || !keep(x.trim())) continue;
        const key = pathKey(expandPath(x, home));
        if (!out.has(key)) out.set(key, tildePath(x, home));
      }
      return [...out.values()];
    };
    // Only the includes are capped: an exclude dropped in silence would publish its folder.
    return { include: tidy(scope?.include, readable).slice(0, 50), exclude: tidy(scope?.exclude, () => true) };
  }
  const clean = (xs: unknown) =>
    [...new Set((Array.isArray(xs) ? xs : []).filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => tildePath(x, home)))]
      .filter((x) => x === "~" || x.startsWith("~/") || x.startsWith("/"))
      .slice(0, 50);
  return { include: clean(scope?.include), exclude: clean(scope?.exclude) };
}

/** One line for the UI: "~/dev/acme, ~/dev/kpis (sauf ~/dev/acme/rh)". */
export function describeScope(scope: Scope): string {
  if (!scope.include.length) return "aucun dossier : rien n'est publié";
  const inc = scope.include.includes("~") ? "tout ton dossier personnel" : scope.include.join(", ");
  return scope.exclude.length ? `${inc} (sauf ${scope.exclude.join(", ")})` : inc;
}

/**
 * Folders worth suggesting from agents' working folders: each one's project root, guessed as
 * the folder right under the deepest common "container" (~/dev, ~/code, ~/src…).
 * Simple heuristic: keep the first two segments under home (~/dev/acme), or one for home itself.
 */
export function suggestFolders(cwds: (string | null | undefined)[], home: string): string[] {
  const sep = isWindowsHome(home) ? "\\" : "/";
  const out = new Map<string, string>();
  for (const c of cwds) {
    if (!c) continue;
    const t = tildePath(c, home);
    if (!t.startsWith("~" + sep)) continue;
    const folder = t.split(sep).slice(0, 3).join(sep);
    const key = isWindowsHome(home) ? pathKey(expandPath(folder, home)) : folder;
    if (!out.has(key)) out.set(key, folder);
  }
  return [...out.values()].sort();
}
