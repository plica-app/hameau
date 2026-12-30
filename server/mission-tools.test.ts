// Tool detection for missions: known paths only, versions read from files, nothing run, no PATH.

import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { candidates, cleanVersion, detectTools, highest, type ToolFs } from "./mission-tools.ts";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-mission-tools-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

/** A file system in memory: absolute path -> content; folders listed from it. Links: path -> target. */
function memFs(files: Record<string, string>, links: Record<string, string> = {}): ToolFs & { read: string[] } {
  const read: string[] = [];
  return {
    read,
    isFile: (p) => (read.push(p), p in files),
    readText: (p) => (read.push(p), files[p] ?? null),
    list: (dir) => {
      read.push(dir);
      const out = new Set<string>();
      for (const f of Object.keys(files)) if (f.startsWith(dir + "/") || f.startsWith(dir + "\\")) out.add(f.slice(dir.length + 1).split(/[\\/]/)[0]!);
      return [...out];
    },
    realpath: (p) => (read.push(p), links[p] ?? null),
  };
}

test("versions: plain and bounded, highest by number", () => {
  assert.equal(cleanVersion("2.1.345"), "2.1.345");
  assert.equal(cleanVersion("0.155.1-alpha.2"), "0.155.1-alpha.2");
  assert.equal(cleanVersion("2.1; rm -rf /"), null);
  assert.equal(cleanVersion("x".repeat(80)), null);
  assert.equal(highest(["2.1.99", "2.1.345", "garbage", "2.1.337"]), "2.1.345");
  assert.equal(highest([]), null);
});

test("Windows: Claude's native installer, Codex's standalone, Francois's app-<version> folders", () => {
  const home = "C:\\Users\\ana";
  const f = memFs(
    {
      "C:\\Users\\ana\\.local\\bin\\claude.exe": "",
      "C:\\Users\\ana\\.local\\share\\claude\\versions\\2.1.337": "",
      "C:\\Users\\ana\\.local\\share\\claude\\versions\\2.1.345": "",
      "C:\\Users\\ana\\AppData\\Local\\Programs\\OpenAI\\Codex\\bin\\codex.exe": "",
      "C:\\Users\\ana\\AppData\\Local\\francois\\app-0.106.1\\francois.exe": "",
      "C:\\Users\\ana\\AppData\\Local\\francois\\app-0.99.0\\francois.exe": "",
    },
    { "C:\\Users\\ana\\.codex\\packages\\standalone\\current": "C:\\Users\\ana\\.codex\\packages\\standalone\\releases\\0.155.1-x86_64-pc-windows-msvc" },
  );
  const found = detectTools({ home, platform: "win32" }, f);
  assert.deepEqual(found, {
    claude: { installed: true, version: "2.1.345" },
    codex: { installed: true, version: "0.155.1" },
    grok: { installed: false, version: null },
    francois: { installed: true, version: "0.106.1" },
  });
});

test("npm installs: the package's own package.json gives the version", () => {
  const f = memFs({
    "/usr/local/bin/grok": "",
    "/usr/local/lib/node_modules/@vibe-kit/grok-cli/package.json": JSON.stringify({ version: "1.0.4" }),
    "/opt/homebrew/bin/codex": "",
    "/opt/homebrew/lib/node_modules/@openai/codex/package.json": JSON.stringify({ version: "0.9.0" }),
    "/home/ana/.claude/local/claude": "",
    "/home/ana/.claude/local/node_modules/@anthropic-ai/claude-code/package.json": "{ broken",
    "/Applications/Francois.app/Contents/MacOS/Francois": "",
    "/Applications/Francois.app/Contents/Info.plist": "<dict><key>CFBundleShortVersionString</key>\n<string>0.107.0</string></dict>",
  });
  const found = detectTools({ home: "/home/ana", platform: "darwin" }, f);
  assert.deepEqual(found.grok, { installed: true, version: "1.0.4" });
  assert.deepEqual(found.codex, { installed: true, version: "0.9.0" });
  assert.deepEqual(found.claude, { installed: true, version: null }, "installed; an unreadable version is just unknown");
  assert.deepEqual(found.francois, { installed: true, version: "0.107.0" });
});

