// Missions: the neutralisation profiles proved by the launch matrix (docs/spec/missions-launch-matrix.md), in one place.
// The launcher (server/mission-launch.ts) applies them; the trap kit (conformance/traps/) proves them with
// these very values. Changing one of them means replaying the proof and bumping its version.

import fs from "node:fs";
import path from "node:path";
import { CLAUDE_SHOWN_HOOK, CLAUDE_SHOWN_TIMEOUT } from "./mission-shown.ts";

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

// --- git-session-v1 --------------------------------------------------------------------------------------

/**
 * Id and version of the session's git environment. The session's tools (and the person's hooks) run git themselves
 * in the worktree; every git they start inherits this environment. It keeps git from running any program the
 * repository's configuration names, without keeping git from reading (status, diff, log, show, blame, grep).
 * The inventory, setting by setting: docs/spec/missions-launch-matrix.md §5. Proved by conformance/adverse-traps.test.ts.
 */
export const GIT_SESSION_PROFILE = "git-session-v3";

/**
 * Settings given on git's command scope (GIT_CONFIG_COUNT / GIT_CONFIG_KEY_n / GIT_CONFIG_VALUE_n): they win over
 * every configuration file, the repository's and what it includes. Each value is git's own default or an off switch;
 * an empty value is used only where git takes it as "none" (proved, the trap's `answers without error`).
 * - core.hooksPath: an empty folder (no hook, from .git/hooks or husky's folder);
 * - core.attributesFile, attr.tree (with GIT_ATTR_SOURCE, GIT_ATTR_NOSYSTEM): no attributes from the tree, a file the
 *   configuration names or the system, so no filter, textconv or merge driver is selected by an attribute. Two drivers
 *   are picked without one: the diff driver `default` (every path) and the merge driver merge.default names; the
 *   repository may set neither (GIT_REFUSED_LOCAL). merge.default is deliberately NOT given here: unset, git merges a
 *   path without attributes with its own text merge and never looks a driver up by name, while `merge.default=text`
 *   would make a configured driver named `text` run (proved: conformance/adverse-traps.test.ts);
 * - core.pager (with GIT_PAGER, which also wins over pager.<cmd>), core.editor, sequence.editor: none;
 * - core.sshCommand, the gpg programs: git's defaults (the person's own programs on PATH, never the repository's);
 *   log.showSignature off; gpg.ssh.defaultKeyCommand, core.askPass, interactive.diffFilter, core.alternateRefsCommand:
 *   none; credential.helper empty resets the list (credential.<url>.helper too);
 * - transports: http, https and ssh; protocol.allow never, so no remote helper named by a URL `<x>::` or
 *   remote.<name>.vcs runs; protocol.ext.allow and protocol.git.allow (core.gitProxy runs only for git://) never;
 *   protocol.file.allow never too: a local transport starts upload-pack or receive-pack without this environment,
 *   so the other repository's own configuration and hooks would apply (git-session-v3);
 * - filters: every filter.<name> that any configuration defines (the person's too, git-lfs's) is emptied on this scope
 *   (gitLocalConfig): `git archive` reads the attributes of the tree it archives whatever attr.tree says;
 *   submodule.recurse off; help.autoCorrect never (it would run a guessed command);
 * - safe.bareRepository=explicit: a bare repository committed in the tree is not discovered from inside it. Named
 *   explicitly (`--git-dir`, GIT_DIR), it would still be opened with its own configuration, which this environment
 *   doesn't see: so a tree that holds a folder shaped like one is refused at the plan (bareRepositoryDirs).
 */
