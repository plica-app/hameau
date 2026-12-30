// Which agent tools are on this machine, for missions: Claude Code, Codex, Grok, Francois.
//
// Found by their known install paths only, and their version read from files (a package.json, a
// version folder's name, an Info.plist). Nothing is ever run: no tool, no shell, no `--version`. No
// search through PATH and nothing relative to the current folder: a repository can't plant a
// `claude` that would be taken for the real one. Every base folder must be absolute.
//
// The version stays on the machine (shown in the Bureau). What leaves it is only which of
// claude, codex, grok a workspace accepts among those installed (server/capabilities.ts).
//
// The table below is the one place to add an install path. Checked on a real Windows machine: Claude's
// native installer (~/.local/bin, ~/.local/share/claude/versions), Codex's standalone installer and
// Francois's installer. The npm, Homebrew, /usr and nvm layouts follow npm's usual global layout and
// are not checked on a real macOS or Linux machine yet. Grok: NOT VERIFIED. The `grok` program and the
// `@vibe-kit/grok-cli` package are an assumption to confirm before any launch relies on it.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { MissionProvider, MissionTool } from "../shared/protocol.ts";

export type ToolName = MissionProvider | "francois";
export type ToolsFound = Record<ToolName, MissionTool>;

/** What detection may read. Only lookups of given absolute paths: no listing of PATH, no running. */
export interface ToolFs {
  isFile(p: string): boolean;
  readText(p: string): string | null;
  list(dir: string): string[];
  realpath(p: string): string | null;
}

export const nodeToolFs: ToolFs = {
  isFile: (p) => {
    try {
      return fs.statSync(p).isFile();
    } catch {
      return false;
    }
  },
  readText: (p) => {
    try {
      const st = fs.statSync(p);
      return st.isFile() && st.size <= 256 * 1024 ? fs.readFileSync(p, "utf8") : null;
    } catch {
      return null;
    }
  },
  list: (dir) => {
    try {
      return fs.readdirSync(dir);
    } catch {
      return [];
    }
  },
  realpath: (p) => {
    try {
      return fs.realpathSync(p);
    } catch {
      return null;
    }
  },
};

export interface ToolEnv {
  home: string;
  platform: NodeJS.Platform;
  /** APPDATA and LOCALAPPDATA under Windows; ignored when not absolute. Never PATH. */
  appData?: string;
  localAppData?: string;
}

const VERSION_RE = /^\d{1,6}(\.\d{1,6}){0,3}([-+][0-9A-Za-z.-]{1,32})?$/;

/** A version string as found, or null: bounded, plain. */
export function cleanVersion(v: unknown): string | null {
  return typeof v === "string" && VERSION_RE.test(v.trim()) ? v.trim() : null;
}

/** The highest of a few versions ("2.1.345" > "2.1.99"); null when none is one. */
export function highest(versions: (string | null)[]): string | null {
  const ok = versions.map(cleanVersion).filter((v): v is string => v !== null);
  const num = (v: string) => v.split(/[-+]/)[0]!.split(".").map(Number);
  ok.sort((a, b) => {
    const x = num(a);
    const y = num(b);
    for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0);
    return 0;
  });
  return ok[0] ?? null;
}

interface Candidate {
  /** Absolute paths of the program; one existing is enough to say installed. */
  bins: string[];
  /** Where to read the version, in order; the first found wins. */
  versions: ((fsx: ToolFs) => string | null)[];
  /** A layout the two lists can't say (Francois under Windows: one folder per version). */
  custom?: (fsx: ToolFs) => MissionTool;
  /** Installed somewhere `bins` can't list in advance (nvm's per-version folders). */
  more?: (fsx: ToolFs) => boolean;
}

const packageVersion = (file: string) => (fsx: ToolFs) => {
  const text = fsx.readText(file);
  if (!text) return null;
  try {
    return cleanVersion((JSON.parse(text) as { version?: unknown }).version);
  } catch {
    return null;
  }
};

