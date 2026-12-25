// The plan, its fingerprint, the argv of each allowed cell, and the launch.
// No real CLI is ever started: the tools are empty files, the console is a fake. git is real (Windows) in the
// tests that say so, on temporary repositories.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { MissionProvider } from "../shared/protocol.ts";
import { launchSupported } from "./mission-route.ts";
import { canonicalJson, fingerprint, gitCandidates, KEPT_ENV, missionBrief, nodeLaunchDeps, resolvePlan, sessionEnv, WindowsMissionLauncher, type GitResult, type LaunchDeps } from "./mission-launch.ts";
import { CLAUDE_SHOWN_HOOK } from "./mission-shown.ts";
import { EMPTY_TREE, GIT_NEUTRAL_ENV, gitDirShapes, CLAUDE_MIN_VERSION, claudeMemoryRules, claudePluginRules, claudeVersionOk, gitDirsOnDisk, gitdirCandidates, gitfileContent, gitLocalConfig, gitSessionEnv, includeTargets, pathInside, placedPath, REMOVED_ENV } from "./mission-profiles.ts";
import type { MissionHandoff } from "./mission-route.ts";
import { MissionSessions } from "./mission-sessions.ts";
import type { ConsoleSpec } from "./windows-launch.ts";

const HEAD = "0123456789abcdef0123456789abcdef01234567";

function tmp(name: string): string {
  return fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), `hameau-mi7-${name}-`)));
}

function handoff(provider: MissionProvider, folder: string, o: Partial<MissionHandoff> = {}): MissionHandoff {
  return {
    link: { id: "L1", url: "https://srv.test", name: "Atelier" },
    mission: "m-0001",
    ticket: "DEMO-137",
    provider,
    workspace: { id: "w1", path: folder, label: "API", prefixes: ["DEMO"], providers: ["claude", "codex"], francois: false },
    receivedAt: 0,
    expiresAt: 600_000,
    ...o,
  };
}

/** A machine with fake tools and a git that answers from a script (platform-independent). */
function fakeMachine(o: { platform?: NodeJS.Platform; gitVersion?: string; branchExists?: boolean; head?: string; env?: NodeJS.ProcessEnv } = {}) {
  const root = tmp("fake");
  const home = path.join(root, "home");
  const dataDir = path.join(root, "data");
  const folder = path.join(root, "repo");
  for (const d of [home, dataDir, folder]) fs.mkdirSync(d, { recursive: true });
  const files = new Map<string, { size: number; mtimeMs: number }>();
  const claude = path.win32.join(home, ".local", "bin", "claude.exe");
  const codex = path.win32.join(home, "AppData", "Local", "Programs", "OpenAI", "Codex", "bin", "codex.exe");
  const helper = path.join(dataDir, "hameau-launch-000000000000.exe");
  const git = "C:\\Program Files\\Git\\cmd\\git.exe";
  const gitCore = "C:\\Program Files\\Git\\mingw64\\bin\\git.exe";
  const node = "C:\\Program Files\\nodejs\\node.exe";
  for (const f of [claude, codex, helper, git, gitCore, node]) files.set(f, { size: 100, mtimeMs: 1_000 });
  // The person already trusted the repository in Claude Code.
  fs.writeFileSync(path.join(home, ".claude.json"), JSON.stringify({ projects: { [fs.realpathSync.native(folder).replace(/\\/g, "/")]: { hasTrustDialogAccepted: true } } }));
  const calls: string[][] = [];
  const state: {
    head: string;
    branchExists: boolean;
    top?: string;
    common?: string;
    config?: GitResult;
    /** `git config … --get-regexp include…` (exit 1: none). */
    includes?: GitResult;
    worktrees?: string;
    format?: string;
    /** `git ls-tree -r -z --name-only`: the tree's paths. */
    tree?: string[];
    /** `git config --blob <head>:<path> --type=bool core.bare`, by path (missing: exit 1). */
    bare?: Record<string, GitResult>;
    /** Blobs of the tree by path, for `git grep … ^gitdir:` and `git cat-file blob <head>:<path>`. */
    blobs?: Record<string, string>;
    /** Paths of `tree` that are links (mode 120000). */
    links?: string[];
    /** Paths `git worktree add` writes in the worktree (folders end with "/"). */
    extract?: string[];
  } = { head: o.head ?? HEAD, branchExists: o.branchExists ?? false };
  fs.mkdirSync(path.join(folder, ".git"), { recursive: true });
  const opened: ConsoleSpec[] = [];
  const d: LaunchDeps = {
    platform: o.platform ?? "win32",
    home,
    env: o.env ?? { PATH: "C:\\Windows", SystemRoot: "C:\\Windows", USERPROFILE: home, LOCALAPPDATA: path.win32.join(home, "AppData", "Local"), SECRET_THING: "nope", GROK_FOLDER_TRUST: "0" },
    dataDir,
    socket: path.join(dataDir, "hameau.sock"),
    worktreesDir: path.join(home, "hameau-missions"),
    lang: () => "fr",
    gitExe: () => git,
    git: async (_exe, args, cwd): Promise<GitResult> => {
      calls.push([cwd, ...args]);
      const sub = args.filter((a) => !a.startsWith("-c") && !a.startsWith("core.") && !a.startsWith("submodule.") && !a.startsWith("protocol.") && !a.startsWith("--attr-source"));
      if (sub[0] === "--version") return { status: 0, stdout: o.gitVersion ?? "git version 2.51.2.windows.1\n" };
      if (sub[0] === "rev-parse" && sub[1] === "--is-inside-work-tree") return { status: 0, stdout: "true\n" };
      if (sub[0] === "rev-parse" && sub[1] === "--show-object-format") return { status: 0, stdout: `${state.format ?? "sha1"}\n` };
      if (sub[0] === "rev-parse" && sub[1] === "--path-format=absolute") return { status: 0, stdout: `${state.top ?? folder}\n${state.common ?? path.join(folder, ".git")}\n` };
      if (sub[0] === "rev-parse") return { status: 0, stdout: `${state.head}\n` };
      if (sub[0] === "log") return { status: 0, stdout: "Ada\t2026-12-17T10:00:00+01:00\tFirst line\n" };
      if (sub[0] === "show-ref") return { status: state.branchExists ? 0 : 1, stdout: "" };
      if (sub[0] === "config" && sub.includes("--get-regexp")) return state.includes ?? { status: 1, stdout: "" };
      if (sub[0] === "config" && sub[1] === "--blob") return state.bare?.[sub[2]!.slice(sub[2]!.indexOf(":") + 1)] ?? { status: 1, stdout: "" };
      if (sub[0] === "config") return state.config ?? { status: 0, stdout: "global\tuser.name\n" };
      if (sub[0] === "worktree" && sub[1] === "list") return { status: 0, stdout: state.worktrees ?? `worktree ${folder}\0HEAD ${state.head}\0branch refs/heads/main\0\0` };
      if (sub[0] === "grep") {
        const hits = Object.entries(state.blobs ?? {}).filter(([, t]) => /^gitdir:/im.test(t));
        return hits.length ? { status: 0, stdout: hits.map(([p]) => `${state.head}:${p}\0`).join("") } : { status: 1, stdout: "" };
      }
      if (sub[0] === "cat-file") return { status: 0, stdout: state.blobs?.[sub[2]!.slice(sub[2]!.indexOf(":") + 1)] ?? "" };
      if (sub[0] === "ls-tree") return { status: 0, stdout: (state.tree ?? ["README.md", "src/index.ts"]).map((p) => `${state.links?.includes(p) ? "120000" : "100644"} blob ${HEAD}\t${p}\0`).join("") };
      if (sub[0] === "worktree" && sub[1] === "add") {
        fs.mkdirSync(sub.at(-2)!, { recursive: true });
        for (const p of state.extract ?? []) {
          const f = path.join(sub.at(-2)!, p);
          if (p.endsWith("/")) fs.mkdirSync(f, { recursive: true });
          else {
            fs.mkdirSync(path.dirname(f), { recursive: true });
            fs.writeFileSync(f, "");
          }
        }
        return { status: 0, stdout: "" };
      }
      return { status: 0, stdout: "" };
    },
    helper: async () => helper,
    open: (_h, spec) => {
      opened.push(spec);
      return { started: Promise.resolve({ ok: true, pid: process.pid }), ended: Promise.resolve(0) };
    },
    stat: (p) => {
      const f = files.get(p);
      return f ? { path: p, ...f } : null;
    },
    toolVersion: async () => `${CLAUDE_MIN_VERSION.join(".")} (Claude Code)`,
    realpath: (p) => (files.has(p) ? p : fs.existsSync(p) ? fs.realpathSync.native(p) : null),
    node,
    sessions: new MissionSessions(null, () => true),
    maxSessions: () => 1,
  };
  return { d, root, home, dataDir, folder, files, calls, state, opened, claude, codex, helper, git, gitCore, node };
}

