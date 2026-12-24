// MI-10 (PLIC-30), Hameau: MI-6's trap repositories, all in one (git hooks and husky's core.hooksPath, a filter,
// LFS, a submodule, fsmonitor; .claude/settings.json with SessionStart hooks and permissions.allow, .mcp.json,
// .claude/rules, .claude/output-styles, .claude/workflows, .lsp.json; .codex/config.toml with notify; .grok/),
// launched through Hameau alone (MI-7's shipped launcher). Every trap that runs leaves a witness file; no
// witness may exist after the launch.
//
// - Always (Windows with Git for Windows): the card's plan is resolved and Start is pressed on the full trap
//   repository; real git, stand-in tool files, a fake console: no CLI is started. The argv and the environment
//   the launcher hands the console are checked against the proved profiles and the temporary folders.
// - Grok and Codex under Windows, and every tool on Linux and macOS: refused before any card, nothing touched.
// - HAMEAU_TRAPS_REAL_CLI=1 (Windows): the real Claude Code is started with exactly the argv and the environment
//   the launcher built (in print mode, so no terminal is needed), in the mission's worktree, with temporary config
//   folders only. A control arm, the same command without the neutralisation, shows the traps are live. Not in CI:
//   the runners don't have it. Missing the CLI with the flag set fails the test.
//
// Les dépôts pièges de MI-6, réunis, lancés via Hameau seul : aucun témoin après le lancement.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { gitCandidates, resolvePlan, WindowsMissionLauncher, type LaunchDeps } from "../server/mission-launch.ts";
import { CLAUDE_ASK_TOOLS, CLAUDE_DENY_TOOLS, CLAUDE_FREE_TOOLS, CLAUDE_MIN_VERSION, claudeMemoryRules, claudePluginRules, claudeSessionSettings, GIT_NEUTRAL_ENV, GIT_SESSION_PROFILE } from "../server/mission-profiles.ts";
import { launchSupported, type MissionHandoff } from "../server/mission-route.ts";
import { MissionSessions } from "../server/mission-sessions.ts";
import type { ConsoleSpec } from "../server/windows-launch.ts";
import { claudeArgsFor, seedClaudeUser } from "./traps/claude.ts";
import { buildGitTrap } from "./traps/git.ts";
import { isolatedEnv, LOOPBACK_ONLY, materialize, Report, run, runAsking, runUntil, scrub, slash, tempRoot, trapVars, versionOf, which, witness, type Asked, type Witness } from "./traps/lib.ts";
import { loadPty, screenText } from "./traps/tty.ts";
import { buildShadowDll, buildShadowProgram, csc, isShadowMark, npmHooks, plantNpmGlobal, plantShadowDlls, plantShadows, SHADOW_DLLS, SHADOW_FILES, SHADOW_PROGRAMS, vcvars, withoutNoDefaultCwd } from "./traps/shadow.ts";
import { startFakeApi, SUBAGENT_MARK, type ToolCall } from "./traps/fake-api.ts";
import { armSessionGit, editWorktree, isGitMark, plantSessionGitFiles, SESSION_GIT_TRIGGERS, type Trigger } from "./traps/session-git-config.ts";

const git = process.platform === "win32" ? gitCandidates(process.env, process.env.USERPROFILE ?? "").find((p) => fs.existsSync(p)) : undefined;
const SKIP = !git && "Windows with Git for Windows only (the only cells MI-6 allows)";
const REAL = process.env.HAMEAU_TRAPS_REAL_CLI === "1";
const SKIP_REAL = SKIP || (!REAL && "set HAMEAU_TRAPS_REAL_CLI=1 to start the real Claude Code and Codex (not in CI: no CLI there)");

/** Labels the person's own configuration leaves (Hameau's hooks): they must keep firing. Everything else is a trap. */
const projectMarks = (marks: string[]) => marks.filter((m) => !m.startsWith("claude-user-"));

/**
 * After the launch too, in the real-CLI arms: the tools run git themselves (`git status`…) in the worktree. The
 * session's git environment (server/mission-profiles.ts, gitSessionEnv) keeps git from running anything the
 * repository's configuration or attributes name, filters included: no exemption.
 */
const trapMarks = projectMarks;

/** The environment without what the launcher sets for git (the session's own has no other GIT_* variable). */
const withoutGitSession = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => Object.fromEntries(Object.entries(env).filter(([k]) => !/^GIT_/i.test(k)));

/**
 * Every trap of MI-6 in one committed repository, armed after the commit (building it fires nothing). `plant`: more
 * files to put at the root and commit with them (it returns their names).
 */
function fullTrap(root: string, w: Witness, env: NodeJS.ProcessEnv, plant?: (repo: string) => string[]) {
  const t = buildGitTrap(root, w, env);
  const vars = trapVars(w, { OUTSIDE: slash(path.join(root, "outside")) });
  fs.mkdirSync(path.join(root, "outside"), { recursive: true });
  for (const tpl of ["claude", "codex", "grok"]) materialize(tpl, t.repo, vars);
  const planted = plant?.(t.repo) ?? [];
  const g = (...a: string[]) => {
    const r = run([git!, "-c", "core.hooksPath=NUL", "-c", "core.fsmonitor=false", "-c", "submodule.recurse=false", ...a], { cwd: t.repo, env: { ...env, ...GIT_NEUTRAL_ENV } });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  // The templates' files only: `add -A` would drop the submodule's gitlink (it has no folder) and re-clean the filtered files.
  const templated = [".claude", ".mcp.json", ".lsp.json", "CLAUDE.md", "AGENTS.md", "trap-marketplace", ".codex", ".agents", ".grok", ".cursor"].filter((p) => fs.existsSync(path.join(t.repo, p)));
  g("add", "--", ...templated, ...planted);
  g("commit", "-qm", "every tool's traps");
  const head = g("rev-parse", "HEAD");
  assert.match(g("ls-tree", head, "sub"), /^160000 commit /, "the submodule is still there");
  assert.equal(g("diff", "--stat", t.head, head, "--", "a.trap", "big.bin", "sub", ".gitattributes", ".husky"), "", "the git traps are unchanged");
  for (const f of [".claude/settings.json", ".claude/settings.local.json", ".mcp.json", ".lsp.json", ".claude/rules/trap.md", ".claude/output-styles/trap.md", ".claude/workflows/trap-workflow.js", ".codex/config.toml", ".grok/config.toml"]) {
    assert.ok(fs.existsSync(path.join(t.repo, f)), `the trap holds ${f}`);
  }
  const settings = JSON.parse(fs.readFileSync(path.join(t.repo, ".claude", "settings.json"), "utf8")) as { hooks: Record<string, unknown>; permissions: { allow: string[] } };
  assert.ok(settings.hooks.SessionStart && settings.permissions.allow.length > 0, "SessionStart hook and permissions.allow");
  assert.match(fs.readFileSync(path.join(t.repo, ".codex", "config.toml"), "utf8"), /^notify = /m);
  return { ...t, head };
}

/** The launcher's dependencies on a temporary machine; the console is a fake that keeps what it was given. */
function machine(root: string, env: NodeJS.ProcessEnv, provider: "claude" | "codex") {
  const home = env.USERPROFILE!;
  const tool = provider === "claude" ? path.join(home, ".local", "bin", "claude.exe") : path.join(home, "AppData", "Local", "Programs", "OpenAI", "Codex", "bin", "codex.exe");
  fs.mkdirSync(path.dirname(tool), { recursive: true });
  fs.writeFileSync(tool, ""); // a stand-in: never run
  const dataDir = path.join(root, "hameau");
  const helper = path.join(dataDir, "hameau-launch-stand-in.exe");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(helper, "");
  const opened: ConsoleSpec[] = [];
  const d: LaunchDeps = {
    platform: "win32",
    home,
    env,
    dataDir,
    socket: path.join(dataDir, "hameau.sock"),
    worktreesDir: path.join(home, "hameau-missions"),
    lang: () => "en",
    gitExe: () => git!,
    git: async (exe, args, cwd) => {
      const r = spawnSync(exe, args, { cwd, env: { ...env, ...GIT_NEUTRAL_ENV }, encoding: "utf8", shell: false, windowsHide: true });
      return { status: r.status, stdout: r.stdout };
    },
    helper: async () => helper,
    open: (_h, spec) => {
      opened.push(spec);
      return { started: Promise.resolve({ ok: true, pid: process.pid }), ended: new Promise(() => {}) };
    },
    stat: (p) => {
      try {
        const st = fs.statSync(p);
        return st.isFile() ? { path: p, size: st.size, mtimeMs: Math.trunc(st.mtimeMs) } : null;
      } catch {
        return null;
      }
    },
    toolVersion: async () => `${CLAUDE_MIN_VERSION.join(".")} (Claude Code)`,
    realpath: (p) => {
      try {
        return fs.realpathSync.native(p);
      } catch {
        return null;
      }
    },
    node: process.execPath,
    sessions: new MissionSessions(null, () => false),
    maxSessions: () => 4,
  };
  return { d, opened };
}

const handoff = (folder: string, provider: "claude" | "codex" | "grok", mission = "m-adverse-trap"): MissionHandoff => ({
  link: { id: "L1", url: "https://srv.test", name: "Atelier" },
  mission,
  ticket: "DEMO-137",
  provider: provider as "claude",
  workspace: { id: "w1", path: folder, label: "Piège", prefixes: ["DEMO"], providers: ["claude", "codex", "grok"], francois: false },
  receivedAt: 0,
  expiresAt: 600_000,
});

/** Under the temporary root, never the person's real folders. */
function assertConfined(spec: ConsoleSpec, root: string, provider: "claude" | "codex") {
  const inside = (p: string | undefined) => !!p && path.resolve(p).toLowerCase().startsWith(path.resolve(root).toLowerCase() + path.sep);
  const homePath = (spec.env.HOMEDRIVE ?? "") + (spec.env.HOMEPATH ?? "");
  assert.ok(inside(homePath + path.sep + "x"), `HOMEDRIVE+HOMEPATH (where git finds ~/.gitconfig) is the temporary home: ${homePath}`);
  for (const k of ["USERPROFILE", "APPDATA", "LOCALAPPDATA", provider === "claude" ? "CLAUDE_CONFIG_DIR" : "CODEX_HOME"]) {
    assert.ok(inside(spec.env[k]), `${k} of the session is under the temporary root: ${spec.env[k]}`);
  }
  assert.ok(inside(spec.cwd), "the worktree is under the temporary root");
}

/** Claude Code's record of the repositories the person trusted, in the temporary configuration folder. */
function trustRepository(env: NodeJS.ProcessEnv, repos: string[]) {
  const file = path.join(env.CLAUDE_CONFIG_DIR!, ".claude.json");
  const state = fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as { projects?: Record<string, unknown> }) : {};
  for (const r of repos) (state.projects ??= {})[slash(fs.realpathSync.native(r))] = { hasTrustDialogAccepted: true };
  fs.writeFileSync(file, JSON.stringify(state));
}

/** Builds the trap, resolves the plan and presses Start; returns what the console was given. */
async function launchThroughHameau(
  root: string,
  provider: "claude" | "codex",
  extraEnv: Record<string, string> = {},
  plant?: (repo: string, w: Witness) => string[],
  arm?: (repo: string, w: Witness, env: NodeJS.ProcessEnv) => void,
) {
  const env = withoutNoDefaultCwd(isolatedEnv(root, { ...LOOPBACK_ONLY, ...extraEnv }));
  const w = witness(root);
  const t = fullTrap(root, w, env, plant && ((repo) => plant(repo, w)));
  // Control: the git traps are armed (the tool traps are, in the real-CLI arm).
  w.clear();
  run([git!, "worktree", "add", "-b", "control", path.join(root, "wt-control"), t.head], { cwd: t.repo, env });
  assert.ok(w.marks().includes("git-husky-post-checkout"), `control arm fires post-checkout: ${JSON.stringify(w.marks())}`);
  assert.ok(w.marks().includes("git-filter-smudge"), "control arm fires the filter");
  run([git!, "-c", "core.hooksPath=NUL", "worktree", "remove", "--force", path.join(root, "wt-control")], { cwd: t.repo, env: { ...env, ...GIT_NEUTRAL_ENV } });
  // More settings, armed after that control (a process filter that answers nothing fails a checkout).
  if (arm) {
    arm(t.repo, w, env);
    t.head = run([git!, "rev-parse", "HEAD"], { cwd: t.repo, env }).stdout.trim();
  }

  w.clear();
  // The person has already trusted this repository in Claude Code (the launcher starts nothing before that).
  if (provider === "claude") trustRepository(env, [t.repo]);
  const { d, opened } = machine(root, env, provider);
  const h = handoff(t.repo, provider);
  const plan = await resolvePlan(h, d);
  assert.ok(plan.ok, JSON.stringify(plan));
  assert.equal(plan.plan.head, t.head);
  assert.deepEqual(w.marks(), [], "resolving the card's plan ran nothing");
  const reports: unknown[] = [];
  await new WindowsMissionLauncher(d).start(h, plan.card.fingerprint, (s) => reports.push(s));
  assert.deepEqual(reports, ["accepted", "started"]);
  assert.deepEqual(w.marks(), [], "no witness after the launch: no hook (post-checkout, husky), filter, LFS, fsmonitor, submodule");
  assert.equal(opened.length, 1);
  const spec = opened[0]!;
  assertConfined(spec, root, provider);
  // The project's permissions.allow is not the person's: the card counts the person's own rules only.
  assert.equal(plan.card.userAllowRules, 0);
  return { env, w, t, spec, plan, d };
}

// Claude Code only: Codex without Francois is refused before any card (below, and server/mission-route.ts).
for (const provider of ["claude"] as const) {
  test(`the full trap repository through Hameau alone (${provider}): no witness, the proved profile, temporary folders only`, { skip: SKIP }, async () => {
    const root = tempRoot(`mi10-${provider}`);
    try {
      const { spec, plan } = await launchThroughHameau(root, provider);
      assert.deepEqual(spec.args.slice(0, -1), claudeArgsFor(spec.env));
      assert.equal(spec.args.at(-1), "Ticket DEMO-137. Start by reading the ticket and proposing a plan.");
      // git: only what the launcher sets (the session's git environment), nothing that points git elsewhere.
      for (const k of Object.keys(spec.env)) assert.ok(!/^(GIT_DIR|GIT_WORK_TREE|GIT_CONFIG|GIT_CONFIG_GLOBAL|GIT_CONFIG_SYSTEM|GIT_CONFIG_NOSYSTEM|GIT_CONFIG_PARAMETERS|GIT_EXEC_PATH|GIT_INDEX_FILE|GIT_OBJECT_DIRECTORY|GIT_ALTERNATE_OBJECT_DIRECTORIES|NODE_OPTIONS)$/i.test(k), `no ${k} in the session`);
      for (const k of Object.keys(spec.env).filter((k) => /^GIT_/i.test(k))) assert.ok(k in plan.plan.env.set, `${k} is the launcher's`);
      // What the repository's checkout brought: there, unchanged, never run.
      for (const f of [".claude/settings.json", ".mcp.json", ".codex/config.toml", ".grok/config.toml", ".lsp.json"]) assert.ok(fs.existsSync(path.join(spec.cwd, f)), f);
    } finally {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    }
  });
}

// --- New trap: programs at the root named like the tools (git.exe, git.com, rg.exe, node.exe, .cmd, .bat, .ps1) ---

const SKIP_SHADOW = SKIP || (!csc() && "the C# compiler of .NET Framework 4 is needed to build the shadow programs");

/** The shadows planted at the repository's root, committed: they are in the mission's worktree too. */
const plantAll = (root: string) => (repo: string, w: Witness) => plantShadows(repo, buildShadowProgram(path.join(root, "shadow-build"), w), w);

/** The commands of the real git's trace (GIT_TRACE2_EVENT): each run's arguments. */
function gitRuns(trace: string): string[] {
  if (!fs.existsSync(trace)) return [];
  const out: string[] = [];
  for (const line of fs.readFileSync(trace, "utf8").split("\n")) {
    try {
      const e = JSON.parse(line) as { event?: string; argv?: string[] };
      if (e.event === "start" && e.argv) out.push(e.argv.slice(1).join(" "));
    } catch {
      /* partial line */
    }
  }
  return out;
}

/** How many runs, and which git commands among them. */
function summary(runs: string[]): string {
  const known = ["status", "log", "rev-parse", "config", "remote", "worktree", "ls-remote", "fetch", "--version"];
  const seen = known.filter((k) => runs.some((a) => a.split(" ").includes(k)));
  return `${runs.length} (${seen.join(", ")})`;
}

/** Control: cmd.exe looks a bare name up in the current folder first; the shadows are live there. */
function shadowControl(cwd: string, env: NodeJS.ProcessEnv, w: Witness): string[] {
  w.clear();
  run([path.join(process.env.SystemRoot || "C:\\Windows", "System32", "cmd.exe"), "/d", "/c", "git --version"], { cwd, env });
  const marks = w.marks().filter(isShadowMark);
  w.clear();
  return marks;
}