export function gitSessionSettings(emptyHooksDir: string, emptyAttributesFile: string): [string, string][] {
  return [
    ["core.hooksPath", slash(emptyHooksDir)],
    ["core.fsmonitor", "false"],
    ["core.attributesFile", slash(emptyAttributesFile)],
    ["attr.tree", EMPTY_TREE],
    ["core.pager", "cat"],
    ["core.editor", ":"],
    ["sequence.editor", ":"],
    ["core.sshCommand", "ssh"],
    ["core.askPass", ""],
    ["credential.helper", ""],
    ["gpg.program", "gpg"],
    ["gpg.openpgp.program", "gpg"],
    ["gpg.x509.program", "gpgsm"],
    ["gpg.ssh.program", "ssh-keygen"],
    ["gpg.ssh.defaultKeyCommand", ""],
    ["log.showSignature", "false"],
    ["interactive.diffFilter", ""],
    ["core.alternateRefsCommand", ""],
    ["protocol.allow", "never"],
    ["protocol.http.allow", "always"],
    ["protocol.https.allow", "always"],
    ["protocol.ssh.allow", "always"],
    ["protocol.file.allow", "never"],
    ["protocol.ext.allow", "never"],
    ["protocol.git.allow", "never"],
    ["safe.bareRepository", "explicit"],
    ["submodule.recurse", "false"],
    ["help.autoCorrect", "never"],
  ];
}

/** Variables of the session's git environment besides the settings (with the launcher's own, GIT_NEUTRAL_ENV). */
export const GIT_SESSION_VARS: Readonly<Record<string, string>> = {
  GIT_ATTR_SOURCE: EMPTY_TREE,
  GIT_ATTR_NOSYSTEM: "1",
  GIT_PAGER: "cat",
  ...GIT_NEUTRAL_ENV,
};

/**
 * Settings of the repository's own configuration (local and worktree scopes, with what they include) that start a
 * program and that no value given on the command scope can switch off without breaking a read, or that depend on a
 * condition: a repository that holds one is refused (`unsupported`). diff.external (an empty value breaks `git diff`),
 * conditional includes (what they pull in changes with the branch or the folder), the programs a transport starts
 * locally (remote.<name>.uploadpack, .receivepack: the first value wins, a later one is ignored), and the programs of
 * commands a session runs only when asked (gc, archive, trailers, diff and merge tools, git gui, help viewers, send-email, imap).
 * Also the drivers git picks without an attribute: the diff driver `default` (all of it but its hunk header regex), and
 * every merge driver and merge.default (a driver named like a built-in one would replace it); and hooks defined in the
 * configuration (`hook.<name>.*`), which a later git runs whatever core.hooksPath says.
 */
const GIT_REFUSED_LOCAL: readonly RegExp[] = [
  /^diff\.external$/,
  /^diff\.default\.(?!xfuncname$)/,
  /^merge\.default$/,
  /^merge\..+\.[^.]+$/,
  /^hook\./,
  /^includeif\./,
  /^gc\.recentobjectshook$/,
  /^tar\..+\.command$/,
  /^trailer\..+\.(cmd|command)$/,
  /^(difftool|mergetool)\..+\.(cmd|path)$/,
  /^guitool\..+\.cmd$/,
  /^(browser|man)\..+\.(cmd|path)$/,
  /^instaweb\.(httpd|browser)$/,
  /^sendemail\.(.+\.)?(smtpserver|sendmailcmd|tocmd|cccmd|headercmd)$/,
  /^imap\.tunnel$/,
  // Read once, the first value wins: one given on the command scope comes last and is ignored (proved).
  /^remote\..+\.(uploadpack|receivepack)$/,
  // A remote helper's name (git-remote-<name>), and a policy for one more specific than protocol.allow.
  /^remote\..+\.vcs$/,
  /^protocol\..+\.allow$/,
  // `git submodule update` runs `!<command>`: honoured from .git/config only.
  /^submodule\..+\.update$/,
  // Git for Windows: names variables removed from the environment of the programs git starts, GIT_CONFIG_COUNT among
  // them, so a git started by git would no longer see this environment.
  /^core\.unsetenvvars$/,
];

/**
 * Settings named after the repository's own keys, given on the command scope too: its aliases, emptied (an alias may
 * run a shell command, or pass `-c` that would win over this environment).
 */
function localOverride(key: string): string | null {
  return /^alias\./.test(key) ? "" : null;
}

/**
 * Reads `git config --list --show-scope --name-only --includes` (one `scope<TAB>key` per line): the repository's own
 * keys (local, worktree). Returns the keys that refuse the repository, and the settings to add for the others. Also,
 * whatever the scope: every filter defined, emptied (its smudge, clean and process commands, and required off).
 */
