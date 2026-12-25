// Missions without Francois: the plan, the card's fingerprint and the launch.
// docs/spec/missions.md ("The confirmation card and the fingerprint", "Launching") and
// docs/spec/missions-launch-matrix.md ("What the launcher must apply").
//
// - The plan is resolved from local data only: the workspace (local table), HEAD read with git-v1, the
//   branch derived from the validated ticket key, the tool's .exe by known absolute path, the profile's
//   flags, a fixed brief. Nothing of the request but the ticket key and the tool reaches it.
// - The card is built from the plan, and Start carries the plan's fingerprint. Just before launching, the
//   plan is resolved again from scratch: any difference (HEAD, a branch that appeared, a setting, the tool's
//   file) is `failed` `changed`, and nothing starts.
// - git runs by absolute path, without a shell, with git-v1 on every call; the worktree is created from the
//   commit shown; an existing branch is refused.
// - The session opens in a new visible console (server/windows-launch.ts), argv as a vector, with an
//   explicit environment. Never the local API's `hire`: its folder and prompt are free, this one's are not.
//
// Only the cells allowed: Windows, Claude Code, plan mode (mission-route.ts, launchSupported). Codex's code stays
// here, refused before it is reached.

import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MISSION_PROVIDERS, type Lang, type MissionBlock, type MissionCardPlan, type MissionFailureCode, type MissionProvider } from "../shared/protocol.ts";
import { tildePath } from "../shared/scope.ts";
import {
  CLAUDE_PROFILE,
  claudeNeutralArgs,
  claudeVersionOk,
  CODEX_PROFILE,
  codexProjectKey,
  codexProjectsOverride,
  GIT_NEUTRAL_ENV,
  GIT_PROFILE,
  GIT_SESSION_PROFILE,
  gitDirShapes,
  gitDirsOnDisk,
  gitdirCandidates,
  gitfileContent,
  gitLocalConfig,
  gitNeutralArgs,
  gitSessionEnv,
  includeTargets,
  infoAttributesActive,
  gitVersionOk,
  pathInside,
  placedPath,
  missionBranch,
  REMOVED_ENV,
  tomlLiteralOk,
} from "./mission-profiles.ts";
import { MISSION_TICKET_RE } from "./mission-request.ts";
import { launchSupported, type MissionHandoff, type MissionLauncher, type PlanRefusal, type PreparedPlan } from "./mission-route.ts";
import { MISSION_AGENT_PREFIX, type MissionSessions } from "./mission-sessions.ts";
import type { ConsoleSession, ConsoleSpec } from "./windows-launch.ts";

// --- The plan ------------------------------------------------------------------------------------------

/** A file the launch depends on: its path, size and modification time (a tool that updated itself changes it). */
export interface FileId {
  path: string;
  size: number;
  mtimeMs: number;
}

/** Every parameter the launch uses (spec, "The fingerprint"). Local only: never leaves the machine. */
export interface MissionPlan {
  v: 1;
  link: string;
  mission: string;
  ticket: string;
  provider: MissionProvider;
  francois: false;
  folder: string;
  label: string;
  head: string;
  branch: string;
  worktree: string;
  /** The tool's own configuration folder in use (its login): the tool's default, Hameau picks no other. */
  account: string;
  /** null: the tool's default model. */
  model: null;
  mode: "plan" | "default";
  sandbox: "none" | "read-only";
  neutralisation: string[];
  argv: string[];
  /**
   * The session's: set (names and values), removed, and the names kept from the service's environment.
   * `git`: what the launcher's own git calls get (never the session).
   */
  env: { set: Record<string, string>; removed: string[]; kept: string[]; git: Record<string, string> };
  /** SHA-256 of the brief given to the agent (the fixed template filled with the key). */
  brief: string;
  /** The person's own "allow" rules counted for the card (R4): shown, so in the fingerprint too. */
  allowRules: number | null;
  /** The tool, the launch helper and git: path, size, modification time. */
  files: FileId[];
}