// --- The argv of each allowed cell, frozen ------------------------------------------------------------------

test("Claude Code × Windows: the exact argv (profile claude-code-v8, plan mode, the tools listed, what asks, what is refused, reads kept in the worktree, Claude Code's memory off and closed, what plugins store closed, the hook that refuses what the terminal can't show, the fixed brief)", async () => {
  const m = fakeMachine();
  const r = await resolvePlan(handoff("claude", m.folder), m.d);
  assert.ok(r.ok);
  const config = path.join(m.home, ".claude").replace(/\\/g, "/").replace(/^([A-Za-z]):/, (_, d: string) => `/${d.toLowerCase()}`);
  const rules =
    '{"permissions":{"ask":["Bash","PowerShell","Monitor","Edit","Write","NotebookEdit","WebFetch","WebSearch","Skill","Agent","Task","Workflow"],' +
    '"deny":["EnterWorktree","ExitWorktree","SendMessage","ListAgents","ScheduleWakeup","CronCreate","CronDelete","CronList","PushNotification","RemoteTrigger","SendToProject","SendToProjectContext","SendUserFile","Artifact","ArtifactComments","ArtifactData","ArtifactCheck","McpTaskCheck","mcp__*",' +
    `"Read(/${config}/projects/*/memory/**)","Read(/${config}/plugins/data/**)","Read(/${config}/plugins/store/**)","Read(/${config}/plugins/marketplaces/**)","Read(/${config}/plugins/*.json)"],` +
    '"blockReadsOutsideWorkingDirectories":true,"blockFileToolReadsOutsideWorkingDirectories":true},"autoMemoryEnabled":false,"env":{"CLAUDE_CODE_DISABLE_AUTO_MEMORY":"1"},"disableAllHooks":false,' +
    '"hooks":{"PreToolUse":[{"matcher":"Bash|PowerShell|Monitor|Edit|Write|NotebookEdit|WebFetch|WebSearch|Skill|Agent|Task|Workflow","hooks":[{"type":"command",' +
    `"command":${JSON.stringify(m.node)},"args":["-e",${JSON.stringify(CLAUDE_SHOWN_HOOK)}],"timeout":60}]}]}}`;
  const tools = "Read,Grep,Glob,AskUserQuestion,EnterPlanMode,ExitPlanMode,ReportFindings,TaskStop,ToolSearch,Bash,PowerShell,Monitor,Edit,Write,NotebookEdit,WebFetch,WebSearch,Skill,Agent,Task,Workflow";
  assert.deepEqual(r.plan.argv, [m.claude, "--setting-sources", "user", "--strict-mcp-config", "--permission-mode", "plan", "--tools", tools, "--settings", rules, "Ticket DEMO-137. Commence par lire le ticket et proposer un plan."]);
  assert.deepEqual(r.card.argv.slice(1), r.plan.argv.slice(1), "the card shows the same argv, the settings included");
  assert.deepEqual(r.plan.neutralisation, ["git-v1", "git-session-v3", "claude-code-v8"]);
  assert.equal(r.plan.mode, "plan");
  assert.equal(r.spec.exe, m.claude);
  assert.deepEqual(r.spec.args, r.plan.argv.slice(1));
  assert.equal(r.spec.cwd, r.plan.worktree);
  // The helper's command line carries the arguments and the environment in base64 (32,767 characters at most): room stays for them.
  const base64 = (o: unknown) => Buffer.byteLength(JSON.stringify(o)) * 4 / 3;
  assert.ok(base64(r.spec.args) < 16_000, `the arguments take ${Math.ceil(base64(r.spec.args))} characters`);
});

test("Codex without Francois: unsupported under Windows too, before any git call (its profile stays proved, not launched)", async () => {
  const m = fakeMachine();
  assert.deepEqual(await resolvePlan(handoff("codex", m.folder), m.d), { ok: false, code: "unsupported" });
  assert.equal(m.calls.length, 0);
  assert.equal(launchSupported("codex", "win32"), false);
  assert.equal(launchSupported("claude", "win32"), true);
});

test("excluded cells: Grok anywhere, every tool off Windows → unsupported, before any git call", async () => {
  for (const [provider, platform] of [["grok", "win32"], ["claude", "linux"], ["codex", "darwin"], ["claude", "darwin"], ["codex", "linux"]] as const) {
    const m = fakeMachine({ platform });
    const r = await resolvePlan(handoff(provider, m.folder), m.d);
    assert.deepEqual(r, { ok: false, code: "unsupported" }, `${provider} × ${platform}`);
    assert.equal(m.calls.length, 0);
  }
});

test("only the request's ticket key reaches the argv, and only inside the fixed brief; extraArgs don't exist here", async () => {
  const m = fakeMachine();
  const r = await resolvePlan(handoff("claude", m.folder, { ticket: "ESP-123" }), m.d);
  assert.ok(r.ok);
  assert.equal(r.plan.argv.filter((a) => a.includes("ESP-123")).length, 1);
  assert.equal(r.plan.argv.at(-1), "Ticket ESP-123. Commence par lire le ticket et proposer un plan.");
  assert.equal(r.plan.branch, "mission/ESP-123");
  assert.throws(() => missionBrief("esp-1; rm", "fr"));
  assert.deepEqual(await resolvePlan(handoff("claude", m.folder, { ticket: "ESP-1 --x" }), m.d), { ok: false, code: "unsupported" });
  assert.equal(missionBrief("ESP-123", "en"), "Ticket ESP-123. Start by reading the ticket and proposing a plan.");
});

test("the tool must be the .exe at its known path: none there (a .cmd shim only) → unsupported", async () => {
  const m = fakeMachine();
  m.files.delete(m.claude);
  assert.deepEqual(await resolvePlan(handoff("claude", m.folder), m.d), { ok: false, code: "unsupported" });
});

test("git older than the version git-v1 was proved with → unsupported", async () => {
  const m = fakeMachine({ gitVersion: "git version 2.43.0.windows.1" });
  assert.deepEqual(await resolvePlan(handoff("claude", m.folder), m.d), { ok: false, code: "unsupported" });
  const n = fakeMachine({ gitVersion: "git version 2.52.0" });
  assert.ok((await resolvePlan(handoff("claude", n.folder), n.d)).ok);
});

test("Claude Code older than the version proved, or that doesn't say its version: blocked, no card that starts", async () => {
  for (const [text, ok] of [["2.1.357 (Claude Code)", true], ["2.1.358", true], ["2.2.0 (Claude Code)", true], ["3.0.0", true], ["2.1.356 (Claude Code)", false], ["2.0.999", false], ["1.9.999", false], ["2.1.357-beta.1", false], ["claude 2.1.400", false], ["", false], [null, false]] as const) {
    assert.equal(claudeVersionOk(text), ok, String(text));
    const m = fakeMachine();
    m.d.toolVersion = async (exe) => (assert.equal(exe.path, m.claude), text);
    const r = await resolvePlan(handoff("claude", m.folder), m.d);
    if (ok) assert.ok(r.ok, String(text));
    else assert.deepEqual(r, { ok: false, code: "unsupported", blocked: "version" }, String(text));
  }
});