/** The highest version among a folder's entries named like one (Claude: ~/.local/share/claude/versions/2.1.345). */
const folderVersions = (dir: string) => (fsx: ToolFs) => highest(fsx.list(dir));

/** The leading version of where a link points (Codex: current -> releases/0.155.1-x86_64-pc-windows-msvc). */
const linkedVersion = (link: string) => (fsx: ToolFs) => {
  const real = fsx.realpath(link);
  const m = real ? /^(\d{1,6}(?:\.\d{1,6}){1,3})/.exec(path.win32.basename(real)) : null; // either separator, whatever runs this
  return m ? cleanVersion(m[1]) : null;
};

/** CFBundleShortVersionString of a macOS Info.plist (XML), read as text. */
const plistVersion = (file: string) => (fsx: ToolFs) => {
  const text = fsx.readText(file);
  const m = text ? /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]{1,40})<\/string>/.exec(text) : null;
  return m ? cleanVersion(m[1]) : null;
};

/** The install folders, per OS. Every path is absolute or the tool is not looked for there. */
export function candidates(e: ToolEnv): Record<ToolName, Candidate> {
  const win = e.platform === "win32";
  const p = win ? path.win32 : path.posix;
  const abs = (x: string | undefined) => (x && p.isAbsolute(x) ? x : null);
  const home = abs(e.home);
  const j = (base: string | null, ...rest: string[]) => (base ? p.join(base, ...rest) : null);
  const some = (xs: (string | null)[]) => xs.filter((x): x is string => x !== null);

  if (win) {
    const roaming = abs(e.appData) ?? j(home, "AppData", "Roaming");
    const local = abs(e.localAppData) ?? j(home, "AppData", "Local");
    const npmBin = (name: string) => j(roaming, "npm", `${name}.cmd`);
    const npmPkg = (pkg: string) => j(roaming, "npm", "node_modules", ...pkg.split("/"), "package.json");
    const francoisDir = j(local, "francois");
    return {
      claude: {
        bins: some([j(home, ".local", "bin", "claude.exe"), npmBin("claude")]),
        versions: [folderVersions(j(home, ".local", "share", "claude", "versions") ?? ""), ...some([npmPkg("@anthropic-ai/claude-code")]).map(packageVersion)],
      },
      codex: {
        bins: some([j(local, "Programs", "OpenAI", "Codex", "bin", "codex.exe"), j(home, ".codex", "packages", "standalone", "current", "bin", "codex.exe"), npmBin("codex")]),
        versions: [linkedVersion(j(home, ".codex", "packages", "standalone", "current") ?? ""), ...some([npmPkg("@openai/codex")]).map(packageVersion)],
      },
      grok: {
        bins: some([npmBin("grok")]),
        versions: some([npmPkg("@vibe-kit/grok-cli")]).map(packageVersion),
      },
      // %LOCALAPPDATA%\francois\app-<version>\francois.exe
      francois: { bins: [], versions: [], ...(francoisDir ? { custom: (fsx: ToolFs) => francoisWindows(francoisDir, fsx) } : {}) },
    };
  }

  // nvm: one folder per Node version, each with its own global bin and node_modules (listed, never run).
  const nvm = (fsx: ToolFs) => {
    const dir = j(home, ".nvm", "versions", "node");
    return dir ? fsx.list(dir).filter((v) => /^v\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(v)).map((v) => p.join(dir, v)) : [];
  };
  const npmGlobals = ["/usr/local/lib/node_modules", "/opt/homebrew/lib/node_modules", "/usr/lib/node_modules", ...some([j(home, ".npm-global", "lib", "node_modules")])];
  const binDirs = ["/usr/local/bin", "/opt/homebrew/bin", "/usr/bin", ...some([j(home, ".local", "bin"), j(home, ".npm-global", "bin")])];
  const bins = (name: string) => binDirs.map((d) => p.join(d, name));
  const pkgs = (pkg: string) => [
    ...npmGlobals.map((d) => packageVersion(p.join(d, ...pkg.split("/"), "package.json"))),
    (fsx: ToolFs) => highest(nvm(fsx).map((n) => packageVersion(p.join(n, "lib", "node_modules", ...pkg.split("/"), "package.json"))(fsx))),
  ];
  /** Installed through nvm: a program in one of its versions' bin folders. */
  const nvmBin = (name: string) => (fsx: ToolFs) => nvm(fsx).some((n) => fsx.isFile(p.join(n, "bin", name)));
  const apps = ["/Applications", ...some([j(home, "Applications")])].map((d) => p.join(d, "Francois.app"));
  return {
    claude: {
      bins: [...bins("claude"), ...some([j(home, ".claude", "local", "claude")])],
      more: nvmBin("claude"),
      versions: [
        folderVersions(j(home, ".local", "share", "claude", "versions") ?? ""),
        ...some([j(home, ".claude", "local", "node_modules", "@anthropic-ai", "claude-code", "package.json")]).map(packageVersion),
        ...pkgs("@anthropic-ai/claude-code"),
      ],
    },
    codex: {
      bins: [...bins("codex"), ...some([j(home, ".codex", "packages", "standalone", "current", "bin", "codex")])],
      more: nvmBin("codex"),
      versions: [linkedVersion(j(home, ".codex", "packages", "standalone", "current") ?? ""), ...pkgs("@openai/codex")],
    },
    grok: { bins: bins("grok"), more: nvmBin("grok"), versions: pkgs("@vibe-kit/grok-cli") },
    francois: {
      bins: [...apps.map((a) => p.join(a, "Contents", "MacOS", "Francois")), "/usr/bin/francois", ...some([j(home, ".local", "bin", "francois")])],
      versions: apps.map((a) => plistVersion(p.join(a, "Contents", "Info.plist"))),
    },
  };
}