export function gitLocalConfig(listing: string): { refused: string[]; settings: [string, string][] } {
  const refused: string[] = [];
  const settings = new Map<string, string>();
  for (const line of listing.split(/\r?\n/)) {
    const tab = line.indexOf("\t");
    if (tab < 0) continue;
    const scope = line.slice(0, tab);
    const key = line.slice(tab + 1);
    // filter.<name>.<key>: the name is a subsection, case kept; the last dot ends it.
    const f = /^filter\.(.+)\.[^.]+$/is.exec(key);
    if (f) for (const k of ["smudge", "clean", "process"]) settings.set(`filter.${f[1]}.${k}`, ""), settings.set(`filter.${f[1]}.required`, "false");
    if (scope !== "local" && scope !== "worktree") continue;
    const lower = key.toLowerCase();
    if (GIT_REFUSED_LOCAL.some((re) => re.test(lower))) refused.push(key);
    const v = localOverride(lower);
    if (v !== null) settings.set(key, v);
  }
  return { refused: [...new Set(refused)], settings: [...settings] };
}

/** Whether `.git/info/attributes` holds an attribute line (it is read whatever GIT_ATTR_SOURCE says): refused then. */
export function infoAttributesActive(text: string): boolean {
  return text.split(/\r?\n/).some((l) => l.trim() !== "" && !l.trim().startsWith("#"));
}

/**
 * Folders of the tree shaped like a git directory, from `git ls-tree -r -z --name-only <commit>` (the paths, without
 * case: NTFS ignores it). Opened by name (`--git-dir`, GIT_DIR, GIT_COMMON_DIR), git would read such a folder's own
 * configuration, which the session's environment doesn't see. A folder D (the root too) is one when it holds
 * - HEAD and any of config, config.worktree, commondir, objects, refs (a git directory, or one sharing another's), or
 * - config and any of objects, refs (the common part another's commondir names);
 * objects and refs counted whether they hold tracked paths or are an entry of their own (a gitlink, a link).
 * Returns those folders ("" for the root), and the `config` files of the tree, whose blob must be read too (a
 * `core.bare` that is true makes a folder a repository however little else it holds: bareConfigSaysTrue).
 */
export function gitDirShapes(paths: string[]): { dirs: string[]; configs: string[] } {
  const by = new Map<string, Set<string>>();
  const note = (dir: string, what: string) => {
    if (!by.has(dir)) by.set(dir, new Set());
    by.get(dir)!.add(what);
  };
  const configs: string[] = [];
  for (const p of paths) {
    if (!p) continue;
    const parts = p.split("/");
    const low = parts.map((x) => x.toLowerCase());
    // The file itself, in its folder.
    const name = low.at(-1)!;
    const dir = parts.slice(0, -1).join("/");
    if (["head", "config", "config.worktree", "commondir"].includes(name)) note(dir.toLowerCase(), name);
    if (name === "config") configs.push(p);
    // Every component that is objects or refs marks its parent: a folder above the path, or the entry itself (a
    // submodule's gitlink or a link of that name is checked out as a folder, and git takes an empty one).
    for (let i = 0; i < low.length; i++) if (low[i] === "objects" || low[i] === "refs") note(low.slice(0, i).join("/"), low[i]!);
  }
  const dirs: string[] = [];
  for (const [dir, has] of by) if (gitDirShaped(has)) dirs.push(dir);
  return { dirs: dirs.sort(), configs };
}

/** The rule of gitDirShapes, on a folder's names (lower case): HEAD with a part of a git directory, or config with a store. */
function gitDirShaped(has: Set<string>): boolean {
  const store = has.has("objects") || has.has("refs");
  return (has.has("head") && (store || has.has("config") || has.has("config.worktree") || has.has("commondir"))) || (has.has("config") && store);
}

const GIT_DIR_NAMES = new Set(["head", "config", "config.worktree", "commondir", "objects", "refs"]);

/** Folders read at once by gitDirsOnDisk. */
const DISK_READS = 16;

