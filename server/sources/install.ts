// Installation of Hameau's hooks in ~/.claude/settings.json, and of the `hameau` command.
// Another Claude configuration folder (a second account) gets them only when the user names it.
// Other tools' hooks and every other setting are kept as they are. macOS and Linux run the sh scripts;
// what Windows runs instead is in windows-install.ts.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isConfigDir, namedDirs, samePlace, seenProjects, setNamed } from "../claude-dirs.ts";
import { readJsonCached, readTextCached, writeFileAtomic } from "../files.ts";
import { paths } from "../paths.ts";
import { WINDOWS, isClosedFile } from "../private.ts";
import { pathKey } from "../../shared/scope.ts";
import { WINDOWS_HOOK, installWindowsCopies, linkWindowsCommand, refreshWindowsCopies, windowsHook, windowsHookOutdated } from "./windows-install.ts";

export const HOOK_EVENTS = [
  "SessionStart",
  "UserPromptSubmit",
  "PreToolUse",
  "PostToolUse",
  "PostToolUseFailure",
  "PermissionRequest",
  "Notification",
  "PreCompact",
  "SubagentStop",
  "Stop",
  "StopFailure",
  "SessionEnd",
] as const;

const MARK = "hameau-hook.sh";

export const SETTINGS_FILE = process.env.CLAUDE_SETTINGS || path.join(os.homedir(), ".claude", "settings.json");

interface HookEntry {
  matcher?: string;
  /** `command` is absent from prompt and agent hooks. `args`: started without a shell. */
  hooks?: { type: string; command?: string; args?: string[]; timeout?: number; async?: boolean }[];
}
type Settings = { hooks?: Record<string, HookEntry[]> } & Record<string, unknown>;

function readSettings(file: string): Settings {
  try {
    // Some Windows editors put a byte order mark first.
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")) as Settings;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw new Error(`${file} illisible : ${(e as Error).message}`);
  }
}

/** Asked at every refresh: settings.json is read again only when it changed (server/files.ts). */
export function hooksInstalled(file = SETTINGS_FILE): boolean {
  const text = readTextCached(file);
  return !!text && (text.includes(MARK) || text.includes(WINDOWS_HOOK));
}