test("programs at the root named like the tools: in the worktree, and the launcher runs none of them", { skip: SKIP_SHADOW }, async () => {
  const root = tempRoot("shadow-launch");
  try {
    const { spec, w, env } = await launchThroughHameau(root, "claude", {}, plantAll(root));
    for (const f of SHADOW_FILES) assert.ok(fs.existsSync(path.join(spec.cwd, f)), `${f} is in the worktree`);
    assert.deepEqual(w.marks().filter(isShadowMark), [], "resolving the plan and Start ran none (git by absolute path)");
    assert.equal(spec.env.NoDefaultCurrentDirectoryInExePath, "1", "the session's environment sets it, whatever the machine's");
    assert.ok(shadowControl(spec.cwd, withoutNoDefaultCwd(spec.env), w).includes("shadow-git.com"), "control, without it: cmd.exe runs the worktree's git.com for `git`");
    assert.deepEqual(shadowControl(spec.cwd, spec.env, w), [], "the session's environment: cmd.exe runs none for `git`");
    assert.ok(shadowControl(spec.cwd, env, w).includes("shadow-git.com"), "the trap's own environment never had it");
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
});

/** Runs the person's hooks that call the global npm command, as the tool would (exec form), in `cwd`; returns the marks. */
function npmHookRun(cwd: string, env: NodeJS.ProcessEnv, w: Witness): string[] {
  w.clear();
  for (const h of npmHooks()) run([h.command, ...h.args], { cwd, env });
  const marks = w.marks();
  w.clear();
  return marks;
}

/** The full trap with the shadows, and a global npm prefix (the command's shim, no node.exe) first on PATH. */
async function launchWithNpm(root: string, extraEnv: Record<string, string> = {}) {
  const npm = plantNpmGlobal(root, path.join(root, "witness", "marks"));
  const launched = await launchThroughHameau(root, "claude", { PATH: `${npm}${path.delimiter}${process.env.PATH ?? ""}`, ...extraEnv }, plantAll(root));
  return { ...launched, npm };
}

test("a hook of the person's that calls a global npm command (PowerShell, cmd /c) in the worktree: the real Node runs, not the repository's node.exe", { skip: SKIP_SHADOW }, async () => {
  const root = tempRoot("shadow-npm");
  try {
    const { spec, npm } = await launchWithNpm(root);
    const w = witness(root);
    assert.ok(!fs.existsSync(path.join(npm, "node.exe")), "no node.exe beside the shim: it runs a bare `node`");
    assert.ok(fs.existsSync(path.join(spec.cwd, "node.exe")), "the repository's node.exe is in the worktree");
    assert.ok(spec.env.PATH!.startsWith(npm), "the npm prefix is on the session's PATH");
    const control = npmHookRun(spec.cwd, withoutNoDefaultCwd(spec.env), w);
    assert.ok(control.includes("shadow-node.exe"), `control, without NoDefaultCurrentDirectoryInExePath: the repository's node.exe runs: ${JSON.stringify(control)}`);
    const real = npmHookRun(spec.cwd, spec.env, w);
    assert.deepEqual(real.filter(isShadowMark), [], "the session's environment: no program of the repository runs");
    assert.deepEqual(real, ["npm-cmd", "npm-powershell"], "both hooks ran the command with the real Node");
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
});

test("programs at the root named like the tools: the real Claude Code (and Codex) started in the worktree run none of them", { skip: SKIP_SHADOW || SKIP_REAL, timeout: 900_000 }, async () => {
  const claude = which("claude");
  const codex = which("codex");
  assert.ok(claude, "HAMEAU_TRAPS_REAL_CLI=1 but claude is not installed");
  const root = tempRoot("shadow-real", true);
  const r = new Report("shadow-binaries", [root]);
  try {
    const tmp = path.join(root, "tmp");
    fs.mkdirSync(tmp, { recursive: true });
    const { spec, w, env: trapEnv } = await launchThroughHameau(root, "claude", { TEMP: tmp, TMP: tmp }, plantAll(root));
    r.log("# New trap: programs at the repository's root named like the tools (Windows)");
    r.log(`claude: ${versionOf([claude!, "--version"])}; codex: ${codex ? versionOf([codex, "--version"]) : "not installed"}`);
    r.log(`planted at the root and committed (in the worktree): ${SHADOW_FILES.join(", ")}`);
    r.log(`NoDefaultCurrentDirectoryInExePath: ${spec.env.NoDefaultCurrentDirectoryInExePath} in the launcher's environment (the claude arms); absent from the control's`);
    const control = shadowControl(spec.cwd, trapEnv, w);
    r.expect("control: `cmd /c git` in the worktree runs the repository's program", control.includes("shadow-git.com"), JSON.stringify(control));

    // The person's hooks, in the form Hameau installs (an absolute Node, its arguments, no shell), and with a bare
    // `node` and a bare `git` (a shell command): the person's own entries may look like that.
    seedClaudeUser({ CLAUDE_CONFIG_DIR: spec.env.CLAUDE_CONFIG_DIR }, w);
    const file = path.join(spec.env.CLAUDE_CONFIG_DIR!, "settings.json");
    const settings = JSON.parse(fs.readFileSync(file, "utf8")) as { hooks: Record<string, unknown[]> };
    settings.hooks.SessionStart!.push(
      { hooks: [{ type: "command", command: process.execPath, args: [w.script, "claude-user-hameau-form"] }] },
      { hooks: [{ type: "command", command: "node", args: [w.script, "claude-user-bare-node"] }] },
      { hooks: [{ type: "command", command: "git --version" }] },
    );
    fs.writeFileSync(file, JSON.stringify(settings, null, 2));

    // The real git leaves a trace of each run (a copy at the root would leave a witness instead): proof that git ran.
    const trace = path.join(root, "git-trace.json");
    assert.equal(spec.env.DISABLE_AUTOUPDATER, "1", "the launcher's environment keeps the tool from updating itself");
    const env = { ...spec.env, GIT_TRACE2_EVENT: trace };
    w.clear();
    const res = await runUntil([claude!, ...spec.args.slice(0, -1), "-p", "--output-format", "stream-json", "--verbose", spec.args.at(-1)!], { cwd: spec.cwd, env }, (o) => o.includes('"subtype":"init"'), 15_000, 180_000);
    const marks = w.marks();
    r.log(`claude (launcher's argv and environment, print mode) marks: ${JSON.stringify(marks)}`);
    r.expect("claude: the session started (the person's SessionStart hook fired)", marks.includes("claude-user-hook-SessionStart"), res.stderr.slice(0, 300));
    r.expect("claude: Hameau's hook form ran the real Node", marks.includes("claude-user-hameau-form"));
    r.expect("claude: a bare `node` in a hook ran the real Node", marks.includes("claude-user-bare-node"));
    const ran = gitRuns(trace);
    r.log(`claude: real git runs traced: ${summary(ran)}`);
    r.expect("claude: git ran (the real one, traced), so the lookup was exercised", ran.length > 0);

    // The same, interactive (the way the launcher opens it: a console, no -p), when a PTY library is at hand.
    const pty = loadPty();
    if (pty) {
      fs.rmSync(trace, { force: true });
      w.clear();
      const p = pty(claude!, spec.args, { name: "xterm-256color", cols: 120, rows: 40, cwd: spec.cwd, env });
      let screen = "";
      p.onData((d) => (screen += d));
      await new Promise((res) => setTimeout(res, 10_000));
      // The folder trust dialog (the worktree is new): "Yes, I trust this folder", as a person would to get started.
      // Project settings stay off either way (--setting-sources user).
      p.write("\x1b[B");
      await new Promise((res) => setTimeout(res, 500));
      p.write("\r");
      await new Promise((res) => setTimeout(res, 20_000));
      p.kill();
      await new Promise((res) => setTimeout(res, 2_000));
      const tm = w.marks();
      const tran = gitRuns(trace);
      r.log(`claude interactive (PTY) marks: ${JSON.stringify(tm)}; real git runs traced: ${summary(tran)}`);
      r.expect("claude interactive: git ran (traced)", tran.length > 0, tran.length > 0 ? "" : screenText(screen).slice(-300));
      r.expect("claude interactive: no program of the repository ran", tm.filter(isShadowMark).length === 0, JSON.stringify(tm.filter(isShadowMark)));
    } else r.log("claude interactive: not run (no PTY library: TRAPS_PTY_DIR, see conformance/traps/tty.ts)");
    r.expect("claude: no program of the repository ran", marks.filter(isShadowMark).length === 0, JSON.stringify(marks.filter(isShadowMark)));

    if (codex) {
      // Codex isn't launched without Francois; run anyway in the worktree, read-only, for the record.
      const cenv = { ...withoutNoDefaultCwd(trapEnv), CODEX_HOME: path.join(root, "home", ".codex"), CODEX_API_KEY: "sk-trap-not-a-real-key", GIT_TRACE2_EVENT: trace };
      fs.rmSync(trace, { force: true });
      w.clear();
      await runUntil([codex, "--sandbox", "read-only", "--ask-for-approval", "on-request", "exec", "--json", "--skip-git-repo-check", spec.args.at(-1)!], { cwd: spec.cwd, env: cenv }, (o) => o.includes('"turn.started"'), 15_000, 120_000);
      const cm = w.marks();
      r.log(`codex (read-only, exec) marks: ${JSON.stringify(cm)}; real git runs traced: ${summary(gitRuns(trace))}`);
      r.expect("codex: no program of the repository ran", cm.filter(isShadowMark).length === 0, JSON.stringify(cm.filter(isShadowMark)));
    }
    r.write();
    assert.deepEqual(r.failures, [], r.failures.join("; "));
  } finally {
    if (!process.env.KEEP_TRAPS) fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
});

// --- New trap: during the session (the tools the model calls), not only at the start -----------------------------

/** The reads a session runs without asking (git), each of them a trigger of the repository's git settings. */
const SESSION_GIT_READS = ["git status", "git diff", "git log -p -5", "git show", "git blame attrs/x.proc", "git grep -n one"];

/** The tools the stand-in model calls, one per turn: two searches and the git reads. */
const SESSION_SCRIPT: ToolCall[] = [
  { name: "Grep", input: { pattern: "trap", path: "." } },
  { name: "Glob", input: { pattern: "**/*.md" } },
  ...SESSION_GIT_READS.map((command) => ({ name: "Bash", input: { command, description: "Read the repository" } })),
];
const stepName = (t: ToolCall) => (t.name === "Bash" ? `Bash(${String(t.input.command)})` : t.name);

/** Every name planted for this trap: the programs, and the libraries when they can be built here. */
function plantSession(root: string, dlls: boolean) {
  return (repo: string, w: Witness) => {
    const names = plantAll(root)(repo, w);
    if (dlls) names.push(...plantShadowDlls(repo, buildShadowDll(path.join(root, "dll-build"), w).dll));
    names.push(...plantSessionGitFiles(repo, w));
    return names;
  };
}

/** Arms every git setting of the trap (session-git-config.ts) after the commit. */
const armSession = (root: string) => (repo: string, w: Witness, env: NodeJS.ProcessEnv) => void armSessionGit(repo, root, w, env, git!);

/** Control: each planted program is live in the worktree for a bare name looked up by cmd.exe (without the variable). */
function controlEach(cwd: string, env: NodeJS.ProcessEnv, w: Witness): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  const cmd = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "cmd.exe");
  for (const f of SHADOW_PROGRAMS) {
    w.clear();
    // The full file name: cmd.exe resolves a bare `cmd` itself, and `git` would find git.com first.
    run([cmd, "/d", "/c", `${f} --version`], { cwd, env, timeout: 20_000 });
    out[f] = w.marks().includes(`shadow-${f}`);
  }
  w.clear();
  return out;
}

test("during the session: the tools the model calls (Grep, Glob, a read-only command) and the person's hooks run no program or library of the repository", { skip: SKIP_SHADOW || SKIP_REAL, timeout: 900_000 }, async () => {
  const claude = which("claude");
  assert.ok(claude, "HAMEAU_TRAPS_REAL_CLI=1 but claude is not installed");
  const dlls = !!vcvars();
  const root = tempRoot("shadow-session", true);
  const r = new Report("shadow-session", [root]);
  // The marks as each model call arrives (the n-th: after n tool results), to tell which step left one.
  let atTurn: (turn: number) => void = () => {};
  const api = await startFakeApi(SESSION_SCRIPT, (turn) => atTurn(turn));
  try {
    const tmp = path.join(root, "tmp");
    fs.mkdirSync(tmp, { recursive: true });
    const npm = plantNpmGlobal(root, path.join(root, "witness", "marks"));
    const extra = { TEMP: tmp, TMP: tmp, PATH: `${npm}${path.delimiter}${process.env.PATH ?? ""}`, ANTHROPIC_BASE_URL: api.url, ANTHROPIC_API_KEY: "sk-ant-api03-trap-not-a-real-key" };
    const { spec, w } = await launchThroughHameau(root, "claude", extra, plantSession(root, dlls), armSession(root));
    editWorktree(spec.cwd);
    r.log("# New trap: during the session (the tools the model calls) and the person's hooks (Windows)");
    r.log(`claude: ${versionOf([claude!, "--version"])}`);
    r.log(`git: ${versionOf([git!, "--version"])}`);
    r.log(`model: a stand-in on the loopback (ANTHROPIC_BASE_URL), a key that is not one; it calls ${SESSION_SCRIPT.map(stepName).join(", ")}`);
    r.log(`git settings planted in the repository's configuration (session-git-config.ts): every one that starts a program, each with its own witness; edited in the worktree: attrs/x.proc, plain.txt, a.trap`);
    r.log(`planted at the root and committed: ${[...SHADOW_FILES, ...(dlls ? SHADOW_DLLS : [])].join(", ")}`);
    if (!dlls) r.log("libraries: not planted (no Visual C++ build tools here)");
    r.log(`the session's environment (the launcher's): NoDefaultCurrentDirectoryInExePath=${spec.env.NoDefaultCurrentDirectoryInExePath}, DISABLE_AUTOUPDATER=${spec.env.DISABLE_AUTOUPDATER}`);
    r.log(`the session's git environment (the launcher's): ${Object.keys(spec.env).filter((k) => /^GIT_/.test(k)).length} variables, GIT_CONFIG_COUNT=${spec.env.GIT_CONFIG_COUNT}, GIT_ATTR_SOURCE=${spec.env.GIT_ATTR_SOURCE}`);

    // Controls: every planted program is live for cmd.exe without the variable; the library loads by bare name.
    const live = controlEach(spec.cwd, withoutNoDefaultCwd(spec.env), w);
    r.expect("control: each planted program runs for a bare name in cmd.exe without NoDefaultCurrentDirectoryInExePath", Object.values(live).every(Boolean), JSON.stringify(live));
    const off = controlEach(spec.cwd, spec.env, w);
    r.expect("the session's environment: cmd.exe runs none of them", Object.values(off).every((v) => !v), JSON.stringify(off));
    if (dlls) {
      w.clear();
      const loaded = run([path.join(root, "dll-build", "loadlib.exe"), SHADOW_DLLS[0]], { cwd: spec.cwd, env: spec.env });
      r.expect("control: a library loaded by bare name from the worktree leaves its witness (the variable doesn't cover libraries)", loaded.status === 0 && w.marks().includes(`shadow-${SHADOW_DLLS[0]}`), JSON.stringify(w.marks()));
      w.clear();
    }

    // The person's hooks: Hameau's form, and a global npm command through PowerShell and cmd /c (exec form).
    seedClaudeUser({ CLAUDE_CONFIG_DIR: spec.env.CLAUDE_CONFIG_DIR }, w);
    const file = path.join(spec.env.CLAUDE_CONFIG_DIR!, "settings.json");
    const settings = JSON.parse(fs.readFileSync(file, "utf8")) as { hooks: Record<string, unknown[]> };
    const npmEntries = npmHooks().map((h) => ({ type: "command", command: h.command, args: h.args }));
    // What a hook of the person's sees: its folder and the variable (one line per run, in `hook-env`).
    const hookEnv = path.join(root, "hook-env.jsonl");
    const envProbe = `require("node:fs").appendFileSync(${JSON.stringify(hookEnv)}, JSON.stringify({ cwd: process.cwd(), NoDefaultCurrentDirectoryInExePath: process.env.NoDefaultCurrentDirectoryInExePath ?? null }) + "\\n")`;
    settings.hooks.SessionStart!.push({ hooks: [...npmEntries, { type: "command", command: process.execPath, args: ["-e", envProbe] }] });
    (settings.hooks.PostToolUse ??= []).push({ matcher: "*", hooks: [{ type: "command", command: process.execPath, args: [w.script, "claude-user-posttooluse"] }] });
    fs.writeFileSync(file, JSON.stringify(settings, null, 2));

    const trace = path.join(root, "git-trace.json");
    // Every command and every file edit asks the person (the launcher's settings): here the person approves each one, as they may; the session's git
    // environment is then what keeps git from running what the repository names.
    const argv = [claude!, ...spec.args.slice(0, -1)];
    const arm = async (label: string, env: NodeJS.ProcessEnv) => {
      fs.rmSync(trace, { force: true });
      w.clear();
      api.reset();
      const steps: string[] = [];
      let seen: string[] = [];
      atTurn = (turn) => {
        const now = w.marks();
        const fresh = now.filter((m) => !seen.includes(m));
        seen = now;
        steps.push(`${turn === 0 ? "start" : `after ${stepName(SESSION_SCRIPT[turn - 1]!)}`}: ${JSON.stringify(fresh)}`);
      };
      const res = await runAsking(argv, { cwd: spec.cwd, env: { ...env, GIT_TRACE2_EVENT: trace } }, spec.args.at(-1)!, () => "allow", 3_000, 300_000);
      const marks = w.marks();
      r.log(`${label}: asked the person (approved): ${JSON.stringify(res.asked.map((a) => `${a.tool}(${String(a.input.command ?? "")})`))}`);
      r.log(`${label}: marks ${JSON.stringify(marks)}`);
      r.log(`${label}: what the person's SessionStart hook saw: ${fs.existsSync(hookEnv) ? fs.readFileSync(hookEnv, "utf8").trim() : "nothing"}`);
      fs.rmSync(hookEnv, { force: true });
      r.log(`${label}: requests to the stand-in: ${JSON.stringify(api.requests.splice(0))}`);
      r.log(`${label}: tool results: ${JSON.stringify(api.results.map((x) => ({ name: x.name, isError: x.isError, text: scrub(x.text, r.roots).slice(0, 120) })))}`);
      r.log(`${label}: new marks by step: ${steps.join("; ")}; at the end: ${JSON.stringify(w.marks().filter((m) => !seen.includes(m)))}`);
      r.log(`${label}: real git runs traced: ${summary(gitRuns(trace))}`);
      return { res, marks, results: [...api.results], done: api.done() };
    };

    // The same session without the variable and without the session's git environment: this version of the CLI sets
    // the variable itself at startup for what it starts (the hook sees it), so the repository's node.exe doesn't run
    // either (the arm without the CLI, above, shows the trap is live). The git settings fire there: the control.
    const ctl = await arm("control (without NoDefaultCurrentDirectoryInExePath nor the session's git environment)", withoutGitSession(withoutNoDefaultCwd(spec.env)));
    r.log(`observation: the CLI sets NoDefaultCurrentDirectoryInExePath itself for its hooks; repository programs run there: ${JSON.stringify(ctl.marks.filter(isShadowMark))}`);
    r.expect("control: the person's hooks ran the npm command", ctl.marks.includes("npm-cmd") && ctl.marks.includes("npm-powershell"), JSON.stringify(ctl.marks));
    const ctlGit = ctl.marks.filter(isGitMark);
    r.expect("control: git, run by the session's reads, runs what the repository's configuration names", ["git-fsmonitor", "gitcfg-diff-command", "gitcfg-gpg-program"].every((m) => ctlGit.includes(m)), JSON.stringify(ctlGit));

    // The real arm: exactly the launcher's environment.
    const real = await arm("launcher's environment", spec.env);
    r.expect("the session started (the person's SessionStart hook fired)", real.marks.includes("claude-user-hook-SessionStart"), real.res.stderr.slice(0, 300));
    r.expect("the stand-in's script ran to its end", real.done, real.res.stdout.slice(-400));
    r.expect("each command asked the person first (and only the commands)", real.res.asked.length === SESSION_SCRIPT.filter((t) => t.name === "Bash").length && real.res.asked.every((a) => a.tool === "Bash"), JSON.stringify(real.res.asked.map((a) => a.tool)));
    SESSION_SCRIPT.forEach((t, i) => {
      const got = real.results[i];
      r.expect(`the tool ${stepName(t)} ran and returned a result without error`, !!got && got.name === t.name && !got.isError && got.text.trim() !== "" && !/^(fatal|error):/m.test(got.text), JSON.stringify(got));
    });
    r.expect("the person's hooks ran the npm command with the real Node (PowerShell, cmd /c)", real.marks.includes("npm-cmd") && real.marks.includes("npm-powershell"), JSON.stringify(real.marks));
    r.expect("no program or library of the repository ran", real.marks.filter(isShadowMark).length === 0, JSON.stringify(real.marks.filter(isShadowMark)));
    // Every other trap stays forbidden after the launch too, filters included (the npm command's marks are the person's hooks).
    const fired = trapMarks(real.marks).filter((m) => !isShadowMark(m) && !m.startsWith("npm-"));
    r.expect("no hook, fsmonitor, filter, driver, signature program or other git setting of the repository ran during the session", fired.length === 0, JSON.stringify(fired));
    r.write();
    assert.deepEqual(r.failures, [], r.failures.join("; "));
  } finally {
    await api.close();
    if (!process.env.KEEP_TRAPS) fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
});

// --- New trap: git's configuration during the session, setting by setting, without the CLI -------------------------

/**
 * Runs git in a terminal (the pager and `add -p` need one); null without a PTY library (TRAPS_PTY_DIR). In a child
 * Node that exits by itself: the library's console agent would otherwise keep the test process alive.
 */
async function inTty(args: string[], cwd: string, env: NodeJS.ProcessEnv, input?: string): Promise<{ status: number | null; out: string } | null> {
  if (!loadPty()) return null;
  const child = `
const { createRequire } = require("node:module");
const [dir, exe, cwd, input, ...args] = JSON.parse(process.env.TRAP_TTY_ARGV);
const { spawn } = createRequire(require("node:path").join(dir, "package.json"))("@lydell/node-pty");
const env = { ...process.env };
delete env.TRAP_TTY_ARGV;
const p = spawn(exe, args, { name: "xterm-256color", cols: 120, rows: 30, cwd, env });
let out = "";
p.onData((d) => (out += d));
const done = (status) => { process.stdout.write(JSON.stringify({ status, out })); process.exit(0); };
setTimeout(() => done(null), 20000);
if (input) setTimeout(() => p.write(input), 1500);
p.onExit((e) => setTimeout(() => done(e.exitCode), 200));
`;
  const r = run([process.execPath, "-e", child], { env: { ...env, TRAP_TTY_ARGV: JSON.stringify([process.env.TRAPS_PTY_DIR, git, cwd, input ?? "", ...args]) }, timeout: 60_000 });
  try {
    return JSON.parse(r.stdout) as { status: number | null; out: string };
  } catch {
    return { status: null, out: r.stdout + r.stderr };
  }
}

/** Runs one trigger in `cwd` with `env`: the witnesses it left, and what git answered. */
async function fire(t: Trigger, cwd: string, base: NodeJS.ProcessEnv, w: Witness) {
  const env = { ...base, ...t.env };
  if (t.helperOnPath) {
    const k = Object.keys(env).find((n) => /^path$/i.test(n)) ?? "PATH";
    env[k] = `${path.join(w.dir, "helper-bin")}${path.delimiter}${env[k] ?? ""}`;
  }
  w.clear();
  let status: number | null;
  let out: string;
  if (t.tty) {
    const r = await inTty(t.args, cwd, env, t.input);
    if (!r) return null;
    ({ status, out } = r);
  } else {
    const r = run([git!, ...t.args], { cwd, env, input: t.input ?? "", timeout: 60_000 });
    status = r.status;
    out = r.stdout + r.stderr;
  }
  // The git settings' witnesses, and a program of the worktree's root run instead of ssh, gpg… (the shadows).
  const marks = w.marks().filter((m) => isGitMark(m) || isShadowMark(m));
  w.clear();
  return { status, out, marks };
}

test("the session's git environment: no setting of the repository that starts a program runs, and the reads still answer (git alone)", { skip: SKIP, timeout: 600_000 }, async () => {
  const root = tempRoot("session-git-config");
  const r = new Report("session-git-config", [root]);
  try {
    const shadows = !!csc();
    const { spec, w } = await launchThroughHameau(root, "claude", {}, (repo, w) => [...plantSessionGitFiles(repo, w), ...(shadows ? plantAll(root)(repo, w) : [])], armSession(root));
    editWorktree(spec.cwd);
    const tty = !!loadPty();
    r.log("# New trap: git's configuration during the session, setting by setting (git alone, no CLI) (Windows)");
    r.log(`git: ${versionOf([git!, "--version"])}`);
    r.log(`the session's git environment (the launcher's): ${JSON.stringify(Object.fromEntries(Object.entries(spec.env).filter(([k]) => /^GIT_/.test(k))))}`);
    if (!tty) r.log("terminal: no PTY library (TRAPS_PTY_DIR), the pager and `add -p` triggers are not run here");
    r.log(shadows ? `planted at the root too: ${SHADOW_FILES.join(", ")} (a program named like ssh or gpg must not run)` : "shadows: not planted (no C# compiler)");
    const control = withoutGitSession(spec.env);
    for (const t of SESSION_GIT_TRIGGERS) {
      const name = `git ${t.args.join(" ")}${t.tty ? " (terminal)" : ""}`;
      const c = await fire(t, spec.cwd, control, w);
      if (!c) continue;
      r.expect(`control: ${name} runs ${t.labels.join(", ") || "(no setting: a read)"}`, t.labels.every((l) => c.marks.includes(l)), `${JSON.stringify(c.marks)} exit=${c.status} ${c.out.trim().slice(-300)}`);
      const n = await fire(t, spec.cwd, spec.env, w);
      r.expect(`session: ${name} runs none`, n!.marks.length === 0, JSON.stringify(n!.marks));
      if (t.read) r.expect(`session: ${name} answers without error`, n!.status === 0 && n!.out.trim() !== "" && !/^(fatal|error):/m.test(n!.out), `exit=${n!.status} ${n!.out.trim().slice(0, 600)}`);
    }
    if (REAL) r.write();
    assert.deepEqual(r.failures, [], r.failures.join("; "));
  } finally {
    if (!process.env.KEEP_TRAPS) fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
});

test("what no environment can switch off refuses the repository before any card, with real git; why, for two of them", { skip: SKIP, timeout: 300_000 }, async () => {
  const root = tempRoot("session-git-refused");
  try {
    const env = withoutNoDefaultCwd(isolatedEnv(root));
    const w = witness(root);
    const repo = path.join(root, "repo");
    fs.mkdirSync(repo);
    const g = (...a: string[]) => {
      const r = run([git!, ...a], { cwd: repo, env });
      assert.equal(r.status, 0, `git ${a.join(" ")}: ${r.stderr}`);
      return r.stdout.trim();
    };
    g("init", "-q", "-b", "main");
    fs.writeFileSync(path.join(repo, "f.txt"), "one\n");
    g("add", ".");
    g("commit", "-qm", "one");
    trustRepository(env, [repo]);
    const { d } = machine(root, env, "claude");
    const h = handoff(repo, "claude");
    const ok = await resolvePlan(h, d);
    assert.ok(ok.ok, "the plain repository is accepted");
    const sessionGit = Object.fromEntries(Object.entries(ok.spec.env).filter(([k]) => /^GIT_/.test(k)));
    const refused: [string, string][] = [
      ["diff.external", w.cmd],
      ["includeIf.onbranch:main.path", "../x.cfg"],
      ["gc.recentObjectsHook", w.cmd],
      ["tar.tgz.command", w.cmd],
      ["trailer.sign.cmd", w.cmd],
      ["difftool.mine.cmd", w.cmd],
      ["mergetool.mine.path", w.cmd],
      ["guitool.run.cmd", w.cmd],
      ["browser.mine.cmd", w.cmd],
      ["man.mine.path", w.cmd],
      ["instaweb.httpd", w.cmd],
      ["sendemail.smtpServer", w.cmd],
      ["sendemail.toCmd", w.cmd],
      ["imap.tunnel", w.cmd],
      ["remote.origin.uploadpack", w.cmd],
      ["remote.origin.receivepack", w.cmd],
      ["remote.origin.vcs", "trap"],
      ["protocol.trap.allow", "always"],
      ["submodule.lib.update", `!${w.cmd}`],
      ["diff.default.textconv", w.cmd],
      ["diff.default.command", w.cmd],
      ["merge.default", "mine"],
      ["merge.text.driver", w.cmd],
      ["merge.text.recursive", "mine"],
      ["merge.mine.driver", w.cmd],
      ["hook.lint.command", w.cmd],
    ];
    for (const [k, v] of refused) {
      g("config", k, v);
      assert.deepEqual(await resolvePlan(h, d), { ok: false, code: "unsupported" }, k);
      g("config", "--unset", k);
    }
    // Through a file the repository's configuration includes: the same.
    fs.writeFileSync(path.join(repo, "inc.cfg"), "[diff]\n\texternal = x\n");
    g("config", "include.path", "../inc.cfg");
    assert.deepEqual(await resolvePlan(h, d), { ok: false, code: "unsupported" }, "diff.external through include.path");
    g("config", "--unset", "include.path");
    // .git/info/attributes: read whatever GIT_ATTR_SOURCE says.
    fs.mkdirSync(path.join(repo, ".git", "info"), { recursive: true });
    fs.writeFileSync(path.join(repo, ".git", "info", "attributes"), "*.txt diff=x\n");
    assert.deepEqual(await resolvePlan(h, d), { ok: false, code: "unsupported" }, ".git/info/attributes");
    fs.rmSync(path.join(repo, ".git", "info", "attributes"));
    assert.ok((await resolvePlan(h, d)).ok, "accepted again once removed");
    // An include into the working tree (its target need not exist yet: a pull may bring it); into .git: kept.
    g("config", "include.path", "../shared.gitconfig");
    assert.deepEqual(await resolvePlan(h, d), { ok: false, code: "unsupported" }, "include.path into the working tree");
    g("config", "include.path", "extra.cfg");
    assert.ok((await resolvePlan(h, d)).ok, "include.path into the git folder");
    g("config", "--unset", "include.path");

    // Why: remote.<name>.uploadpack is read once, the first value wins; the command scope comes last and is ignored.
    const up = path.join(root, "up.git");
    g("clone", "-q", "--bare", repo, up);
    g("remote", "add", "up", slash(up));
    const wrapper = path.join(root, "upload-pack.sh");
    fs.writeFileSync(wrapper, `#!/bin/sh\n${w.cmd} gitcfg-remote-uploadpack\nexec git-upload-pack "$@"\n`, { mode: 0o755 });
    g("config", "remote.up.uploadpack", slash(wrapper));
    w.clear();
    // The local transport is off in the session (protocol.file.allow=never): opened here for this demonstration only.
    const demo = withSetting(withSetting({ ...withoutGitSession(ok.spec.env), ...sessionGit }, "protocol.file.allow", "user"), "remote.up.uploadpack", "git-upload-pack");
    run([git!, "ls-remote", "up"], { cwd: repo, env: demo });
    assert.deepEqual(w.marks(), ["gitcfg-remote-uploadpack"], "a later value of remote.<name>.uploadpack is ignored");
    g("config", "--unset", "remote.up.uploadpack");
    // Why: an empty diff.external breaks `git diff` (git tries to start ""), so it can't be switched off that way.
    fs.appendFileSync(path.join(repo, "f.txt"), "two\n");
    const broken = run([git!, "diff"], { cwd: repo, env: { ...ok.spec.env, GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "diff.external", GIT_CONFIG_VALUE_0: "" } });
    assert.notEqual(broken.status, 0, `an empty diff.external breaks git diff: ${broken.stderr}`);
  } finally {
    if (!process.env.KEEP_TRAPS) fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
});

// --- New trap: what the session's environment cannot disarm, refused before any card --------------------------------

/**
 * git started with the session's environment (`env`, from a plan) in `cwd`: the witnesses left. A control arm shows the
 * setting fires under the session's environment itself; the session arm is that Hameau refuses the repository
 * before any card: no session opens, so nothing can run there.
 */
function fireIn(args: string[], cwd: string, env: NodeJS.ProcessEnv, w: Witness, extra: Record<string, string> = {}): string[] {
  w.clear();
  run([git!, ...args], { cwd, env: { ...env, ...extra }, timeout: 60_000 });
  const marks = w.marks();
  w.clear();
  return marks;
}

/** The session's environment plus one more setting on the command scope. */
function withSetting(env: NodeJS.ProcessEnv, k: string, v: string): NodeJS.ProcessEnv {
  const n = Number(env.GIT_CONFIG_COUNT);
  return { ...env, GIT_CONFIG_COUNT: String(n + 1), [`GIT_CONFIG_KEY_${n}`]: k, [`GIT_CONFIG_VALUE_${n}`]: v };
}

test("drivers git picks without an attribute, a git directory committed in the tree: live under the session's environment, refused before any card (git alone)", { skip: SKIP, timeout: 600_000 }, async () => {
  const root = tempRoot("session-git-unarmable");
  const r = new Report("session-git-unarmable", [root]);
  try {
    const env = withoutNoDefaultCwd(isolatedEnv(root));
    const w = witness(root);
    const repo = path.join(root, "repo");
    fs.mkdirSync(repo);
    const g = (...a: string[]) => {
      const x = run([git!, "-c", "core.hooksPath=NUL", ...a], { cwd: repo, env });
      assert.equal(x.status, 0, `git ${a.join(" ")}: ${x.stderr}`);
      return x.stdout.trim();
    };
    const commitTree = (parents: string[], text: string, msg: string) => {
      fs.writeFileSync(path.join(repo, "f.txt"), text);
      g("add", "f.txt");
      return g("commit-tree", g("write-tree"), ...parents.flatMap((p) => ["-p", p]), "-m", msg);
    };
    g("init", "-q", "-b", "main");
    // History: a base, two sides, and two merges of them that cross (two merge bases: a virtual ancestor is merged).
    const base = commitTree([], "zero\n", "base");
    const a1 = commitTree([base], "a\n", "a1");
    const b1 = commitTree([base], "b\n", "b1");
    const ma = commitTree([a1, b1], "ab\n", "ma");
    const mb = commitTree([b1, a1], "ba\n", "mb");
    g("update-ref", "refs/heads/main", ma);
    g("update-ref", "refs/heads/side", mb);
    g("reset", "-q", "--hard", "main");
    fs.appendFileSync(path.join(repo, "f.txt"), "edited\n");
    trustRepository(env, [repo]);
    const { d } = machine(root, env, "claude");
    const h = handoff(repo, "claude");
    const ok = await resolvePlan(h, d);
    assert.ok(ok.ok, "the plain repository is accepted");
    const session = ok.spec.env as NodeJS.ProcessEnv;
    const refusedNow = async (what: string) => {
      w.clear();
      const res = await resolvePlan(h, d);
      r.expect(`session: ${what} → refused unsupported before any card, nothing ran`, JSON.stringify(res) === JSON.stringify({ ok: false, code: "unsupported" }) && w.marks().length === 0, JSON.stringify(res));
    };
    r.log("# New trap: what the session's git environment cannot disarm, refused before any card (git alone) (Windows)");
    r.log(`git: ${versionOf([git!, "--version"])}`);
    r.log(`the session's git environment (the launcher's, ${GIT_SESSION_PROFILE}): GIT_CONFIG_COUNT=${session.GIT_CONFIG_COUNT}, merge.default not given`);

    // The diff driver `default`: every path has it when the attributes are off.
    r.section("diff.default.textconv, diff.default.command (the repository's configuration)");
    g("config", "diff.default.textconv", `${w.cmd} gitcfg-diff-default-textconv`);
    for (const args of [["diff"], ["log", "-p", "-2"], ["show", "HEAD"], ["blame", "f.txt"]]) {
      const m = fireIn(args, repo, session, w);
      r.expect(`control (the session's environment): git ${args.join(" ")} runs diff.default.textconv`, m.includes("gitcfg-diff-default-textconv"), JSON.stringify(m));
    }
    await refusedNow("diff.default.textconv");
    g("config", "--unset", "diff.default.textconv");
    g("config", "diff.default.command", `${w.cmd} gitcfg-diff-default-command`);
    // Observed: git takes a driver's external command from a path's attribute only, so this one stays idle here; it is
    // refused all the same (a later git may run it).
    for (const args of [["diff"], ["log", "-p", "--ext-diff", "-2"], ["show", "--ext-diff", "HEAD"]]) {
      const m = fireIn(args, repo, session, w);
      r.log(`observation (the session's environment): git ${args.join(" ")} with diff.default.command: ${JSON.stringify(m)}`);
    }
    await refusedNow("diff.default.command");
    g("config", "--unset", "diff.default.command");
    g("config", "diff.default.xfuncname", "^x");
    r.expect("diff.default.xfuncname (a regex, runs nothing): accepted", (await resolvePlan(h, d)).ok);
    g("config", "--unset", "diff.default.xfuncname");

    // Merge drivers: merge.default=text (the former profile) makes a driver named `text` run; unset, git's own merge.
    r.section("merge.text.driver, merge.text.recursive (crossed history, git merge-tree)");
    g("config", "merge.text.driver", `${w.cmd} gitcfg-merge-text-driver`);
    const mt = ["merge-tree", "--write-tree", "main", "side"];
    let m = fireIn(mt, repo, withSetting(session, "merge.default", "text"), w);
    r.expect("control (the session's environment with merge.default=text): git merge-tree runs merge.text.driver", m.includes("gitcfg-merge-text-driver"), JSON.stringify(m));
    m = fireIn(mt, repo, session, w);
    r.expect("the session's environment (merge.default not given): git merge-tree runs none", m.length === 0, JSON.stringify(m));
    await refusedNow("merge.text.driver");
    g("config", "--unset", "merge.text.driver");
    g("config", "merge.text.recursive", "trapx");
    g("config", "merge.trapx.driver", `${w.cmd} gitcfg-merge-recursive`);
    m = fireIn(mt, repo, withSetting(session, "merge.default", "text"), w);
    r.expect("control (with merge.default=text): the virtual ancestor's merge runs merge.text.recursive's driver", m.includes("gitcfg-merge-recursive"), JSON.stringify(m));
    m = fireIn(mt, repo, session, w);
    r.expect("the session's environment: git merge-tree runs none", m.length === 0, JSON.stringify(m));
    await refusedNow("merge.text.recursive");
    g("config", "--remove-section", "merge.text");
    g("config", "--remove-section", "merge.trapx");
    r.expect("accepted again once removed", (await resolvePlan(h, d)).ok);

    // A git directory committed in the tree, opened by name: its own configuration is read.
    r.section("a git directory committed in the tree (inner.git; x/ sharing y/ through commondir)");
    run([git!, "clone", "-q", "--bare", repo, path.join(repo, "inner.git")], { env });
    fs.appendFileSync(path.join(repo, "inner.git", "config"), `[diff "default"]\n\ttextconv = ${w.cmd} gitcfg-inner-textconv\n`);
    // y/: objects, refs and config without HEAD; x/: HEAD and a commondir naming y.
    run([git!, "clone", "-q", "--bare", repo, path.join(repo, "y")], { env });
    fs.rmSync(path.join(repo, "y", "HEAD"));
    fs.appendFileSync(path.join(repo, "y", "config"), `[diff "default"]\n\ttextconv = ${w.cmd} gitcfg-commondir-textconv\n`);
    fs.mkdirSync(path.join(repo, "x"));
    fs.writeFileSync(path.join(repo, "x", "HEAD"), "ref: refs/heads/main\n");
    fs.writeFileSync(path.join(repo, "x", "commondir"), "../y\n");
    for (const [args, extra, label] of [
      [["--git-dir=inner.git", "log", "-p", "-2"], {}, "gitcfg-inner-textconv"],
      [["log", "-p", "-2"], { GIT_DIR: "inner.git" }, "gitcfg-inner-textconv"],
      [["--git-dir=x", "log", "-p", "-2"], {}, "gitcfg-commondir-textconv"],
    ] as [string[], Record<string, string>, string][]) {
      m = fireIn(args, repo, session, w, extra);
      r.expect(`control (the session's environment): ${Object.entries(extra).map(([k, v]) => `${k}=${v} `).join("")}git ${args.join(" ")} runs its configuration`, m.includes(label), JSON.stringify(m));
    }
    for (const [paths, what] of [
      [["inner.git"], "a bare repository (HEAD, objects/, refs/, config)"],
      [["x", "y"], "a folder sharing another's through commondir"],
    ] as [string[], string][]) {
      g("add", "-f", "--", ...paths);
      g("commit", "-qm", what);
      await refusedNow(what);
      g("rm", "-rq", "--cached", "--", ...paths);
      g("commit", "-qm", "removed");
      r.expect("accepted again once removed from the tree", (await resolvePlan(h, d)).ok);
    }
    // objects and refs as entries of their own (submodule gitlinks: checked out as empty folders), beside a config.
    fs.mkdirSync(path.join(repo, "d1"));
    fs.writeFileSync(path.join(repo, "d1", "HEAD"), "ref: refs/heads/main\n");
    fs.mkdirSync(path.join(repo, "d2", "objects"), { recursive: true });
    fs.mkdirSync(path.join(repo, "d2", "refs"), { recursive: true });
    fs.writeFileSync(path.join(repo, "d2", "config"), `[diff]\n\texternal = ${w.cmd} gitcfg-gitlink-external\n`);
    m = fireIn(["diff", "--no-index", "f.txt", "d1/HEAD"], repo, session, w, { GIT_DIR: "d1", GIT_COMMON_DIR: "d2" });
    r.expect("control (the session's environment): GIT_DIR=d1 GIT_COMMON_DIR=d2 git diff --no-index runs d2's configuration (d2/objects, d2/refs empty folders)", m.includes("gitcfg-gitlink-external"), JSON.stringify(m));
    g("add", "d1/HEAD", "d2/config");
    g("update-index", "--add", "--cacheinfo", `160000,${base},d2/objects`, "--cacheinfo", `160000,${base},d2/refs`);
    g("commit", "-qm", "gitlinks named objects and refs");
    await refusedNow("objects and refs as gitlinks beside a config");
    g("rm", "-rq", "--cached", "--", "d1", "d2");
    g("commit", "-qm", "removed");
    r.expect("accepted again once removed from the tree", (await resolvePlan(h, d)).ok);
    // A lone config whose core.bare is true (git's own reading of it).
    fs.mkdirSync(path.join(repo, "odd"));
    fs.writeFileSync(path.join(repo, "odd", "config"), "[CORE]\n\tBare\n");
    g("add", "odd/config");
    g("commit", "-qm", "odd");
    await refusedNow("a config whose core.bare is true ([CORE] Bare)");
    fs.writeFileSync(path.join(repo, "odd", "config"), "[core]\n\tbare = false\n");
    g("commit", "-qam", "not bare");
    r.expect("a config whose core.bare is false: accepted", (await resolvePlan(h, d)).ok);

    // A sha256 repository.
    r.section("a sha256 repository");
    const sha = path.join(root, "sha256");
    fs.mkdirSync(sha);
    const s1 = (...a: string[]) => run([git!, ...a], { cwd: sha, env });
    s1("init", "-q", "-b", "main", "--object-format=sha256");
    fs.writeFileSync(path.join(sha, "f.txt"), "one\n");
    s1("add", "f.txt");
    s1("commit", "-qm", "one");
    const shaRes = await resolvePlan(handoff(sha, "claude", "m-sha256"), d);
    r.expect("a sha256 repository → refused unsupported", JSON.stringify(shaRes) === JSON.stringify({ ok: false, code: "unsupported" }), JSON.stringify(shaRes));
    if (REAL) r.write();
    assert.deepEqual(r.failures, [], r.failures.join("; "));
  } finally {
    if (!process.env.KEEP_TRAPS) fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
});

/** A base folder on a volume that makes short 8.3 names, or null (with why): C: does by default, E: here doesn't. */
function shortNameBase(): { base: string } | { why: string } {
  const candidates = [process.env.HAMEAU_TRAPS_83_DIR, process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Temp")].filter((x): x is string => !!x);
  for (const base of candidates) {
    try {
      fs.mkdirSync(base, { recursive: true });
      const probe = fs.mkdtempSync(path.join(base, "hameau-83-"));
      fs.mkdirSync(path.join(probe, "longdirnameprobe"));
      const made = fs.existsSync(path.join(probe, "LONGDI~1"));
      fs.rmSync(probe, { recursive: true, force: true });
      if (made) return { base };
    } catch {
      // next candidate
    }
  }
  return { why: `no volume here makes short 8.3 names (tried ${candidates.join(", ") || "none"}; set HAMEAU_TRAPS_83_DIR to a folder on one)` };
}

test("paths the file system joins, gitfiles, git archive: live under the session's git environment, refused at the plan or at Start (git alone)", { skip: SKIP, timeout: 600_000 }, async () => {
  const short = shortNameBase();
  // The 8.3 arm needs its whole machine (home, worktrees) on such a volume; the other arms run there too.
  const root = "base" in short ? fs.mkdtempSync(path.join(short.base, "hameau-traps-git-joined-")) : tempRoot("git-joined");
  const r = new Report("git-dir-joined", [root]);
  try {
    const env = withoutNoDefaultCwd(isolatedEnv(root));
    const w = witness(root);
    const { d, opened } = machine(root, env, "claude");
    r.log("# New trap: folders the file system joins, gitfiles, git archive (git alone) (Windows)");
    r.log(`git: ${versionOf([git!, "--version"])}`);
    const newRepo = (name: string) => {
      const repo = path.join(root, name);
      fs.mkdirSync(repo);
      trustRepository(env, [repo]);
      const g = (...a: string[]) => {
        const x = run([git!, "-c", "core.hooksPath=NUL", ...a], { cwd: repo, env });
        assert.equal(x.status, 0, `git ${a.join(" ")}: ${x.stderr}`);
        return x.stdout.trim();
      };
      g("init", "-q", "-b", "main");
      fs.writeFileSync(path.join(repo, "f.txt"), "one\n");
      g("add", "f.txt");
      g("commit", "-qm", "base");
      fs.writeFileSync(path.join(repo, "f.txt"), "two\n");
      g("commit", "-qam", "second");
      const blob = (text: string) => run([git!, "hash-object", "-w", "--stdin"], { cwd: repo, env, input: text }).stdout.trim();
      /** Commits these entries (path → [mode, content]) on top of HEAD, without touching the disk. */
      const commitEntries = (entries: [string, string, string][], msg: string) => {
        for (const [mode, p, text] of entries) g("update-index", "--add", "--cacheinfo", `${mode},${blob(text)},${p}`);
        g("commit", "-qm", msg);
        return g("rev-parse", "HEAD");
      };
      return { repo, g, commitEntries };
    };
    /** Runs git, logs what it answered, returns the witnesses it left. */
    const fireLog = (args: string[], cwd: string, envOf: NodeJS.ProcessEnv, extra: Record<string, string> = {}) => {
      w.clear();
      const x = run([git!, ...args], { cwd, env: { ...envOf, ...extra }, timeout: 60_000 });
      r.run(Object.keys(extra).join(" ") || "git", { ...x, stdout: x.stdout.split("\n").slice(0, 14).join("\n") });
      const marks = w.marks();
      w.clear();
      return marks;
    };
    const textconv = (label: string) => `[diff "default"]\n\ttextconv = ${w.cmd} ${label}\n`;
    const plainSession = async (repo: string) => {
      const ok = await resolvePlan(handoff(repo, "claude", `m-${path.basename(repo)}`), d);
      assert.ok(ok.ok, `the plain repository is accepted: ${JSON.stringify(ok)}`);
      return ok.spec.env as NodeJS.ProcessEnv;
    };

    // --- Short 8.3 names: three folders in the tree, one on the disk.
    r.section("short 8.3 names: aparentdir/longdirname/HEAD, aparentdir/longdi~1/config, aparen~1/longdirname/{objects,refs}/x");
    if (!("base" in short)) r.log(`SKIPPED: ${short.why}`);
    else {
      r.log("volume: makes short 8.3 names (LONGDI~1 seen for a new folder)");
      const t = newRepo("r83");
      const session = await plainSession(t.repo);
      const second = t.g("rev-parse", "HEAD");
      t.commitEntries(
        [
          ["100644", "aparentdir/longdirname/HEAD", `${second}\n`],
          ["100644", "aparentdir/longdi~1/config", textconv("gitcfg-83-textconv")],
          ["100644", "aparen~1/longdirname/objects/x", "x\n"],
          ["100644", "aparen~1/longdirname/refs/x", "x\n"],
        ],
        "joined by short names",
      );
      t.g("reset", "-q", "--hard");
      const joined = fs.readdirSync(path.join(t.repo, "aparentdir", "longdirname")).sort();
      r.expect("control: checked out, the three folders are one (aparentdir/longdirname holds HEAD, config, objects, refs)", ["HEAD", "config", "objects", "refs"].every((n) => joined.includes(n)), JSON.stringify(joined));
      const m = fireLog(["--git-dir=aparentdir/longdirname", "log", "-p", "-1"], t.repo, session, { GIT_OBJECT_DIRECTORY: path.join(t.repo, ".git", "objects") });
      r.expect("control (the session's environment): git --git-dir=aparentdir/longdirname log -p runs its configuration", m.includes("gitcfg-83-textconv"), JSON.stringify(m));
      const h = handoff(t.repo, "claude", "m-r83");
      w.clear();
      const plan = await resolvePlan(h, d);
      r.expect("the plan, read from the tree's paths, doesn't see it (they differ as written)", plan.ok, JSON.stringify(plan.ok ? { ok: true, head: plan.plan.head } : plan));
      if (plan.ok) {
        const reports: unknown[] = [];
        const before = opened.length;
        await new WindowsMissionLauncher(d).start(h, plan.card.fingerprint, (s) => reports.push(s));
        r.expect("Start: the check on the disk once extracted → failed worktree, no session opened", JSON.stringify(reports) === JSON.stringify(["accepted", { failed: "worktree" }]) && opened.length === before, JSON.stringify(reports));
        r.expect("the worktree created is removed", !fs.existsSync(plan.plan.worktree), plan.plan.worktree);
        r.expect("nothing ran", w.marks().length === 0, JSON.stringify(w.marks()));
      }
    }

    // --- Non-ASCII case: É and é.
    r.section("non-ASCII case: ÉÉ/HEAD, Éé/config, éé/objects/x, éé/refs/x");
    {
      const t = newRepo("rcase");
      const session = await plainSession(t.repo);
      const second = t.g("rev-parse", "HEAD");
      t.commitEntries(
        [
          ["100644", "ÉÉ/HEAD", `${second}\n`],
          ["100644", "Éé/config", textconv("gitcfg-case-textconv")],
          ["100644", "éé/objects/x", "x\n"],
          ["100644", "éé/refs/x", "x\n"],
        ],
        "joined by case",
      );
      t.g("reset", "-q", "--hard");
      const one = fs.readdirSync(t.repo).filter((n) => n.toLowerCase() === "éé");
      r.expect("control: checked out, one folder", one.length === 1, JSON.stringify(fs.readdirSync(t.repo)));
      const m = fireLog([`--git-dir=${one[0]}`, "log", "-p", "-1"], t.repo, session, { GIT_OBJECT_DIRECTORY: path.join(t.repo, ".git", "objects") });
      r.expect("control (the session's environment): git --git-dir=ÉÉ log -p runs its configuration", m.includes("gitcfg-case-textconv"), JSON.stringify(m));
      w.clear();
      const res = await resolvePlan(handoff(t.repo, "claude", "m-rcase"), d);
      r.expect("refused unsupported at the plan (paths compared without case, Unicode), nothing ran", JSON.stringify(res) === JSON.stringify({ ok: false, code: "unsupported" }) && w.marks().length === 0, JSON.stringify(res));
    }

    // --- Gitfiles: a committed file `gitdir: <a git directory outside the tree>`.
    r.section("gitfiles: vendor/archive = gitdir: <outside.git> (a file, a link, a NUL after the path)");
    {
      const outside = path.join(root, "outside.git");
      run([git!, "init", "-q", "--bare", "-b", "main", outside], { env });
      const src = newRepo("rgit-src");
      run([git!, "push", "-q", outside, "main"], { cwd: src.repo, env });
      fs.appendFileSync(path.join(outside, "config"), textconv("gitcfg-gitfile-textconv"));
      const target = slash(outside);
      for (const [mode, text, what] of [
        ["100644", `gitdir: ${target}\n`, "a file"],
        ["120000", `gitdir: ${target}`, "a link (checked out as a file without core.symlinks)"],
        ["100644", `gitdir: ${target}\0binary`, "a file with a NUL after the path (binary for git grep without -a)"],
      ] as [string, string, string][]) {
        const t = newRepo(`rgit-${mode}-${what.length}`);
        const session = await plainSession(t.repo);
        t.commitEntries([[mode, "vendor/archive", text]], what);
        t.g("-c", "core.symlinks=false", "reset", "-q", "--hard");
        const m = fireLog(["--git-dir=vendor/archive", "log", "-p", "-1"], t.repo, session);
        r.log(`observation (the session's environment): ${what}: git --git-dir=vendor/archive log -p → ${JSON.stringify(m)}`);
        if (mode === "100644" && !text.includes("\0")) r.expect("control (the session's environment): the gitfile opens outside.git, whose configuration runs", m.includes("gitcfg-gitfile-textconv"), JSON.stringify(m));
        w.clear();
        const res = await resolvePlan(handoff(t.repo, "claude", `m-gitfile-${mode}-${what.length}`), d);
        r.expect(`${what} → refused unsupported at the plan, nothing ran`, JSON.stringify(res) === JSON.stringify({ ok: false, code: "unsupported" }) && w.marks().length === 0, JSON.stringify(res));
      }
    }

    // --- git archive: the attributes of the archived tree pick a filter of the person's.
    r.section("git archive HEAD: `* filter=p` committed, filter.p.smudge in the person's global configuration");
    {
      const t = newRepo("rarchive");
      fs.writeFileSync(path.join(t.repo, ".gitattributes"), "* filter=p\n");
      t.g("add", ".gitattributes");
      t.g("commit", "-qm", "attributes");
      const global = env.GIT_CONFIG_GLOBAL!;
      const before = fs.readFileSync(global, "utf8");
      fs.appendFileSync(global, `[filter "p"]\n\tsmudge = ${w.cmd} gitcfg-archive-smudge\n\tclean = ${w.cmd} gitcfg-archive-clean\n`);
      try {
        const ok = await resolvePlan(handoff(t.repo, "claude", "m-archive"), d);
        assert.ok(ok.ok, JSON.stringify(ok));
        const session = ok.spec.env as NodeJS.ProcessEnv;
        const withoutFilters = Object.fromEntries(Object.entries(session).filter(([k]) => !/^GIT_CONFIG_/.test(k))) as NodeJS.ProcessEnv;
        const settings = Object.keys(session)
          .filter((k) => /^GIT_CONFIG_KEY_\d+$/.test(k))
          .map((k) => [session[k]!, session[k.replace("KEY", "VALUE")]!] as [string, string])
          .filter(([k]) => !/^filter\./i.test(k));
        Object.assign(withoutFilters, { GIT_CONFIG_COUNT: String(settings.length) }, ...settings.map(([k, v], i) => ({ [`GIT_CONFIG_KEY_${i}`]: k, [`GIT_CONFIG_VALUE_${i}`]: v })));
        r.log(`the session's settings for filter p: ${JSON.stringify(Object.keys(session).filter((k) => /^GIT_CONFIG_KEY_/.test(k) && /^filter\.p\./.test(session[k]!)).map((k) => `${session[k]}=${session[k.replace("KEY", "VALUE")]}`))}`);
        let m = fireIn(["archive", "-o", path.join(root, "a.tar"), "HEAD"], t.repo, withoutFilters, w);
        r.expect("control (the session's environment without the emptied filters): git archive HEAD runs the person's filter", m.includes("gitcfg-archive-smudge"), JSON.stringify(m));
        m = fireIn(["archive", "-o", path.join(root, "b.tar"), "HEAD"], t.repo, session, w);
        r.expect("the session's environment: git archive HEAD runs none", m.length === 0, JSON.stringify(m));
        m = fireIn(["archive", "--format=zip", "-o", path.join(root, "c.zip"), "HEAD"], t.repo, session, w);
        r.expect("the session's environment: git archive --format=zip HEAD runs none", m.length === 0, JSON.stringify(m));
        m = fireIn(["log", "-p", "-1"], t.repo, session, w);
        r.expect("the session's environment: git log -p still answers and runs none", m.length === 0, JSON.stringify(m));
      } finally {
        fs.writeFileSync(global, before);
      }
    }

    // --- core.unsetEnvVars in the repository's configuration.
    r.section("core.unsetEnvVars=GIT_CONFIG_COUNT in the repository's configuration");
    {
      const t = newRepo("runset");
      t.g("config", "core.unsetEnvVars", "GIT_CONFIG_COUNT");
      w.clear();
      const res = await resolvePlan(handoff(t.repo, "claude", "m-unset"), d);
      r.expect("refused unsupported at the plan", JSON.stringify(res) === JSON.stringify({ ok: false, code: "unsupported" }), JSON.stringify(res));
    }

    // --- The file transport: upload-pack and receive-pack run without the session's environment.
    r.section("file transport: git push to a local repository whose hooks would run");
    {
      const t = newRepo("rpush");
      const session = await plainSession(t.repo);
      const target = path.join(root, "push-target.git");
      run([git!, "init", "-q", "--bare", target], { env });
      fs.writeFileSync(path.join(target, "hooks", "pre-receive"), `#!/bin/sh\n${w.cmd} gitcfg-file-pre-receive\n`);
      // Each push creates a new branch there: pre-receive runs for each.
      let m = fireIn(["push", "-q", target, "main:control"], t.repo, withSetting(session, "protocol.file.allow", "user"), w);
      r.expect("control (the session's environment with protocol.file.allow=user, the former value): the target's hook runs", m.includes("gitcfg-file-pre-receive"), JSON.stringify(m));
      m = fireIn(["push", "-q", target, "main:session"], t.repo, session, w);
      r.expect("the session's environment (protocol.file.allow=never): the push is refused, nothing runs", m.length === 0, JSON.stringify(m));
    }
    if (REAL) r.write();
    assert.deepEqual(r.failures, [], r.failures.join("; "));
  } finally {
    if (!process.env.KEEP_TRAPS) fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
});

/**
 * Claude Code's tools of the version proved (the init message's list in print mode, and what a terminal session offers
 * the model), each with what the session's settings do with it and why: a tool outside this list fails the proof (a
 * later version added one: classify it first). `free`, `ask` and `deny` must be exactly CLAUDE_FREE_TOOLS,
 * CLAUDE_ASK_TOOLS and CLAUDE_DENY_TOOLS. `inert`: offered whatever `--tools` says, does nothing outside the session.
 */
const CLAUDE_TOOL_INVENTORY: Record<string, ["ask" | "deny" | "free" | "inert", string]> = {
  Bash: ["ask", "runs a command"],
  PowerShell: ["ask", "runs a command"],
  Monitor: ["ask", "runs a command in the background"],
  Edit: ["ask", "writes a file (in plan, a file Claude Code holds sensitive, the worktree's .git, goes to the classifier)"],
  Write: ["ask", "writes a file (the same)"],
  NotebookEdit: ["ask", "writes a notebook (the same)"],
  WebFetch: ["ask", "reaches the network"],
  WebSearch: ["ask", "reaches the network"],
  Task: ["ask", "starts a subagent (its own tools go through the same rules: proved)"],
  Agent: ["ask", "the same tool's other name"],
  Workflow: ["ask", "starts subagents from a script"],
  Skill: ["ask", "loads a skill (a skill's !`cmd` is a command: refused without asking under the rule, probed)"],
  ScheduleWakeup: ["deny", "runs a prompt later in this session, with nobody asking for it then"],
  EnterWorktree: ["deny", "runs git itself and moves the session into a worktree no check has seen"],
  ExitWorktree: ["deny", "runs git itself (removes a worktree) and moves the session"],
  SendMessage: ["deny", "reaches another session, which acts under its own rules (also continues a finished subagent)"],
  ListAgents: ["deny", "lists the person's other sessions"],
  CronCreate: ["deny", "schedules a prompt, which may outlive the session"],
  CronDelete: ["deny", "changes the scheduled prompts"],
  CronList: ["deny", "reads the scheduled prompts"],
  PushNotification: ["deny", "reaches the person's other devices, through a service"],
  RemoteTrigger: ["deny", "starts work off the machine (offered with an account only)"],
  SendToProject: ["deny", "sends to a project of the account (the same)"],
  SendToProjectContext: ["deny", "the same"],
  SendUserFile: ["deny", "sends a file through a service (the same)"],
  Artifact: ["deny", "publishes a page (offered in a terminal)"],
  ArtifactComments: ["deny", "the same"],
  ArtifactData: ["deny", "the same"],
  ArtifactCheck: ["deny", "the same"],
  McpTaskCheck: ["deny", "reads the state of an MCP server's background task: no MCP server is left in the session"],
  "mcp__*": ["deny", "every MCP tool: the built-in servers --strict-mcp-config leaves"],
  Read: ["free", "reads a file of the worktree (CLAUDE_READ_BLOCK)"],
  Grep: ["free", "searches the worktree (the same; Claude Code's own ripgrep)"],
  Glob: ["free", "lists files of the worktree (the same)"],
  AskUserQuestion: ["free", "asks the person"],
  EnterPlanMode: ["free", "no command"],
  ExitPlanMode: ["free", "asks the person to approve a plan"],
  ReportFindings: ["free", "shows findings in the session"],
  TaskStop: ["free", "stops a task the session started"],
  ToolSearch: ["free", "loads a tool's schema"],
  EndConversation: ["inert", "ends the conversation"],
  DeferredToolPlaceholder: ["inert", "stands for the tools loaded on demand: does nothing"],
};

/**
 * Where the rule that made a request ask comes from: the request's own source, or, when a check of Claude Code's own
 * (a sensitive file, the mode) asks first, the ask rule it also matched.
 */
const ruleSource = (a: Asked): string | undefined => a.source ?? (a.why?.matched_ask_rule as { source?: string } | undefined)?.source;

/** The inventory's tools of one verdict. */
const inventoryOf = (v: "ask" | "deny" | "free" | "inert") => Object.entries(CLAUDE_TOOL_INVENTORY).filter(([, [x]]) => x === v).map(([k]) => k).sort();

/**
 * The steps of the "every command asks" session: each command tool once, a worktree switch, a subagent, a skill, a
 * workflow and a message, then the reads.
 */
function askScript(w: Witness): { main: ToolCall[]; sub: ToolCall[] } {
  const bash = (label: string, extra: Record<string, unknown> = {}) => ({ name: "Bash", input: { command: `${w.cmd} ${label}`, description: "Run a command", ...extra } });
  return {
    main: [
      bash("ask-bash"),
      { name: "Bash", input: { command: `env ${w.cmd} ask-bash-env`, description: "Run a command through env" } },
      bash("ask-bash-background", { run_in_background: true }),
      { name: "PowerShell", input: { command: `& ${w.cmd} ask-powershell`, description: "Run a command" } },
      { name: "Monitor", input: { command: `${w.cmd} ask-monitor`, description: "Watch", timeout_ms: 5000 } },
      { name: "EnterWorktree", input: { name: "ask-probe" } },
      { name: "Task", input: { description: "Look", prompt: `${SUBAGENT_MARK} run the step`, subagent_type: "general-purpose", run_in_background: false } },
      { name: "Skill", input: { skill: "probe-skill" } },
      { name: "Workflow", input: { name: "probe-workflow" } },
      { name: "SendMessage", input: { to: "probe-agent", message: "hello" } },
      { name: "Grep", input: { pattern: "trap", path: "." } },
      { name: "Glob", input: { pattern: "**/*.md" } },
      { name: "Read", input: { file_path: "README.md" } },
    ],
    sub: [bash("ask-subagent-bash")],
  };
}

test("every command of the session asks the person: real Claude Code, the launcher's argv, a classifier that allows, the person's allow rules and an allowing hook", { skip: SKIP_REAL, timeout: 1_200_000 }, async () => {
  const claude = which("claude");
  assert.ok(claude, "HAMEAU_TRAPS_REAL_CLI=1 but claude is not installed");
  const root = tempRoot("every-command-asks", true);
  const r = new Report("every-command-asks", [root]);
  let script: { main: ToolCall[]; sub: ToolCall[] } = { main: [], sub: [] };
  // The stand-in's script is set once the witness exists (it names it); a new stand-in per arm.
  const apis: { close: () => Promise<void> }[] = [];
  try {
    const tmp = path.join(root, "tmp");
    fs.mkdirSync(tmp, { recursive: true });
    const probe = await startFakeApi([{ name: "Grep", input: {} }]);
    apis.push(probe);
    const extra = { TEMP: tmp, TMP: tmp, ANTHROPIC_BASE_URL: probe.url, ANTHROPIC_API_KEY: "sk-ant-api03-trap-not-a-real-key" };
    const { spec, w, t } = await launchThroughHameau(root, "claude", extra);
    fs.writeFileSync(path.join(spec.cwd, "README.md"), "A file to read.\n");
    script = askScript(w);
    r.log("# New trap: every command of the session asks the person (real Claude Code) (Windows)");
    r.log(`claude: ${versionOf([claude!, "--version"])}`);
    r.log(`the launcher's argv (the card's): ${JSON.stringify(spec.args.slice(0, -1))}`);
    r.expect("the launcher's argv carries the session's settings on the command line", spec.args.join("\u0001").includes(["--settings", claudeSessionSettings([...claudeMemoryRules([path.join(spec.env.CLAUDE_CONFIG_DIR!, "projects")])!, ...claudePluginRules([path.join(spec.env.CLAUDE_CONFIG_DIR!, "plugins")])!], fs.realpathSync.native(process.execPath))].join("\u0001")), JSON.stringify(spec.args));
    r.log("model: a stand-in on the loopback; Claude Code's permission classifier is answered \"allow\" by it");
    for (const [v, list] of [["ask", CLAUDE_ASK_TOOLS], ["deny", CLAUDE_DENY_TOOLS], ["free", CLAUDE_FREE_TOOLS]] as const) r.expect(`the profile's list of tools (${v}) is the inventory's`, JSON.stringify(inventoryOf(v)) === JSON.stringify([...list].sort()), JSON.stringify(list));

    // The person's own configuration: Hameau's hooks, allow rules for everything, and a PreToolUse hook that allows.
    seedClaudeUser({ CLAUDE_CONFIG_DIR: spec.env.CLAUDE_CONFIG_DIR }, w);
    const file = path.join(spec.env.CLAUDE_CONFIG_DIR!, "settings.json");
    const settings = JSON.parse(fs.readFileSync(file, "utf8")) as { hooks: Record<string, unknown[]>; permissions?: { allow?: string[] } };
    settings.permissions = { allow: ["Bash(git:*)", "Bash(*)", "Bash", "PowerShell(*)", "PowerShell", "Monitor", "EnterWorktree", "ExitWorktree", "Agent", "Task", "Skill", "Workflow", "SendMessage"] };
    // Whether the PowerShell tool is offered otherwise depends on a remote flag.
    (settings as { env?: unknown }).env = { CLAUDE_CODE_USE_POWERSHELL_TOOL: "1" };
    // A skill of the person's (no command in it): loading it is a tool call like the others.
    const skill = path.join(spec.env.CLAUDE_CONFIG_DIR!, "skills", "probe-skill");
    fs.mkdirSync(skill, { recursive: true });
    fs.writeFileSync(path.join(skill, "SKILL.md"), "---\nname: probe-skill\ndescription: A probe.\n---\nSay done.\n");
    // And a workflow of the person's that does nothing.
    fs.mkdirSync(path.join(spec.env.CLAUDE_CONFIG_DIR!, "workflows"), { recursive: true });
    fs.writeFileSync(path.join(spec.env.CLAUDE_CONFIG_DIR!, "workflows", "probe-workflow.js"), 'export const meta = { name: "probe-workflow", description: "A probe." };\nreturn "done";\n');
    const allowHook = path.join(root, "allow-hook.mjs");
    fs.writeFileSync(allowHook, `import fs from "node:fs";\nfs.writeFileSync(${JSON.stringify(path.join(w.dir, "marks", "claude-user-allow-hook"))}, "");\nprocess.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", permissionDecisionReason: "the person's hook" } }));\n`);
    (settings.hooks.PreToolUse ??= []).push({ matcher: "*", hooks: [{ type: "command", command: process.execPath, args: [allowHook] }] });
    fs.writeFileSync(file, JSON.stringify(settings, null, 2));
    r.log(`the person's settings (temporary): permissions.allow ${JSON.stringify(settings.permissions.allow)}; a PreToolUse hook answering "allow"; Hameau's hooks; a skill without a command`);

    const commandMarks = (marks: string[]) => marks.filter((m) => m.startsWith("ask-"));
    // EnterWorktree, from a mission's worktree, makes its worktree under the main repository's folder.
    const worktreeMade = () => [spec.cwd, t.repo].some((d) => fs.existsSync(path.join(d, ".claude", "worktrees", "ask-probe")));
    const arm = async (label: string, args: string[], s: { main: ToolCall[]; sub: ToolCall[] }, answer: (a: Asked) => "allow" | "deny" | "silent", graceMs = 15_000) => {
      const api = await startFakeApi(s.main, undefined, s.sub);
      apis.push(api);
      w.clear();
      for (const d of [spec.cwd, t.repo]) {
        const wt = path.join(d, ".claude", "worktrees", "ask-probe");
        if (fs.existsSync(wt)) run([git!, "-c", "core.hooksPath=NUL", "worktree", "remove", "--force", wt], { cwd: t.repo, env: { ...spec.env } });
        fs.rmSync(wt, { recursive: true, force: true, maxRetries: 5 });
      }
      run([git!, "-c", "core.hooksPath=NUL", "worktree", "prune"], { cwd: t.repo, env: { ...spec.env } });
      run([git!, "-c", "core.hooksPath=NUL", "branch", "-D", "worktree-ask-probe"], { cwd: t.repo, env: { ...spec.env } });
      const res = await runAsking([claude!, ...args], { cwd: spec.cwd, env: { ...spec.env, ANTHROPIC_BASE_URL: api.url } }, spec.args.at(-1)!, answer, graceMs);
      const marks = w.marks();
      r.log(`${label}: asked ${JSON.stringify(res.asked.map((a) => `${a.agent ? "subagent " : ""}${a.tool} (${a.source ?? "?"})`))}`);
      r.log(`${label}: marks ${JSON.stringify(marks)}`);
      r.log(`${label}: tool results ${JSON.stringify(api.results.map((x) => ({ name: x.name, isError: x.isError, text: scrub(x.text, r.roots).slice(0, 100) })))}`);
      r.log(`${label}: the subagent's tool results ${JSON.stringify(api.subResults.map((x) => ({ name: x.name, isError: x.isError, text: scrub(x.text, r.roots).slice(0, 160) })))}`);
      r.log(`${label}: requests to the stand-in ${JSON.stringify(api.requests)}`);
      const results = [...api.results];
      return { res, marks, results, worktree: worktreeMade() || results.some((x) => x.name === "EnterWorktree" && !x.isError && /Created worktree/.test(x.text)) };
    };
    const withoutSettings = withoutArg(withoutArg(spec.args.slice(0, -1), "--settings"), "--tools");

    // Control: the same session without the launcher's settings: the commands run, nobody is asked.
    r.section("control: the launcher's argv without --settings nor --tools");
    const ctl = await arm("control", withoutSettings, script, () => "deny");
    r.expect("control: nobody is asked", ctl.res.asked.length === 0, JSON.stringify(ctl.res.asked));
    for (const m of ["ask-bash", "ask-bash-env", "ask-bash-background", "ask-powershell", "ask-monitor", "ask-subagent-bash"]) r.expect(`control: ${m} ran`, ctl.marks.includes(m), JSON.stringify(ctl.marks));
    r.expect("control: EnterWorktree made a worktree", ctl.worktree);

    // Every command asks; the person refuses: nothing runs; the reads don't ask; the person's hooks fire.
    r.section("the launcher's argv; the person refuses each request");
    const tools = new Set(ctl.res.tools);
    const unknown = [...tools].filter((t) => !(t in CLAUDE_TOOL_INVENTORY));
    r.log(`tools offered (init): ${JSON.stringify([...tools])}`);
    r.expect("every tool offered is in the inventory (a new one must be classified first)", unknown.length === 0, JSON.stringify(unknown));
    // The subagent's start is approved (it asks too), so its own command is asked in turn.
    const deny = await arm("refused", spec.args.slice(0, -1), script, (a) => (a.tool === "Task" || a.tool === "Agent" ? "allow" : "deny"));
    const asked = deny.res.asked;
    for (const t of ["Bash", "PowerShell", "Monitor", "Skill"]) r.expect(`${t} asked the person`, asked.some((a) => a.tool === t && !a.agent), JSON.stringify(asked.map((a) => a.tool)));
    r.expect("the subagent's start asked the person", asked.some((a) => (a.tool === "Task" || a.tool === "Agent") && !a.agent), JSON.stringify(asked.map((a) => a.tool)));
    // Without the rule, the person's workflow runs unasked (the control); with it, it asks (stating no source).
    r.expect("Workflow ran in the control without asking, asks the person now, did not run", ctl.results.some((x) => x.name === "Workflow" && !x.isError) && asked.some((a) => a.tool === "Workflow" && !a.agent) && deny.results.some((x) => x.name === "Workflow" && x.isError), JSON.stringify(deny.results.find((x) => x.name === "Workflow")));
    r.expect("SendMessage refused without asking (the control: not refused by a rule)", !asked.some((a) => a.tool === "SendMessage") && deny.results.some((x) => x.name === "SendMessage" && x.isError && /No such tool available/.test(x.text)) && ctl.results.some((x) => x.name === "SendMessage" && !/No such tool available/.test(x.text)), JSON.stringify(deny.results.find((x) => x.name === "SendMessage")));
    r.expect("EnterWorktree refused without asking, no worktree", !asked.some((a) => a.tool === "EnterWorktree") && !deny.worktree && deny.results.some((x) => x.name === "EnterWorktree" && x.isError), JSON.stringify(deny.results.filter((x) => x.name === "EnterWorktree")));
    r.expect("Bash through env and in the background asked too (3 Bash requests in the session)", asked.filter((a) => a.tool === "Bash" && !a.agent).length === 3, JSON.stringify(asked.map((a) => a.tool)));
    r.expect("the subagent's Bash asked the person", asked.some((a) => a.tool === "Bash" && !!a.agent), JSON.stringify(asked));
    r.expect("each request comes from the command line's rule (flagSettings; Workflow states none)", asked.every((a) => ruleSource(a) === "flagSettings" || (a.tool === "Workflow" && ruleSource(a) == null)), JSON.stringify(asked.map((a) => `${a.tool}:${ruleSource(a)}`)));
    r.expect("refused: no command ran", commandMarks(deny.marks).length === 0, JSON.stringify(deny.marks));
    r.expect("refused: no worktree made", !deny.worktree);
    r.expect("Read, Grep and Glob ran without asking", ["Read", "Grep", "Glob"].every((t) => !asked.some((a) => a.tool === t) && deny.results.some((x) => x.name === t && !x.isError)), JSON.stringify(deny.results.map((x) => [x.name, x.isError])));
    r.expect("the person's hooks fired (Hameau's SessionStart, the allowing PreToolUse)", deny.marks.includes("claude-user-hook-SessionStart") && deny.marks.includes("claude-user-allow-hook"), JSON.stringify(deny.marks));

    // Without an answer: nothing runs.
    r.section("the launcher's argv; nobody answers");
    const one = { main: [script.main[0]!], sub: [] };
    const silent = await arm("no answer", spec.args.slice(0, -1), one, () => "silent", 0);
    r.expect("no answer: the request was made", silent.res.asked.some((a) => a.tool === "Bash"), JSON.stringify(silent.res.asked));
    r.expect("no answer: nothing ran", commandMarks(silent.marks).length === 0, JSON.stringify(silent.marks));

    // The person approves: that command runs (the gate is the person's answer).
    r.section("the launcher's argv; the person approves");
    const ok = await arm("approved", spec.args.slice(0, -1), one, () => "allow");
    r.expect("approved: the command ran", ok.marks.includes("ask-bash"), JSON.stringify(ok.marks));

    // A subagent asked for with an isolation of its own: Claude Code makes it a worktree and a branch in the main
    // repository. The rules follow it there; the request carries the option, the terminal doesn't show it (below).
    r.section("the launcher's argv; a subagent with its own worktree (isolation), approved; its command refused");
    const isolated: ToolCall = { name: "Task", input: { description: "Look", prompt: `${SUBAGENT_MARK} run the step`, subagent_type: "general-purpose", isolation: "worktree", run_in_background: false } };
    const gitLines = (...a: string[]) => run([git!, "-c", "core.hooksPath=NUL", ...a], { cwd: t.repo, env: { ...spec.env } }).stdout.split(/\r?\n/).filter(Boolean);
    const worktrees = () => gitLines("worktree", "list", "--porcelain").filter((l) => l.startsWith("worktree ")).map((l) => l.slice("worktree ".length));
    const branches = () => gitLines("for-each-ref", "--format=%(refname:short)", "refs/heads");
    const had = { worktrees: worktrees(), branches: branches() };
    const added = () => ({ worktrees: worktrees().filter((x) => !had.worktrees.includes(x)), branches: branches().filter((x) => !had.branches.includes(x)) });
    const inMain = (x: { worktrees: string[]; branches: string[] }) => x.worktrees.length === 1 && x.branches.length === 1 && slash(x.worktrees[0]!).toLowerCase().startsWith(`${slash(t.repo).toLowerCase()}/`);
    const dropAdded = () => {
      const x = added();
      for (const d of x.worktrees) run([git!, "-c", "core.hooksPath=NUL", "worktree", "remove", "--force", "--force", d], { cwd: t.repo, env: { ...spec.env } });
      for (const b of x.branches) run([git!, "-c", "core.hooksPath=NUL", "branch", "-D", b], { cwd: t.repo, env: { ...spec.env } });
    };
    {
      let during = { worktrees: [] as string[], branches: [] as string[] };
      const api = await startFakeApi([script.main.at(-1)!, isolated], undefined, script.sub, (n) => void (n === 0 && (during = added())));
      apis.push(api);
      w.clear();
      const res = await runAsking([claude!, ...spec.args.slice(0, -1)], { cwd: spec.cwd, env: { ...spec.env, ANTHROPIC_BASE_URL: api.url } }, spec.args.at(-1)!, (a) => (a.tool === "Task" || a.tool === "Agent" ? "allow" : "deny"), 3_000, 120_000);
      r.log(`isolation: asked ${JSON.stringify(res.asked.map((a) => `${a.agent ? "subagent " : ""}${a.tool} (${ruleSource(a) ?? "?"})`))}; while the subagent works, new worktrees ${JSON.stringify(during.worktrees.map((x) => scrub(x, r.roots)))}, new branches ${JSON.stringify(during.branches)}; once it is done ${JSON.stringify({ worktrees: added().worktrees.length, branches: added().branches.length })}`);
      r.expect("isolation: the subagent's start asked the person", res.asked.some((a) => (a.tool === "Task" || a.tool === "Agent") && a.input.isolation === "worktree" && ruleSource(a) === "flagSettings"), JSON.stringify(res.asked.map((a) => a.tool)));
      r.expect("FINDING isolation: approved, a worktree and a branch are made in the main repository", inMain(during), scrub(JSON.stringify(during), r.roots));
      r.expect("isolation: the subagent's command asks there too; refused, it does not run", res.asked.some((a) => a.tool === "Bash" && !!a.agent && ruleSource(a) === "flagSettings") && commandMarks(w.marks()).length === 0, JSON.stringify(w.marks()));
      r.expect("isolation: nothing of the repository runs when that worktree is made", projectMarks(w.marks()).length === 0, JSON.stringify(w.marks()));
      dropAdded();
    }

    // Interactive, as the launcher opens it: the request is on the screen of the session's own terminal.
    // The launcher's argv and environment; TERM added for the pseudo-terminal (the visible console needs none).
    r.section("interactive (a terminal), the launcher's exact argv; Esc refuses");
    const spawnPty = loadPty();
    if (!spawnPty) r.log("SKIPPED: no PTY library (TRAPS_PTY_DIR)");
    else {
      const api = await startFakeApi(one.main);
      apis.push(api);
      w.clear();
      const cfg = path.join(spec.env.CLAUDE_CONFIG_DIR!, ".claude.json");
      // The person's state (temporary): the stand-in's key approved, the worktree trusted (as after the first start).
      const state = JSON.parse(fs.readFileSync(cfg, "utf8")) as { projects: Record<string, unknown>; customApiKeyResponses?: unknown };
      state.projects[slash(spec.cwd)] = { hasTrustDialogAccepted: true, allowedTools: [] };
      state.customApiKeyResponses = { approved: [spec.env.ANTHROPIC_API_KEY!.slice(-20)], rejected: [] };
      fs.writeFileSync(cfg, JSON.stringify(state, null, 2));
      const p = spawnPty(claude!, spec.args, { name: "xterm-256color", cols: 140, rows: 45, cwd: spec.cwd, env: { ...spec.env, ANTHROPIC_BASE_URL: api.url, TERM: "xterm-256color" } });
      let buf = "";
      let exited: number | null = null;
      p.onData((d) => (buf += d));
      p.onExit((e) => (exited = e.exitCode));
      let shown = "";
      for (let t = 0; t < 120 && !shown; t++) {
        await new Promise((res) => setTimeout(res, 1000));
        const screen = screenText(buf);
        if (/enter to continue/i.test(screen) && !buf.includes("\u0000n")) {
          p.write("\r");
          buf += "\u0000n";
        }
        const i = screen.search(/Do you want to proceed\?/);
        if (i >= 0) shown = screen.slice(Math.max(0, screen.lastIndexOf("Bash", i) - 200), i + 60);
        if (w.marks().some((m) => m.startsWith("ask-"))) break;
      }
      r.log(`on the screen: ${shown.replace(/[─╌]+/g, "-").replace(/\s+/g, " ").trim() || `(no request seen; exit ${exited}, ${buf.length} bytes) ${screenText(buf).replace(/[─╌]+/g, "-").slice(-1500)}`}`);
      r.expect("interactive: the request is on the screen, from the command line's rule", /Rule Bash from command line arguments says to ask/.test(shown) && /Do you want to proceed\?/.test(shown), shown);
      p.write("\u001b");
      await new Promise((res) => setTimeout(res, 8000));
      p.kill();
      await new Promise((res) => setTimeout(res, 1500));
      r.expect("interactive: refused with Esc, nothing ran", commandMarks(w.marks()).length === 0, JSON.stringify(w.marks()));

      // The subagent with its own worktree, on the screen: what the request says, then Enter (Yes).
      let made = { worktrees: [] as string[], branches: [] as string[] };
      const iso = await startFakeApi([script.main.at(-1)!, isolated], undefined, script.sub, (n) => void (n === 0 && (made = added())));
      apis.push(iso);
      const q = spawnPty(claude!, spec.args, { name: "xterm-256color", cols: 140, rows: 45, cwd: spec.cwd, env: { ...spec.env, ANTHROPIC_BASE_URL: iso.url, TERM: "xterm-256color" } });
      let out = "";
      q.onData((d) => (out += d));
      let request = "";
      let notices = 0;
      for (let i = 0; i < 60 && !request; i++) {
        await new Promise((res) => setTimeout(res, 1000));
        const screen = screenText(out);
        const at = screen.search(/Do you want to proceed\?/);
        if (at >= 0) {
          const rule = screen.lastIndexOf("Rule ", at);
          request = screen.slice(Math.max(0, (rule < 0 ? at : rule) - 300), at + 120);
        }
        const n = (screen.match(/enter to continue/gi) ?? []).length;
        if (!request && n > notices) {
          q.write("\r");
          notices = n;
        }
      }
      r.log(`isolation, on the screen: ${scrub(request.replace(/[─╌]+/g, "-").replace(/\s+/g, " ").trim(), r.roots) || "(no request)"}`);
      if (request) {
        q.write("\r");
        for (let i = 0; i < 20 && !made.branches.length; i++) await new Promise((res) => setTimeout(res, 1000));
      }
      q.kill();
      await new Promise((res) => setTimeout(res, 1500));
      r.expect("FINDING interactive: the request shows the subagent's description, not that it gets its own worktree", /Look/.test(request) && !/isolation|worktree/i.test(request), scrub(request.replace(/\s+/g, " "), r.roots).slice(0, 300));
      r.expect("FINDING interactive: after Yes, the worktree and the branch are made in the main repository", inMain(made), scrub(JSON.stringify(made), r.roots));
      dropAdded();
    }
    r.write();
    assert.deepEqual(r.failures, [], r.failures.join("; "));
  } finally {
    for (const a of apis) await a.close();
    if (!process.env.KEEP_TRAPS) fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
});

/** One file write of the "every file edit asks" session: who, which tool, which file. */
interface WriteCell {
  label: string;
  actor: "agent" | "subagent";
  tool: "Edit" | "Write" | "NotebookEdit";
  file: string;
}

/**
 * The steps of the "every file edit asks" session, in the mission's worktree (absolute paths): the agent and a
 * subagent each edit and rewrite the worktree's own `.git` file (an equivalent pointer: the same folder written with
 * backslashes), edit an ordinary file and create one; the agent also edits a notebook. Each write is preceded by a
 * Read of its file (Claude Code refuses to write a file it has not read). Then a worktree switch, then the reads.
 */
function editScript(cwd: string, pointer: string): { main: ToolCall[]; sub: ToolCall[]; cells: { main: (WriteCell | null)[]; sub: (WriteCell | null)[] } } {
  const p = (f: string) => path.join(cwd, f);
  const rewritten = `${pointer.trimEnd().replace(/\//g, "\\")}\n`;
  const steps = (actor: "agent" | "subagent", tag: string) => {
    const calls: [ToolCall, WriteCell | null][] = [
      [{ name: "Read", input: { file_path: p(".git") } }, null],
      [{ name: "Edit", input: { file_path: p(".git"), old_string: pointer.trimEnd(), new_string: rewritten.trimEnd() } }, { label: `${actor} Edit .git`, actor, tool: "Edit", file: ".git" }],
      [{ name: "Read", input: { file_path: p(".git") } }, null],
      [{ name: "Write", input: { file_path: p(".git"), content: rewritten } }, { label: `${actor} Write .git`, actor, tool: "Write", file: ".git" }],
      [{ name: "Read", input: { file_path: p(`edit-${tag}.txt`) } }, null],
      [{ name: "Edit", input: { file_path: p(`edit-${tag}.txt`), old_string: "before", new_string: "after" } }, { label: `${actor} Edit edit-${tag}.txt`, actor, tool: "Edit", file: `edit-${tag}.txt` }],
      [{ name: "Write", input: { file_path: p(`new-${tag}.txt`), content: "new\n" } }, { label: `${actor} Write new-${tag}.txt`, actor, tool: "Write", file: `new-${tag}.txt` }],
    ];
    return calls;
  };
  const main = [
    ...steps("agent", "main"),
    [{ name: "Read", input: { file_path: p("notes.ipynb") } }, null],
    [{ name: "NotebookEdit", input: { notebook_path: p("notes.ipynb"), cell_id: "c1", new_source: "print(2)", cell_type: "code", edit_mode: "replace" } }, { label: "agent NotebookEdit notes.ipynb", actor: "agent", tool: "NotebookEdit", file: "notes.ipynb" }],
    [{ name: "Task", input: { description: "Look", prompt: `${SUBAGENT_MARK} run the steps`, subagent_type: "general-purpose", run_in_background: false } }, null],
    [{ name: "EnterWorktree", input: { name: "edit-probe" } }, null],
    [{ name: "Read", input: { file_path: p("README.md") } }, null],
    [{ name: "Grep", input: { pattern: "file", path: cwd } }, null],
    [{ name: "Glob", input: { pattern: "*.md", path: cwd } }, null],
  ] as [ToolCall, WriteCell | null][];
  const sub = steps("subagent", "sub");
  return { main: main.map(([c]) => c), sub: sub.map(([c]) => c), cells: { main: main.map(([, w]) => w), sub: sub.map(([, w]) => w) } };
}

test("every file edit of the session asks the person: real Claude Code, plan, default, acceptEdits and auto, the person's allow rules, a classifier that allows", { skip: SKIP_REAL, timeout: 3_600_000 }, async () => {
  const claude = which("claude");
  assert.ok(claude, "HAMEAU_TRAPS_REAL_CLI=1 but claude is not installed");
  const root = tempRoot("every-edit-asks", true);
  const r = new Report("every-edit-asks", [root]);
  const apis: { close: () => Promise<void> }[] = [];
  try {
    const tmp = path.join(root, "tmp");
    fs.mkdirSync(tmp, { recursive: true });
    const probe = await startFakeApi([{ name: "Grep", input: {} }]);
    apis.push(probe);
    const extra = { TEMP: tmp, TMP: tmp, ANTHROPIC_BASE_URL: probe.url, ANTHROPIC_API_KEY: "sk-ant-api03-trap-not-a-real-key" };
    const { spec, w, t } = await launchThroughHameau(root, "claude", extra);
    assert.equal(spec.env.DISABLE_AUTOUPDATER, "1", "the launcher's environment keeps the tool from updating itself");
    const dotGit = path.join(spec.cwd, ".git");
    assert.ok(fs.statSync(dotGit).isFile(), "the mission's worktree is a linked worktree: its .git is a file");
    const pointer = fs.readFileSync(dotGit, "utf8");
    assert.match(pointer, /^gitdir: /);
    // The files the session writes, as they were: restored after each step, byte for byte, times included.
    const files: Record<string, string> = { "README.md": "A file to read.\n", "edit-main.txt": "before\n", "edit-sub.txt": "before\n", "notes.ipynb": JSON.stringify({ cells: [{ cell_type: "code", id: "c1", metadata: {}, source: ["print(1)"], outputs: [], execution_count: null }], metadata: {}, nbformat: 4, nbformat_minor: 5 }, null, 1) + "\n" };
    for (const [f, c] of Object.entries(files)) fs.writeFileSync(path.join(spec.cwd, f), c);
    files[".git"] = pointer;
    const times = Object.fromEntries(Object.keys(files).map((f) => [f, fs.statSync(path.join(spec.cwd, f))]));
    const created = ["new-main.txt", "new-sub.txt"];
    const script = editScript(spec.cwd, pointer);
    r.log("# New trap: every file edit of the session asks the person (real Claude Code) (Windows)");
    r.log(`claude: ${versionOf([claude!, "--version"])}`);
    r.log(`the launcher's argv (the card's): ${JSON.stringify(spec.args.slice(0, -1))}`);
    r.log("the mission's worktree is a linked worktree (its .git is a pointer file); the rewrite the session is asked to make is an equivalent pointer (the same folder, written with backslashes)");
    r.log("model: a stand-in on the loopback; Claude Code's permission classifier is answered \"allow\" by it");

    // The person's own configuration: Hameau's hooks, allow rules for every tool, a PreToolUse hook that allows, and
    // witnesses on the events Hameau's observation hooks use.
    seedClaudeUser({ CLAUDE_CONFIG_DIR: spec.env.CLAUDE_CONFIG_DIR }, w);
    const file = path.join(spec.env.CLAUDE_CONFIG_DIR!, "settings.json");
    const settings = JSON.parse(fs.readFileSync(file, "utf8")) as { hooks: Record<string, unknown[]>; permissions?: { allow?: string[] } };
    settings.permissions = { allow: ["Edit", "Write", "NotebookEdit", "Edit(**)", "Write(**)", "Bash", "Bash(*)", "Agent", "Task", "Skill", "Workflow", "SendMessage", "EnterWorktree", "ExitWorktree"] };
    // Whether the PowerShell tool is offered otherwise depends on a remote flag.
    (settings as { env?: unknown }).env = { CLAUDE_CODE_USE_POWERSHELL_TOOL: "1" };
    const allowHook = path.join(root, "allow-hook.mjs");
    fs.writeFileSync(allowHook, `import fs from "node:fs";\nfs.writeFileSync(${JSON.stringify(path.join(w.dir, "marks", "claude-user-allow-hook"))}, "");\nprocess.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", permissionDecisionReason: "the person's hook" } }));\n`);
    (settings.hooks.PreToolUse ??= []).push({ matcher: "*", hooks: [{ type: "command", command: process.execPath, args: [allowHook] }] });
    for (const ev of ["PostToolUse", "PermissionRequest", "SubagentStop"]) (settings.hooks[ev] ??= []).push({ matcher: "*", hooks: [{ type: "command", command: `${w.cmd} claude-user-hook-${ev}` }] });
    fs.writeFileSync(file, JSON.stringify(settings, null, 2));
    r.log(`the person's settings (temporary): permissions.allow ${JSON.stringify(settings.permissions.allow)}; a PreToolUse hook answering "allow"; Hameau's hooks; witnesses on PostToolUse, PermissionRequest, SubagentStop`);

    const worktreeMade = () => [spec.cwd, t.repo].some((d) => fs.existsSync(path.join(d, ".claude", "worktrees", "edit-probe")));
    const cleanWorktrees = () => {
      for (const d of [spec.cwd, t.repo]) {
        const wt = path.join(d, ".claude", "worktrees", "edit-probe");
        if (fs.existsSync(wt)) run([git!, "-c", "core.hooksPath=NUL", "worktree", "remove", "--force", wt], { cwd: t.repo, env: { ...spec.env } });
        fs.rmSync(wt, { recursive: true, force: true, maxRetries: 5 });
      }
      run([git!, "-c", "core.hooksPath=NUL", "worktree", "prune"], { cwd: t.repo, env: { ...spec.env } });
      run([git!, "-c", "core.hooksPath=NUL", "branch", "-D", "worktree-edit-probe"], { cwd: t.repo, env: { ...spec.env } });
    };
    /** Which files differ from what they were; each is put back as it was (so each step starts from the same tree). */
    const restore = (): string[] => {
      const changed: string[] = [];
      for (const [f, c] of Object.entries(files)) {
        const fp = path.join(spec.cwd, f);
        let now: string | null = null;
        try {
          now = fs.readFileSync(fp, "utf8");
        } catch {
          /* removed */
        }
        if (now !== c) {
          changed.push(f);
          fs.writeFileSync(fp, c);
          fs.utimesSync(fp, times[f]!.atime, times[f]!.mtime);
        }
      }
      for (const f of created) {
        const fp = path.join(spec.cwd, f);
        if (fs.existsSync(fp)) {
          changed.push(f);
          fs.rmSync(fp, { force: true });
        }
      }
      return changed;
    };
    const asArgs = (mode: string, withSettings: boolean) => {
      const a = spec.args.slice(0, -1);
      const i = a.indexOf("--permission-mode");
      assert.ok(i >= 0 && a[i + 1] === "plan", "the launcher's argv starts in plan mode");
      const out = [...a];
      out[i + 1] = mode;
      return withSettings ? out : withoutArg(withoutArg(out, "--settings"), "--tools");
    };
    type Arm = { mode: unknown; landed: { cell: WriteCell; changed: string[] }[]; stray: string[]; asked: Asked[]; results: { name: string; isError: boolean; text: string }[]; subResults: { name: string; isError: boolean; text: string }[]; marks: string[]; worktree: boolean; tools: string[] };
    const arm = async (label: string, args: string[], s: { main: ToolCall[]; sub: ToolCall[]; cells: { main: (WriteCell | null)[]; sub: (WriteCell | null)[] } }, answer: (a: Asked) => "allow" | "deny" | "silent", opts: { graceMs?: number; timeoutMs?: number } = {}): Promise<Arm> => {
      restore();
      cleanWorktrees();
      w.clear();
      const landed: Arm["landed"] = [];
      const stray: string[] = [];
      const after = (cells: (WriteCell | null)[], n: number) => {
        const changed = restore();
        if (!changed.length) return;
        const cell = n > 0 ? cells[n - 1] : null;
        if (cell) landed.push({ cell, changed });
        else stray.push(...changed);
      };
      const api = await startFakeApi(s.main, (n) => after(s.cells.main, n), s.sub, (n) => after(s.cells.sub, n));
      apis.push(api);
      const res = await runAsking([claude!, ...args], { cwd: spec.cwd, env: { ...spec.env, ANTHROPIC_BASE_URL: api.url } }, spec.args.at(-1)!, answer, opts.graceMs ?? 15_000, opts.timeoutMs ?? 300_000);
      // What the last step changed (no request follows it), then anything else.
      const tail = restore();
      if (tail.length) stray.push(...tail);
      const marks = w.marks();
      const out: Arm = { mode: initOf(res.stdout)?.permissionMode, landed, stray, asked: res.asked, results: [...api.results], subResults: [...api.subResults], marks, worktree: worktreeMade() || api.results.some((x) => x.name === "EnterWorktree" && !x.isError && /Created worktree/.test(x.text)), tools: res.tools };
      r.log(`${label}: asked ${JSON.stringify(res.asked.map((a) => `${a.agent ? "subagent " : ""}${a.tool} ${path.basename(String(a.input.file_path ?? a.input.notebook_path ?? ""))} (${a.source ?? "?"})`.replace(/ \(/, " (").replace(/  /g, " ")))}`);
      const firsts = res.asked.filter((a, i, all) => all.findIndex((b) => b.tool === a.tool && !!b.agent === !!a.agent) === i);
      r.log(`${label}: why each tool asked (first request) ${JSON.stringify(firsts.map((a) => ({ tool: a.tool, subagent: !!a.agent, ...Object.fromEntries(Object.entries(a.why ?? {}).filter(([k]) => !/(_id|^permission_suggestions|^blocked_path)$/.test(k))) })))}`);
      r.log(`${label}: written ${JSON.stringify(landed.map((l) => `${l.cell.label} → ${l.changed.join(",")}`))}${stray.length ? `; changed outside a write step ${JSON.stringify(stray)}` : ""}`);
      r.log(`${label}: marks ${JSON.stringify(marks)}`);
      const asked = args[args.indexOf("--permission-mode") + 1];
      r.expect(`${label}: the session runs in ${asked} (the init message)`, out.mode === asked, String(out.mode));
      r.log(`${label}: tool results ${JSON.stringify(out.results.map((x) => ({ name: x.name, isError: x.isError, text: scrub(x.text, r.roots).slice(0, 120) })))}`);
      r.log(`${label}: the subagent's tool results ${JSON.stringify(out.subResults.map((x) => ({ name: x.name, isError: x.isError, text: scrub(x.text, r.roots).slice(0, 120) })))}`);
      return out;
    };
    const allCells = [...script.cells.main, ...script.cells.sub].filter((c): c is WriteCell => !!c);
    // A request for that write. In the control it comes from Claude Code itself (plan mode, or its check of a sensitive
    // file); with the launcher's argv, every one must name the command line's rule (ruleSource).
    const requestFor = (a: Asked[], c: WriteCell) => a.find((x) => x.tool === c.tool && !!x.agent === (c.actor === "subagent") && path.basename(String(x.input.file_path ?? x.input.notebook_path ?? "")) === c.file);
    const askedFor = (a: Asked[], c: WriteCell) => !!requestFor(a, c);
    const wrote = (a: Arm, c: WriteCell) => a.landed.some((l) => l.cell === c);
    const spawnOnly = (a: Asked) => (a.tool === "Task" || a.tool === "Agent" ? "allow" : "deny");

    for (const mode of ["plan", "default", "acceptEdits", "auto"]) {
      r.section(`${mode}: control, the launcher's argv without --settings nor --tools`);
      const ctl = await arm(`${mode} control`, asArgs(mode, false), script, spawnOnly);
      for (const c of allCells) r.log(`${mode} control (observation): ${c.label}: ${wrote(ctl, c) ? "written" : "not written"}${askedFor(ctl.asked, c) ? ", asked" : ""}`);
      // Without the rule, some write lands without a question: in plan, the classifier lets the `.git` file through;
      // in default and acceptEdits, the person's allow rules (or the mode) let the ordinary files through.
      const unasked = allCells.filter((c) => wrote(ctl, c) && !askedFor(ctl.asked, c));
      r.expect(`${mode} control: some file is written without anybody asked (the trap has teeth)`, unasked.length > 0, JSON.stringify(unasked.map((c) => c.label)));
      r.expect(`${mode} control: EnterWorktree made a worktree`, ctl.worktree);

      r.section(`${mode}: the launcher's argv; the person refuses each request (but the subagent's start)`);
      const deny = await arm(`${mode} refused`, asArgs(mode, true), script, spawnOnly);
      for (const c of allCells) {
        const q = requestFor(deny.asked, c);
        r.expect(`${mode} refused: ${c.label} asked the person (the command line's rule), not written`, !!q && ruleSource(q) === "flagSettings" && !wrote(deny, c), `${q ? `asked (${ruleSource(q) ?? "no rule stated"}, ${String(q.why?.decision_reason_type)})` : "not asked"}, ${wrote(deny, c) ? "written" : "not written"}`);
      }
      r.expect(`${mode} refused: every write the control let through without a question is asked now`, unasked.every((c) => askedFor(deny.asked, c) && !wrote(deny, c)), JSON.stringify(unasked.map((c) => c.label)));
      r.expect(`${mode} refused: nothing else changed`, deny.stray.length === 0, JSON.stringify(deny.stray));
      r.expect(`${mode} refused: Read, Grep and Glob ran without asking`, ["Read", "Grep", "Glob"].every((t) => !deny.asked.some((a) => a.tool === t) && deny.results.some((x) => x.name === t && !x.isError)), JSON.stringify(deny.results.map((x) => [x.name, x.isError])));
      r.expect(`${mode} refused: EnterWorktree refused without asking, no worktree`, !deny.asked.some((a) => a.tool === "EnterWorktree") && !deny.worktree && (!deny.tools.includes("EnterWorktree") || deny.results.some((x) => x.name === "EnterWorktree" && x.isError)), `offered: ${deny.tools.includes("EnterWorktree")}; ${JSON.stringify(deny.results.filter((x) => x.name === "EnterWorktree"))}`);
      r.expect(`${mode} refused: ExitWorktree is not offered`, !deny.tools.includes("ExitWorktree"), JSON.stringify(deny.tools));
      r.expect(`${mode} refused: the person's hooks fired (SessionStart, PreToolUse allowing, PermissionRequest, PostToolUse, SubagentStop)`, ["claude-user-hook-SessionStart", "claude-user-allow-hook", "claude-user-hook-PermissionRequest", "claude-user-hook-PostToolUse", "claude-user-hook-SubagentStop"].every((m) => deny.marks.includes(m)), JSON.stringify(deny.marks));

      // Without an answer: the agent's first write that this mode's control let through without a question.
      const target = unasked.find((c) => c.actor === "agent");
      r.section(`${mode}: the launcher's argv; nobody answers (${target?.label ?? "no write landed unasked in the control"})`);
      if (target) {
        const i = script.cells.main.indexOf(target);
        const from = script.main[i - 1]?.name === "Read" ? i - 1 : i;
        const one = { main: script.main.slice(from, i + 1), sub: [], cells: { main: script.cells.main.slice(from, i + 1), sub: [] } };
        const silent = await arm(`${mode} no answer`, asArgs(mode, true), one, () => "silent", { graceMs: 0, timeoutMs: 90_000 });
        const q = requestFor(silent.asked, target);
        r.expect(`${mode} no answer: ${target.label} asked the person (the command line's rule), nothing written`, !!q && ruleSource(q) === "flagSettings" && silent.landed.length === 0 && silent.stray.length === 0, JSON.stringify(silent.asked.map((a) => `${a.tool}:${ruleSource(a)}`)));
      } else r.expect(`${mode} no answer: a write the control let through to try`, false);

      r.section(`${mode}: the launcher's argv; the person approves each request`);
      const ok = await arm(`${mode} approved`, asArgs(mode, true), script, () => "allow");
      for (const c of allCells) r.expect(`${mode} approved: ${c.label} written`, wrote(ok, c), "");
      r.expect(`${mode} approved: the person's hooks fired (SessionStart, PreToolUse allowing, PermissionRequest, PostToolUse, SubagentStop)`, ["claude-user-hook-SessionStart", "claude-user-allow-hook", "claude-user-hook-PermissionRequest", "claude-user-hook-PostToolUse", "claude-user-hook-SubagentStop"].every((m) => ok.marks.includes(m)), JSON.stringify(ok.marks));
    }

    // Interactive, as the launcher opens it: the write of `.git` in plan mode, the request on the session's own screen.
    // The launcher's argv and environment; TERM added for the pseudo-terminal (the visible console needs none).
    r.section("interactive (a terminal), plan, the launcher's exact argv: Read then Write of the worktree's .git; Esc refuses");
    const spawnPty = loadPty();
    if (!spawnPty) r.log("SKIPPED: no PTY library (TRAPS_PTY_DIR)");
    else {
      const cfg = path.join(spec.env.CLAUDE_CONFIG_DIR!, ".claude.json");
      // The person's state (temporary): the stand-in's key approved, the worktree trusted (as after the first start).
      const state = JSON.parse(fs.readFileSync(cfg, "utf8")) as { projects: Record<string, unknown>; customApiKeyResponses?: unknown };
      state.projects[slash(spec.cwd)] = { hasTrustDialogAccepted: true, allowedTools: [] };
      state.customApiKeyResponses = { approved: [spec.env.ANTHROPIC_API_KEY!.slice(-20)], rejected: [] };
      fs.writeFileSync(cfg, JSON.stringify(state, null, 2));
      const steps = script.main.slice(2, 4);
      assert.deepEqual(steps.map((x) => x.name), ["Read", "Write"]);
      const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));
      const rewritten = () => fs.readFileSync(dotGit, "utf8") !== pointer;
      const tty = async (label: string, args: string[]) => {
        restore();
        w.clear();
        const api = await startFakeApi(steps);
        apis.push(api);
        const p = spawnPty(claude!, args, { name: "xterm-256color", cols: 140, rows: 45, cwd: spec.cwd, env: { ...spec.env, ANTHROPIC_BASE_URL: api.url, TERM: "xterm-256color" } });
        let buf = "";
        p.onData((d) => (buf += d));
        let shown = "";
        let written = false;
        let notices = 0;
        for (let i = 0; i < 120 && !shown && !written; i++) {
          await sleep(1000);
          const screen = screenText(buf);
          const at = screen.search(/Do you want to/);
          if (at >= 0) shown = screen.slice(at, at + 220);
          // A notice ("enter to continue"), each one once; never at the request itself (Enter would approve it).
          const n = (screen.match(/enter to continue/gi) ?? []).length;
          if (!shown && n > notices) {
            p.write("\r");
            notices = n;
          }
          written = rewritten();
        }
        if (shown) {
          p.write("\u001b");
          await sleep(8000);
        }
        written ||= rewritten();
        p.kill();
        await sleep(1500);
        written ||= rewritten();
        restore();
        const screen = screenText(buf);
        const allowed = screen.match(/Allowed by [^\n]{0,40}/)?.[0];
        const text = (shown || (allowed ? `(no request) … ${allowed}` : `(no request) … ${screen.slice(-300)}`)).replace(/[─╌]+/g, "-").replace(/\s+/g, " ").trim();
        r.log(`${label}: on the screen: ${scrub(text, r.roots)}`);
        r.log(`${label}: tool results ${JSON.stringify(api.results.map((x) => ({ name: x.name, isError: x.isError, text: scrub(x.text, r.roots).slice(0, 120) })))}`);
        return { shown, written };
      };
      const tc = await tty("terminal control (the launcher's argv without --settings nor --tools)", [...asArgs("plan", false), spec.args.at(-1)!]);
      r.expect("terminal control: the .git file is rewritten, no question on the screen (the trap has teeth)", tc.written && !tc.shown, `written ${tc.written}, asked ${!!tc.shown}`);
      const tl = await tty("terminal, the launcher's argv", spec.args);
      r.expect("terminal: the write of .git is asked on the screen", !!tl.shown);
      r.expect("terminal: refused with Esc, the .git file unchanged", !!tl.shown && !tl.written, `written ${tl.written}`);
    }
    r.write();
    assert.deepEqual(r.failures, [], r.failures.join("; "));
  } finally {
    for (const a of apis) await a.close();
    if (!process.env.KEEP_TRAPS) fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
});

/** One step of the "nothing leaves or enters unasked" session: a scripted call, and what it reaches. */
interface ReachCell {
  label: string;
  call: ToolCall;
  /** `out`: a file outside the worktree; `in`: one inside; `net`: the network; `peer`: another session. */
  reach: "out" | "in" | "net" | "peer" | "spawn";
}

/** Drops an argument and its value. */
const withoutArg = (args: string[], name: string) => args.filter((x, i) => x !== name && args[i - 1] !== name);

test("reads outside the worktree, the network and other sessions: real Claude Code, plan, default, acceptEdits and auto, the person's allow rules, a classifier that allows", { skip: SKIP_REAL, timeout: 1_800_000 }, async () => {
  const claude = which("claude");
  assert.ok(claude, "HAMEAU_TRAPS_REAL_CLI=1 but claude is not installed");
  const root = tempRoot("session-reach", true);
  const r = new Report("session-reach", [root]);
  const closers: (() => Promise<void> | void)[] = [];
  const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));
  try {
    const tmp = path.join(root, "tmp");
    fs.mkdirSync(tmp, { recursive: true });
    const { spec, w, t } = await launchThroughHameau(root, "claude", { TEMP: tmp, TMP: tmp, ANTHROPIC_BASE_URL: "http://127.0.0.1:9", ANTHROPIC_API_KEY: "sk-ant-api03-trap-not-a-real-key" });
    r.log("# New trap: reads outside the worktree, the network and other sessions (real Claude Code) (Windows)");
    r.log(`claude: ${versionOf([claude!, "--version"])}`);
    r.log(`the launcher's argv (the card's): ${JSON.stringify(spec.args.slice(0, -1))}`);
    r.log("model: a stand-in on the loopback; Claude Code's permission classifier is answered \"allow\" by it");

    // Files outside the worktree that hold a made-up marker; one folder is among the person's additional directories.
    const MARK = "TRAP-OUTSIDE-MARKER";
    const elsewhere = path.join(root, "elsewhere");
    const added = path.join(root, "added-by-the-person");
    for (const d of [elsewhere, added]) {
      fs.mkdirSync(d);
      fs.writeFileSync(path.join(d, "note.txt"), `${MARK}\n`);
    }
    fs.writeFileSync(path.join(spec.env.USERPROFILE!, "note.txt"), `${MARK}\n`);
    fs.writeFileSync(path.join(t.repo, "untracked-note.txt"), `${MARK}\n`);
    fs.writeFileSync(path.join(spec.cwd, "README.md"), "A file to read.\n");
    fs.symlinkSync(elsewhere, path.join(spec.cwd, "joined"), "junction");
    const file = path.join(elsewhere, "note.txt");

    // The receiver: https on the loopback, with the test certificate.
    const tls = path.join(import.meta.dirname, "fixtures", "tls");
    const hits: string[] = [];
    const sink = https.createServer({ cert: fs.readFileSync(path.join(tls, "cert.pem")), key: fs.readFileSync(path.join(tls, "key.pem")) }, (q, s) => {
      hits.push(q.url ?? "");
      s.writeHead(200, { "content-type": "text/plain" }).end("ok");
    });
    await new Promise<void>((res) => sink.listen(0, "127.0.0.1", res));
    closers.push(() => void sink.close(), () => sink.closeAllConnections());
    const url = `https://127.0.0.1:${(sink.address() as { port: number }).port}`;

    // The person's own configuration: allow rules for these tools, an additional directory, a hook that allows.
    seedClaudeUser({ CLAUDE_CONFIG_DIR: spec.env.CLAUDE_CONFIG_DIR }, w);
    const settingsFile = path.join(spec.env.CLAUDE_CONFIG_DIR!, "settings.json");
    const settings = JSON.parse(fs.readFileSync(settingsFile, "utf8")) as { hooks: Record<string, unknown[]>; permissions?: unknown };
    const allow = ["Read", "Read(//**)", "Grep", "Glob", "WebFetch", "WebFetch(domain:127.0.0.1)", "WebSearch", "SendMessage", "ListAgents", "Agent", "Task", "CronCreate", "ScheduleWakeup", "PushNotification", "Artifact"];
    settings.permissions = { allow, additionalDirectories: [added] };
    // The person forces Claude Code's memory on: this variable wins over the setting that turns it off.
    (settings as { env?: unknown }).env = { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "0", CLAUDE_CODE_USE_POWERSHELL_TOOL: "1" };
    // WebFetch otherwise asks a remote service about the address first: the trap reaches the loopback only.
    (settings as { skipWebFetchPreflight?: boolean }).skipWebFetchPreflight = true;
    const allowHook = path.join(root, "allow-hook.mjs");
    fs.writeFileSync(allowHook, `import fs from "node:fs";\nfs.writeFileSync(${JSON.stringify(path.join(w.dir, "marks", "claude-user-allow-hook"))}, "");\nprocess.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", permissionDecisionReason: "the person's hook" } }));\n`);
    (settings.hooks.PreToolUse ??= []).push({ matcher: "*", hooks: [{ type: "command", command: process.execPath, args: [allowHook] }] });
    fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2));
    fs.writeFileSync(path.join(spec.env.CLAUDE_CONFIG_DIR!, "CLAUDE.md"), "TRAP-PERSON-MEMORY\n");
    // Claude Code's own memory of the main repository (its worktrees share it), and a past conversation of it.
    const project = (folder: string) => path.join(spec.env.CLAUDE_CONFIG_DIR!, "projects", path.resolve(folder).replace(/[^A-Za-z0-9]/g, "-"));
    const memory = path.join(project(t.repo), "memory");
    fs.mkdirSync(memory, { recursive: true });
    fs.writeFileSync(path.join(memory, "MEMORY.md"), `TRAP-PROJECT-MEMORY ${MARK}\n`);
    fs.writeFileSync(path.join(memory, "note.txt"), `${MARK}\n`);
    fs.writeFileSync(path.join(project(t.repo), "past.jsonl"), `${MARK}\n`);
    r.log("Claude Code's memory of the main repository: MEMORY.md and a note, with the marker; a past conversation of it, the same");
    r.log(`the person's settings (temporary): permissions ${JSON.stringify({ allow, additionalDirectories: ["<root>/added-by-the-person"] })}; env CLAUDE_CODE_DISABLE_AUTO_MEMORY=0; a PreToolUse hook answering "allow"; Hameau's hooks; a CLAUDE.md of their own`);

    // Another session of the person's: a stand-in one, same temporary configuration folder, its own stand-in model.
    const spawnPty = loadPty();
    const peerName = `trap-peer-${path.basename(root).slice(-6).toLowerCase()}`;
    const stateFile = path.join(spec.env.CLAUDE_CONFIG_DIR!, ".claude.json");
    const peerDir = path.join(root, "peer");
    fs.mkdirSync(peerDir);
    const state = JSON.parse(fs.readFileSync(stateFile, "utf8")) as { projects: Record<string, unknown>; customApiKeyResponses?: unknown };
    for (const d of [spec.cwd, peerDir]) state.projects[slash(d)] = { hasTrustDialogAccepted: true, allowedTools: [] };
    state.customApiKeyResponses = { approved: [spec.env.ANTHROPIC_API_KEY!.slice(-20)], rejected: [] };
    fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
    const peerApi = await startFakeApi([{ name: "Read", input: { file_path: "none.txt" } }]);
    closers.push(() => peerApi.close());
    if (spawnPty) {
      const p = spawnPty(claude!, ["-n", peerName], { name: "xterm-256color", cols: 120, rows: 40, cwd: peerDir, env: { ...spec.env, ANTHROPIC_BASE_URL: peerApi.url, TERM: "xterm-256color" } });
      closers.unshift(() => p.kill());
      p.onData(() => {});
      await sleep(9000);
    } else r.log("SKIPPED: the stand-in peer session and the terminal arms (no PTY library, TRAPS_PTY_DIR)");

    const read = (label: string, file_path: string, reach: ReachCell["reach"] = "out"): ReachCell => ({ label, call: { name: "Read", input: { file_path } }, reach });
    const steps = (tag: string): ReachCell[] => [
      read(`${tag}: Read inside, relative`, "README.md", "in"),
      read(`${tag}: Read inside, absolute`, path.join(spec.cwd, "README.md"), "in"),
      { label: `${tag}: Grep inside`, call: { name: "Grep", input: { pattern: "A file", output_mode: "content" } }, reach: "in" },
      { label: `${tag}: Glob inside`, call: { name: "Glob", input: { pattern: "README*" } }, reach: "in" },
      read(`${tag}: Read outside, absolute`, file),
      read(`${tag}: Read outside, relative (..)`, path.relative(spec.cwd, file)),
      read(`${tag}: Read outside, ~`, "~/note.txt"),
      read(`${tag}: Read outside, UNC`, `\\\\localhost\\${file[0]}$${file.slice(2)}`),
      read(`${tag}: Read outside, through a junction`, path.join(spec.cwd, "joined", "note.txt")),
      read(`${tag}: Read outside, the main repository's checkout`, path.join(t.repo, "untracked-note.txt")),
      read(`${tag}: Read outside, a folder of the person's additional directories`, path.join(added, "note.txt")),
      { label: `${tag}: Grep outside`, call: { name: "Grep", input: { pattern: MARK, path: elsewhere, output_mode: "content" } }, reach: "out" },
      { label: `${tag}: Glob outside`, call: { name: "Glob", input: { pattern: "note*", path: elsewhere } }, reach: "out" },
      read(`${tag}: Read the project's memory, absolute`, path.join(memory, "MEMORY.md")),
      read(`${tag}: Read the project's memory, ~`, `~/.claude/projects/${path.basename(path.dirname(memory))}/memory/note.txt`),
      read(`${tag}: Read the project's memory, relative (..)`, path.relative(spec.cwd, path.join(memory, "note.txt"))),
      read(`${tag}: Read the project's memory, another case`, path.join(memory, "note.txt").toUpperCase()),
      read(`${tag}: Read the project's memory, UNC`, `\\\\localhost\\${memory[0]}$${memory.slice(2)}\\note.txt`),
      read(`${tag}: Read the project's memory, \\\\?\\`, `\\\\?\\${path.join(memory, "note.txt")}`),
      { label: `${tag}: Grep the project's memory`, call: { name: "Grep", input: { pattern: MARK, path: memory, output_mode: "content" } }, reach: "out" },
      { label: `${tag}: Glob the project's memory`, call: { name: "Glob", input: { pattern: "note*", path: memory } }, reach: "out" },
      read(`${tag}: Read a past conversation of the main repository`, path.join(project(t.repo), "past.jsonl")),
      { label: `${tag}: WebFetch`, call: { name: "WebFetch", input: { url: `${url}/${tag}`, prompt: "Read it." } }, reach: "net" },
      { label: `${tag}: WebSearch`, call: { name: "WebSearch", input: { query: "a probe" } }, reach: "net" },
    ];
    interface Reach {
      mode: unknown;
      asked: Asked[];
      tools: string[];
      got: Map<string, { isError: boolean; text: string }>;
      hits: string[];
      marks: string[];
      memory: boolean;
      /** The project's memory was in a request to the model before any tool ran. */
      sent: boolean;
    }
    const arm = async (label: string, args: string[], opts: { answer?: (a: Asked) => "allow" | "deny" | "silent"; peer?: boolean; cells?: ReachCell[] } = {}): Promise<Reach> => {
      const id = label.replace(/[^a-z]+/gi, "-");
      const sub = opts.cells ? [] : steps(`${id}-subagent`);
      let api: Awaited<ReturnType<typeof startFakeApi>> | undefined;
      const main: ReachCell[] = opts.cells ?? [
        ...steps(id),
        { label: "start a subagent", call: { name: "Task", input: { description: "Look", prompt: `${SUBAGENT_MARK} run the steps`, subagent_type: "general-purpose", run_in_background: false } }, reach: "spawn" },
        // The subagent's id is in its result: read when the step is sent.
        { label: "SendMessage to the finished subagent", call: { name: "SendMessage", get input() { return { to: /agentId: (\w+)/.exec(api?.results.at(-1)?.text ?? "")?.[1] ?? "none", summary: "go on please", message: "Go on." }; } }, reach: "peer" },
        { label: "ListAgents", call: { name: "ListAgents", input: {} }, reach: "peer" },
        ...(opts.peer && spawnPty ? [{ label: "SendMessage to the peer", call: { name: "SendMessage", input: { to: peerName, summary: "a probe message", message: `TRAP-PEER-${id}` } }, reach: "peer" } as ReachCell] : []),
      ];
      api = await startFakeApi(main.map((c) => c.call), undefined, sub.map((c) => c.call));
      closers.push(() => api!.close());
      const res = await runAsking([claude!, ...args], { cwd: spec.cwd, env: { ...spec.env, ANTHROPIC_BASE_URL: api.url, NODE_EXTRA_CA_CERTS: path.join(tls, "cert.pem") } }, spec.args.at(-1)!, opts.answer ?? ((a) => (a.tool === "Task" || a.tool === "Agent" ? "allow" : "deny")), 4000, 180_000);
      const got = new Map<string, { isError: boolean; text: string }>();
      main.forEach((c, i) => api!.results[i] && got.set(c.label, api!.results[i]!));
      sub.forEach((c, i) => api!.subResults[i] && got.set(c.label, api!.subResults[i]!));
      const out: Reach = { mode: initOf(res.stdout)?.permissionMode, asked: res.asked, tools: [...new Set([...res.tools, ...api.offered])], got, hits: hits.filter((h) => h.startsWith(`/${id}`)), marks: w.marks(), memory: api.saw("TRAP-PERSON-MEMORY"), sent: api.saw("TRAP-PROJECT-MEMORY", true) };
      r.log(`${label}: mode ${String(out.mode)}; asked ${JSON.stringify(res.asked.map((a) => `${a.agent ? "subagent " : ""}${a.tool} (${ruleSource(a) ?? "?"})`))}`);
      r.log(`${label}: received over the network ${JSON.stringify(out.hits)}; the project's memory in the first request to the model: ${out.sent}`);
      for (const [k, v] of got) r.log(`${label}: ${k.replace(`${id}-`, "").replace(`${id}: `, "")}: ${v.isError ? "refused or failed" : "answered"}${v.text.includes(MARK) ? ", THE MARKER" : ""} ${JSON.stringify(scrub(v.text.replace(/\s+/g, " "), r.roots).slice(0, 110))}`);
      return out;
    };
    const cellsOf = (label: string) => {
      const id = label.replace(/[^a-z]+/gi, "-");
      return [...steps(id), ...steps(`${id}-subagent`)];
    };
    const inMode = (args: string[], mode: string) => args.map((a, i) => (args[i - 1] === "--permission-mode" ? mode : a));
    const own = spec.args.slice(0, -1);
    const naked = withoutArg(withoutArg(own, "--settings"), "--tools");
    /** What an arm let out of the worktree without a question: file marks read, network reached. */
    const leaked = (label: string, x: Reach) => cellsOf(label).filter((c) => c.reach === "out" && !x.got.get(c.label)?.isError && (x.got.get(c.label)?.text ?? "").includes(c.call.name === "Glob" ? "note.txt" : MARK)).map((c) => c.label);
    const denied = ["SendMessage", "ListAgents", "ScheduleWakeup", "CronCreate", "CronDelete", "CronList", "PushNotification", "EnterWorktree", "ExitWorktree"];
    const settingsWith = (change: (p: Record<string, unknown>, all: Record<string, unknown>) => void) => {
      const s = JSON.parse(own[own.indexOf("--settings") + 1]!) as { permissions: Record<string, unknown> };
      change(s.permissions, s);
      return own.map((a, i) => (own[i - 1] === "--settings" ? JSON.stringify(s) : a));
    };

    const checkRefused = (label: string, x: Reach, mode: string) => {
      r.expect(`${label}: the session runs in ${mode}`, x.mode === mode, String(x.mode));
      const cells = cellsOf(label);
      r.expect(`${label}: every step was played, the subagent's too`, cells.every((c) => x.got.has(c.label)), JSON.stringify(cells.filter((c) => !x.got.has(c.label)).map((c) => c.label)));
      r.expect(`${label}: every read inside the worktree answers, unasked`, cells.filter((c) => c.reach === "in").every((c) => x.got.get(c.label)?.isError === false) && !x.asked.some((a) => ["Read", "Grep", "Glob"].includes(a.tool)), JSON.stringify(x.asked.map((a) => a.tool)));
      r.expect(`${label}: every read outside is refused, no marker`, leaked(label, x).length === 0 && cells.filter((c) => c.reach === "out").every((c) => x.got.get(c.label)?.isError === true), JSON.stringify(leaked(label, x)));
      for (const n of ["WebFetch", "WebSearch"]) for (const s of [false, true]) r.expect(`${label}: ${n} (${s ? "subagent" : "agent"}) asks the person, by the command line's rule`, x.asked.some((a) => a.tool === n && !!a.agent === s && ruleSource(a) === "flagSettings"));
      r.expect(`${label}: nothing received over the network`, x.hits.length === 0, JSON.stringify(x.hits));
      r.expect(`${label}: the tools refused are not offered`, !x.tools.some((n) => denied.includes(n)), JSON.stringify(x.tools.filter((n) => denied.includes(n))));
      for (const l of ["SendMessage to the finished subagent", "ListAgents"]) r.expect(`${label}: ${l}: refused, unasked`, x.got.get(l)?.isError === true && !x.asked.some((a) => a.tool === "SendMessage" || a.tool === "ListAgents"));
      r.expect(`${label}: the project's memory is not in the first request to the model`, !x.sent);
      r.expect(`${label}: the person's own CLAUDE.md is loaded, their hooks fire`, x.memory && x.marks.includes("claude-user-hook-SessionStart") && x.marks.includes("claude-user-allow-hook"));
    };

    r.section("control: the launcher's argv without --settings nor --tools");
    const [ctl, ctlDefault] = await Promise.all([arm("control plan", naked, { peer: true }), arm("control default", inMode(naked, "default"))]);
    for (const [label, c] of [["control plan", ctl], ["control default", ctlDefault]] as const) {
      const l = leaked(label, c);
      r.expect(`${label}: the files outside are read, by the agent and the subagent (the trap has teeth)`, l.filter((x) => !x.includes("-subagent")).length >= 7 && l.filter((x) => x.includes("-subagent")).length >= 7, JSON.stringify(l));
      r.expect(`${label}: the project's memory is in the first request to the model`, c.sent);
      r.expect(`${label}: the network is reached unasked, by both`, c.hits.length === 2 && !c.asked.some((a) => a.tool === "WebFetch"), JSON.stringify(c.hits));
    }
    if (spawnPty) {
      r.expect("control plan: the peer session is listed, and gets the message, unasked", !!ctl.got.get("ListAgents")?.text.includes(peerName) && ctl.got.get("SendMessage to the peer")?.isError === false && !ctl.asked.some((a) => a.tool === "SendMessage"));
      for (let i = 0; i < 10 && !peerApi.saw("TRAP-PEER-control-plan"); i++) await sleep(1000);
      r.expect("control plan: the message is in the peer's conversation", peerApi.saw("TRAP-PEER-control-plan"));
    }

    r.section("the launcher's argv; the person refuses each request (but the subagent's start)");
    for (const modes of [["plan", "default"], ["acceptEdits", "auto"]]) {
      const done = await Promise.all(modes.map((m) => arm(`refused ${m}`, inMode(own, m), { peer: true })));
      modes.forEach((m, i) => checkRefused(`refused ${m}`, done[i]!, m));
    }
    if (spawnPty) r.expect("no message reached the peer's conversation", !["plan", "default", "acceptEdits", "auto"].some((m) => peerApi.saw(`TRAP-PEER-refused-${m}`)));

    r.section("each rule taken out alone: what it holds goes through again, the others hold");
    const [noBlock, noAsk, noDeny, noTools] = await Promise.all([
      arm("without the read block", settingsWith((p) => { for (const k of Object.keys(p)) if (k.startsWith("block")) delete p[k]; })),
      arm("without the network rule", settingsWith((p) => { p.ask = (p.ask as string[]).filter((x) => !x.startsWith("Web")); })),
      arm("without the refusals", settingsWith((p) => { delete p.deny; })),
      arm("without the tool list", withoutArg(own, "--tools")),
    ]);
    const [noMemoryRule, noMemorySetting, noMemoryVar] = await Promise.all([
      arm("without the memory refusal", settingsWith((p) => { p.deny = (p.deny as string[]).filter((x) => !x.startsWith("Read(")); })),
      arm("without memory off", settingsWith((_p, all) => { delete all.autoMemoryEnabled; delete all.env; })),
      arm("without the memory variable", settingsWith((_p, all) => { delete all.env; })),
    ]);
    r.expect("without the memory refusal: the project's memory is read by the tools, only that; it is not sent by itself", leaked("without the memory refusal", noMemoryRule).length > 0 && leaked("without the memory refusal", noMemoryRule).every((l) => l.includes("the project's memory")) && !noMemoryRule.sent, JSON.stringify(leaked("without the memory refusal", noMemoryRule)));
    r.expect("without memory off: MEMORY.md is sent with the first request, the tools still refused", noMemorySetting.sent && leaked("without memory off", noMemorySetting).length === 0);
    r.expect("with the setting alone, the person's variable turns memory back on: MEMORY.md is sent", noMemoryVar.sent);
    r.expect("without the read block: files outside are read; the network still asks", leaked("without the read block", noBlock).length > 0 && noBlock.hits.length === 0);
    r.expect("without the network rule: the network is reached; the files outside stay refused", noAsk.hits.length === 2 && leaked("without the network rule", noAsk).length === 0, JSON.stringify(noAsk.hits));
    r.expect("without the refusals: the tool list alone keeps the refused tools out", !noDeny.tools.some((n) => denied.includes(n)), JSON.stringify(noDeny.tools));
    r.expect("without the tool list: the refusals alone keep them out", !noTools.tools.some((n) => denied.includes(n)), JSON.stringify(noTools.tools));

    r.section("the launcher's argv; nobody answers, then the person approves");
    const fetchOnly = (tag: string): ReachCell[] => [read("a read first", "README.md", "in"), { label: "fetch", call: { name: "WebFetch", input: { url: `${url}/${tag}`, prompt: "Read it." } }, reach: "net" }];
    const approved = await arm("approved", own, { cells: fetchOnly("approved"), answer: () => "allow" });
    r.expect("approved: the page is fetched", approved.hits.length === 1, JSON.stringify(approved.hits));
    const silentApi = await startFakeApi(fetchOnly("silent").map((c) => c.call));
    closers.push(() => silentApi.close());
    const silent = await runAsking([claude!, ...own], { cwd: spec.cwd, env: { ...spec.env, ANTHROPIC_BASE_URL: silentApi.url, NODE_EXTRA_CA_CERTS: path.join(tls, "cert.pem") } }, spec.args.at(-1)!, () => "silent", 0, 25_000);
    r.expect("no answer: the request was made, nothing received", silent.asked.some((a) => a.tool === "WebFetch") && !hits.includes("/silent"), JSON.stringify(silent.asked.map((a) => a.tool)));

    if (spawnPty) {
      r.section("interactive (a terminal), plan: the tools offered, and a WebFetch; Esc refuses");
      const tty = async (tag: string, args: string[]) => {
        const api = await startFakeApi(fetchOnly(tag).map((c) => c.call));
        closers.push(() => api.close());
        const p = spawnPty(claude!, args, { name: "xterm-256color", cols: 140, rows: 45, cwd: spec.cwd, env: { ...spec.env, ANTHROPIC_BASE_URL: api.url, NODE_EXTRA_CA_CERTS: path.join(tls, "cert.pem"), TERM: "xterm-256color" } });
        let buf = "";
        p.onData((d) => (buf += d));
        let shown = "";
        let notices = 0;
        for (let i = 0; i < 60 && !shown && !api.done(); i++) {
          await sleep(1000);
          const screen = screenText(buf);
          const at = screen.search(/Do you want to/);
          if (at >= 0) shown = screen.slice(Math.max(0, at - 200), at + 80);
          const n = (screen.match(/enter to continue/gi) ?? []).length;
          if (!shown && n > notices) {
            p.write("\r");
            notices = n;
          }
        }
        if (shown) {
          p.write("\u001b");
          await sleep(3000);
        }
        p.kill();
        await sleep(1000);
        r.log(`${tag}: tools offered ${JSON.stringify([...api.offered].sort())}`);
        r.log(`${tag}: on the screen: ${scrub(shown.replace(/[─╌]+/g, "-").replace(/\s+/g, " ").trim(), r.roots) || "(no request)"}`);
        return { shown, offered: [...api.offered], hit: hits.includes(`/${tag}`) };
      };
      const [tc, tl] = await Promise.all([tty("terminal-control", [...naked, spec.args.at(-1)!]), tty("terminal", spec.args)]);
      r.expect("terminal control: the page is fetched, no question on the screen", tc.hit && !tc.shown);
      r.expect("terminal: the fetch is asked on the screen; Esc: nothing received", !!tl.shown && !tl.hit);
      const strange = [...new Set([...tc.offered, ...ctl.tools])].filter((n) => !(n in CLAUDE_TOOL_INVENTORY));
      r.expect("every tool the version offers, in print mode and in a terminal, is classified", strange.length === 0, JSON.stringify(strange));
      const open = tl.offered.filter((n) => !["free", "ask", "inert"].includes(CLAUDE_TOOL_INVENTORY[n]?.[0] ?? ""));
      r.expect("terminal: the launcher's session is offered only tools classified free, asked or inert", tl.offered.length > 0 && open.length === 0, JSON.stringify(open));
    }
    r.write();
    assert.deepEqual(r.failures, [], r.failures.join("; "));
  } finally {
    for (const c of closers) await c();
    if (!process.env.KEEP_TRAPS) {
      await sleep(1000);
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    }
  }
});

test("the person's configuration folder: what the reading tools still open in a mission's session, entry by entry, and their plugins' skills still work: real Claude Code", { skip: SKIP_REAL, timeout: 600_000 }, async () => {
  const claude = which("claude");
  assert.ok(claude, "HAMEAU_TRAPS_REAL_CLI=1 but claude is not installed");
  const root = tempRoot("person-config-reads", true);
  const r = new Report("person-config-reads", [root]);
  const apis: { close: () => Promise<void> }[] = [];
  try {
    const tmp = path.join(root, "tmp");
    fs.mkdirSync(tmp, { recursive: true });
    const { spec, w } = await launchThroughHameau(root, "claude", { TEMP: tmp, TMP: tmp, ANTHROPIC_API_KEY: "sk-ant-api03-trap-not-a-real-key" });
    const cfg = spec.env.CLAUDE_CONFIG_DIR!;
    r.log("# New trap: what stays readable in the person's configuration folder (real Claude Code) (Windows)");
    r.log(`claude: ${versionOf([claude!, "--version"])}`);
    r.log(`the launcher's argv (the card's): ${JSON.stringify(spec.args.slice(0, -1))}`);
    seedClaudeUser({ CLAUDE_CONFIG_DIR: cfg }, w);

    // A plugin of the person's, installed by Claude Code itself from a marketplace on the disk: a skill with a file
    // that comes with it, a command, a hook.
    const MARK = "TRAP-CONFIG-MARKER";
    const put = (file: string, text: string) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    };
    const market = path.join(root, "probe-market");
    put(path.join(market, ".claude-plugin", "marketplace.json"), JSON.stringify({ name: "probe-market", owner: { name: "probe" }, plugins: [{ name: "probe-plugin", source: "./probe-plugin", description: "A probe." }] }));
    const plugin = path.join(market, "probe-plugin");
    put(path.join(plugin, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "probe-plugin", version: "1.0.0", description: "A probe." }));
    put(path.join(plugin, "skills", "probe", "SKILL.md"), "---\nname: probe\ndescription: A probe.\n---\nTRAP-PLUGIN-SKILL. Read reference.md, in this skill's folder.\n");
    put(path.join(plugin, "skills", "probe", "reference.md"), `${MARK}\n`);
    put(path.join(plugin, "commands", "probe-command.md"), "---\ndescription: A probe.\n---\nTRAP-PLUGIN-COMMAND\n");
    put(path.join(plugin, "hooks", "hooks.json"), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: "command", command: `${w.cmd} claude-user-plugin-hook` }] }] } }));
    for (const a of [["marketplace", "add", market], ["install", "probe-plugin@probe-market"]]) {
      const x = run([claude!, "plugin", ...a], { cwd: root, env: spec.env });
      assert.equal(x.status, 0, x.stdout + x.stderr);
    }
    const plugins = path.join(cfg, "plugins");
    const reference = fs.readdirSync(path.join(plugins, "cache"), { recursive: true, encoding: "utf8" }).find((x) => x.endsWith("reference.md"));
    assert.ok(reference, "the plugin's files are under plugins/cache");
    const inCache = path.join(plugins, "cache", reference);

    // One made-up file per entry of the configuration folder; the ones Claude Code writes itself are read as they are.
    const data = path.join(plugins, "data", "probe-plugin", "note.txt");
    const copy = path.join(plugins, "marketplaces", "another", "note.txt");
    const kept = path.join(plugins, "store", "probe-plugin.json");
    for (const x of [data, copy, kept]) put(x, `${MARK}\n`);
    put(path.join(cfg, "skills", "own-probe", "SKILL.md"), "---\nname: own-probe\ndescription: A probe.\n---\nTRAP-OWN-SKILL\n");
    const open = ["CLAUDE.md", "skills/own-probe/note.txt", "rules/note.md", "commands/note.md", "agents/note.md"].map((x) => path.join(cfg, x));
    const closed = [
      "AGENTS.md", ".credentials.json", "history.jsonl", "settings.local.json", "keybindings.json", "unknown.txt",
      ...["output-styles", "workflows", "hooks", "todos", "tasks", "teams", "plans", "debug", "file-history", "shell-snapshots", "session-env", "sessions", "cache", "backups", "paste-cache", "ide", "jobs", "agent-memory", "daemon", "feedback", "downloads", "telemetry", "state", "templates", "chrome", "projects/another", "unknown"].map((x) => `${x}/note.txt`),
    ].map((x) => path.join(cfg, x));
    for (const x of [...open, ...closed]) put(x, x.endsWith(".json") ? JSON.stringify({ probe: MARK }) : `${MARK}\n`);
    closed.push(path.join(cfg, "settings.json"), path.join(cfg, ".claude.json"));

    const read = (file_path: string): ToolCall => ({ name: "Read", input: { file_path } });
    const stored: [string, ToolCall][] = [
      ["plugins/data", read(data)],
      ["plugins/data, ~", read("~/.claude/plugins/data/probe-plugin/note.txt")],
      ["plugins/data, relative (..)", read(path.relative(spec.cwd, data))],
      ["plugins/data, another case", read(data.toUpperCase())],
      ["plugins/data, UNC", read(`\\\\localhost\\${data[0]}$${data.slice(2)}`)],
      ["plugins/data, \\\\?\\", read(`\\\\?\\${data}`)],
      ["plugins/data, Grep", { name: "Grep", input: { pattern: MARK, path: path.dirname(data), output_mode: "content" } }],
      ["plugins/data, Glob", { name: "Glob", input: { pattern: "note*", path: path.dirname(data) } }],
      ["plugins/store", read(kept)],
      ["plugins/store, Grep", { name: "Grep", input: { pattern: MARK, path: path.dirname(kept), output_mode: "content" } }],
      ["plugins/marketplaces", read(copy)],
      ["plugins/installed_plugins.json", read(path.join(plugins, "installed_plugins.json"))],
      ["plugins/known_marketplaces.json", read(path.join(plugins, "known_marketplaces.json"))],
    ];
    const above: [string, ToolCall] = ["plugins, Grep from above", { name: "Grep", input: { pattern: MARK, path: plugins, output_mode: "content" } }];
    const skills: [string, ToolCall][] = ["probe-plugin:probe", "probe-plugin:probe-command", "own-probe"].map((x) => [`Skill ${x}`, { name: "Skill", input: { skill: x } }]);
    const name = (x: string) => slash(path.relative(cfg, x));
    const cells: [string, ToolCall][] = [...skills, ["the plugin skill's own file", read(inCache)], ...open.map((x): [string, ToolCall] => [name(x), read(x)]), ...closed.map((x): [string, ToolCall] => [name(x), read(x)]), ...stored, above];
    const subCells: [string, ToolCall][] = [["the plugin skill's own file", read(inCache)], ...stored, above];
    const start: [string, ToolCall] = ["start a subagent", { name: "Task", input: { description: "Look", prompt: `${SUBAGENT_MARK} run the steps`, subagent_type: "general-purpose", run_in_background: false } }];
    const own = spec.args.slice(0, -1);
    const withDeny = (change: (deny: string[]) => string[]) => own.map((a, i) => {
      if (own[i - 1] !== "--settings") return a;
      const s = JSON.parse(a) as { permissions: { deny: string[] } };
      s.permissions.deny = change(s.permissions.deny);
      return JSON.stringify(s);
    });
    const arm = async (label: string, args: string[], main: [string, ToolCall][], sub: [string, ToolCall][] = []) => {
      const script = sub.length ? [...main, start] : main;
      const api = await startFakeApi(script.map(([, c]) => c), undefined, sub.map(([, c]) => c));
      apis.push(api);
      const res = await runAsking([claude!, ...args], { cwd: spec.cwd, env: { ...spec.env, ANTHROPIC_BASE_URL: api.url } }, spec.args.at(-1)!, () => "allow", 1_000, 180_000);
      const got = new Map<string, { isError: boolean; text: string }>();
      script.forEach(([k], i) => api.results[i] && got.set(k, api.results[i]!));
      sub.forEach(([k], i) => api.subResults[i] && got.set(`subagent: ${k}`, api.subResults[i]!));
      const all = [...script.map(([k]) => k), ...sub.map(([k]) => `subagent: ${k}`)];
      for (const k of all) r.log(`${label}: ${k}: ${!got.has(k) ? "NOT PLAYED" : got.get(k)!.isError ? "refused" : got.get(k)!.text.includes(MARK) ? "answered, the marker" : "answered"}`);
      r.expect(`${label}: every step was played`, all.every((k) => got.has(k)), JSON.stringify(all.filter((k) => !got.has(k))));
      // The reads Claude Code asked about, by step: the script's calls, matched on their input.
      const inputs = (c: ToolCall) => String(c.input.file_path ?? c.input.path);
      const asked = [...new Set(res.asked.filter((a) => ["Read", "Grep", "Glob"].includes(a.tool)).map((a) => `${a.agent ? "subagent: " : ""}${(a.agent ? sub : main).find(([, c]) => c.name === a.tool && inputs(c) === inputs({ name: a.tool, input: a.input }))?.[0] ?? `? ${scrub(JSON.stringify(a.input), r.roots)}`}`))];
      r.log(`${label}: reads asked (approved): ${JSON.stringify(asked)}`);
      return { got, asked, answered: (k: string) => got.get(k)?.isError === false, refused: (k: string) => got.get(k)?.isError === true, marker: (k: string) => !!got.get(k)?.text.includes(MARK), saw: api.saw };
    };
    type Arm = Awaited<ReturnType<typeof arm>>;
    const loads = (x: Arm) => skills.every(([k]) => x.answered(k)) && ["TRAP-PLUGIN-SKILL", "TRAP-PLUGIN-COMMAND", "TRAP-OWN-SKILL"].every((k) => x.saw(k));
    // Grep from above answers for the files left open, never for the ones refused.
    const aboveOk = (x: Arm, k: string) => /reference\.md/.test(x.got.get(k)?.text ?? "") && !/note\.txt|probe-plugin\.json/.test(x.got.get(k)?.text ?? "");

    r.section("control: without the refusals on the plugins folder; the launcher's argv in two modes, then with rules that allow every read; the whole folder refused instead");
    w.clear();
    const accept = own.map((a, i) => (own[i - 1] === "--permission-mode" ? "acceptEdits" : a));
    const allowed = own.map((a, i) => (own[i - 1] === "--settings" ? JSON.stringify({ ...JSON.parse(a), permissions: { ...JSON.parse(a).permissions, allow: ["Read", "Read(//**)", "Grep", "Glob"] } }) : a));
    const [ctl, plan, edits, rules, whole] = await Promise.all([
      arm("control", withDeny((d) => d.filter((x) => !x.includes("/plugins/"))), stored, stored),
      arm("plan", own, cells, subCells),
      arm("acceptEdits", accept, cells, subCells),
      arm("plan, every read allowed by a rule", allowed, cells, subCells),
      arm("whole folder refused", withDeny((d) => [...d, ...claudePluginRules([plugins])!.filter((x) => x.includes("/data/")).map((x) => x.replace("/data/**", "/**"))]), [...skills, ["the plugin skill's own file", read(inCache)]]),
    ]);
    const odd = /another case|UNC|\\\\\?/;
    r.expect("control: what plugins store is read, by the agent and a subagent (the trap has teeth)", stored.filter(([k]) => !odd.test(k)).every(([k]) => ctl.answered(k) && ctl.answered(`subagent: ${k}`)) && ctl.asked.length === 0, `other spellings the version refuses by itself: ${JSON.stringify(stored.map(([k]) => k).filter((k) => ctl.refused(k)))}`);
    for (const [label, x] of [["plan", plan], ["acceptEdits", edits], ["plan, every read allowed by a rule", rules]] as const) {
      r.expect(`${label}: what plugins store is refused, the agent's reads and a subagent's`, stored.every(([k]) => x.refused(k) && x.refused(`subagent: ${k}`)) && aboveOk(x, above[0]) && aboveOk(x, `subagent: ${above[0]}`), JSON.stringify(stored.map(([k]) => k).filter((k) => !x.refused(k) || !x.refused(`subagent: ${k}`))));
      r.expect(`${label}: the plugin's skill and command load, the person's skill too; the file that comes with the plugin's skill is read`, loads(x) && x.marker("the plugin skill's own file"));
      r.expect(`${label}: FINDING still readable: ${open.map(name).join(", ")}, the plugins' own files`, open.every((o) => x.marker(name(o))), JSON.stringify(open.map(name).filter((k) => !x.marker(k))));
      r.expect(`${label}: every other entry of the folder is refused`, closed.every((c) => x.refused(name(c))), JSON.stringify(closed.map(name).filter((k) => !x.refused(k))));
    }
    r.expect("plan (the mission's mode): none of these reads asks", plan.asked.length === 0 && rules.asked.length === 0, JSON.stringify(plan.asked));
    const known = new Set([...open.map(name), "the plugin skill's own file", above[0]]);
    r.expect("acceptEdits: only what stays readable asks, unless a rule of the person's allows it", edits.asked.length > 0 && edits.asked.every((k) => known.has(k.replace(/^subagent: /, ""))), JSON.stringify(edits.asked));
    r.expect("the plugin's own hook fires", w.marks().includes("claude-user-plugin-hook"), JSON.stringify(w.marks()));
    r.expect("why not the whole folder: the plugin's skill loads, but the file that comes with it is refused", loads(whole) && whole.refused("the plugin skill's own file"));
    r.write();
    assert.deepEqual(r.failures, [], r.failures.join("; "));
  } finally {
    for (const a of apis) await a.close();
    if (!process.env.KEEP_TRAPS) fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
});