/** RFC 8785 (JCS) for what a plan holds: objects with sorted keys, arrays, strings, integers, booleans, null. */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v === "boolean" || typeof v === "string") return JSON.stringify(v);
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new Error("nombre non canonique");
    return JSON.stringify(v);
  }
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    // JCS sorts by UTF-16 code units: the default sort of JavaScript strings.
    const keys = Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`;
  }
  throw new Error(`valeur non canonique : ${typeof v}`);
}

/** hex(SHA-256(JCS(plan))). Never leaves the machine. */
export function fingerprint(plan: MissionPlan): string {
  return crypto.createHash("sha256").update(canonicalJson(plan)).digest("hex");
}

/** The fixed local brief: the ticket key and nothing else (no text from the server, no ticket text). */
export function missionBrief(ticket: string, lang: Lang): string {
  if (!MISSION_TICKET_RE.test(ticket)) throw new Error("clé de ticket refusée");
  return lang === "en" ? `Ticket ${ticket}. Start by reading the ticket and proposing a plan.` : `Ticket ${ticket}. Commence par lire le ticket et proposer un plan.`;
}

/**
 * Names copied from the service's environment into the session's, when set; nothing else is inherited.
 * The one place to widen it. Windows' own variables, the tools' configuration and login, proxies. Not
 * Hameau's data folder nor its full transport: the launcher sets HAMEAU_SOCKET itself (missionSessionEnv), to
 * a transport that takes hook events only, which is all the person's hooks need.
 */
export const KEPT_ENV: Record<"common" | MissionProvider, readonly string[]> = {
  common: [
    "ALLUSERSPROFILE", "APPDATA", "CommonProgramFiles", "CommonProgramFiles(x86)", "CommonProgramW6432", "COMPUTERNAME", "ComSpec",
    "HOMEDRIVE", "HOMEPATH", "LOCALAPPDATA", "NUMBER_OF_PROCESSORS", "OS", "PATH", "PATHEXT", "PROCESSOR_ARCHITECTURE",
    "PROCESSOR_IDENTIFIER", "PROCESSOR_LEVEL", "PROCESSOR_REVISION", "ProgramData", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432",
    "PUBLIC", "SystemDrive", "SystemRoot", "TEMP", "TMP", "USERDOMAIN", "USERNAME", "USERPROFILE", "windir",
    "LANG", "LC_ALL", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy",
  ],
  claude: ["CLAUDE_CONFIG_DIR", "CLAUDE_CODE_GIT_BASH_PATH", "ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX"],
  codex: ["CODEX_HOME", "OPENAI_API_KEY", "OPENAI_BASE_URL"],
  grok: [],
};

/** The session's environment: the kept names (case-insensitive, as Windows), then what the launcher sets. */
export function sessionEnv(from: NodeJS.ProcessEnv, provider: MissionProvider, set: Record<string, string>): { env: Record<string, string>; kept: string[] } {
  const wanted = new Map([...KEPT_ENV.common, ...KEPT_ENV[provider]].map((n) => [n.toLowerCase(), n]));
  const removed = new Set(REMOVED_ENV.map((n) => n.toLowerCase()));
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(from)) {
    const name = wanted.get(k.toLowerCase());
    if (name && v !== undefined && !removed.has(k.toLowerCase()) && !v.includes("\0")) env[k] = v;
  }
  Object.assign(env, set);
  return { env, kept: Object.keys(env).filter((k) => !(k in set)).sort() };
}

/**
 * What the launcher sets in a mission's session:
 * - HAMEAU_AGENT_ID (mission:<token>) tells the hamlet whose session it is; HAMEAU_SOCKET, the hooks' own
 *   transport of this daemon (hook events only: server/routes.ts, HOOK_ROUTES), lets the person's hooks reach it
 *   whatever its data folder. Nothing else of Hameau.
 * - NoDefaultCurrentDirectoryInExePath=1, always (set here, so a machine's value can't undo it): Windows' shell
 *   (cmd.exe, and what follows its rules) then no longer looks a bare program name up in the current folder, the
 *   worktree. A program at the repository's root named like a tool (`node.exe`, `git.com`) is not run by a command
 *   of the person's own configuration (a hook, a status line, a global npm command's `.cmd` shim) run there.
 *   Proved by conformance/adverse-traps.test.ts.
 * - DISABLE_AUTOUPDATER=1: the tool doesn't replace itself during the session; the version that runs is the one the
 *   card's plan names (its file is in the fingerprint) and the one the traps proved (docs/spec/missions-launch-matrix.md).
 * - `git`: the session's git environment (git-session-v1, server/mission-profiles.ts gitSessionEnv): every git the
 *   session's tools or the person's hooks start inherits it, and runs nothing the repository's configuration names.
 */
export function missionSet(token: string, socket: string, git: Record<string, string>): Record<string, string> {
  return { HAMEAU_AGENT_ID: `${MISSION_AGENT_PREFIX}${token}`, HAMEAU_SOCKET: socket, NoDefaultCurrentDirectoryInExePath: "1", DISABLE_AUTOUPDATER: "1", ...git };
}

/** The environment of a mission's session, as the launcher builds it. */
export function missionSessionEnv(from: NodeJS.ProcessEnv, provider: MissionProvider, token: string, socket: string, git: Record<string, string>): Record<string, string> {
  return sessionEnv(from, provider, missionSet(token, socket, git)).env;
}

// --- What the launcher reads and runs --------------------------------------------------------------------

export interface GitResult {
  status: number | null;
  stdout: string;
}

export interface LaunchDeps {
  platform: NodeJS.Platform;
  home: string;
  /** The service's environment (the source of the kept names, and of the tools' folders). */
  env: NodeJS.ProcessEnv;
  /** Hameau's private folder: the empty hooks folder. */
  dataDir: string;
  /** The hooks' own transport of this daemon (the file that holds the pipe's address): hook events only. */
  socket: string;
  /**
   * Where the missions' worktrees go: outside every repository and outside Hameau's data folder (an
   * uninstall removes that one; the person's work in a worktree must survive it). The launcher's choice.
   */
  worktreesDir: string;
  lang: () => Lang;
  /** git by absolute path, or null when none of the known installs is there. */
  gitExe: () => string | null;
  /** Runs `git <args>` in `cwd` with GIT_NEUTRAL_ENV, no shell, without blocking the daemon. */
  git: (exe: string, args: string[], cwd: string) => Promise<GitResult>;
  /** The compiled helper (server/windows-launch.ts), or null. */
  helper: () => Promise<string | null>;
  open: (helper: string, spec: ConsoleSpec) => ConsoleSession;
  stat: (p: string) => FileId | null;
  /** What the tool answers to `--version` (this very file), or null. */
  toolVersion: (exe: FileId) => Promise<string | null>;
  realpath: (p: string) => string | null;
  /** Node, the program this service runs on (absolute path): it runs the session's own hook (mission-shown.ts). */
  node: string;
  sessions: MissionSessions;
  /** Sessions of remote origin allowed at once (the local limit). */
  maxSessions: () => number;
}

/** The tool's .exe by known absolute path (matrix, "Binary resolution"): never a shim, never PATH. */
export function toolCandidates(provider: MissionProvider, home: string, env: NodeJS.ProcessEnv): string[] {
  const local = env.LOCALAPPDATA && path.win32.isAbsolute(env.LOCALAPPDATA) ? env.LOCALAPPDATA : path.win32.join(home, "AppData", "Local");
  switch (provider) {
    case "claude":
      return [path.win32.join(home, ".local", "bin", "claude.exe")];
    case "codex":
      return [path.win32.join(local, "Programs", "OpenAI", "Codex", "bin", "codex.exe"), path.win32.join(home, ".codex", "packages", "standalone", "current", "bin", "codex.exe")];
    default:
      return [];
  }
}

/** Git for Windows, by its known install folders. */
export function gitCandidates(env: NodeJS.ProcessEnv, home: string): string[] {
  const abs = (p: string | undefined) => (p && path.win32.isAbsolute(p) ? p : null);
  const roots = [abs(env.ProgramW6432), abs(env.ProgramFiles), abs(env.LOCALAPPDATA) ? path.win32.join(env.LOCALAPPDATA!, "Programs") : path.win32.join(home, "AppData", "Local", "Programs")];
  return [...new Set(roots.filter((r): r is string => !!r).map((r) => path.win32.join(r, "Git", "cmd", "git.exe")))];
}

/**
 * Git for Windows' `<Git>\cmd\git.exe` is a launcher: it runs `<Git>\<arch>\bin\git.exe` (ucrt64 since 2.56, mingw64
 * before). Every one there is in the plan beside it (its file in the fingerprint), so swapping any is `changed`,
 * whichever the launcher prefers. Empty: not that layout (refused).
 */
export function gitCores(launcher: string, stat: (p: string) => FileId | null): string[] {
  const dir = path.win32.dirname(launcher);
  if (path.win32.basename(dir).toLowerCase() !== "cmd") return [];
  const root = path.win32.dirname(dir);
  return ["ucrt64", "mingw64", "clangarm64", "mingw32"].map((a) => path.win32.join(root, a, "bin", "git.exe")).filter((p) => !!stat(p));
}

/** The tool's configuration folder in use, as the tool would pick it from this environment. */
export function toolConfigDir(provider: MissionProvider, home: string, env: NodeJS.ProcessEnv): string {
  if (provider === "claude") return env.CLAUDE_CONFIG_DIR && path.isAbsolute(env.CLAUDE_CONFIG_DIR) ? env.CLAUDE_CONFIG_DIR : path.join(home, ".claude");
  return env.CODEX_HOME && path.isAbsolute(env.CODEX_HOME) ? env.CODEX_HOME : path.join(home, ".codex");
}

/**
 * How many "allow" rules of the person's own apply (R4): Claude's permissions.allow in its user settings,
 * Codex's exec-policy rules files. null when they can't be read.
 */
export function userAllowRules(provider: MissionProvider, configDir: string): number | null {
  try {
    if (provider === "claude") {
      const file = path.join(configDir, "settings.json");
      if (!fs.existsSync(file)) return 0;
      const s = JSON.parse(fs.readFileSync(file, "utf8")) as { permissions?: { allow?: unknown } };
      return Array.isArray(s?.permissions?.allow) ? s.permissions.allow.length : 0;
    }
    const dir = path.join(configDir, "rules");
    return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".rules")).length : 0;
  } catch {
    return null;
  }
}

/**
 * Whether the person already trusted this repository in Claude Code. Asked at the start of a session in a terminal, a
 * "yes" is recorded for the main repository, for good: from then on its hooks and settings load in every ordinary
 * session there. A mission must not be what brings that about, and Claude Code documents no way to open a terminal
 * session without the question or without the record: so the launcher only reads the record (never writes it), and
 * starts nothing until the person has decided in a session of their own.
 * The record: `projects[<main repository>].hasTrustDialogAccepted` in Claude Code's state file (`.config.json` of the
 * configuration folder when there is one, else `.claude.json` there, or in the home folder without CLAUDE_CONFIG_DIR).
 * Only this exact key counts for Claude Code (real path, forward slashes: proved; another case or a folder above
 * doesn't), so only this one does here.
 */
export function claudeRepositoryTrusted(repository: string, configDir: string, home: string, env: NodeJS.ProcessEnv): boolean {
  try {
    const older = path.join(configDir, ".config.json");
    const file = fs.existsSync(older) ? older : path.join(env.CLAUDE_CONFIG_DIR ? configDir : home, ".claude.json");
    const projects = (JSON.parse(fs.readFileSync(file, "utf8")) as { projects?: Record<string, { hasTrustDialogAccepted?: unknown } | null> } | null)?.projects;
    const key = repository.replace(/\\/g, "/");
    return !!projects && Object.hasOwn(projects, key) && projects[key]?.hasTrustDialogAccepted === true;
  } catch {
    return false;
  }
}

/**
 * Whether the person's own settings turn every hook off (`disableAllHooks`). The mission's hook would need them on, and
 * turning them back on would run hooks the person switched off: the launcher starts nothing, the card says why.
 */
export function claudeHooksOff(configDir: string): boolean {
  try {
    return (JSON.parse(fs.readFileSync(path.join(configDir, "settings.json"), "utf8")) as { disableAllHooks?: unknown } | null)?.disableAllHooks === true;
  } catch {
    return false; // no file, or one Claude Code can't read either
  }
}

const clean = (s: string, max: number) => s.replace(/[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, " ").slice(0, max);

/** The token of the session started for a mission (HAMEAU_AGENT_ID=mission:<token>): derived, so a re-resolved plan is equal. */
export function missionSessionToken(link: string, mission: string): string {
  return crypto.createHash("sha256").update(`session\n${link}\n${mission}`).digest("hex").slice(0, 32);
}

/** A short, deterministic name for this mission's worktree folder. */
function worktreeName(ticket: string, link: string, mission: string): string {
  return `${ticket}-${crypto.createHash("sha256").update(`${link}\n${mission}`).digest("hex").slice(0, 8)}`;
}

export type Resolved = { ok: true; plan: MissionPlan; card: MissionCardPlan; spec: ConsoleSpec; git: string; hooks: string } | { ok: false; code: PlanRefusal; blocked?: MissionBlock };

/**
 * Resolves the plan from scratch, from local data only. Called once before the card, and again just
 * before the launch: the two fingerprints must be equal.
 */
export async function resolvePlan(h: MissionHandoff, d: LaunchDeps): Promise<Resolved> {
  if (!launchSupported(h.provider, d.platform) || !MISSION_PROVIDERS.includes(h.provider)) return { ok: false, code: "unsupported" };
  if (!MISSION_TICKET_RE.test(h.ticket)) return { ok: false, code: "unsupported" };

  // The tool: a regular .exe at a known path (its real path: Codex's `current` is a link).
  const exe = toolCandidates(h.provider, d.home, d.env)
    .map((p) => d.realpath(p))
    .find((p): p is string => !!p && /\.exe$/i.test(p) && !!d.stat(p));
  if (!exe) return { ok: false, code: "unsupported" };
  const helper = await d.helper();
  const gitExe = d.gitExe();
  if (!helper || !gitExe) return { ok: false, code: "unsupported" };
  const cores = d.platform === "win32" ? gitCores(gitExe, d.stat) : [];
  if (d.platform === "win32" && !cores.length) return { ok: false, code: "unsupported" };
  // Node's real path: a link to it (a version manager's) could be moved after the card.
  const node = d.realpath(d.node);
  if (!node || !path.win32.isAbsolute(node)) return { ok: false, code: "unsupported" };
  const files = [exe, helper, gitExe, ...cores, ...(h.provider === "claude" ? [node] : [])].map((p) => d.stat(p));
  if (files.some((f) => !f)) return { ok: false, code: "unsupported" };

  // The cap on sessions of remote origin.
  if (d.sessions.running().length >= d.maxSessions()) return { ok: false, code: "busy" };

  // The folder: there, and a git work tree.
  const folder = h.workspace.path;
  try {
    if (!fs.statSync(folder).isDirectory()) return { ok: false, code: "folder" };
  } catch {
    return { ok: false, code: "folder" };
  }
  const hooks = path.join(d.dataDir, "missions", "empty-hooks");
  // The session's attributes file (git-session-v1): empty, like the hooks folder.
  const attributes = path.join(d.dataDir, "missions", "empty-attributes");
  try {
    fs.mkdirSync(hooks, { recursive: true });
    if (fs.readdirSync(hooks).length) return { ok: false, code: "unsupported" };
    if (!fs.existsSync(attributes)) fs.writeFileSync(attributes, "");
    if (!fs.statSync(attributes).isFile() || fs.statSync(attributes).size !== 0) return { ok: false, code: "unsupported" };
  } catch {
    return { ok: false, code: "unsupported" };
  }
  const git = (args: string[]) => d.git(gitExe, [...gitNeutralArgs(hooks), ...args], folder);
  const version = await d.git(gitExe, ["--version"], d.dataDir);
  if (version.status !== 0 || !gitVersionOk(version.stdout)) return { ok: false, code: "unsupported" };
  if ((await git(["rev-parse", "--is-inside-work-tree"])).stdout.trim() !== "true") return { ok: false, code: "folder" };
  // The folder must be the main working tree's root: not a subfolder, not a linked worktree. Codex keys its
  // trust on the exact folder, and a worktree inherits its main repository's: keying anything else fails open.
  const where = (await git(["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"])).stdout.split(/\r?\n/);
  const top = where[0] ? d.realpath(where[0]) : null;
  const common = where[1] ? d.realpath(where[1]) : null;
  const realFolder = d.realpath(folder);
  if (!top || !common || !realFolder || !samePath(top, realFolder) || !samePath(common, path.join(realFolder, ".git"))) return { ok: false, code: "folder" };
  // The repository's own git configuration (git-session-v1): what no environment can switch off refuses it, the
  // rest is named in the session's git environment. `.git/info/attributes` is read whatever GIT_ATTR_SOURCE says
  // (by the launcher's own `worktree add` too): an attribute line there refuses the repository.
  const listing = await git(["config", "--list", "--show-scope", "--name-only", "--includes"]);
  if (listing.status !== 0) return { ok: false, code: "unsupported" };
  const local = gitLocalConfig(listing.stdout);
  if (local.refused.length) return { ok: false, code: "unsupported" };
  try {
    const info = path.join(common, "info", "attributes");
    if (fs.existsSync(info) && infoAttributesActive(fs.readFileSync(info, "utf8"))) return { ok: false, code: "unsupported" };
  } catch {
    return { ok: false, code: "unsupported" };
  }
  // Includes that point into a working tree of the repository: what they hold changes with a checkout or a pull during
  // the session, after this reading. Refused (the target need not exist yet). Into the git folder, or elsewhere: kept.
  const incl = await git(["config", "--type=path", "--show-origin", "--show-scope", "--includes", "-z", "--get-regexp", "^include(if\\..*)?\\.path$"]);
  if (incl.status !== 0 && incl.status !== 1) return { ok: false, code: "unsupported" };
  const trees = await git(["worktree", "list", "--porcelain", "-z"]);
  if (trees.status !== 0) return { ok: false, code: "unsupported" };
  const roots = [realFolder, d.worktreesDir, ...trees.stdout.split("\0").filter((l) => l.startsWith("worktree ")).map((l) => l.slice("worktree ".length))];
  for (const target of includeTargets(incl.stdout, folder)) {
    // As written, its real path, and where a target that doesn't exist yet would be placed (a junction, a short name).
    const forms = [target, d.realpath(target), placedPath(target, d.realpath)].filter((p): p is string => !!p);
    const inTree = forms.some((t) => roots.some((r) => pathInside(t, r, d.platform)) && !pathInside(t, common, d.platform));
    if (inTree) return { ok: false, code: "unsupported" };
  }
  // The session reads attributes from sha1's empty tree: a repository of another hash would fail every git call.
  const format = await git(["rev-parse", "--show-object-format"]);
  if (format.status !== 0 || format.stdout.trim() !== "sha1") return { ok: false, code: "unsupported" };
  const headOut = await git(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
  const head = headOut.stdout.trim();
  if (headOut.status !== 0 || !/^[0-9a-f]{40}$/.test(head)) return { ok: false, code: "head" };
  // A folder of the tree shaped like a git directory: opened by name, git would read its own configuration
  // (mission-profiles.ts, gitDirShapes). Refused, and so is a `config` of the tree whose core.bare is true.
  const tree = await git(["ls-tree", "-r", "-z", head]);
  if (tree.status !== 0) return { ok: false, code: "unsupported" };
  const entries = treeEntries(tree.stdout);
  if (!entries) return { ok: false, code: "unsupported" };
  const shapes = gitDirShapes(entries.map((e) => e.path));
  if (shapes.dirs.length) return { ok: false, code: "unsupported" };
  for (const c of shapes.configs) {
    const bare = await git(["config", "--blob", `${head}:${c}`, "--type=bool", "core.bare"]);
    if (bare.status === 1) continue;
    if (bare.status !== 0 || bare.stdout.trim() !== "false") return { ok: false, code: "unsupported" };
  }
  // A file of the tree (a link too: without core.symlinks it is checked out as a file holding its target) that starts
  // with `gitdir:`: given as --git-dir or GIT_DIR, git would open the git directory it names, anywhere, with that one's
  // configuration. Every blob is searched as text (-a), without case; each hit's first bytes decide.
  const grep = await git(["grep", "-l", "-z", "-a", "-i", "--basic-regexp", "-e", "^gitdir:", head, "--"]);
  if (grep.status !== 0 && grep.status !== 1) return { ok: false, code: "unsupported" };
  // git grep doesn't read links: each one's target is read as well.
  const links = entries.filter((e) => e.mode === "120000").map((e) => e.path);
  for (const p of [...gitdirCandidates(grep.status === 0 ? grep.stdout : "", head), ...links]) {
    const blob = await git(["cat-file", "blob", `${head}:${p}`]);
    if (blob.status !== 0 || gitfileContent(blob.stdout.slice(0, 64))) return { ok: false, code: "unsupported" };
  }
  const info = await git(["log", "-1", "--no-show-signature", "--format=%an%x09%aI%x09%s", head]);
  const [author = "", date = "", ...subject] = info.status === 0 ? info.stdout.replace(/\r?\n$/, "").split("\t") : [];

  // The branch: derived from the key, refused when it exists.
  const branch = missionBranch(h.ticket);
  const exists = await git(["show-ref", "--verify", "--quiet", `refs/heads/${branch}`]);
  if (exists.status === 0) return { ok: false, code: "branch_exists" };
  if (exists.status !== 1) return { ok: false, code: "head" };

  // The worktree: the launcher's folder, outside the repository, named from the key and the mission.
  const parent = d.worktreesDir;
  try {
    fs.mkdirSync(parent, { recursive: true });
  } catch {
    return { ok: false, code: "unsupported" };
  }
  const realParent = d.realpath(parent);
  if (!realParent) return { ok: false, code: "unsupported" };
  const worktree = path.join(realParent, worktreeName(h.ticket, h.link.id, h.mission));
  if (fs.existsSync(worktree)) return { ok: false, code: "folder" };

  // The argv: constants, local values, and the validated key inside the fixed brief.
  const brief = missionBrief(h.ticket, d.lang());
  let flags: string[];
  const configDir = toolConfigDir(h.provider, d.home, d.env);
  if (h.provider === "claude") {
    const spellings = (name: string) => [path.join(configDir, name), placedPath(path.join(configDir, name), d.realpath)];
    const neutral = claudeNeutralArgs(spellings("projects"), spellings("plugins"), node);
    if (!neutral) return { ok: false, code: "unsupported" };
    flags = neutral;
    // The same version and trust conditions as the proof. Last, so any other refusal comes first; what the person can
    // settle themselves is said on the card, which starts nothing meanwhile.
    const version = await d.toolVersion(files[0]!).catch(() => null);
    if (!claudeVersionOk(version)) return { ok: false, code: "unsupported", blocked: "version" };
    if (!claudeRepositoryTrusted(realFolder, configDir, d.home, d.env)) return { ok: false, code: "unsupported", blocked: "trust" };
    if (claudeHooksOff(configDir)) return { ok: false, code: "unsupported", blocked: "hooks" };
  } else {
    // Codex: both folders explicitly untrusted, in the exact form Codex compares (fails open otherwise).
    const keys = [codexProjectKey(worktree, d.platform), codexProjectKey(folder, d.platform)];
    if (!keys.every(tomlLiteralOk)) return { ok: false, code: "unsupported" };
    flags = ["-c", codexProjectsOverride(keys), "--sandbox", "read-only", "--ask-for-approval", "on-request"];
  }
  const argv = [exe, ...flags, brief];
  if (argv.some((a) => a.includes("\0")) || worktree.includes("\0")) return { ok: false, code: "unsupported" };

  // The environment: explicit. HAMEAU_AGENT_ID tells the hamlet this session is a mission's.
  const token = missionSessionToken(h.link.id, h.mission);
  const set = missionSet(token, d.socket, gitSessionEnv(hooks, attributes, local.settings));
  const { env, kept } = sessionEnv(d.env, h.provider, set);
  const allowRules = userAllowRules(h.provider, configDir);

  const plan: MissionPlan = {
    v: 1,
    link: h.link.id,
    mission: h.mission,
    ticket: h.ticket,
    provider: h.provider,
    francois: false,
    folder,
    label: h.workspace.label,
    head,
    branch,
    worktree,
    account: configDir,
    model: null,
    mode: h.provider === "claude" ? "plan" : "default",
    sandbox: h.provider === "claude" ? "none" : "read-only",
    neutralisation: [GIT_PROFILE, GIT_SESSION_PROFILE, h.provider === "claude" ? CLAUDE_PROFILE : CODEX_PROFILE],
    argv,
    env: { set, removed: [...REMOVED_ENV], kept, git: { ...GIT_NEUTRAL_ENV } },
    brief: crypto.createHash("sha256").update(brief).digest("hex"),
    allowRules,
    files: files as FileId[],
  };
  const fp = fingerprint(plan);
  const tilde = (p: string) => tildePath(p, d.home);
  const card: MissionCardPlan = {
    fingerprint: fp,
    commit: { hash: head, author: clean(author, 100), date: clean(date, 40), subject: clean(subject.join("\t"), 200) },
    branch,
    worktree: tilde(worktree),
    tool: tilde(exe),
    account: tilde(configDir),
    mode: h.provider === "claude" ? "plan" : "read-only",
    argv: [tilde(exe), ...flags, brief],
    brief,
    userAllowRules: allowRules,
    networkOpen: h.provider === "codex" && d.platform === "win32",
  };
  return { ok: true, plan, card, spec: { exe, args: argv.slice(1), cwd: worktree, env }, git: gitExe, hooks };
}

// --- The launcher ----------------------------------------------------------------------------------------

type Report = (status: "accepted" | "started" | "finished" | { failed: MissionFailureCode }) => void;

export class WindowsMissionLauncher implements MissionLauncher {
  private readonly d: LaunchDeps;
  constructor(d: LaunchDeps) {
    this.d = d;
  }

  running(link: string, mission: string): boolean {
    const token = missionSessionToken(link, mission);
    return this.d.sessions.running().some((s) => s.token === token);
  }

  async prepare(h: MissionHandoff): Promise<PreparedPlan> {
    const r = await resolvePlan(h, this.d);
    return r.ok ? { ok: true, card: r.card } : r;
  }

  /**
   * Start was clicked on a card whose plan had `confirmed` as fingerprint. Resolves the plan again from
   * scratch; any difference: `failed` `changed`. Then the worktree (git-v1), then the console.
   */
  async start(h: MissionHandoff, confirmed: string, report: Report): Promise<void> {
    report("accepted");
    const r = await resolvePlan(h, this.d);
    // The cap filled meanwhile (another mission started): nothing starts, the plan itself didn't change.
    if (!r.ok && r.code === "busy") return report({ failed: "launch" });
    if (!r.ok || fingerprint(r.plan) !== confirmed) return report({ failed: "changed" });
    const { plan } = r;
    const git = (args: string[]) => this.d.git(r.git, [...gitNeutralArgs(r.hooks), ...args], plan.folder);
    const cleanup = async () => {
      await git(["worktree", "remove", "--force", plan.worktree]);
      await git(["branch", "-D", plan.branch]);
    };
    const add = await git(["worktree", "add", "--no-track", "-b", plan.branch, plan.worktree, plan.head]);
    if (add.status !== 0) {
      await cleanup();
      return report({ failed: "worktree" });
    }
    // The tree's check again, on the disk as extracted, in the names the file system stores: a folder shaped like a
    // git directory there (paths the tree writes apart that NTFS joins: a short 8.3 name, another case), or a link that
    // leads out of the worktree → not launched.
    const onDisk = await gitDirsOnDisk(plan.worktree);
    if (!onDisk || onDisk.length) {
      await cleanup();
      return report({ failed: "worktree" });
    }
    // Codex compares the real path: the key in the argv must be the worktree's, or the override fails open.
    if (plan.provider === "codex" && !plan.argv.some((a) => a.includes(`'${codexProjectKey(plan.worktree, this.d.platform)}' =`))) {
      await cleanup();
      return report({ failed: "changed" });
    }
    const helper = await this.d.helper();
    if (!helper) {
      await cleanup();
      return report({ failed: "launch" });
    }
    const s = this.d.open(helper, r.spec);
    const started = await s.started;
    if (!started.ok) {
      await cleanup();
      return report({ failed: "launch" });
    }
    const token = plan.env.set.HAMEAU_AGENT_ID!.slice(MISSION_AGENT_PREFIX.length);
    this.d.sessions.add({ token, pid: started.pid, ticket: plan.ticket, provider: plan.provider, startedAt: Date.now(), cwd: plan.worktree });
    report("started");
    void s.ended.then((code) => {
      if (code === null) return; // the helper was cut off: the session's process is watched instead
      this.d.sessions.remove(token);
      report("finished");
    });
  }
}

// --- The machine's real dependencies ---------------------------------------------------------------------

/** The missions' worktrees: `~/hameau-missions/<KEY>-<8 hex>`. */
export const worktreesFolder = (home = os.homedir()) => path.join(home, "hameau-missions");

export function nodeLaunchDeps(o: { dataDir: string; socket: string; lang: () => Lang; sessions: MissionSessions; maxSessions: () => number; helper: () => Promise<string | null>; open: LaunchDeps["open"] }): LaunchDeps {
  const env = process.env;
  const home = os.homedir();
  const versions = new Map<string, string>();
  return {
    platform: process.platform,
    home,
    env,
    dataDir: o.dataDir,
    socket: o.socket,
    worktreesDir: worktreesFolder(home),
    lang: o.lang,
    gitExe: () => gitCandidates(env, home).find((p) => isFile(p)) ?? null,
    git: (exe, args, cwd) =>
      new Promise((resolve) =>
        execFile(exe, args, { cwd, env: { ...gitEnv(env), ...GIT_NEUTRAL_ENV }, encoding: "utf8", windowsHide: true, timeout: 60_000, shell: false, maxBuffer: 64 * 1024 * 1024 }, (e, stdout) => {
          const code = e ? (typeof (e as { code?: unknown }).code === "number" ? ((e as { code: number }).code) : null) : 0;
          resolve({ status: code, stdout: String(stdout ?? "") });
        }),
      ),
    // `--version` runs no hook and writes nothing (seen with 2.1.357). Asked once per file (path, size, time).
    toolVersion: async (exe) => {
      const id = `${exe.path}\n${exe.size}\n${exe.mtimeMs}`;
      const known = versions.get(id);
      if (known) return known;
      const session = sessionEnv(env, "claude", { NoDefaultCurrentDirectoryInExePath: "1", DISABLE_AUTOUPDATER: "1" }).env;
      const text = await new Promise<string | null>((resolve) => {
        try {
          execFile(exe.path, ["--version"], { cwd: o.dataDir, env: session, encoding: "utf8", windowsHide: true, timeout: 20_000, shell: false }, (e, stdout) => resolve(e ? null : stdout.trim()));
        } catch {
          // A file Windows can't run at all (empty, damaged) throws here instead of calling back: no version.
          resolve(null);
        }
      });
      if (text) versions.set(id, text);
      return text;
    },
    helper: o.helper,
    open: o.open,
    stat: (p) => {
      try {
        const st = fs.lstatSync(p);
        return st.isFile() ? { path: p, size: st.size, mtimeMs: Math.trunc(st.mtimeMs) } : null;
      } catch {
        return null;
      }
    },
    node: process.execPath,
    realpath: (p) => {
      try {
        return fs.realpathSync.native(p);
      } catch {
        return null;
      }
    },
    sessions: o.sessions,
    maxSessions: o.maxSessions,
  };
}

/** git's own environment: the service's, minus any GIT_* that would point it elsewhere. */
function gitEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) if (!/^GIT_/i.test(k)) out[k] = v;
  return out;
}

/** `git ls-tree -r -z <commit>`: `<mode> <type> <oid>\t<path>` NUL-ended; null when a line isn't that. */
export function treeEntries(listing: string): { mode: string; path: string }[] | null {
  const out: { mode: string; path: string }[] = [];
  for (const line of listing.split("\0")) {
    if (!line) continue;
    const m = /^([0-7]{6}) (blob|tree|commit) [0-9a-f]{40,64}\t(.+)$/s.exec(line);
    if (!m) return null;
    out.push({ mode: m[1]!, path: m[3]! });
  }
  return out;
}

function samePath(a: string, b: string): boolean {
  const n = (p: string) => path.resolve(p).replace(/[\\/]+$/, "");
  return process.platform === "win32" ? n(a).toLowerCase() === n(b).toLowerCase() : n(a) === n(b);
}

function isFile(p: string): boolean {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}
