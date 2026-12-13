// "Private" under Windows, where 0700 and 0600 mean nothing: the owner and every entry of the access
// list (DACL) that allows something must be this user, SYSTEM or the administrators. The rules are in
// docs/spec/local-api.md ("Private files under Windows"); server/files.ts and server/auth.ts call
// this module there, and keep their POSIX modes elsewhere.
//
// Node can't read or write an access list: Windows PowerShell does, through .NET, with identifiers
// (SIDs) and never account names, which change with the system's language. One call takes about 0.3 s,
// so what was read is kept until the file changes (its change time, which a new access list updates).

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { isPipePath } from "../hooks/pipe-client.mjs";
import { hameauHome, paths, privateFiles } from "./paths.ts";

export const WINDOWS = process.platform === "win32";

/** What an access list says, in identifiers. */
export interface Access {
  owner: string;
  /** Inheritance is off. */
  closed: boolean;
  /** null: no access list at all, everyone may do everything. */
  entries: { type: string; sid: string }[] | null;
}

/** Who runs the daemon. `owns`: who owns what it creates (the administrators, when elevated). */
export interface Me {
  sid: string;
  owns: string;
}

const SYSTEM = "S-1-5-18";
const ADMINISTRATORS = "S-1-5-32-544";
/** CREATOR OWNER and OWNER RIGHTS: whoever owns the file, and the owner is checked. */
const OWNER_SIDS = ["S-1-3-0", "S-1-3-4"];