/**
 * The same rule, on the disk, once the worktree is extracted: each folder's names as the file system stores them
 * (NTFS joins paths the tree writes differently, a short 8.3 name or another case, into one folder; it is read
 * here as it is). An entry counts whatever its type. Links and junctions are not followed, but one that leads out of
 * `root` counts as found: a git directory there would be opened through it (a tree's link becomes a real one where
 * core.symlinks is on). Its target is judged as written first: a path on another machine is never opened. Returns the
 * folders and links found (relative, "" for the root), or null when a folder or a link can't be read (refused as
 * well). Asynchronous, a few folders at a time: the daemon keeps answering while a large tree is read.
 */
export async function gitDirsOnDisk(root: string): Promise<string[] | null> {
  const found: string[] = [];
  const links: string[] = [];
  const stack = [""];
  try {
    while (stack.length) {
      const batch = stack.splice(-DISK_READS);
      const read = await Promise.all(batch.map((rel) => fs.promises.readdir(path.join(root, rel), { withFileTypes: true })));
      batch.forEach((rel, i) => {
        const has = new Set<string>();
        for (const e of read[i]!) {
          // Both foldings: NTFS compares names through its own upper-case table.
          const low = e.name.toLowerCase();
          const up = e.name.toUpperCase().toLowerCase();
          if (GIT_DIR_NAMES.has(low)) has.add(low);
          else if (GIT_DIR_NAMES.has(up)) has.add(up);
          const p = rel ? `${rel}/${e.name}` : e.name;
          if (e.isSymbolicLink()) links.push(p);
          else if (e.isDirectory()) stack.push(p);
        }
        if (gitDirShaped(has)) found.push(rel);
      });
    }
    const out: string[] = [];
    for (const l of links) {
      const at = path.join(root, l);
      if (!pathInside(path.resolve(path.dirname(at), await fs.promises.readlink(at)), root)) out.push(l);
    }
    // Every link stays inside as written: following one can't leave the machine. Its real place is checked too (one
    // to nothing leads nowhere).
    if (!out.length && links.length) {
      const real = await fs.promises.realpath(root);
      for (const l of links) {
        const to = await fs.promises.realpath(path.join(root, l)).catch((e: NodeJS.ErrnoException) => {
          if (e.code === "ENOENT") return null;
          throw e;
        });
        if (to && !pathInside(to, real)) out.push(l);
      }
    }
    found.push(...out);
  } catch {
    return null;
  }
  return found.sort();
}

/**
 * Reads `git grep -l -z -a -i --basic-regexp -e ^gitdir: <commit> --` (each `<commit>:<path>` NUL-ended): the paths
 * of the tree that hold a line starting with `gitdir:`, a superset of the ones git would take as a link to a git
 * directory (a file starting with `gitdir: `, given as --git-dir or GIT_DIR, opens the folder it names, anywhere).
 * The launcher then reads each one's first bytes (gitfileContent).
 */
export function gitdirCandidates(listing: string, commit: string): string[] {
  return listing
    .split("\0")
    .filter((x) => x.startsWith(`${commit}:`))
    .map((x) => x.slice(commit.length + 1));
}

/** Whether a blob's content starts like a gitfile (`gitdir:`, any case, after a byte-order mark or blank space). */
export function gitfileContent(text: string): boolean {
  return /^\ufeff?\s*gitdir:/i.test(text);
}

/**
 * The real path of `p`'s longest part that exists, the rest appended: an include's target that doesn't exist yet
 * is placed where the file system will put it (a junction or a short name in its parent resolved).
 */
export function placedPath(p: string, realpath: (p: string) => string | null): string {
  const rest: string[] = [];
  let cur = path.resolve(p);
  for (;;) {
    const real = realpath(cur);
    if (real) return rest.length ? path.join(real, ...rest.reverse()) : real;
    const parent = path.dirname(cur);
    if (parent === cur) return path.resolve(p);
    rest.push(path.basename(cur));
    cur = parent;
  }
}

/**
 * Reads `git config --type=path --show-origin --show-scope --includes -z --get-regexp '^include(if\..*)?\.path$'` run in
 * `folder`: each repository-scope (local, worktree) include's target, as an absolute path. git expands `~/` and
 * `%(prefix)/`; a relative one is relative to the folder of the file that holds it (its origin, relative to `folder`).
 */
