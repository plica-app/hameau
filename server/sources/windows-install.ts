// The Windows half of install.ts: which files are copied, the hook entry Claude Code runs, and how
// the `hameau` command is found in the PATH. Nothing here runs on macOS or Linux.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readTextCached, writeFileAtomic } from "../files.ts";
import { hameauHome } from "../paths.ts";
import { mkdirPrivate } from "../private.ts";

export const WINDOWS_HOOK = "hameau-hook.mjs";
const CLIENT = "pipe-client.mjs";

/** What each folder gets: the copied file's name, and its source in hooks/. The last one is the one that is run. */
const HOOK_FILES = [
  [CLIENT, CLIENT],
  [WINDOWS_HOOK, WINDOWS_HOOK],
] as const;
const COMMAND_FILES = [
  [CLIENT, CLIENT],
  ["open-page.mjs", "open-page.mjs"],
  ["hameau.mjs", "hameau.mjs"],
  // Git Bash finds no .cmd by its bare name, and it is the shell Claude Code gives to Claude.
  ["hameau", "hameau-gitbash"],
  ["hameau.cmd", "hameau.cmd"],
] as const;

/** Line endings each interpreter wants, whatever git made of them at checkout (core.autocrlf). */
function contentOf(source: string): string {
  const text = fs.readFileSync(source, "utf8").replace(/\r\n/g, "\n");
  return source.endsWith(".cmd") ? text.replace(/\n/g, "\r\n") : text;
}

/** Copies what differs from this version into `dir`. Returns the files written. */
function copyAll(files: readonly (readonly [string, string])[], sourceDir: string, dir: string): string[] {
  const done: string[] = [];
  for (const [name, from] of files) {
    const target = path.join(dir, name);
    const wanted = contentOf(path.join(sourceDir, from));
    let current: string | null = null;
    try {
      current = fs.readFileSync(target, "utf8");
    } catch {
      /* not there yet */
    }
    if (current === wanted) continue;
    writeFileAtomic(target, wanted);
    done.push(target);
  }
  return done;
}

/** Installs the hook and the command. `hook` and `command`: the files that are run. */
export function installWindowsCopies(sourceDir: string, targets: { hook: string; command: string }): void {
  // Created closed to other accounts. One that is already there is the daemon's to check, at its
  // start: closing it here would hide from it that the token may have been read.
  mkdirPrivate(hameauHome());
  copyAll(HOOK_FILES, sourceDir, path.dirname(targets.hook));
  copyAll(COMMAND_FILES, sourceDir, path.dirname(targets.command));
}

/** The same, for what is already installed. */
export function refreshWindowsCopies(sourceDir: string, targets: { hook: string; command: string }): string[] {
  return [
    ...(fs.existsSync(targets.hook) ? copyAll(HOOK_FILES, sourceDir, path.dirname(targets.hook)) : []),
    ...(fs.existsSync(targets.command) ? copyAll(COMMAND_FILES, sourceDir, path.dirname(targets.command)) : []),
  ];
}

/** The Node that runs the hooks and the service: this one, by its full path. */
export function nodePath(): string {
  // fnm gives each terminal a link of its own, gone with it: use what it points to.
  return /[\\/]fnm_multishells[\\/]/i.test(process.execPath) ? fs.realpathSync(process.execPath) : process.execPath;
}

/**
 * The entry of settings.json. With `args`, Claude Code (2.1.139 or later) starts the program itself:
 * no shell, so nothing to quote in a path, the same thing with or without Git Bash, and no second
 * process to start at every event. A .cmd can't be started that way, hence Node and the script.
 */
export function windowsHook(script: string) {
  return { type: "command", command: nodePath(), args: [script], timeout: 5, async: true };
}

/** Whether this entry of ours can't work here any more: Node or the script moved, or an old script. */
export function windowsHookOutdated(command: string, script: string): boolean {
  if (path.basename(script) !== WINDOWS_HOOK) return true; // the sh script
  return !fs.existsSync(command) || !(readTextCached(script)?.includes(CLIENT) ?? false);
}

// ---------------------------------------------------------------------------
// The command in the PATH
// ---------------------------------------------------------------------------
// macOS and Linux link it from ~/.local/bin. A link needs a privilege under Windows: two small files
// take its place, one for cmd and PowerShell, one for Git Bash. ~/.local/bin is in the PATH of whoever
// installed Claude Code with its own installer. The PATH itself is never changed: it belongs to the
// person, and `hooks install` says what to add when nothing else works.

