// Missions: the neutralisation profiles proved by MI-6 (docs/spec/missions-launch-matrix.md), in one place.
// The launcher (server/mission-launch.ts) applies them; the trap kit (conformance/traps/) proves them with
// these very values. Changing one of them means replaying the proof and bumping its version.

import fs from "node:fs";
import path from "node:path";

// --- git-v1 ----------------------------------------------------------------------------------------------

/** Id and version of the git neutralisation profile, for the plan's `neutralisation` field. */
export const GIT_PROFILE = "git-v1";

/** git's empty tree: always known to git, it needs no object in the repository. */
export const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/** The git the profile was proved with; an older one is refused (`--attr-source`, GIT_NO_LAZY_FETCH are recent). */
export const GIT_MIN_VERSION = [2, 51, 2] as const;

const slash = (p: string) => p.replace(/\\/g, "/");

/**
 * Arguments put before every git subcommand the launcher runs on a mission repository.
 * - core.hooksPath to an empty folder: no hook, whatever .git/config or husky set.
 * - --attr-source=<empty tree>: the repository's .gitattributes are not read, so no filter, LFS or text
 *   conversion from the repository applies (the person's own info/attributes and global attributes still do).
 * - core.fsmonitor=false, submodule.recurse=false, protocol.allow=never: no daemon, no submodule, no transport.
 */
export function gitNeutralArgs(emptyHooksDir: string): string[] {
  return ["-c", `core.hooksPath=${slash(emptyHooksDir)}`, "-c", "core.fsmonitor=false", "-c", "submodule.recurse=false", "-c", "protocol.allow=never", `--attr-source=${EMPTY_TREE}`];
}

/** Environment the launcher sets for every git call of its own (never for the session). */
export const GIT_NEUTRAL_ENV: Readonly<Record<string, string>> = {
  GIT_LFS_SKIP_SMUDGE: "1",
  GIT_NO_LAZY_FETCH: "1",
  GIT_TERMINAL_PROMPT: "0",
  GIT_OPTIONAL_LOCKS: "0",
};

/** "git version 2.51.2.windows.1" → whether it is at least GIT_MIN_VERSION. */
export function gitVersionOk(text: string): boolean {
  const m = /git version (\d+)\.(\d+)\.(\d+)/.exec(text);
  if (!m) return false;
  const v = [Number(m[1]), Number(m[2]), Number(m[3])];
  for (let i = 0; i < 3; i++) if (v[i] !== GIT_MIN_VERSION[i]) return v[i]! > GIT_MIN_VERSION[i]!;
  return true;
}

/**
 * Branch derived from the ticket key. Open question 6 of missions.md, default applied: `mission/<KEY>`,
 * refused when it exists. The one place that names it.
 */
export function missionBranch(key: string): string {
  return `mission/${key}`;
}

// --- claude-code-v1 --------------------------------------------------------------------------------------

export const CLAUDE_PROFILE = "claude-code-v1";

/**
 * Project and local settings off (hooks, statusLine, apiKeyHelper, env, permissions, plugins, skills, agents,
 * commands), `.mcp.json` off; the person's own settings and hooks kept (Hameau's observation hooks live there).
 * Plan mode: the read-only ceiling. Never --safe-mode, --bare, --restricted or disableAllHooks.
 */
export const CLAUDE_NEUTRAL_ARGS: string[] = ["--setting-sources", "user", "--strict-mcp-config", "--permission-mode", "plan"];

// --- codex-v1 --------------------------------------------------------------------------------------------

export const CODEX_PROFILE = "codex-v1";

/**
 * The exact path form Codex matches its `projects` keys against. Proved on Windows: a trailing separator, forward
 * slashes or a lowercase drive letter do NOT match, and the override then fails OPEN (the trust stays). So: the
 * real path as the OS gives it, native separators, uppercase drive, no trailing separator.
 */
export function codexProjectKey(folder: string, platform: NodeJS.Platform = process.platform): string {
  let p = fs.existsSync(folder) ? fs.realpathSync.native(folder) : folder;
  if (platform === "win32") {
    p = path.win32.normalize(p).replace(/^([a-z]):/, (_, d: string) => `${d.toUpperCase()}:`);
    if (p.length > 3) p = p.replace(/\\+$/, "");
  } else {
    p = path.posix.normalize(p);
    if (p.length > 1) p = p.replace(/\/+$/, "");
  }
  return p;
}

/**
 * Whether a path can be written as a TOML literal string ('...', no escaping): no `'`, and no control character
 * but tab (TOML 1.0: U+0000 to U+0008, U+000A to U+001F and U+007F are not allowed there).
 */
export function tomlLiteralOk(s: string): boolean {
  return !s.includes("'") && !/[\u0000-\u0008\u000a-\u001f\u007f]/.test(s);
}

/** TOML literal string ('...'): no escaping, so a path holding `'` cannot be expressed and is refused. */
export function tomlLiteral(s: string): string {
  if (!tomlLiteralOk(s)) throw new Error(`chemin non exprimable en TOML littéral : ${s}`);
  return `'${s}'`;
}

/** The `-c projects=…` value for keys already in Codex's form (codexProjectKey). */
export function codexProjectsOverride(keys: string[]): string {
  return `projects={ ${keys.map((k) => `${tomlLiteral(k)} = { trust_level = "untrusted" }`).join(", ")} }`;
}

/**
 * Flags the launcher adds. Every folder given (the worktree and the main repository) is explicitly untrusted
 * for this invocation, which keeps the repository's `.codex/` from loading; `-c projects={}` does NOT do it (the
 * table is merged with the person's own). Then the read-only sandbox and approvals on request (invariant 7).
 */
export function codexNeutralArgs(folders: string[]): string[] {
  return ["-c", codexProjectsOverride(folders.map((f) => codexProjectKey(f))), "--sandbox", "read-only", "--ask-for-approval", "on-request"];
}

/** Removed from the session's environment whatever the tool (Grok's trust gate switch). */
export const REMOVED_ENV: readonly string[] = ["GROK_FOLDER_TRUST"];