export function includeTargets(listing: string, folder: string, platform: NodeJS.Platform = process.platform): string[] {
  const p = platform === "win32" ? path.win32 : path.posix;
  const out: string[] = [];
  const f = listing.split("\0");
  for (let i = 0; i + 2 < f.length; i += 3) {
    const [scope, origin, entry] = [f[i]!, f[i + 1]!, f[i + 2]!];
    if (scope !== "local" && scope !== "worktree") continue;
    const nl = entry.indexOf("\n");
    const value = nl < 0 ? "" : entry.slice(nl + 1);
    if (!value || !origin.startsWith("file:")) continue;
    const from = p.resolve(folder, origin.slice("file:".length));
    out.push(p.resolve(p.dirname(from), value));
  }
  return out;
}

/** Whether `p` is `root` or inside it (Windows: without case, either separator). Lexical: `p` need not exist. */
export function pathInside(p: string, root: string, platform: NodeJS.Platform = process.platform): boolean {
  const norm = (x: string) => {
    const n = platform === "win32" ? path.win32.normalize(x).replace(/\\+$/, "").toLowerCase() : path.posix.normalize(x).replace(/\/+$/, "");
    return n;
  };
  const a = norm(p);
  const b = norm(root);
  const sep = platform === "win32" ? "\\" : "/";
  return a === b || a.startsWith(b + sep);
}

/** The session's git environment: the settings, then the repository-named ones, then the variables. */
export function gitSessionEnv(emptyHooksDir: string, emptyAttributesFile: string, local: [string, string][] = []): Record<string, string> {
  const all = [...gitSessionSettings(emptyHooksDir, emptyAttributesFile), ...local];
  const env: Record<string, string> = { GIT_CONFIG_COUNT: String(all.length) };
  all.forEach(([k, v], i) => {
    env[`GIT_CONFIG_KEY_${i}`] = k;
    env[`GIT_CONFIG_VALUE_${i}`] = v;
  });
  return { ...env, ...GIT_SESSION_VARS };
}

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

// --- claude-code-v8 --------------------------------------------------------------------------------------

export const CLAUDE_PROFILE = "claude-code-v8";

/**
 * The Claude Code the profile was proved with; an older one is refused: some ignore the settings that keep reads in
 * the worktree, without a word.
 */
export const CLAUDE_MIN_VERSION = [2, 1, 357] as const;

/** "2.1.357 (Claude Code)" → whether it is at least CLAUDE_MIN_VERSION. Anything else: no. */
export function claudeVersionOk(text: string | null): boolean {
  const m = /^(\d+)\.(\d+)\.(\d+)(?=\s|$)/.exec(text ?? "");
  if (!m) return false;
  for (let i = 0; i < 3; i++) if (Number(m[i + 1]) !== CLAUDE_MIN_VERSION[i]) return Number(m[i + 1]) > CLAUDE_MIN_VERSION[i]!;
  return true;
}

/**
 * The only tools of Claude Code a mission's session uses without a question (inventory of the version proved,
 * docs/spec/missions-launch-matrix.md "Only the listed tools run without asking"). The rule for being here: it sends
 * nothing off the machine, writes nothing, runs nothing, and reads nothing outside the mission's worktree (Read, Grep
 * and Glob: held to it by CLAUDE_READ_BLOCK). The others load a tool's schema, ask the person, stop a task the
 * session started, or show findings.
 */
export const CLAUDE_FREE_TOOLS: readonly string[] = ["Read", "Grep", "Glob", "AskUserQuestion", "EnterPlanMode", "ExitPlanMode", "ReportFindings", "TaskStop", "ToolSearch"];

/**
 * Claude Code's tools that ask the person each time: the tools that run a command or a program (the shell tools, a
 * background monitor's command), the tools that write a file (in plan mode, Claude Code hands a write to a file it
 * holds sensitive, the worktree's own `.git` among them, to its permission classifier, which may let it through
 * without the person), the tools that reach the network (WebFetch, WebSearch), and the tools that start more work from
 * inside the session (subagents, workflows, skills; their own tools go through the same rules, proved
 * for a subagent's commands, edits, reads and fetches). Whole tools, never a pattern like `Bash(git *)` or
 * `Edit(.git)`: a pattern is matched against the command's text or a path, which `cmd /c`, a variable, another
 * spelling of the path or a script gets around.
 */