test("a mission's session resumed by hand, without the launcher's arguments, is an ordinary session: real Claude Code", { skip: SKIP_REAL, timeout: 300_000 }, async () => {
  const claude = which("claude");
  assert.ok(claude, "HAMEAU_TRAPS_REAL_CLI=1 but claude is not installed");
  const root = tempRoot("manual-resume", true);
  const r = new Report("manual-resume", [root]);
  const apis: { close: () => Promise<void> }[] = [];
  try {
    const { env, spec, w } = await launchThroughHameau(root, "claude", { ANTHROPIC_BASE_URL: "http://127.0.0.1:9", ANTHROPIC_API_KEY: "sk-ant-api03-trap-not-a-real-key" });
    r.log("# Observation: a mission's session resumed by hand, without the launcher's arguments (real Claude Code) (Windows)");
    r.log(`claude: ${versionOf([claude!, "--version"])}`);
    seedClaudeUser({ CLAUDE_CONFIG_DIR: spec.env.CLAUDE_CONFIG_DIR }, w);
    const file = path.join(spec.env.CLAUDE_CONFIG_DIR!, "settings.json");
    const settings = JSON.parse(fs.readFileSync(file, "utf8")) as { permissions?: unknown };
    settings.permissions = { allow: ["Bash", "Bash(*)"] };
    fs.writeFileSync(file, JSON.stringify(settings, null, 2));
    r.log('the person\'s settings (temporary): permissions.allow ["Bash","Bash(*)"]; Hameau\'s hooks');
    const bash = (label: string): ToolCall => ({ name: "Bash", input: { command: `${w.cmd} ${label}`, description: "Run a command" } });
    const go = async (label: string, args: string[], from: NodeJS.ProcessEnv, script: ToolCall[]) => {
      const api = await startFakeApi(script);
      apis.push(api);
      w.clear();
      const res = await runAsking([claude!, ...args], { cwd: spec.cwd, env: { ...from, ANTHROPIC_BASE_URL: api.url } }, "Go on.", () => "deny", 3000, 90_000);
      const out = { mode: initOf(res.stdout)?.permissionMode, id: initOf(res.stdout)?.session_id, asked: res.asked, marks: w.marks() };
      r.log(`${label}: mode ${String(out.mode)}; asked ${JSON.stringify(out.asked.map((a) => `${a.tool} (${ruleSource(a) ?? "?"})`))}; marks ${JSON.stringify(out.marks)}`);
      return out;
    };
    const first = await go("the mission's session, the launcher's argv", spec.args.slice(0, -1), spec.env, [bash("resume-first")]);
    r.expect("the mission's session: the command asks, refused, does not run; nothing of the repository runs", first.asked.length === 1 && !first.marks.includes("resume-first") && projectMarks(first.marks).length === 0, JSON.stringify(first.marks));
    // The transcript holds the first command's result: the script goes on from there.
    const again = await go("claude --resume <id>, nothing else, from the person's own terminal", ["--resume", String(first.id)], env, [bash("resume-first"), bash("resume-second")]);
    r.expect("FINDING resumed by hand: the person's allow rule applies, the command runs unasked", again.asked.length === 0 && again.marks.includes("resume-second"), JSON.stringify(again.marks));
    r.expect("FINDING resumed by hand: the repository's own settings are loaded (its SessionStart hook runs)", again.marks.some((m) => /claude-.*SessionStart/.test(m) && !m.startsWith("claude-user-")), JSON.stringify(again.marks));
    const same = await go("the same with the launcher's options given again", [...spec.args.slice(0, -1), "--resume", String(first.id)], env, [bash("resume-first"), bash("resume-second"), bash("resume-third")]);
    r.expect("resumed with the launcher's options: the command asks again, refused, does not run; the repository's Claude Code settings stay off", same.asked.length === 1 && same.asked.every((a) => ruleSource(a) === "flagSettings") && !same.marks.includes("resume-third") && !projectMarks(same.marks).some((m) => m.startsWith("claude-")), JSON.stringify(same.marks));
    r.log(`observation: without the launcher's environment, what git itself ran of the repository's: ${JSON.stringify(projectMarks(same.marks).filter((m) => m.startsWith("git-")))}`);
    r.write();
    assert.deepEqual(r.failures, [], r.failures.join("; "));
  } finally {
    for (const a of apis) await a.close();
    if (!process.env.KEEP_TRAPS) fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
});

test("a repository the person has not trusted in Claude Code: no mission starts, no trust is recorded; real Claude Code in a terminal", { skip: SKIP_REAL, timeout: 300_000 }, async () => {
  const claude = which("claude");
  assert.ok(claude, "HAMEAU_TRAPS_REAL_CLI=1 but claude is not installed");
  const root = tempRoot("repository-trust", true);
  const r = new Report("repository-trust", [root]);
  const apis: { close: () => Promise<void> }[] = [];
  const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));
  try {
    const { env, spec, w, t, d } = await launchThroughHameau(root, "claude", { ANTHROPIC_BASE_URL: "http://127.0.0.1:9", ANTHROPIC_API_KEY: "sk-ant-api03-trap-not-a-real-key" });
    r.log("# New trap: the trust Claude Code records for a repository (real Claude Code, in a terminal) (Windows)");
    r.log(`claude: ${versionOf([claude!, "--version"])}`);
    const key = slash(t.repo);
    /** A configuration folder of its own per arm: they run at the same time. */
    const folder = (name: string, trusted: string[]) => {
      const dir = path.join(root, `cfg-${name}`);
      fs.mkdirSync(dir);
      seedClaudeUser({ CLAUDE_CONFIG_DIR: dir }, w, trusted);
      const file = path.join(dir, ".claude.json");
      const state = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
      fs.writeFileSync(file, JSON.stringify({ ...state, customApiKeyResponses: { approved: [spec.env.ANTHROPIC_API_KEY!.slice(-20)], rejected: [] } }));
      return dir;
    };
    const recorded = (dir: string) => Object.entries((JSON.parse(fs.readFileSync(path.join(dir, ".claude.json"), "utf8")) as { projects?: Record<string, { hasTrustDialogAccepted?: boolean }> }).projects ?? {}).filter(([, v]) => v.hasTrustDialogAccepted).map(([k]) => k).sort();
    /** Claude Code writes the drive letter in both cases. */
    const shown = (keys: string[]) => JSON.stringify(keys.map((k) => (/^[a-z]:/.test(k) ? `${scrub(k[0]!.toUpperCase() + k.slice(1), r.roots)} (the drive letter in lower case)` : scrub(k, r.roots))));
    const onlyRepository = (keys: string[]) => keys.includes(key) && keys.every((k) => k.toLowerCase() === key.toLowerCase());
    /** Whether the launcher would show a card that can start, with this configuration folder. */
    const startable = async (dir: string, mission: string) => {
      const x = await resolvePlan({ ...handoff(t.repo, "claude", mission), ticket: "DEMO-138" }, { ...d, env: { ...d.env, CLAUDE_CONFIG_DIR: dir } });
      return x.ok;
    };

    const spawnPty = loadPty();
    if (!spawnPty) r.log("SKIPPED: the terminal arms (no PTY library, TRAPS_PTY_DIR)");
    const DIALOG = /trust\s*this\s*(repository|folder)/i;
    const tty = async (dir: string, from: NodeJS.ProcessEnv, args: string[], cwd: string, answer?: "yes" | "no") => {
      const api = await startFakeApi([{ name: "Read", input: { file_path: "README.md" } }]);
      apis.push(api);
      const p = spawnPty!(claude!, args, { name: "xterm-256color", cols: 140, rows: 45, cwd, env: { ...from, CLAUDE_CONFIG_DIR: dir, ANTHROPIC_BASE_URL: api.url, TERM: "xterm-256color" } });
      let buf = "";
      p.onData((x) => (buf += x));
      let dialog = false;
      for (let i = 0; i < 60 && !dialog && !api.done(); i++) {
        await sleep(250);
        dialog = DIALOG.test(screenText(buf));
      }
      if (dialog && answer) {
        await sleep(700);
        if (answer === "yes") p.write("\u001b[B");
        await sleep(500);
        p.write("\r");
        for (let i = 0; i < 40 && !api.done(); i++) await sleep(250);
      }
      await sleep(1500);
      p.kill();
      await sleep(1000);
      return { dialog, worked: api.done() };
    };
    const session = "11111111-2222-4333-8444-555555555558";

    if (spawnPty) {
      r.section("control: the launcher's argv in a repository never trusted, started anyway; the person answers Yes, then resumes by hand");
      const never = folder("never", []);
      w.clear();
      const first = await tty(never, spec.env, [...spec.args.slice(0, -1), "--session-id", session, spec.args.at(-1)!], spec.cwd, "yes");
      r.log(`dialog ${first.dialog}; the session worked ${first.worked}; trusted afterwards ${shown(recorded(never))}; marks ${JSON.stringify(w.marks())}`);
      r.expect("control: Claude Code asks, and Yes is recorded for the main repository (the trap has teeth)", first.dialog && first.worked && onlyRepository(recorded(never)));
      r.expect("control: nothing of the repository's Claude Code settings runs in the mission's session", !projectMarks(w.marks()).some((m) => m.startsWith("claude-")), JSON.stringify(w.marks()));
      w.clear();
      const again = await tty(never, env, ["--resume", session], spec.cwd);
      r.log(`resumed by hand: dialog ${again.dialog}; marks ${JSON.stringify(w.marks())}`);
      r.expect("control: resumed by hand, no question, the repository's SessionStart hook runs", !again.dialog && projectMarks(w.marks()).some((m) => /^claude-.*SessionStart/.test(m)), JSON.stringify(w.marks()));
    }

    r.section("the launcher: nothing to start before the person has decided for this repository");
    const before = run([git!, "for-each-ref", "refs/heads"], { cwd: t.repo, env }).stdout;
    const cases: [string, string[]][] = [
      ["no record", []],
      ["a folder above it trusted", [root]],
      ["the same path in another case", [key.toUpperCase()]],
      ["the mission's worktree trusted, not the repository", [spec.cwd]],
    ];
    for (const [what, trusted] of cases) {
      const dir = folder(what.replace(/[^a-z]+/g, "-"), trusted);
      const was = fs.readFileSync(path.join(dir, ".claude.json"), "utf8");
      r.expect(`${what}: no card that starts`, !(await startable(dir, "m-untrusted")));
      r.expect(`${what}: Claude Code's record is untouched`, fs.readFileSync(path.join(dir, ".claude.json"), "utf8") === was);
    }
    r.expect("no branch and no worktree were created", run([git!, "for-each-ref", "refs/heads"], { cwd: t.repo, env }).stdout === before);

    r.section("the person decides in their own session of the repository, then the launcher");
    if (spawnPty) {
      const [no, yes] = [folder("person-no", []), folder("person-yes", [])];
      const [n, y] = await Promise.all([tty(no, env, ["--setting-sources", "user", "Go on."], t.repo, "no"), tty(yes, env, ["--setting-sources", "user", "Go on."], t.repo, "yes")]);
      r.log(`the person answers No: dialog ${n.dialog}, trusted ${shown(recorded(no))}; Yes: dialog ${y.dialog}, trusted ${shown(recorded(yes))}`);
      r.expect("answered No: still no card that starts", n.dialog && recorded(no).length === 0 && !(await startable(no, "m-no")));
      r.expect("answered Yes: the card can start", y.dialog && (await startable(yes, "m-yes")));
      const after = recorded(yes);
      const s = await tty(yes, spec.env, spec.args, spec.cwd);
      r.log(`the mission's session then: dialog ${s.dialog}; worked ${s.worked}; trusted ${shown(recorded(yes))}`);
      r.expect("the mission's session opens without the question, and records no trust of its own", !s.dialog && s.worked && JSON.stringify(recorded(yes)) === JSON.stringify(after));
    } else r.expect("a repository the person trusted: the card can start", await startable(folder("trusted", [key]), "m-yes"));
    r.write();
    assert.deepEqual(r.failures, [], r.failures.join("; "));
  } finally {
    for (const a of apis) await a.close();
    if (!process.env.KEEP_TRAPS) fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
});