/** Why a file or folder with this access isn't private, or null if it is. */
export function accessProblem(a: Access, me: Me): string | null {
  const trusted = [me.sid, SYSTEM, ADMINISTRATORS];
  if (!trusted.includes(a.owner)) return `appartient à un autre compte (${a.owner || "inconnu"})`;
  if (!a.entries) return "ouvert à tous les comptes (aucune liste d'accès)";
  for (const e of a.entries) {
    if (e.type.startsWith("AccessDenied")) continue;
    // Any other kind than "allowed" isn't known here: refused rather than guessed.
    if (!e.type.startsWith("AccessAllowed") || ![...trusted, ...OWNER_SIDS].includes(e.sid)) return `ouvert à d'autres comptes (${e.sid || e.type})`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Windows PowerShell
// ---------------------------------------------------------------------------

/**
 * `look` reads. The others write, then read: `mkdir` creates a folder already closed, `create` an
 * empty file already closed (it must not exist), `close` replaces the access list by the three
 * entries with inheritance off, `inherit` removes the file's own entries.
 */
type Op = "look" | "mkdir" | "create" | "close" | "inherit";

// .NET calls only: the cmdlets (Get-Acl, icacls's names) depend on modules and on the language. Even
// New-Object does: for a profile without PowerShell's cache, the first cmdlet makes it read every
// module of the machine, which can take more than the 20 s below. 'None' keeps one from coming back.
const SCRIPT = `
$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'; $PSModuleAutoLoadingPreference = 'None'
$me = [Security.Principal.WindowsIdentity]::GetCurrent()
[Console]::Out.WriteLine('ME ' + $me.User.Value + ' ' + $me.Owner.Value)
$three = { param($flags) 'D:P(A;' + $flags + ';FA;;;' + $me.User.Value + ')(A;' + $flags + ';FA;;;SY)(A;' + $flags + ';FA;;;BA)' }
function New-Access($kind, $sddl) {
  $a = if ($kind -eq 'Directory') { [Security.AccessControl.DirectorySecurity]::new() } else { [Security.AccessControl.FileSecurity]::new() }
  $a.SetSecurityDescriptorSddlForm($sddl, 'Access')
  return ,$a
}
$i = 0
foreach ($line in $env:HAMEAU_ACCESS.Split('|')) {
  $op, $p = $line.Split('>')
  try {
    if ($op -eq 'mkdir') { [void][IO.Directory]::CreateDirectory($p, (New-Access 'Directory' (& $three 'OICI'))) }
    if ($op -eq 'create') {
      $f = [IO.FileStream]::new($p, [IO.FileMode]::CreateNew, [Security.AccessControl.FileSystemRights]::Write, [IO.FileShare]::None, 4096, [IO.FileOptions]::None, (New-Access 'File' (& $three '')))
      $f.Dispose()
    }
    $dir = [IO.Directory]::Exists($p)
    $io = if ($dir) { [IO.Directory] } else { [IO.File] }
    if ($op -eq 'close') { $io::SetAccessControl($p, $(if ($dir) { New-Access 'Directory' (& $three 'OICI') } else { New-Access 'File' (& $three '') })) }
    if ($op -eq 'inherit') { $io::SetAccessControl($p, (New-Access 'File' 'D:AI')) }
    $d = [Security.AccessControl.RawSecurityDescriptor]::new($io::GetAccessControl($p, 'Owner,Access').GetSecurityDescriptorBinaryForm(), 0)
    $acl = if ($d.DiscretionaryAcl -eq $null) { 'none' } else { 'list' }
    $out = @(); if ($d.DiscretionaryAcl -ne $null) { foreach ($e in $d.DiscretionaryAcl) { $out += ([string]$e.AceType + '=' + [string]$e.SecurityIdentifier) } }
    [Console]::Out.WriteLine('OK ' + $i + ' ' + [string]$d.Owner + ' ' + [int]$d.ControlFlags + ' ' + $acl + ' ' + ($out -join ','))
  } catch {
    $e = $_.Exception; while ($e.InnerException) { $e = $e.InnerException }
    [Console]::Out.WriteLine('ERR ' + $i + ' ' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($e.Message)))
  }
  $i++
}
[Console]::Out.WriteLine('END')
`;
const PROTECTED = 0x1000;

/**
 * Runs a script in Windows PowerShell, found in the system folder, never in the PATH. What it needs
 * goes through the environment, never in the command. PSModulePath, set by a PowerShell 7 parent,
 * would point this one at the wrong modules.
 */
export function runPowerShell(script: string, vars: Record<string, string>, timeout = 20_000) {
  const exe = path.win32.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const env: NodeJS.ProcessEnv = { ...process.env, ...vars };
  for (const k of Object.keys(env)) if (k.toLowerCase() === "psmodulepath") delete env[k];
  return spawnSync(exe, ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], {
    env,
    windowsHide: true,
    encoding: "latin1",
    timeout,
  });
}

/** Runs the operations in one PowerShell. Throws if it can't run or doesn't answer for every path. */
function powershell(ops: { op: Op; path: string }[]): { me: Me; results: (Access | Error)[] } {
  // "|" and ">" can't be in a Windows path; NUL and a newline neither.
  const bad = ops.find((o) => /[|<>\0\r\n]/.test(o.path));
  if (bad) throw new Error(`chemin refusé : ${JSON.stringify(bad.path)}`);
  const r = runPowerShell(SCRIPT, { HAMEAU_ACCESS: ops.map((o) => `${o.op}>${path.resolve(o.path)}`).join("|") });
  const cannot = (why: string) => new Error(`droits d'accès Windows non vérifiables (${why})`);
  if (r.error) throw cannot(r.error.message);
  const lines = r.stdout.split(/\r?\n/).filter(Boolean);
  const me = /^ME (S-[\d-]+) (S-[\d-]+)$/.exec(lines[0] ?? "");
  if (!me || lines.length !== ops.length + 2 || lines.at(-1) !== "END") throw cannot(`PowerShell, code ${r.status}`);
  const results = ops.map((_, i) => {
    const line = lines[i + 1]!;
    const ok = /^OK (\d+) (S-[\d-]+)? (\d+) (none|list) (\S*)$/.exec(line);
    if (ok && Number(ok[1]) === i) {
      const entries = ok[5]! ? ok[5]!.split(",").map((e) => ({ type: e.slice(0, e.indexOf("=")), sid: e.slice(e.indexOf("=") + 1) })) : [];
      return { owner: ok[2] ?? "", closed: (Number(ok[3]) & PROTECTED) !== 0, entries: ok[4] === "none" ? null : entries };
    }
    const err = /^ERR (\d+) (\S*)$/.exec(line);
    if (err && Number(err[1]) === i) return new Error(Buffer.from(err[2]!, "base64").toString("utf8"));
    throw cannot("réponse illisible de PowerShell");
  });
  return { me: { sid: me[1]!, owns: me[2]! }, results };
}

interface Known {
  key: string;
  access: Access;
}
const known = new Map<string, Known>();
let me: Me | undefined;

const idOf = (p: string) => path.resolve(p).toLowerCase();
const same = (a: string, b: string) => idOf(a) === idOf(b);
/** Changes whenever the access list does: NTFS updates the change time with it. */
function keyOf(p: string): string {
  const st = fs.lstatSync(p);
  return `${st.ino}:${st.ctimeMs}`;
}

/** The access of one path after `op`. Throws if it can't be done or read. */
function access(op: Op, p: string): Access {
  // Taken before reading: a change made meanwhile is then seen as one at the next look.
  const before = op === "look" ? keyOf(p) : null;
  const r = powershell([{ op, path: p }]);
  me = r.me;
  const a = r.results[0]!;
  if (a instanceof Error) throw new Error(`${p} : ${a.message}`);
  known.set(idOf(p), { key: before ?? keyOf(p), access: a });
  return a;
}

function look(p: string): Access {
  const hit = known.get(idOf(p));
  return hit && hit.key === keyOf(p) ? hit.access : access("look", p);
}

/** Reads the access of several paths in one go, for the checks that follow (the daemon, at start). */
export function lookAhead(list: string[]): void {
  const there = [...new Set(list.filter((p) => !isPipePath(p)).map((p) => path.resolve(p)))].filter((p) => fs.lstatSync(p, { throwIfNoEntry: false }));
  if (!there.length) return;
  const keys = there.map(keyOf);
  const r = powershell(there.map((p) => ({ op: "look", path: p })));
  me = r.me;
  // An error here isn't lost: the check itself looks again, and reports it.
  r.results.forEach((a, i) => {
    if (!(a instanceof Error)) known.set(idOf(there[i]!), { key: keys[i]!, access: a });
  });
}

const problemOf = (a: Access) => accessProblem(a, me!);
/** Only what this user owns is ever changed. */
const mine = (a: Access) => a.owner === me!.sid || a.owner === me!.owns;

// ---------------------------------------------------------------------------
// Folders and files
// ---------------------------------------------------------------------------

/** Folders found or made private by this process: checked once per start. */
const securedDirs = new Set<string>();

/** Creates a folder already closed to others. */
function createPrivateDir(dir: string): void {
  fs.mkdirSync(path.dirname(path.resolve(dir)), { recursive: true });
  const problem = problemOf(access("mkdir", dir));
  if (problem) throw new Error(`${dir} ne peut pas être fermé aux autres comptes (disque sans droits d'accès ?) : ${problem}`);
}

/** What `mkdir` with mode 0700 does elsewhere: a missing folder is created closed, an existing one is left as it is. */
export function mkdirPrivate(dir: string): void {
  if (!WINDOWS) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  else if (!fs.existsSync(dir)) createPrivateDir(dir);
}

/**
 * ensurePrivateDir under Windows. The data folder is closed if it isn't (this user, SYSTEM and the
 * administrators, inheritance off). Another folder, where a variable put the token or the socket, is
 * only checked: closing it would change the rights of everything below. "wasOpen": others could get
 * in, so the caller replaces the token. Throws when the folder isn't private in the end.
 */
export function ensurePrivateDirWindows(dir: string): "ok" | "tightened" | "wasOpen" {
  if (securedDirs.has(idOf(dir))) return "ok";
  const st = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (!st) {
    createPrivateDir(dir);
    securedDirs.add(idOf(dir));
    return "ok";
  }
  if (!st.isDirectory()) throw new Error(`${dir} n'est pas un vrai dossier (fichier, lien ou jonction)`);
  const a = look(dir);
  const problem = problemOf(a);
  let result: "ok" | "tightened" | "wasOpen" = "ok";
  if (!same(dir, hameauHome())) {
    if (problem) throw new Error(`${dir} n'est pas privé : ${problem}. Choisis un dossier que toi seul peux ouvrir, ou laisse Hameau en créer un`);
  } else if (problem || (!a.closed && mine(a))) {
    if (!mine(a)) throw new Error(`${dir} n'est pas privé : ${problem}`);
    const left = problemOf(access("close", dir));
    if (left) throw new Error(`${dir} ne peut pas être fermé aux autres comptes (disque sans droits d'accès ?) : ${left}`);
    result = problem ? "wasOpen" : "tightened";
  }
  securedDirs.add(idOf(dir));
  return result;
}

/** Why this file isn't private, or null if it is. Looks again only when the file changed. */
export function fileProblemWindows(file: string): string | null {
  if (!fs.lstatSync(file).isFile()) return "pas un vrai fichier";
  const problem = problemOf(look(file));
  // Perhaps because its folder was opened since: to be checked again before anything is written there.
  if (problem) securedDirs.delete(idOf(path.dirname(path.resolve(file))));
  return problem;
}

/** One of the private files, placed out of the data folder by its own variable: it needs its own entries. */
export function isMovedPrivateFile(file: string): boolean {
  return [...privateFiles(), paths.socket()].some((f) => same(f, file)) && !same(path.dirname(path.resolve(file)), hameauHome());
}

/**
 * A file whose owner turned inheritance off, as `chmod 600` does elsewhere: a copy or a replacement
 * must not go back to its folder's rights, which may let other accounts in.
 */
export function isClosedFile(file: string): boolean {
  return fs.existsSync(file) && look(fs.realpathSync(file)).closed;
}

/** Why a file or folder isn't private, or null. Reads only, and throws if it is missing (the tests). */
export function privateProblem(p: string): string | null {
  return problemOf(look(p));
}

/** An empty file, closed to others from the moment it exists. Throws if it exists already. */
export function createPrivateFile(file: string): void {
  const problem = problemOf(access("create", file));
  if (!problem) return;
  fs.rmSync(file, { force: true });
  throw new Error(`${file} ne peut pas être fermé aux autres comptes (disque sans droits d'accès ?) : ${problem}`);
}

/**
 * tightenPrivateFiles under Windows: a file in the data folder goes back to that folder's rights, one
 * placed elsewhere gets its own. Returns the files others could open; throws if one stays open.
 */
export function tightenPrivateFilesWindows(files: string[]): string[] {
  const done: string[] = [];
  for (const f of files) {
    const st = fs.lstatSync(f, { throwIfNoEntry: false });
    if (!st) continue;
    if (!st.isFile()) throw new Error(`${f} n'est pas un vrai fichier (dossier ou lien)`);
    const a = look(f);
    const problem = problemOf(a);
    const moved = isMovedPrivateFile(f);
    if (!problem && (!moved || a.closed || !mine(a))) continue;
    if (!mine(a)) throw new Error(`${f} n'est pas privé : ${problem}`);
    const left = problemOf(access(moved ? "close" : "inherit", f));
    if (left) throw new Error(`${f} ne peut pas être fermé aux autres comptes : ${left}`);
    if (problem) done.push(f);
  }
  return done;
}