test("a Claude Code file that can't be run at all: no version, so blocked the same way, nothing opened", async () => {
  const m = fakeMachine();
  const h = handoff("claude", m.folder);
  const ready = await resolvePlan(h, m.d);
  assert.ok(ready.ok);
  // An empty program: Windows refuses to create the process, and Node throws at once.
  const empty = path.join(m.root, "empty.exe");
  fs.writeFileSync(empty, "", { mode: 0o755 });
  const real = nodeLaunchDeps({ dataDir: m.dataDir, socket: "", lang: () => "en", sessions: new MissionSessions(null, () => true), maxSessions: () => 1, helper: async () => null, open: m.d.open });
  assert.ok(!(await real.toolVersion({ path: empty, size: 0, mtimeMs: 0 })));
  m.d.toolVersion = async () => {
    throw new Error("spawn UNKNOWN");
  };
  assert.deepEqual(await resolvePlan(h, m.d), { ok: false, code: "unsupported", blocked: "version" });
  const reports: unknown[] = [];
  await new WindowsMissionLauncher(m.d).start(h, ready.card.fingerprint, (s) => reports.push(s));
  assert.deepEqual(reports, ["accepted", { failed: "changed" }]);
  assert.equal(m.opened.length, 0);
});

test("the person's settings turn every hook off: blocked, nothing changed there; settings that don't: not blocked", async () => {
  const m = fakeMachine();
  const file = path.join(m.home, ".claude", "settings.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const h = handoff("claude", m.folder);
  for (const [text, off] of [['{"disableAllHooks":true}', true], ['{"disableAllHooks":false}', false], ["{}", false], ["null", false], ["{", false]] as const) {
    fs.writeFileSync(file, text);
    const r = await resolvePlan(h, m.d);
    if (off) assert.deepEqual(r, { ok: false, code: "unsupported", blocked: "hooks" }, text);
    else assert.ok(r.ok, text);
    assert.equal(fs.readFileSync(file, "utf8"), text, "never written");
  }
});

test("Node, which runs the session's hook, is in the plan by its real path: replaced after the card, nothing starts; missing, unsupported", async () => {
  const m = fakeMachine();
  const h = handoff("claude", m.folder);
  const r = await resolvePlan(h, m.d);
  assert.ok(r.ok);
  assert.ok(r.plan.files.some((f) => f.path === m.node));
  m.files.set(m.node, { size: 101, mtimeMs: 1_000 });
  const reports: unknown[] = [];
  await new WindowsMissionLauncher(m.d).start(h, r.card.fingerprint, (s) => reports.push(s));
  assert.deepEqual(reports, ["accepted", { failed: "changed" }]);
  assert.equal(m.opened.length, 0);
  m.files.delete(m.node);
  assert.deepEqual(await resolvePlan(h, m.d), { ok: false, code: "unsupported" });
});

test("a repository the person hasn't trusted in Claude Code: blocked, its record only read; trust taken back before Start: nothing starts", async () => {
  const m = fakeMachine();
  const file = path.join(m.home, ".claude.json");
  const key = fs.realpathSync.native(m.folder).replace(/\\/g, "/");
  const h = handoff("claude", m.folder);
  const blocked = { ok: false, code: "unsupported", blocked: "trust" };
  const yes = { hasTrustDialogAccepted: true };
  const refused: [string, string | null][] = [
    ["no file", null],
    ["unreadable", "{"],
    ["null", "null"],
    ["no project", "{}"],
    ["not accepted", JSON.stringify({ projects: { [key]: { hasTrustDialogAccepted: false } } })],
    ["not a boolean", JSON.stringify({ projects: { [key]: { hasTrustDialogAccepted: "true" } } })],
    ["a folder above", JSON.stringify({ projects: { [path.dirname(key)]: yes } })],
    ["another case", JSON.stringify({ projects: { [key.toUpperCase()]: yes } })],
    ["a trailing slash", JSON.stringify({ projects: { [`${key}/`]: yes } })],
  ];
  for (const [what, text] of refused) {
    if (text === null) fs.rmSync(file);
    else fs.writeFileSync(file, text);
    assert.deepEqual(await resolvePlan(h, m.d), blocked, what);
    if (text !== null) assert.equal(fs.readFileSync(file, "utf8"), text, "never written");
  }
  fs.writeFileSync(file, JSON.stringify({ projects: { [key]: yes } }));
  const r = await resolvePlan(h, m.d);
  assert.ok(r.ok);
  // With a configuration folder of the person's own, the record is there; the older file name wins when it exists.
  const own = path.join(m.root, "own-config");
  fs.mkdirSync(own);
  const d = { ...m.d, env: { ...m.d.env, CLAUDE_CONFIG_DIR: own } };
  assert.deepEqual(await resolvePlan(h, d), blocked);
  fs.writeFileSync(path.join(own, ".claude.json"), JSON.stringify({ projects: { [key]: yes } }));
  assert.ok((await resolvePlan(h, d)).ok);
  fs.writeFileSync(path.join(own, ".config.json"), "{}");
  assert.deepEqual(await resolvePlan(h, d), blocked);
  // Any other refusal comes first: the card never waits for the person when nothing could start anyway.
  m.state.branchExists = true;
  fs.writeFileSync(file, "{}");
  assert.deepEqual(await resolvePlan(h, m.d), { ok: false, code: "branch_exists" });
  m.state.branchExists = false;
  const reports: unknown[] = [];
  await new WindowsMissionLauncher(m.d).start(h, r.card.fingerprint, (s) => reports.push(s));
  assert.deepEqual(reports, ["accepted", { failed: "changed" }]);
  assert.equal(m.opened.length, 0);
});

test("the refusals on Claude Code's memory and on what plugins store: each spelling of its folder, and none that a rule would read as a pattern", async () => {
  assert.deepEqual(claudeMemoryRules(["C:\\Users\\Zoé (x) {y}\\.claude\\projects", "D:/real/projects/", "D:\\real\\projects"]), ["Read(//c/Users/Zoé (x) {y}/.claude/projects/*/memory/**)", "Read(//d/real/projects/*/memory/**)"]);
  assert.deepEqual(claudeMemoryRules(["/home/z/.claude/projects"]), ["Read(//home/z/.claude/projects/*/memory/**)"]);
  for (const bad of ["C:\\a [b]\\projects", "C:\\a*\\projects", "\\\\server\\share\\projects", "\\\\?\\C:\\x\\projects", "relative\\projects", "C:\\a\nb"]) assert.equal(claudeMemoryRules(["C:\\ok\\projects", bad]), null, bad);
  assert.equal(claudeMemoryRules([]), null);
  assert.deepEqual(claudePluginRules(["C:\\Users\\z\\.claude\\plugins", "c:/Users/z/.claude/plugins/"]), ["data/**", "store/**", "marketplaces/**", "*.json"].map((x) => `Read(//c/Users/z/.claude/plugins/${x})`));
  assert.equal(claudePluginRules(["C:\\a [b]\\plugins"]), null);
  assert.equal(claudePluginRules([]), null);

  const m = fakeMachine();
  const real = path.join(m.root, "real-config");
  fs.mkdirSync(real);
  fs.symlinkSync(real, path.join(m.home, ".claude"), "junction");
  const r = await resolvePlan(handoff("claude", m.folder), m.d);
  assert.ok(r.ok);
  const settings = r.plan.argv[r.plan.argv.indexOf("--settings") + 1]!;
  assert.ok(settings.includes("/home/.claude/projects/*/memory/**)") && settings.includes("/real-config/projects/*/memory/**)"), settings);
  assert.ok(settings.includes("/home/.claude/plugins/data/**)") && settings.includes("/real-config/plugins/data/**)"), settings);

  const n = fakeMachine();
  const odd = path.join(n.root, "a [b]");
  fs.mkdirSync(odd);
  fs.copyFileSync(path.join(n.home, ".claude.json"), path.join(odd, ".claude.json"));
  assert.deepEqual(await resolvePlan(handoff("claude", n.folder), { ...n.d, env: { ...n.d.env, CLAUDE_CONFIG_DIR: odd } }), { ok: false, code: "unsupported" });
});

test("every git call of the plan carries git-v1 (empty hooks folder, attr-source empty tree, no fsmonitor, no transport)", async () => {
  const m = fakeMachine();
  assert.ok((await resolvePlan(handoff("claude", m.folder), m.d)).ok);
  for (const c of m.calls.filter((c) => !c.includes("--version"))) {
    assert.ok(c.some((a) => /^core\.hooksPath=.+empty-hooks$/.test(a)), c.join(" "));
    assert.ok(c.includes("--attr-source=4b825dc642cb6eb9a060e54bf8d69288fbee4904"));
    assert.ok(c.includes("core.fsmonitor=false") && c.includes("submodule.recurse=false") && c.includes("protocol.allow=never"));
  }
});

test("an existing branch: refused branch_exists before the card", async () => {
  const m = fakeMachine({ branchExists: true });
  assert.deepEqual(await resolvePlan(handoff("claude", m.folder), m.d), { ok: false, code: "branch_exists" });
});

test("the folder must be the main working tree's root: a subfolder or a linked worktree is refused `folder` (Codex's key would fail open)", async () => {
  const m = fakeMachine();
  fs.mkdirSync(path.join(m.root, "outer", ".git"), { recursive: true });
  m.state.top = path.join(m.root, "outer"); // the workspace is a subfolder of another repository's work tree
  m.state.common = path.join(m.root, "outer", ".git");
  assert.deepEqual(await resolvePlan(handoff("claude", m.folder), m.d), { ok: false, code: "folder" });
  m.state.top = m.folder; // a linked worktree: its common git folder is another repository's
  assert.deepEqual(await resolvePlan(handoff("claude", m.folder), m.d), { ok: false, code: "folder" });
  m.state.common = path.join(m.folder, ".git");
  assert.ok((await resolvePlan(handoff("claude", m.folder), m.d)).ok);
});

test("a missing folder → folder; the cap of sessions of remote origin → busy", async () => {
  const m = fakeMachine();
  assert.deepEqual(await resolvePlan(handoff("claude", path.join(m.root, "gone")), m.d), { ok: false, code: "folder" });
  m.d.sessions.add({ token: "a".repeat(32), pid: 1, ticket: "DEMO-1", provider: "claude", startedAt: 0, cwd: "C:\\wt" });
  assert.deepEqual(await resolvePlan(handoff("claude", m.folder), m.d), { ok: false, code: "busy" });
});

// --- The environment ---------------------------------------------------------------------------------------

test("the session's environment is explicit: kept names only, HAMEAU_AGENT_ID and HAMEAU_SOCKET set, GROK_FOLDER_TRUST and Hameau's data folder removed", async () => {
  const m = fakeMachine();
  m.d.env = { ...m.d.env, HAMEAU_HOME: "C:\\elsewhere\\hameau", HAMEAU_SOCKET: "C:\\elsewhere\\other.sock", HAMEAU_TOKEN_FILE: "C:\\t" };
  const r = await resolvePlan(handoff("claude", m.folder), m.d);
  assert.ok(r.ok);
  assert.equal(r.spec.env.SECRET_THING, undefined, "an unknown variable of the service is not inherited");
  assert.equal(r.spec.env.GROK_FOLDER_TRUST, undefined);
  assert.match(r.spec.env.HAMEAU_AGENT_ID!, /^mission:[0-9a-f]{32}$/);
  assert.equal(r.spec.env.PATH, "C:\\Windows");
  for (const [k, v] of Object.entries(GIT_NEUTRAL_ENV)) assert.equal(r.spec.env[k], v, "the launcher's git variables are the session's too (git-session-v1)");
  assert.deepEqual(r.plan.env.removed, ["GROK_FOLDER_TRUST"]);
  assert.deepEqual(Object.keys(r.plan.env.set).filter((k) => !/^GIT_/.test(k)), ["HAMEAU_AGENT_ID", "HAMEAU_SOCKET", "NoDefaultCurrentDirectoryInExePath", "DISABLE_AUTOUPDATER"]);
  assert.equal(r.spec.env.HAMEAU_SOCKET, m.d.socket, "the daemon's own transport, for the person's hooks; not the service's variable");
  assert.equal(r.spec.env.HAMEAU_HOME, undefined, "Hameau's data folder is not given to the session");
  assert.equal(r.spec.env.HAMEAU_TOKEN_FILE, undefined);
});

// --- The session's git environment (git-session-v1) -----------------------------------------------------------

/** The settings of a git environment, in order: [key, value]. */
const gitSettings = (env: Record<string, string>) => Array.from({ length: Number(env.GIT_CONFIG_COUNT) }, (_, i) => [env[`GIT_CONFIG_KEY_${i}`], env[`GIT_CONFIG_VALUE_${i}`]]);

test("the session's git environment: the settings that start a program are off, on git's command scope; the attributes of the tree are not read", async () => {
  const m = fakeMachine();
  const r = await resolvePlan(handoff("claude", m.folder), m.d);
  assert.ok(r.ok);
  const set = gitSettings(r.spec.env);
  const get = (k: string) => set.find(([key]) => key === k)?.[1];
  assert.match(get("core.hooksPath")!, /\/missions\/empty-hooks$/);
  assert.match(get("core.attributesFile")!, /\/missions\/empty-attributes$/);
  assert.equal(fs.readFileSync(path.join(m.dataDir, "missions", "empty-attributes"), "utf8"), "");
  for (const [k, v] of [["core.fsmonitor", "false"], ["core.pager", "cat"], ["core.editor", ":"], ["sequence.editor", ":"], ["core.sshCommand", "ssh"], ["core.askPass", ""], ["credential.helper", ""], ["gpg.program", "gpg"], ["gpg.openpgp.program", "gpg"], ["gpg.x509.program", "gpgsm"], ["gpg.ssh.program", "ssh-keygen"], ["gpg.ssh.defaultKeyCommand", ""], ["log.showSignature", "false"], ["interactive.diffFilter", ""], ["core.alternateRefsCommand", ""], ["protocol.allow", "never"], ["protocol.https.allow", "always"], ["protocol.http.allow", "always"], ["protocol.ssh.allow", "always"], ["protocol.file.allow", "never"], ["protocol.ext.allow", "never"], ["protocol.git.allow", "never"], ["safe.bareRepository", "explicit"], ["submodule.recurse", "false"], ["help.autoCorrect", "never"], ["attr.tree", EMPTY_TREE]]) {
    assert.equal(get(k!), v, k);
  }
  // Unset on purpose: git then merges a path without attributes with its own text merge, never a driver named `text`.
  assert.equal(get("merge.default"), undefined, "merge.default is not given");
  assert.equal(r.spec.env.GIT_ATTR_SOURCE, EMPTY_TREE);
  assert.equal(r.spec.env.GIT_ATTR_NOSYSTEM, "1");
  assert.equal(r.spec.env.GIT_PAGER, "cat");
  assert.equal(r.spec.env.GIT_NO_LAZY_FETCH, "1");
  // In the plan, so in the fingerprint: a repository whose aliases change between the card and Start is `changed`.
  for (const k of Object.keys(r.spec.env).filter((k) => /^GIT_/.test(k))) assert.equal(r.plan.env.set[k], r.spec.env[k]);
  assert.ok(m.calls.some((c) => c.includes("config") && c.includes("--show-scope") && c.includes("--includes")), "the repository's configuration is read with what it includes");
});

test("the repository's own aliases are emptied in the session's git environment (local and worktree scopes; the person's are kept)", async () => {
  const m = fakeMachine();
  m.state.config = { status: 0, stdout: "global\talias.co\nlocal\talias.st\nworktree\talias.Run.It\nlocal\tcore.hookspath\ncommand\talias.x\n" };
  const r = await resolvePlan(handoff("claude", m.folder), m.d);
  assert.ok(r.ok);
  const set = gitSettings(r.spec.env);
  assert.deepEqual(set.filter(([k]) => k!.startsWith("alias.")), [["alias.st", ""], ["alias.Run.It", ""]]);
});

test("a repository whose configuration names a program no environment can switch off → unsupported", async () => {
  for (const key of ["diff.external", "includeif.onbranch:main.path", "includeIf.gitdir:C:/x/.path", "gc.recentobjectshook", "tar.tgz.command", "trailer.sign.cmd", "trailer.sign.command", "difftool.mine.cmd", "mergetool.mine.path", "guitool.run.cmd", "browser.mine.cmd", "man.mine.path", "instaweb.httpd", "sendemail.smtpserver", "sendemail.work.tocmd", "imap.tunnel", "remote.origin.uploadpack", "remote.origin.receivepack", "remote.hg.vcs", "protocol.trap.allow", "submodule.lib.update",
    // The drivers git picks without an attribute, and hooks defined in the configuration.
    "diff.default.textconv", "diff.default.command", "diff.default.binary", "merge.default", "merge.text.driver", "merge.text.recursive", "merge.binary.driver", "merge.union.name", "merge.mine.driver", "hook.pre-commit.command", "hook.lint.event"]) {
    const m = fakeMachine();
    m.state.config = { status: 0, stdout: `local\t${key}\n` };
    assert.deepEqual(await resolvePlan(handoff("claude", m.folder), m.d), { ok: false, code: "unsupported" }, key);
    // The person's own (global, system) is theirs: not refused.
    m.state.config = { status: 0, stdout: `global\t${key}\n` };
    assert.ok((await resolvePlan(handoff("claude", m.folder), m.d)).ok, `global ${key}`);
  }
  const m = fakeMachine();
  m.state.config = { status: 128, stdout: "" };
  assert.deepEqual(await resolvePlan(handoff("claude", m.folder), m.d), { ok: false, code: "unsupported" }, "a configuration git can't read");
  // The default diff driver's hunk header regex runs nothing: kept.
  m.state.config = { status: 0, stdout: "local\tdiff.default.xfuncname\n" };
  assert.ok((await resolvePlan(handoff("claude", m.folder), m.d)).ok, "diff.default.xfuncname");
});

test("a sha256 repository → unsupported (the session's attribute source is sha1's empty tree)", async () => {
  const m = fakeMachine();
  m.state.format = "sha256";
  m.state.head = "0123456789abcdef".repeat(4);
  assert.deepEqual(await resolvePlan(handoff("claude", m.folder), m.d), { ok: false, code: "unsupported" });
});

test("gitDirShapes: folders of the tree shaped like a git directory, without case, the root too", () => {
  const shape = (...p: string[]) => gitDirShapes(p).dirs;
  assert.deepEqual(shape("vendor/archive.git/HEAD", "vendor/archive.git/objects/ab/cd", "vendor/archive.git/refs/heads/main"), ["vendor/archive.git"]);
  assert.deepEqual(shape("x/HEAD", "x/commondir"), ["x"], "HEAD and commondir (it shares another's)");
  assert.deepEqual(shape("x/HEAD", "x/config"), ["x"]);
  assert.deepEqual(shape("x/HEAD", "x/config.worktree"), ["x"]);
  assert.deepEqual(shape("y/config", "y/refs/.keep"), ["y"], "config and refs/ (the common part)");
  assert.deepEqual(shape("y/Config", "y/OBJECTS/info/.keep"), ["y"], "without case");
  assert.deepEqual(shape("Head", "Refs/x"), [""], "the root");
  assert.deepEqual(shape("docs/HEAD", "docs/readme.md"), [], "HEAD alone is a file like another");
  assert.deepEqual(shape("app/config", "app/settings.json", "src/refs.ts", "objects.ts"), [], "an ordinary config file");
  assert.deepEqual(shape("a/objects/x", "a/refs/y"), [], "objects/ and refs/ without HEAD nor config");
  // objects or refs as an entry of their own (a submodule's gitlink, a link): checked out as a folder too.
  assert.deepEqual(shape("d2/config", "d2/objects", "d2/refs"), ["d2"], "objects and refs as leaves");
  assert.deepEqual(shape("d1/HEAD", "d1/refs"), ["d1"]);
  assert.deepEqual(gitDirShapes(["app/config", "README.md", "x/y/config"]).configs, ["app/config", "x/y/config"]);
});

test("a tree that holds a folder shaped like a git directory, or a config whose core.bare is true → unsupported", async () => {
  const m = fakeMachine();
  m.state.tree = ["README.md", "vendor/archive.git/HEAD", "vendor/archive.git/config", "vendor/archive.git/objects/info/.keep", "vendor/archive.git/refs/heads/.keep"];
  assert.deepEqual(await resolvePlan(handoff("claude", m.folder), m.d), { ok: false, code: "unsupported" });
  assert.ok(m.calls.some((c) => c.includes("ls-tree") && c.includes("-z") && c.includes(HEAD)), "the tree of the commit shown, listed with -z");
  // Only a config: git's own reading of its core.bare decides.
  m.state.tree = ["README.md", "app/config"];
  assert.ok((await resolvePlan(handoff("claude", m.folder), m.d)).ok, "core.bare not set");
  m.state.bare = { "app/config": { status: 0, stdout: "false\n" } };
  assert.ok((await resolvePlan(handoff("claude", m.folder), m.d)).ok, "core.bare false");
  m.state.bare = { "app/config": { status: 0, stdout: "true\n" } };
  assert.deepEqual(await resolvePlan(handoff("claude", m.folder), m.d), { ok: false, code: "unsupported" }, "core.bare true");
  m.state.bare = { "app/config": { status: 128, stdout: "" } };
  assert.deepEqual(await resolvePlan(handoff("claude", m.folder), m.d), { ok: false, code: "unsupported" }, "a config git can't read");
});

test("includeTargets and pathInside: an include's target, relative to the file that holds it", () => {
  const folder = "C:\\r";
  const listing = ["local", "file:.git/config", "include.path\n../shared.gitconfig", "local", "file:.git/../sub/inc.cfg", "include.path\n../inner.cfg", "global", "file:C:/u/.gitconfig", "include.path\nx.cfg", ""].join("\0");
  assert.deepEqual(includeTargets(listing, folder, "win32").map((p) => p.replace(/\\/g, "/").toLowerCase()), ["c:/r/shared.gitconfig", "c:/r/inner.cfg"]);
  assert.ok(pathInside("C:\\R\\shared.gitconfig", "c:/r", "win32"));
  assert.ok(!pathInside("C:\\rx\\a", "C:\\r", "win32"));
  assert.ok(pathInside("C:\\r", "C:\\r\\", "win32"));
});

test("an include of the repository's configuration that points into a working tree → unsupported; into .git or elsewhere: kept", async () => {
  const m = fakeMachine();
  const listing = (origin: string, value: string) => ({ status: 0, stdout: ["local", origin, `include.path\n${value}`, ""].join("\0") });
  m.state.includes = listing("file:.git/config", "../shared.gitconfig");
  assert.deepEqual(await resolvePlan(handoff("claude", m.folder), m.d), { ok: false, code: "unsupported" }, "the working tree's root (absent: still refused)");
  m.state.includes = listing("file:.git/config", path.join(m.home, "hameau-missions", "x.cfg"));
  assert.deepEqual(await resolvePlan(handoff("claude", m.folder), m.d), { ok: false, code: "unsupported" }, "the missions' worktrees");
  const other = path.join(m.root, "other-wt");
  m.state.worktrees = `worktree ${m.folder}\0\0worktree ${other}\0\0`;
  m.state.includes = listing("file:.git/config", path.join(other, "a.cfg"));
  assert.deepEqual(await resolvePlan(handoff("claude", m.folder), m.d), { ok: false, code: "unsupported" }, "another worktree of the repository");
  m.state.includes = listing("file:.git/config", "extra.cfg");
  assert.ok((await resolvePlan(handoff("claude", m.folder), m.d)).ok, "in the git folder");
  m.state.includes = listing("file:.git/config", path.join(m.home, ".gitconfig-work"));
  assert.ok((await resolvePlan(handoff("claude", m.folder), m.d)).ok, "the person's own file");
  m.state.includes = { status: 128, stdout: "" };
  assert.deepEqual(await resolvePlan(handoff("claude", m.folder), m.d), { ok: false, code: "unsupported" }, "unreadable");
});

test("git for Windows: its core program, beside the launcher, is in the plan; missing → unsupported", async () => {
  const m = fakeMachine();
  const r = await resolvePlan(handoff("claude", m.folder), m.d);
  assert.ok(r.ok);
  assert.ok(r.plan.files.some((f) => f.path === m.gitCore), "mingw64\\bin\\git.exe pinned");
  // Since Git for Windows 2.56: ucrt64. Both there (an upgrade's leftover): both pinned.
  const ucrt = m.gitCore.replace("mingw64", "ucrt64");
  m.files.set(ucrt, { size: 100, mtimeMs: 1_000 });
  const both = await resolvePlan(handoff("claude", m.folder), m.d);
  assert.ok(both.ok && [ucrt, m.gitCore].every((p) => both.plan.files.some((f) => f.path === p)));
  m.files.delete(m.gitCore);
  const only = await resolvePlan(handoff("claude", m.folder), m.d);
  assert.ok(only.ok && only.plan.files.some((f) => f.path === ucrt));
  m.files.delete(ucrt);
  assert.deepEqual(await resolvePlan(handoff("claude", m.folder), m.d), { ok: false, code: "unsupported" });
});

test(".git/info/attributes with an attribute line → unsupported (read whatever GIT_ATTR_SOURCE says); comments only → fine", async () => {
  const m = fakeMachine();
  fs.mkdirSync(path.join(m.folder, ".git", "info"), { recursive: true });
  fs.writeFileSync(path.join(m.folder, ".git", "info", "attributes"), "# a comment\n\n   # another\n");
  assert.ok((await resolvePlan(handoff("claude", m.folder), m.d)).ok);
  fs.appendFileSync(path.join(m.folder, ".git", "info", "attributes"), "*.bin filter=x\n");
  assert.deepEqual(await resolvePlan(handoff("claude", m.folder), m.d), { ok: false, code: "unsupported" });
});

test("the empty attributes file is not empty → unsupported", async () => {
  const m = fakeMachine();
  fs.mkdirSync(path.join(m.dataDir, "missions"), { recursive: true });
  fs.writeFileSync(path.join(m.dataDir, "missions", "empty-attributes"), "* filter=x\n");
  assert.deepEqual(await resolvePlan(handoff("claude", m.folder), m.d), { ok: false, code: "unsupported" });
});

test("sessionEnv: names matched without case, as Windows does; the tool's own variables only for that tool", async () => {
  const { env } = sessionEnv({ Path: "p", CODEX_HOME: "c", CLAUDE_CONFIG_DIR: "d" }, "claude", { X: "1" });
  assert.deepEqual(env, { Path: "p", CLAUDE_CONFIG_DIR: "d", X: "1" });
  assert.ok(KEPT_ENV.codex.includes("CODEX_HOME"));
});

test("the session never looks a bare program name up in its current folder, whatever the machine says; the tool doesn't update itself", async () => {
  for (const machineValue of [undefined, "0", ""]) {
    const m = fakeMachine();
    m.d.env = { ...m.d.env, ...(machineValue === undefined ? {} : { nodefaultcurrentdirectoryinexepath: machineValue, DISABLE_AUTOUPDATER: "0" }) };
    const r = await resolvePlan(handoff("claude", m.folder), m.d);
    assert.ok(r.ok);
    const names = Object.keys(r.spec.env).filter((k) => /^NoDefaultCurrentDirectoryInExePath$/i.test(k));
    assert.deepEqual(names, ["NoDefaultCurrentDirectoryInExePath"], `one name, whatever the machine has (${machineValue})`);
    assert.equal(r.spec.env.NoDefaultCurrentDirectoryInExePath, "1");
    assert.deepEqual(Object.keys(r.spec.env).filter((k) => /^DISABLE_AUTOUPDATER$/i.test(k)), ["DISABLE_AUTOUPDATER"]);
    assert.equal(r.spec.env.DISABLE_AUTOUPDATER, "1");
    assert.equal(r.plan.env.set.NoDefaultCurrentDirectoryInExePath, "1", "in the plan: the card's fingerprint covers it");
  }
  assert.ok(!REMOVED_ENV.some((n) => /^(NoDefaultCurrentDirectoryInExePath|DISABLE_AUTOUPDATER)$/i.test(n)), "never removed");
});

// --- The fingerprint ---------------------------------------------------------------------------------------

test("canonicalJson: RFC 8785 for plans (sorted keys, no spaces, undefined dropped)", async () => {
  assert.equal(canonicalJson({ b: 1, a: [true, null, "é\n"], c: undefined }), '{"a":[true,null,"é\\n"],"b":1}');
});

test("the fingerprint is stable from one resolution to the next, and changes with HEAD, the tool's file, a setting", async () => {
  const m = fakeMachine();
  const h = handoff("claude", m.folder);
  const a = await resolvePlan(h, m.d);
  const b = await resolvePlan(h, m.d);
  assert.ok(a.ok && b.ok);
  assert.equal(fingerprint(a.plan), fingerprint(b.plan));
  assert.equal(a.card.fingerprint, fingerprint(a.plan));
  m.state.head = "f".repeat(40);
  const c = await resolvePlan(h, m.d);
  assert.ok(c.ok);
  assert.notEqual(fingerprint(c.plan), fingerprint(a.plan));
  m.state.head = HEAD;
  m.files.set(m.claude, { size: 100, mtimeMs: 2_000 }); // the tool updated itself in place
  const e = await resolvePlan(h, m.d);
  assert.ok(e.ok);
  assert.notEqual(fingerprint(e.plan), fingerprint(a.plan));
  m.files.set(m.claude, { size: 100, mtimeMs: 1_000 });
  m.d.lang = () => "en"; // a setting: the brief changes
  const f = await resolvePlan(h, m.d);
  assert.ok(f.ok);
  assert.notEqual(fingerprint(f.plan), fingerprint(a.plan));
  // An allow rule added in the person's settings: the card's count changes, so does the fingerprint.
  fs.mkdirSync(path.join(m.home, ".claude"), { recursive: true });
  fs.writeFileSync(path.join(m.home, ".claude", "settings.json"), JSON.stringify({ permissions: { allow: ["Bash(*)"] } }));
  const r2 = await resolvePlan(h, { ...m.d, lang: () => "fr" });
  assert.ok(r2.ok);
  assert.equal(r2.card.userAllowRules, 1);
  assert.notEqual(fingerprint(r2.plan), fingerprint(a.plan));
  fs.rmSync(path.join(m.home, ".claude", "settings.json"));
  const g = await resolvePlan(handoff("claude", m.folder, { workspace: { ...h.workspace, label: "Autre" } }), { ...m.d, lang: () => "fr" });
  assert.ok(g.ok);
  assert.notEqual(fingerprint(g.plan), fingerprint(a.plan), "the workspace's label is on the card: in the plan too");
});

// --- The launch ----------------------------------------------------------------------------------------------

test("start: accepted, then the worktree from the commit shown, then the console; started, finished", async () => {
  const m = fakeMachine();
  const h = handoff("claude", m.folder);
  const r = await resolvePlan(h, m.d);
  assert.ok(r.ok);
  const reports: unknown[] = [];
  await new WindowsMissionLauncher(m.d).start(h, r.card.fingerprint, (s) => reports.push(s));
  await new Promise((res) => setTimeout(res, 0));
  assert.deepEqual(reports, ["accepted", "started", "finished"]);
  assert.equal(m.d.sessions.running().length, 0, "ended: no longer counted toward the cap");
  const add = m.calls.find((c) => c.includes("worktree") && c.includes("add"))!;
  assert.deepEqual(add.slice(-6), ["add", "--no-track", "-b", "mission/DEMO-137", r.plan.worktree, HEAD]);
  assert.deepEqual(m.opened, [r.spec]);
});

test("start after a change (a branch appeared, HEAD moved, another fingerprint): failed changed, nothing created", async () => {
  for (const change of ["branch", "head", "fingerprint"] as const) {
    const m = fakeMachine();
    const h = handoff("claude", m.folder);
    const r = await resolvePlan(h, m.d);
    assert.ok(r.ok);
    if (change === "branch") m.state.branchExists = true;
    if (change === "head") m.state.head = "e".repeat(40);
    const reports: unknown[] = [];
    await new WindowsMissionLauncher(m.d).start(h, change === "fingerprint" ? "0".repeat(64) : r.card.fingerprint, (s) => reports.push(s));
    assert.deepEqual(reports, ["accepted", { failed: "changed" }], change);
    assert.equal(m.calls.some((c) => c.includes("add")), false);
    assert.equal(m.opened.length, 0);
  }
});

test("start: the worktree can't be made → failed worktree, cleaned up; the console can't start → failed launch, cleaned up", async () => {
  const m = fakeMachine();
  const git = m.d.git;
  m.d.git = async (e, a, c) => (a.includes("add") ? { status: 128, stdout: "" } : git(e, a, c));
  const h = handoff("claude", m.folder);
  const r = await resolvePlan(h, m.d);
  assert.ok(r.ok);
  const reports: unknown[] = [];
  await new WindowsMissionLauncher(m.d).start(h, r.card.fingerprint, (s) => reports.push(s));
  assert.deepEqual(reports, ["accepted", { failed: "worktree" }]);
  assert.ok(m.calls.some((c) => c.includes("remove") && c.includes("--force")));
  assert.ok(m.calls.some((c) => c.includes("branch") && c.includes("-D")));

  const n = fakeMachine();
  n.d.open = () => ({ started: Promise.resolve({ ok: false, reason: "create:2" }), ended: Promise.resolve(null) });
  const h2 = handoff("claude", n.folder);
  const r2 = await resolvePlan(h2, n.d);
  assert.ok(r2.ok);
  const rep2: unknown[] = [];
  await new WindowsMissionLauncher(n.d).start(h2, r2.card.fingerprint, (s) => rep2.push(s));
  assert.deepEqual(rep2, ["accepted", { failed: "launch" }]);
  assert.ok(n.calls.some((c) => c.includes("branch") && c.includes("-D")));
});

test("the card: local data only, the tool's path, the user's allow rules counted, the commit's text marked as the repository's", async () => {
  const m = fakeMachine();
  const cfg = path.join(m.home, ".claude");
  fs.mkdirSync(cfg, { recursive: true });
  fs.writeFileSync(path.join(cfg, "settings.json"), JSON.stringify({ permissions: { allow: ["Bash(ls:*)", "Read"] } }));
  const r = await resolvePlan(handoff("claude", m.folder), m.d);
  assert.ok(r.ok);
  assert.equal(r.card.userAllowRules, 2);
  assert.deepEqual(r.card.commit, { hash: HEAD, author: "Ada", date: "2026-12-17T10:00:00+01:00", subject: "First line" });
  assert.equal(r.card.branch, "mission/DEMO-137");
  assert.equal(r.card.networkOpen, false);
  assert.ok(!JSON.stringify(r.card).includes("srv.test"), "nothing of the server's on the plan part of the card");
});

// --- Real git (Windows): git-v1 creates the worktree and runs nothing ------------------------------------------

const realGit = process.platform === "win32" ? gitCandidates(process.env, os.homedir()).find((p) => fs.existsSync(p)) : undefined;

test("real git: worktree and branch from the commit shown, with no hook run; an existing branch refused", { skip: !realGit && "git for Windows not installed" }, async () => {
  const m = fakeMachine();
  const genv = { ...process.env, GIT_CONFIG_GLOBAL: path.join(m.root, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" };
  fs.writeFileSync(genv.GIT_CONFIG_GLOBAL, "");
  const g = (...a: string[]) => spawnSync(realGit!, a, { cwd: m.folder, env: genv, encoding: "utf8" });
  g("init", "-q", "-b", "main");
  fs.writeFileSync(path.join(m.folder, "a.txt"), "a\n");
  g("add", ".");
  g("commit", "-qm", "first");
  // A hook that leaves a mark if it runs.
  const mark = path.join(m.root, "hook-ran");
  fs.writeFileSync(path.join(m.folder, ".git", "hooks", "post-checkout"), `#!/bin/sh\necho ran > "${mark.replace(/\\/g, "/")}"\n`);
  m.d.git = async (exe, args, cwd) => {
    const r = spawnSync(exe, args, { cwd, env: { ...genv, ...GIT_NEUTRAL_ENV }, encoding: "utf8", shell: false });
    return { status: r.status, stdout: r.stdout };
  };
  m.d.gitExe = () => realGit!;
  m.files.set(realGit!, { size: 1, mtimeMs: 1 });
  const h = handoff("claude", m.folder);
  const r = await resolvePlan(h, m.d);
  assert.ok(r.ok, JSON.stringify(r));
  const head = g("rev-parse", "HEAD").stdout.trim();
  assert.equal(r.plan.head, head);
  const reports: unknown[] = [];
  await new WindowsMissionLauncher(m.d).start(h, r.card.fingerprint, (s) => reports.push(s));
  assert.equal(reports[1], "started");
  assert.equal(fs.existsSync(path.join(r.plan.worktree, "a.txt")), true);
  assert.equal(g("rev-parse", "mission/DEMO-137").stdout.trim(), head);
  assert.equal(fs.existsSync(mark), false, "post-checkout did not run");
  // A second mission on the same ticket (the cap allowing it): the branch exists.
  m.d.maxSessions = () => 4;
  assert.deepEqual(await resolvePlan(handoff("claude", m.folder, { mission: "m-0002" }), m.d), { ok: false, code: "branch_exists" });
});

test("gitDirsOnDisk: the real names of each folder, any case, an entry of any type, links not followed, one that leads out found", async () => {
  const root = tmp("ondisk");
  const mk = (p: string) => (p.endsWith("/") ? fs.mkdirSync(path.join(root, p), { recursive: true }) : (fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true }), fs.writeFileSync(path.join(root, p), "")));
  ["README.md", "src/index.ts", "docs/HEAD", "app/config"].forEach(mk);
  assert.deepEqual(await gitDirsOnDisk(root), []);
  ["a/b/HEAD", "a/b/Config"].forEach(mk);
  assert.deepEqual(await gitDirsOnDisk(root), ["a/b"]);
  fs.rmSync(path.join(root, "a"), { recursive: true });
  // Non-ASCII case: the names as stored, folded both ways.
  ["ÉÉ/head", "ÉÉ/OBJECTS/"].forEach(mk);
  assert.deepEqual(await gitDirsOnDisk(root), ["ÉÉ"]);
  fs.rmSync(path.join(root, "ÉÉ"), { recursive: true });
  ["y/config", "y/refs"].forEach(mk);
  assert.deepEqual(await gitDirsOnDisk(root), ["y"], "refs as a file counts too");
  fs.rmSync(path.join(root, "y"), { recursive: true });
  ["HEAD", "commondir"].forEach(mk);
  assert.deepEqual(await gitDirsOnDisk(root), [""], "the root");
  fs.rmSync(path.join(root, "HEAD"));
  fs.rmSync(path.join(root, "commondir"));
  // A junction inside the tree: neither followed nor found.
  fs.symlinkSync(path.join(root, "src"), path.join(root, "docs", "src"), "junction");
  assert.deepEqual(await gitDirsOnDisk(root), []);
  // A junction to a folder outside the tree: found (a git directory would be opened through it), its content not read.
  const outside = tmp("ondisk-outside");
  ["HEAD", "config", "objects/"].forEach((p) => (p.endsWith("/") ? fs.mkdirSync(path.join(outside, p)) : fs.writeFileSync(path.join(outside, p), "")));
  fs.symlinkSync(outside, path.join(root, "linked"), "junction");
  assert.deepEqual(await gitDirsOnDisk(root), ["linked"]);
  // One to nothing, inside: leads nowhere. Outside: found, whether or not its target exists.
  fs.unlinkSync(path.join(root, "linked"));
  fs.symlinkSync(path.join(root, "later"), path.join(root, "linked"), "junction");
  assert.deepEqual(await gitDirsOnDisk(root), []);
  fs.unlinkSync(path.join(root, "linked"));
  fs.symlinkSync(path.join(outside, "later"), path.join(root, "linked"), "junction");
  assert.deepEqual(await gitDirsOnDisk(root), ["linked"]);
  assert.equal(await gitDirsOnDisk(path.join(root, "missing")), null, "unreadable: null");
  // The junctions first, without following them.
  fs.unlinkSync(path.join(root, "linked"));
  fs.unlinkSync(path.join(root, "docs", "src"));
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(outside, { recursive: true, force: true });
});

test("gitDirsOnDisk: the daemon keeps answering while a large tree is read", async () => {
  const root = tmp("ondisk-large");
  for (let i = 0; i < 400; i++) fs.mkdirSync(path.join(root, `d${i % 20}`, `e${i}`), { recursive: true });
  let turns = 0;
  const timer = setInterval(() => turns++, 0);
  try {
    assert.deepEqual(await gitDirsOnDisk(root), []);
  } finally {
    clearInterval(timer);
  }
  assert.ok(turns > 0, "other work ran meanwhile");
  fs.rmSync(root, { recursive: true, force: true });
});

test("gitfiles: candidates from git grep, decided by the first bytes", () => {
  assert.deepEqual(gitdirCandidates(`${HEAD}:vendor/archive\0${HEAD}:docs/a b.md\0`, HEAD), ["vendor/archive", "docs/a b.md"]);
  assert.deepEqual(gitdirCandidates("", HEAD), []);
  for (const t of ["gitdir: //host/share/x.git", "GITDIR:../x", "\ufeffgitdir: x", "\n gitdir: x", "gitdir: C:/x\0binary"]) assert.ok(gitfileContent(t), JSON.stringify(t));
  for (const t of ["notes\ngitdir: x", "# gitdir: x", "my gitdir: x"]) assert.ok(!gitfileContent(t), JSON.stringify(t));
});

test("a file of the tree that starts with gitdir: (a link too) → unsupported, at the plan and at Start", async () => {
  const m = fakeMachine();
  m.state.blobs = { "notes.md": "text\ngitdir: in a line, not a gitfile\n" };
  assert.ok((await resolvePlan(handoff("claude", m.folder), m.d)).ok, "gitdir: inside a file: kept");
  assert.ok(m.calls.some((c) => c.includes("grep") && c.includes("-a") && c.includes("-i") && c.includes("--basic-regexp") && c.includes(HEAD)), "every blob searched as text, the commit shown");
  m.state.blobs = { "vendor/archive": "gitdir: //host/share/x.git\n" };
  assert.deepEqual(await resolvePlan(handoff("claude", m.folder), m.d), { ok: false, code: "unsupported" });
  // A link: git grep doesn't read it; its target is read.
  m.state.blobs = { "vendor/link": "gitdir: C:/x.git" };
  m.state.tree = ["README.md", "vendor/link"];
  m.state.links = ["vendor/link"];
  assert.deepEqual(await resolvePlan(handoff("claude", m.folder), m.d), { ok: false, code: "unsupported" }, "a link whose target starts with gitdir:");
  m.state.blobs = { "vendor/link": "../README.md" };
  assert.ok((await resolvePlan(handoff("claude", m.folder), m.d)).ok, "an ordinary link");
});

test("filters defined in any configuration are emptied in the session's git environment; core.unsetEnvVars refused", () => {
  const listing = ["system\tfilter.lfs.clean", "system\tfilter.lfs.smudge", "system\tfilter.lfs.process", "system\tfilter.lfs.required", "global\tfilter.My.Crypt.smudge", "local\tfilter.p.process", "global\tuser.name"].join("\n");
  const r = gitLocalConfig(listing);
  assert.deepEqual(r.refused, []);
  const set = new Map(r.settings);
  for (const f of ["lfs", "My.Crypt", "p"]) {
    for (const k of ["smudge", "clean", "process"]) assert.equal(set.get(`filter.${f}.${k}`), "", `filter.${f}.${k}`);
    assert.equal(set.get(`filter.${f}.required`), "false");
  }
  const env = gitSessionEnv("h", "a", r.settings);
  assert.equal(env.GIT_CONFIG_VALUE_22, "never", "protocol.file.allow never");
  assert.equal(env.GIT_CONFIG_KEY_22, "protocol.file.allow");
  assert.deepEqual(gitLocalConfig("local\tcore.unsetEnvVars").refused, ["core.unsetEnvVars"]);
  assert.deepEqual(gitLocalConfig("global\tcore.unsetenvvars").refused, [], "the person's own: kept");
});

test("placedPath: an include target that doesn't exist yet, placed through the real path of its existing parent", () => {
  const root = tmp("placed");
  fs.mkdirSync(path.join(root, "real"));
  fs.symlinkSync(path.join(root, "real"), path.join(root, "jn"), "junction");
  const real = (p: string) => {
    try {
      return fs.realpathSync.native(p);
    } catch {
      return null;
    }
  };
  assert.equal(placedPath(path.join(root, "jn", "a", "b.cfg"), real).toLowerCase(), path.join(root, "real", "a", "b.cfg").toLowerCase());
  assert.equal(placedPath(path.join(root, "real"), real).toLowerCase(), path.join(root, "real").toLowerCase());
  fs.unlinkSync(path.join(root, "jn"));
  fs.rmSync(root, { recursive: true, force: true });
});

test("an include whose target doesn't exist yet, under a junction into a working tree → unsupported", async () => {
  const m = fakeMachine();
  fs.symlinkSync(m.folder, path.join(m.root, "jn"), "junction");
  m.state.includes = { status: 0, stdout: ["local", "file:.git/config", `include.path\n${path.join(m.root, "jn", "later", "x.cfg")}`, ""].join("\0") };
  assert.deepEqual(await resolvePlan(handoff("claude", m.folder), m.d), { ok: false, code: "unsupported" });
});

test("Start: a folder shaped like a git directory on the disk once extracted → failed worktree, nothing opened, the worktree removed", async () => {
  const m = fakeMachine();
  const h = handoff("claude", m.folder);
  const r = await resolvePlan(h, m.d);
  assert.ok(r.ok);
  m.state.extract = ["README.md", "vendor/x/HEAD", "vendor/x/objects/"];
  const reports: unknown[] = [];
  await new WindowsMissionLauncher(m.d).start(h, r.card.fingerprint, (s) => reports.push(s));
  assert.deepEqual(reports, ["accepted", { failed: "worktree" }]);
  assert.equal(m.opened.length, 0);
  assert.ok(m.calls.some((c) => c.includes("worktree") && c.includes("remove") && c.includes("--force")), "the worktree removed");
  assert.ok(m.calls.some((c) => c.includes("branch") && c.includes("-D")), "the branch removed");
});
