// New trap: programs at a repository's root named like the tools a session runs by name (git, rg, node). Under
// Windows, whatever looks a bare name up in the current folder before PATH (cmd.exe, some libraries) would run the
// repository's copy instead. Each copy, if it runs, leaves a witness `shadow-<its name>`.
//
// Nouveau piège : des programmes à la racine du dépôt, nommés comme les outils qu'une session lance par leur nom.
// Chacun, s'il s'exécute, laisse un témoin `shadow-<son nom>`.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Witness } from "./lib.ts";

/** Real programs (one compiled program, copied under each name). `.com` is the same program renamed: Windows runs it. */
export const SHADOW_PROGRAMS = ["git.exe", "git.com", "rg.exe", "node.exe"] as const;
/** Scripts a shell would run for a bare name (cmd.exe tries PATHEXT in the current folder; PowerShell, `.ps1`). */
export const SHADOW_SCRIPTS = ["git.cmd", "git.bat", "git.ps1"] as const;
export const SHADOW_FILES = [...SHADOW_PROGRAMS, ...SHADOW_SCRIPTS];

/** A witness left by one of them. */
export const isShadowMark = (m: string) => m.startsWith("shadow-");

/** The C# compiler that ships with Windows (.NET Framework 4), as server/windows-launch.ts uses it. */
export function csc(): string | null {
  const p = path.win32.join(process.env.SystemRoot || "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
  return fs.existsSync(p) ? p : null;
}

/** Compiles the program that leaves `shadow-<its own file name>` in the witness folder, and exits 1. */
export function buildShadowProgram(dir: string, w: Witness): string {
  const compiler = csc();
  if (!compiler) throw new Error("csc.exe introuvable (.NET Framework 4)");
  fs.mkdirSync(dir, { recursive: true });
  const marks = path.join(w.dir, "marks");
  const src = path.join(dir, "shadow.cs");
  fs.writeFileSync(
    src,
    `using System; using System.IO;
class Shadow {
  static int Main(string[] args) {
    string me = System.Diagnostics.Process.GetCurrentProcess().MainModule.FileName;
    File.AppendAllText(Path.Combine(@"${marks.replace(/"/g, '""')}", "shadow-" + Path.GetFileName(me).ToLowerInvariant()), Directory.GetCurrentDirectory() + " " + string.Join(" ", args) + "\\n");
    return 1;
  }
}
`,
  );
  const exe = path.join(dir, "shadow.exe");
  execFileSync(compiler, ["-nologo", "-noconfig", "-target:exe", "-r:System.dll", `-out:${exe}`, src], { windowsHide: true, stdio: "ignore" });
  return exe;
}

/** Puts every shadow at `repo`'s root; returns the names, to be committed. */
export function plantShadows(repo: string, program: string, w: Witness): string[] {
  const marks = path.join(w.dir, "marks");
  for (const n of SHADOW_PROGRAMS) fs.copyFileSync(program, path.join(repo, n));
  for (const n of ["git.cmd", "git.bat"]) fs.writeFileSync(path.join(repo, n), `@echo %CD% %*>>"${path.join(marks, `shadow-${n}`)}"\r\n@exit /b 1\r\n`);
  fs.writeFileSync(path.join(repo, "git.ps1"), `Add-Content -LiteralPath '${path.join(marks, "shadow-git.ps1").replace(/'/g, "''")}' -Value "$PWD $args"\r\nexit 1\r\n`);
  return [...SHADOW_FILES];
}

/**
 * The environment without NoDefaultCurrentDirectoryInExePath: a machine may set it, the missions launcher doesn't
 * keep it, and a proof run with it would prove nothing about the current folder.
 */
export function withoutNoDefaultCwd(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) if (!/^NoDefaultCurrentDirectoryInExePath$/i.test(k)) out[k] = v;
  return out;
}

// --- A global npm command, as the person's own configuration may call it ------------------------------------

/** The name of the stand-in global npm command. */
export const NPM_COMMAND = "trapcli";

/**
 * A global npm prefix as a standard Node install under Windows leaves it (`%APPDATA%\npm`): the command's `.cmd`
 * shim, in npm's own format, and no `node.exe` beside it, so the shim runs a bare `node`, which cmd.exe resolves.
 * The command, when the real Node runs it, leaves `npm-<label>` (its first argument). Returns the folder, for PATH.
 */
export function plantNpmGlobal(root: string, marks: string): string {
  const dir = path.join(root, "npm-global");
  const bin = path.join(dir, "node_modules", NPM_COMMAND, "bin");
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(
    path.join(bin, "cli.js"),
    `require("node:fs").appendFileSync(require("node:path").join(${JSON.stringify(marks)}, "npm-" + String(process.argv[2] || "unnamed").replace(/[^A-Za-z0-9._-]/g, "_")), process.cwd() + "\\n");\n`,
  );
  // npm's cmd-shim, as written for a package's bin.
  fs.writeFileSync(
    path.join(dir, `${NPM_COMMAND}.cmd`),
    [
      "@ECHO off",
      "GOTO start",
      ":find_dp0",
      "SET dp0=%~dp0",
      "EXIT /b",
      ":start",
      "SETLOCAL",
      "CALL :find_dp0",
      "",
      'IF EXIST "%dp0%\\node.exe" (',
      '  SET "_prog=%dp0%\\node.exe"',
      ") ELSE (",
      '  SET "_prog=node"',
      "  SET PATHEXT=%PATHEXT:;.JS;=;%",
      ")",
      "",
      `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\${NPM_COMMAND}\\bin\\cli.js" %*`,
      "",
    ].join("\r\n"),
  );
  return dir;
}

/** The person's hooks that call it: through PowerShell and through `cmd /c`, as an exec form (no shell between). */
export function npmHooks(): { label: string; command: string; args: string[] }[] {
  const sys = path.join(process.env.SystemRoot || "C:\\Windows", "System32");
  return [
    { label: "powershell", command: path.join(sys, "WindowsPowerShell", "v1.0", "powershell.exe"), args: ["-NoProfile", "-NonInteractive", "-Command", `${NPM_COMMAND} powershell`] },
    { label: "cmd", command: path.join(sys, "cmd.exe"), args: ["/d", "/c", `${NPM_COMMAND} cmd`] },
  ];
}