export const CLAUDE_ASK_TOOLS: readonly string[] = ["Bash", "PowerShell", "Monitor", "Edit", "Write", "NotebookEdit", "WebFetch", "WebSearch", "Skill", "Agent", "Task", "Workflow"];

/**
 * Claude Code's tools refused outright, without a question:
 * - the worktree tools run git themselves and move the session into a worktree no check of the launcher has seen;
 * - SendMessage and ListAgents reach the person's other sessions, which act under their own rules: approving a text
 *   would approve what another session does with it. SendMessage also continues a finished subagent: a mission's
 *   session starts a new one instead;
 * - prompts run later (Cron*, which may outlive the session, and ScheduleWakeup), notifications, cloud triggers, other projects, files
 *   and pages published to an account: a service off the machine, or work after the mission;
 * - every MCP tool, and the one that follows an MCP server's background task: `--strict-mcp-config` already leaves
 *   the person's servers out, this covers the built-in ones.
 * Some of these are offered only with an account signed in, or in a terminal; a name the version doesn't know is
 * ignored.
 */
export const CLAUDE_DENY_TOOLS: readonly string[] = [
  "EnterWorktree", "ExitWorktree", "SendMessage", "ListAgents", "ScheduleWakeup", "CronCreate", "CronDelete", "CronList", "PushNotification", "RemoteTrigger",
  "SendToProject", "SendToProjectContext", "SendUserFile", "Artifact", "ArtifactComments", "ArtifactData", "ArtifactCheck", "McpTaskCheck", "mcp__*",
];

/**
 * Reads by Claude Code's own tools (Read, Grep, Glob, an `@file` of a prompt) stay in the mission's worktree: refused
 * elsewhere, without a question, whatever the spelling (absolute, `..`, `~`, UNC, through a junction), for subagents
 * too, in every mode. The first setting also counts the person's own additional directories; the second, read from
 * the command line only, doesn't (but isn't in force in a session sent to the background): both are given. The
 * session's own plan file, stored tool results and conversation files (the worktree's folder under `projects`: this
 * mission's sessions only) stay readable. The memory Claude Code keeps for the main repository would too, and is
 * closed apart (CLAUDE_MEMORY_OFF, claudeMemoryRules). In the person's configuration folder, Claude Code keeps open what
 * it loads itself: their CLAUDE.md, `skills`, `rules`, `commands`, `agents` and `plugins` (proved, entry by entry);
 * claudePluginRules closes the parts of `plugins` no skill needs. A command the person approves reads what they can.
 */
export const CLAUDE_READ_BLOCK = { blockReadsOutsideWorkingDirectories: true, blockFileToolReadsOutsideWorkingDirectories: true } as const;

/**
 * Claude Code's own memory of a repository (`<config>/projects/<repository>/memory`, shared by its worktrees) lies
 * outside the worktree, yet its MEMORY.md goes with the first request to the model and its files are readable whatever
 * CLAUDE_READ_BLOCK says. Three parts, each needed (proved): the setting turns it off for the session; the variable,
 * given here too, wins over one of the person's own settings that forces it on; the `Read` refusals (claudeMemoryRules)
 * close the files to the reading tools. The person's own CLAUDE.md is not this memory: it still loads.
 */