const MARK = "Hameau: runs the installed command";
const localBin = (home: string) => path.join(home, ".local", "bin");
const normal = (p: string) => path.resolve(p).toLowerCase();

const folders = (PATH: string) =>
  PATH.split(";")
    .map((d) => d.trim().replace(/^"(.*)"$/, "$1"))
    .filter((d) => path.isAbsolute(d));

/** The files that run `command` (…\bin\hameau.cmd) from ~/.local/bin, or null when they can't be written safely. */
function forwarders(command: string, home: string): { file: string; text: string }[] | null {
  const dir = localBin(home);
  const to = path.relative(dir, path.dirname(command));
  // cmd reads a file in the system's old code page: only plain ASCII means the same everywhere. A
  // path relative to this file leaves the account's name out of it.
  if (!/^[\x20-\x7e]+$/.test(to)) return null;
  const elsewhere = path.isAbsolute(to); // another drive
  const cmd = to.replace(/%/g, "%%");
  const sh = to.replace(/\\/g, "/").replace(/[$`]/g, "\\$&");
  return [
    { file: path.join(dir, "hameau.cmd"), text: `@rem ${MARK} (hooks install writes this file, uninstall removes it).\r\n@"${elsewhere ? "" : "%~dp0"}${cmd}\\hameau.cmd" %*\r\n` },
    { file: path.join(dir, "hameau"), text: `#!/bin/sh\n# ${MARK} (hooks install writes this file, uninstall removes it).\nexec sh "${elsewhere ? "" : '$(dirname "$0")/'}${sh}/hameau" "$@"\n` },
  ];
}

const textOf = (file: string): string | null => {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
};

/** Puts the command in ~/.local/bin if that folder is in the PATH, and no other `hameau` is there. */
export function linkWindowsCommand(command: string, PATH = process.env.PATH ?? "", home = os.homedir()): void {
  const dirs = folders(PATH).map(normal);
  const dir = localBin(home);
  if (dirs.includes(normal(path.dirname(command))) || !dirs.includes(normal(dir))) return;
  const files = forwarders(command, home);
  if (!files) return;
  const taken = ["hameau", "hameau.cmd", "hameau.exe", "hameau.bat", "hameau.com"].map((n) => path.join(dir, n)).filter((f) => fs.lstatSync(f, { throwIfNoEntry: false }));
  if (taken.some((f) => !textOf(f)?.includes(MARK))) return; // someone else's
  try {
    for (const f of files) writeFileAtomic(f.file, f.text);
  } catch {
    /* ~/.local/bin not writable */
  }
}

/** What linkWindowsCommand wrote for this command, and nothing else. */
export function windowsLinks(command: string, home = os.homedir()): string[] {
  return (forwarders(command, home) ?? []).filter((f) => textOf(f.file) === f.text).map((f) => f.file);
}

/** Whether typing `hameau` runs this command, for the person: where it is found, or what to add to the PATH. */
export function windowsCommandNote(command: string, PATH = process.env.PATH ?? "", home = os.homedir()): string {
  const ours = [command, ...windowsLinks(command, home)].map(normal);
  // In the order Windows looks: folder by folder, then by extension.
  const found = folders(PATH)
    .flatMap((d) => [".com", ".exe", ".bat", ".cmd"].map((e) => path.join(d, `hameau${e}`)))
    .find((f) => fs.existsSync(f));
  if (found && ours.includes(normal(found))) return `Commande hameau : ${found}`;
  const add = `ajoute ce dossier ${found ? "au début de" : "à"} ton PATH (Paramètres Windows → « Modifier les variables d'environnement pour votre compte » → Path), puis rouvre tes terminaux : ${path.dirname(command)}`;
  return found ? `Attention : un autre hameau passe avant celui-ci (${found}). Pour utiliser celui-ci, ${add}` : `Commande hameau : installée, mais pas encore trouvable. Pour la taper dans un terminal, et pour que d'autres outils la trouvent, ${add}`;
}

/** The command's own folder, if the person added it to their PATH: to be removed by hand at uninstall. */
export function inPath(command: string, PATH = process.env.PATH ?? ""): boolean {
  return folders(PATH).map(normal).includes(normal(path.dirname(command)));
}