/** The script a hook of ours runs (the sh one, or the Windows one, in `args`), or null if it isn't ours. */
function ourScript(h: unknown): string | null {
  const { command, args } = (h ?? {}) as { command?: unknown; args?: unknown };
  if (typeof command !== "string") return null;
  if (command.includes(MARK)) {
    // The quoted script path ('/a/b/hameau-hook.sh', quotes escaped as '\'').
    const cmd = command.trim();
    return cmd.startsWith("'") && cmd.endsWith("'") ? cmd.slice(1, -1).replace(/'\\''/g, "'") : cmd;
  }
  const script = Array.isArray(args) ? args.find((a) => typeof a === "string" && /[^\\/]*$/.exec(a)![0] === WINDOWS_HOOK) : undefined;
  return (script as string | undefined) ?? null;
}
const isOurs = (h: unknown) => ourScript(h) !== null;

/** Removes Hameau's entries, keeping everything else (other tools' hooks included, even malformed). */
function strip(settings: Settings): Settings {
  const hooks = settings.hooks ?? {};
  for (const [event, entries] of Object.entries(hooks)) {
    if (!Array.isArray(entries)) continue; // not ours to fix
    const kept = entries
      .map((e) => (e && Array.isArray(e.hooks) && e.hooks.some(isOurs) ? { ...e, hooks: e.hooks.filter((h) => !isOurs(h)) } : e))
      // Only what removing ours emptied: an entry of someone else's that was already empty stays.
      .filter((e, i) => e === entries[i] || e.hooks!.length);
    if (kept.length || !entries.length) hooks[event] = kept;
    else delete hooks[event];
  }
  return { ...settings, hooks };
}

/** The `hameau` command (declarations), next to the hook, and linked from ~/.local/bin if free. */
export const COMMAND = path.join(paths.bin(), WINDOWS ? "hameau.cmd" : "hameau");

function installCommand(source: string) {
  if (!fs.existsSync(source)) return;
  // Atomic: a hook firing mid-copy never runs half a script.
  writeFileAtomic(COMMAND, fs.readFileSync(source), { mode: 0o755, force: true });
  const link = path.join(os.homedir(), ".local", "bin", "hameau");
  // someone else's `hameau` already there: leave it, the command stays in ~/.config/hameau/bin
  if (fs.existsSync(link) || fs.lstatSync(link, { throwIfNoEntry: false })) return;
  try {
    fs.mkdirSync(path.dirname(link), { recursive: true });
    fs.symlinkSync(COMMAND, link);
  } catch {
    /* ~/.local/bin not writable */
  }
}

/** Where the hook script is copied: stable even when the app or the checkout moves. */
export const HOOK_SCRIPT = path.join(paths.hooks(), WINDOWS ? WINDOWS_HOOK : MARK);

/**
 * Copies the hook script to HOOK_SCRIPT and adds (or refreshes) Hameau's hooks pointing at it;
 * returns the backup file path. `source`: hooks/hameau-hook.sh in the repository; Windows takes its
 * own files from the same folder.
 */
export function installHooks(source: string, file = SETTINGS_FILE): string {
  if (WINDOWS) {
    installWindowsCopies(path.dirname(source), { hook: HOOK_SCRIPT, command: COMMAND });
    linkWindowsCommand(COMMAND);
  } else {
    writeFileAtomic(HOOK_SCRIPT, fs.readFileSync(source), { mode: 0o755, force: true });
    installCommand(path.join(path.dirname(source), "hameau"));
  }
  const script = HOOK_SCRIPT;
  const original = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "{}\n";
  const settings = strip(readSettings(file));
  settings.hooks ??= {};
  const hook = WINDOWS ? windowsHook(script) : { type: "command", command: `'${script.replace(/'/g, "'\\''")}'`, timeout: 5, async: true };
  for (const event of HOOK_EVENTS) {
    const entries = (settings.hooks[event] ??= []);
    if (!Array.isArray(entries)) throw new Error(`${file} : hooks.${event} n'est pas une liste, corrige-le avant d'installer`);
    entries.push({ hooks: [hook] });
  }
  const backup = `${file}.hameau-backup-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // The settings may hold secrets (env): the backup is readable by this user only. Windows: no more
  // open than the settings themselves, which either follow their folder or were closed by their owner.
  writeFileAtomic(backup, original, { mode: 0o600, force: true, closed: WINDOWS && isClosedFile(file) });
  writeAtomic(file, settings);
  return backup;
}

export function uninstallHooks(file = SETTINGS_FILE): boolean {
  if (!hooksInstalled(file)) return false;
  writeAtomic(file, strip(readSettings(file)));
  return true;
}

// --- Other configuration folders (CLAUDE_CONFIG_DIR) --------------------------------------------------

/** The settings of a configuration folder; SETTINGS_FILE itself when it is the default one. */
export function settingsOf(dir: string): string {
  const file = path.join(dir, "settings.json");
  return pathKey(file) === pathKey(SETTINGS_FILE) ? SETTINGS_FILE : file;
}

/** This folder's settings are a link to the default ones: changing them here would change them there. */
export const followsDefault = (file: string) => file !== SETTINGS_FILE && samePlace(file, SETTINGS_FILE);

/** Why the hooks can't go in this folder, or null. Checked before anything is written. */
export function refusedDir(dir: string): string | null {
  if (settingsOf(dir) === SETTINGS_FILE) return null;
  if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return `dossier introuvable : ${dir}`;
  if (!isConfigDir(dir)) return `${dir} n'est pas un dossier de configuration de Claude Code (ni settings.json ni .claude.json) : donne la valeur de CLAUDE_CONFIG_DIR du compte`;
  return null;
}

/** The copies of these settings made at each install. */
export function backupsOf(file: string): string[] {
  const dir = path.dirname(file);
  const names = fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
  return names.filter((f) => f.startsWith(`${path.basename(file)}.hameau-backup-`)).map((f) => path.join(dir, f));
}

/** Stops remembering a named folder once nothing of ours is left there: `npm run uninstall` removes the backups too. */
function forgetClean(dir: string): void {
  const file = settingsOf(dir);
  if (!hooksInstalled(file) && !backupsOf(file).length) setNamed(dir, false);
}

/** installHooks in a folder the user named, remembered first so that uninstalling always finds it. */
export function installHooksIn(source: string, dir: string): string {
  const file = settingsOf(dir);
  if (file === SETTINGS_FILE) return installHooks(source);
  setNamed(dir, true);
  try {
    return installHooks(source, file);
  } catch (e) {
    forgetClean(dir);
    throw e;
  }
}

export interface Removal {
  file: string;
  removed: boolean;
  error?: Error;
}

/** Each on its own: one that fails doesn't stop the others, and stays remembered. */
function removal(file: string, dir: string | null): Removal {
  try {
    // Settings that exist but can't be read may still hold the hooks.
    if (dir && fs.existsSync(file)) fs.readFileSync(file);
    const removed = !followsDefault(file) && uninstallHooks(file);
    if (dir) forgetClean(dir);
    return { file, removed };
  } catch (e) {
    return { file, removed: false, error: e as Error };
  }
}

/** Removes the hooks from these folders' settings, and from nowhere else. */
export const uninstallHooksFrom = (dirs: string[]) => dirs.map((dir) => (settingsOf(dir) === SETTINGS_FILE ? removal(SETTINGS_FILE, null) : removal(settingsOf(dir), dir)));

/** Everywhere they were installed: the default settings, then each folder the user named. */
export const uninstallAllHooks = () => [removal(SETTINGS_FILE, null), ...uninstallHooksFrom(namedDirs())];

/**
 * Folders that hold Hameau's hooks without having been named here: another application copied the
 * default settings there. Never changed, only shown to the user.
 */
export function copiedHooks(): string[] {
  const named = namedDirs().map(settingsOf);
  return seenProjects()
    .map((p) => path.dirname(p))
    .filter((dir) => {
      const file = settingsOf(dir);
      return file !== SETTINGS_FILE && !followsDefault(file) && !named.some((n) => samePlace(n, file)) && hooksInstalled(file);
    });
}

/** Keeps the file's permissions, and a symlinked settings file stays a symlink. */
function writeAtomic(file: string, data: unknown) {
  const text = JSON.stringify(data, null, 2) + "\n";
  let closed = false;
  try {
    closed = WINDOWS && isClosedFile(file);
  } catch {
    // Windows can't tell its rights (PowerShell blocked): written in place, where it keeps them.
    // Removing the hooks must work there too; installing them stopped at the backup.
    return fs.writeFileSync(file, text);
  }
  writeFileAtomic(file, text, { closed });
}

/** What a hook script that talks to the daemon over its Unix socket (Windows: its pipe) contains. */
export const SOCKET_MARK = WINDOWS ? "pipe-client.mjs" : "--unix-socket";

/**
 * The daemon-managed copies of the hook script and of the `hameau` command are always rewritten from
 * this version's files when they differ (an older version, or a copy edited by someone): what runs on
 * every Claude Code event is exactly what ships. Only copies that exist are touched (installing is
 * the user's choice); ~/.claude/settings.json is never touched. Returns the files rewritten.
 */
export function refreshInstalledCopies(sourceDir: string, targets = { hook: HOOK_SCRIPT, command: COMMAND }): string[] {
  if (WINDOWS) return refreshWindowsCopies(sourceDir, targets);
  const done: string[] = [];
  for (const [target, name] of [
    [targets.hook, MARK],
    [targets.command, "hameau"],
  ] as const) {
    const source = path.join(sourceDir, name);
    let current: string;
    try {
      current = fs.readFileSync(target, "utf8");
    } catch {
      continue; // not installed: nothing to update
    }
    if (!fs.existsSync(source)) continue;
    const wanted = fs.readFileSync(source, "utf8");
    const mode = fs.statSync(target).mode & 0o777;
    if (current === wanted && mode === 0o755) continue;
    writeFileAtomic(target, wanted, { mode: 0o755, force: true });
    done.push(target);
  }
  return done;
}

/**
 * Hook scripts that ~/.claude/settings.json runs and that don't use the socket (an older version,
 * or a copy somewhere else than HOOK_SCRIPT), or that can't run on this system (settings.json shared
 * between machines): the settings say to reinstall the hooks. Read from the user's own files, so no
 * other account can turn the warning on or off.
 */
export function outdatedHookScripts(file = SETTINGS_FILE): string[] {
  // At every refresh too: parsed once per version of the file.
  const settings = readJsonCached(file);
  const hooks = (settings as Settings | null)?.hooks;
  if (!hooks || typeof hooks !== "object") return [];
  /** Each script, and the program that runs it. */
  const scripts = new Map<string, string>();
  for (const entries of Object.values(hooks)) {
    if (!Array.isArray(entries)) continue;
    for (const e of entries) {
      for (const h of Array.isArray(e?.hooks) ? e.hooks : []) {
        const script = ourScript(h);
        if (script !== null) scripts.set(script, (h as { command: string }).command);
      }
    }
  }
  return [...scripts.keys()].filter((f) => {
    try {
      if (WINDOWS) return windowsHookOutdated(scripts.get(f)!, f);
      if (f.endsWith(WINDOWS_HOOK)) return true;
      const text = readTextCached(f);
      return text !== null && !text.includes(SOCKET_MARK);
    } catch {
      return false; // a path we can't read is not ours to judge
    }
  });
}