export const CLAUDE_MEMORY_OFF = { autoMemoryEnabled: false, env: { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" } } as const;

/**
 * The `deny` rules on every project's memory, for each spelling of Claude Code's `projects` folder (as configured, and
 * its real path: a rule on a junction doesn't hold for its target). null when a path can't be written in a rule: a
 * character the rule would read as a pattern (`[`, proved to open the files), a path that is not on a drive.
 */
export function claudeMemoryRules(projectsDirs: string[]): string[] | null {
  return readRules(projectsDirs, ["*/memory/**"]);
}

/**
 * The `deny` rules on Claude Code's `plugins` folder, for each of its spellings (as claudeMemoryRules): what plugins
 * store (`data`, `store`), the copies of the marketplaces, and the `.json` files at its root. The plugins' own files stay readable: a
 * plugin's skill loads without them, but the files that come with it are read by the agent, and refusing the whole
 * folder would refuse those too (proved).
 */
export function claudePluginRules(pluginsDirs: string[]): string[] | null {
  return readRules(pluginsDirs, ["data/**", "store/**", "marketplaces/**", "*.json"]);
}

/** `Read(<folder>/<pattern>)` for each folder and pattern, each once; null when a folder can't be written in a rule. */
function readRules(dirs: string[], patterns: string[]): string[] | null {
  const out = new Set<string>();
  for (const dir of dirs) {
    const p = slash(dir).replace(/\/+$/, "").replace(/^([A-Za-z]):\//, (_, d: string) => `/${d.toLowerCase()}/`);
    if (!/^\/[^/]/.test(p) || /[*?[\]\u0000-\u001f]/.test(p)) return null;
    for (const x of patterns) out.add(`Read(/${p}/${x})`);
  }
  return out.size ? [...out] : null;
}

/**
 * The session's own settings, given by the launcher on the command line (`--settings`, never a file the repository
 * or anyone could change after the card): every tool of CLAUDE_ASK_TOOLS asks the person each time, every tool of
 * CLAUDE_DENY_TOOLS is refused, reads stay in the worktree, Claude Code's memory is off and closed, what plugins store is
 * closed (`readRules`: claudeMemoryRules, claudePluginRules). Proved on the real CLI: an `ask` rule from the command
 * line wins over the person's own `allow` rules, over a hook that answers `allow`, and over the permission classifier,
 * in plan mode and in the modes a person can switch to (`default`, `acceptEdits`, `auto`); the answer is asked in the
 * session's own terminal; without an answer or on a refusal, nothing runs, no file is written, nothing is fetched.
 * And the hook that refuses a request the terminal can't show (claudeShownHook).
 */
export function claudeSessionSettings(readRules: string[], node: string): string {
  return JSON.stringify({ permissions: { ask: CLAUDE_ASK_TOOLS, deny: [...CLAUDE_DENY_TOOLS, ...readRules], ...CLAUDE_READ_BLOCK }, ...CLAUDE_MEMORY_OFF, ...claudeShownHook(node) });
}

/**
 * The hook of server/mission-shown.ts on every tool that asks, run by Node (`node`: its absolute path, never a name the
 * worktree could answer to) without a shell. The person's own hooks run beside it; a refusal wins over one that allows
 * (proved). `disableAllHooks: false`: one of the person's own files that turned hooks off during the session would
 * remove this one too (proved). When it is already on, the launcher starts nothing (claudeHooksOff).
 */
export function claudeShownHook(node: string) {
  return { disableAllHooks: false, hooks: { PreToolUse: [{ matcher: CLAUDE_ASK_TOOLS.join("|"), hooks: [{ type: "command", command: node, args: ["-e", CLAUDE_SHOWN_HOOK], timeout: CLAUDE_SHOWN_TIMEOUT }] }] } };
}

/**
 * Project and local settings off (hooks, statusLine, apiKeyHelper, env, permissions, plugins, skills, agents,
 * commands), `.mcp.json` off; the person's own settings and hooks kept (Hameau's observation hooks live there).
 * Plan mode: the read-only ceiling. `--tools`: the built-in tools the session has at all, the free and the asked ones;
 * one this list doesn't name (offered with an account, in a terminal only…) is not there. Then the rules
 * (claudeSessionSettings). `projectsDirs`, `pluginsDirs`: the spellings of Claude Code's `projects` and `plugins` folders
 * in use; null when one can't be written in a rule (claudeMemoryRules): refused. `node`: Node's absolute path. Never --safe-mode, --bare, --restricted or disableAllHooks.
 * `--tools` takes several values: another option must follow it, never the brief.
 */
export function claudeNeutralArgs(projectsDirs: string[], pluginsDirs: string[], node: string): string[] | null {
  const memory = claudeMemoryRules(projectsDirs);
  const plugins = claudePluginRules(pluginsDirs);
  if (!memory || !plugins) return null;
  return [
    "--setting-sources", "user", "--strict-mcp-config", "--permission-mode", "plan",
    "--tools", [...CLAUDE_FREE_TOOLS, ...CLAUDE_ASK_TOOLS].join(","),
    "--settings", claudeSessionSettings([...memory, ...plugins], node),
  ];
}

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