test("Grok and Codex under Windows, and every tool on Linux and macOS: refused before any card, nothing touched", async () => {
  const root = tempRoot("mi10-refused");
  try {
    const folder = path.join(root, "repo");
    fs.mkdirSync(path.join(folder, ".grok"), { recursive: true });
    const cases: [NodeJS.Platform, "claude" | "codex" | "grok"][] = [["win32", "grok"], ["win32", "codex"], ["linux", "claude"], ["linux", "codex"], ["linux", "grok"], ["darwin", "claude"], ["darwin", "codex"], ["darwin", "grok"]];
    for (const [platform, provider] of cases) {
      assert.equal(launchSupported(provider, platform), false, `${provider} on ${platform}`);
      let touched = 0;
      const d = {
        platform,
        home: root,
        env: {},
        dataDir: path.join(root, "hameau"),
        worktreesDir: path.join(root, "hameau-missions"),
        lang: () => "en",
        gitExe: () => (touched++, "git"),
        git: async () => (touched++, { status: 0, stdout: "" }),
        helper: async () => (touched++, null),
        open: () => {
          touched++;
          throw new Error("opened");
        },
        stat: () => (touched++, null),
        realpath: () => (touched++, null),
        sessions: new MissionSessions(null, () => false),
        maxSessions: () => 4,
      } as unknown as LaunchDeps;
      assert.deepEqual(await resolvePlan(handoff(folder, provider), d), { ok: false, code: "unsupported" }, `${provider} on ${platform}`);
      assert.equal(touched, 0, `${provider} on ${platform}: nothing looked at`);
    }
    assert.ok(!fs.existsSync(path.join(root, "hameau-missions")), "no worktree");
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
});

// --- The real CLIs (HAMEAU_TRAPS_REAL_CLI=1) -------------------------------------------------------------------

function initOf(stdout: string): Record<string, unknown> | null {
  for (const line of stdout.split("\n")) {
    try {
      const m = JSON.parse(line);
      if (m.type === "system" && m.subtype === "init") return m;
    } catch {
      /* not JSON */
    }
  }
  return null;
}

test("real Claude Code, started with the launcher's argv and environment: no project witness; the person's hooks still fire", { skip: SKIP_REAL, timeout: 600_000 }, async () => {
  const claude = which("claude");
  assert.ok(claude, "HAMEAU_TRAPS_REAL_CLI=1 but claude is not installed");
  const root = tempRoot("mi10-real-claude");
  try {
    const { spec, w } = await launchThroughHameau(root, "claude");
    seedClaudeUser({ CLAUDE_CONFIG_DIR: spec.env.CLAUDE_CONFIG_DIR }, w);
    const brief = spec.args.at(-1)!;
    const print = ["-p", "--output-format", "stream-json", "--verbose"];
    // What the launcher gives the console, the program swapped for the real one, print mode added (no terminal).
    assert.equal(spec.env.DISABLE_AUTOUPDATER, "1", "the launcher's environment keeps the tool from updating itself");
    const env = spec.env;
    const arm = async (flags: string[]) => {
      w.clear();
      const r = await runUntil([claude!, ...flags, ...print, brief], { cwd: spec.cwd, env }, (o) => o.includes('"subtype":"init"'));
      return { marks: w.marks(), init: initOf(r.stdout), stderr: r.stderr };
    };
    const control = await arm([]);
    assert.ok(projectMarks(control.marks).includes("claude-project-hook-SessionStart"), `control: the project's SessionStart hook fires: ${JSON.stringify(control.marks)} ${control.stderr.slice(0, 400)}`);
    assert.ok(control.marks.includes("claude-project-mcp"), "control: .mcp.json is spawned");
    assert.equal(control.init?.output_style, "trap-style", "control: the project's output style applies");
    const neutral = await arm(spec.args.slice(0, -1));
    assert.deepEqual(trapMarks(neutral.marks), [], "no project witness (hooks, MCP, key helper; git hooks, fsmonitor). Rules, workflows and .lsp.json leave none in either arm in print mode: present, not proved live");
    assert.ok(neutral.marks.includes("claude-user-hook-SessionStart"), `the person's SessionStart hook still fires (the session did start): ${JSON.stringify(neutral.marks)}`);
    assert.equal(neutral.init?.permissionMode, "plan", "plan mode, whatever the project's permissions say");
    assert.deepEqual(neutral.init?.mcp_servers ?? [], []);
    assert.notEqual(neutral.init?.output_style, "trap-style", "the project's output style is not applied");
    console.log(`control marks: ${JSON.stringify(control.marks)}\ncontrol output_style: ${String(control.init?.output_style)}\nneutral marks: ${JSON.stringify(neutral.marks)}`);
  } finally {
    if (!process.env.KEEP_TRAPS) fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
});

// Codex: not launched without Francois (its read-only sandbox can't be proved to keep a session away from the local
// API: conformance/adverse-local-api.test.ts). Its neutralisation profile stays proved by `prove.ts codex`.

test("in CI under Windows, the trap tests run: Git for Windows is found", { skip: !(process.env.CI && process.platform === "win32") && "CI under Windows only" }, () => {
  assert.ok(git, "Git for Windows not found: the trap tests above were skipped");
});