/** Francois under Windows: the highest app-<version> folder that holds francois.exe. */
function francoisWindows(dir: string, fsx: ToolFs): MissionTool {
  const versions = fsx
    .list(dir)
    .map((n) => /^app-(.+)$/.exec(n)?.[1] ?? null)
    .filter((v): v is string => cleanVersion(v) !== null && fsx.isFile(path.win32.join(dir, `app-${v}`, "francois.exe")));
  const version = highest(versions);
  return { installed: version !== null, version };
}

/** Every tool, found or not. Reads a handful of files; runs nothing. */
export function detectTools(e: ToolEnv = defaultToolEnv(), fsx: ToolFs = nodeToolFs): ToolsFound {
  const c = candidates(e);
  const one = (cand: Candidate): MissionTool => {
    if (cand.custom) return cand.custom(fsx);
    const installed = cand.bins.some((b) => fsx.isFile(b)) || (cand.more?.(fsx) ?? false);
    if (!installed) return { installed: false, version: null };
    for (const v of cand.versions) {
      const found = v(fsx);
      if (found) return { installed: true, version: found };
    }
    return { installed: true, version: null };
  };
  return { claude: one(c.claude), codex: one(c.codex), grok: one(c.grok), francois: one(c.francois) };
}

export function defaultToolEnv(): ToolEnv {
  return { home: os.homedir(), platform: process.platform, appData: process.env.APPDATA, localAppData: process.env.LOCALAPPDATA };
}

/** Detection is cheap but not free: kept for a few minutes, or until `clear` (a setting changed). */
export function cachedTools(ttlMs = 5 * 60_000, detect: () => ToolsFound = () => detectTools()) {
  let at = 0;
  let last: ToolsFound | null = null;
  const get = (now = Date.now()): ToolsFound => {
    if (!last || now - at > ttlMs) {
      last = detect();
      at = now;
    }
    return last;
  };
  return Object.assign(get, { clear: () => void (last = null) });
}