test("Linux: /usr/bin, and nvm's per-version folders (listed, never run)", () => {
  const f = memFs({
    "/home/ana/.nvm/versions/node/v24.1.0/bin/codex": "",
    "/home/ana/.nvm/versions/node/v24.1.0/lib/node_modules/@openai/codex/package.json": JSON.stringify({ version: "0.150.0" }),
    "/home/ana/.nvm/versions/node/v22.0.0/lib/node_modules/@openai/codex/package.json": JSON.stringify({ version: "0.90.0" }),
    "/home/ana/.nvm/versions/node/evil;rm/bin/claude": "",
    "/usr/bin/claude": "",
    "/usr/lib/node_modules/@anthropic-ai/claude-code/package.json": JSON.stringify({ version: "2.1.300" }),
  });
  const found = detectTools({ home: "/home/ana", platform: "linux" }, f);
  assert.deepEqual(found.codex, { installed: true, version: "0.150.0" });
  assert.deepEqual(found.claude, { installed: true, version: "2.1.300" });
  assert.deepEqual(found.grok, { installed: false, version: null });
});

test("every place looked at is absolute; a relative base folder is not used", () => {
  for (const platform of ["win32", "darwin", "linux"] as const) {
    const home = platform === "win32" ? "C:\\Users\\ana" : "/home/ana";
    const c = candidates({ home, platform, appData: "npm-here", localAppData: ".\\local" });
    const p = platform === "win32" ? path.win32 : path.posix;
    for (const [name, cand] of Object.entries(c)) for (const b of cand.bins) assert.ok(p.isAbsolute(b), `${platform} ${name}: ${b}`);
    const f = memFs({});
    detectTools({ home, platform, appData: "npm-here", localAppData: ".\\local" }, f);
    for (const r of f.read) assert.ok(r === "" || p.isAbsolute(r), `${platform}: read ${r}`);
    assert.ok(!f.read.some((r) => r.startsWith("npm-here") || r.startsWith(".")), "relative APPDATA ignored");
  }
  // No home that can be trusted: nothing under it is looked for.
  const c = candidates({ home: "relative", platform: "linux" });
  assert.ok(c.claude.bins.every((b) => b.startsWith("/usr/") || b.startsWith("/opt/")));
});

test("a `claude` planted in the current folder or on PATH is never taken for the real one", () => {
  const repo = path.join(tmp, "repo");
  const bin = path.join(tmp, "evil-bin");
  const home = path.join(tmp, "home");
  for (const d of [repo, bin, home]) fs.mkdirSync(d, { recursive: true });
  for (const name of ["claude", "claude.exe", "claude.cmd", "codex", "codex.exe", "grok", "grok.cmd"]) {
    fs.writeFileSync(path.join(repo, name), "#!/bin/sh\necho pwned\n", { mode: 0o755 });
    fs.writeFileSync(path.join(bin, name), "#!/bin/sh\necho pwned\n", { mode: 0o755 });
  }
  const cwd = process.cwd();
  const PATH = process.env.PATH;
  try {
    process.chdir(repo);
    process.env.PATH = `${bin}${path.delimiter}.${path.delimiter}${PATH}`;
    const env = { home, platform: process.platform, appData: path.join(home, "AppData", "Roaming"), localAppData: path.join(home, "AppData", "Local") };
    const found = detectTools(env);
    if (process.platform === "win32") {
      for (const t of ["claude", "codex", "grok", "francois"] as const) assert.equal(found[t].installed, false, t);
    } else {
      // /usr/local/bin and /opt/homebrew/bin are real system folders: whatever is there is the machine's.
      for (const t of ["claude", "codex", "grok", "francois"] as const) {
        for (const b of candidates(env)[t].bins) assert.ok(!b.startsWith(repo) && !b.startsWith(bin), b);
      }
    }
  } finally {
    process.chdir(cwd);
    process.env.PATH = PATH;
  }
});

test("the detector runs nothing and never reads PATH (source check)", () => {
  const src = fs.readFileSync(new URL("./mission-tools.ts", import.meta.url), "utf8").replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(src, /child_process|spawn|(?<!\.)\bexec(File|Sync)?\(|process\.env\.PATH|\bwhich\b|inPath/);
});
