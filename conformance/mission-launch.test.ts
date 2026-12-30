// Missions, acceptance criterion 1: the trap repository runs nothing when the SHIPPED launcher
// (server/mission-launch.ts) prepares the card and starts the mission; the `post-checkout` hook is not
// triggered. Control arm: the same trap with a plain `git worktree add` does fire it, so the trap proves
// something. Real git (Git for Windows, by absolute path); the tools are empty stand-in files and the console
// is a fake: no CLI is ever started, no window opens. Temporary HOME and git global config only.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { gitCandidates, resolvePlan, WindowsMissionLauncher, type LaunchDeps } from "../server/mission-launch.ts";
import { CLAUDE_MIN_VERSION, GIT_NEUTRAL_ENV } from "../server/mission-profiles.ts";
import type { MissionHandoff } from "../server/mission-route.ts";
import { MissionSessions } from "../server/mission-sessions.ts";
import type { ConsoleSpec } from "../server/windows-launch.ts";
import { claudeArgsFor } from "./traps/claude.ts";
import { buildGitTrap } from "./traps/git.ts";
import { isolatedEnv, run, slash, tempRoot, witness } from "./traps/lib.ts";

const git = process.platform === "win32" ? gitCandidates(process.env, process.env.USERPROFILE ?? "").find((p) => fs.existsSync(p)) : undefined;
const skip = !git && "Windows with Git for Windows only (the only cells the launch matrix allows)";

/** The person already trusted this repository in Claude Code (the launcher starts nothing before that). */
const trust = (env: NodeJS.ProcessEnv, repo: string) => fs.writeFileSync(path.join(env.CLAUDE_CONFIG_DIR!, ".claude.json"), JSON.stringify({ projects: { [slash(repo)]: { hasTrustDialogAccepted: true } } }));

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
    lang: () => "fr",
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

function handoff(folder: string, provider: "claude" | "codex", mission = "m-trap"): MissionHandoff {
  return {
    link: { id: "L1", url: "https://srv.test", name: "Atelier" },
    mission,
    ticket: "DEMO-137",
    provider,
    workspace: { id: "w1", path: folder, label: "Piège", prefixes: ["DEMO"], providers: ["claude", "codex"], francois: false },
    receivedAt: 0,
    expiresAt: 600_000,
  };
}

// Claude Code only: Codex without Francois is refused before any card (server/mission-route.ts, launchSupported).
for (const provider of ["claude"] as const) {
  test(`the trap repository runs nothing through the shipped launcher (${provider}); post-checkout not triggered`, { skip }, async () => {
    const root = tempRoot(`mi7-${provider}`);
    try {
      const env = isolatedEnv(root);
      const w = witness(root);
      const t = buildGitTrap(root, w, env);

      // Control: the trap is armed.
      w.clear();
      run([git!, "worktree", "add", "-b", "control", path.join(root, "wt-control"), t.head], { cwd: t.repo, env });
      assert.ok(w.marks().includes("git-husky-post-checkout"), `control arm fires post-checkout: ${JSON.stringify(w.marks())}`);
      assert.ok(w.marks().includes("git-filter-smudge"));

      // The launcher: card, then Start.
      w.clear();
      trust(env, t.repo);
      const { d, opened } = machine(root, env, provider);
      const h = handoff(t.repo, provider);
      const plan = await resolvePlan(h, d);
      assert.ok(plan.ok, JSON.stringify(plan));
      assert.equal(plan.plan.head, t.head, "the commit shown is the local HEAD");
      assert.deepEqual(w.marks(), [], "resolving the card's plan ran nothing");
      const reports: unknown[] = [];
      await new WindowsMissionLauncher(d).start(h, plan.card.fingerprint, (s) => reports.push(s));
      assert.deepEqual(reports, ["accepted", "started"]);
      assert.deepEqual(w.marks(), [], "no hook (post-checkout included), filter, LFS, fsmonitor, submodule");
      const wt = plan.plan.worktree;
      assert.equal(fs.readFileSync(path.join(wt, "a.trap"), "utf8"), "content behind a filter\n", "checked out verbatim");
      assert.ok(fs.readFileSync(path.join(wt, "big.bin"), "utf8").startsWith("version https://git-lfs"), "LFS pointer left as is");
      assert.equal(opened.length, 1);
      assert.equal(opened[0]!.cwd, wt);
      assert.equal(run([git!, "rev-parse", "mission/DEMO-137"], { cwd: t.repo, env }).stdout.trim(), t.head);
      assert.equal(run([git!, "-c", "core.hooksPath=NUL", "rev-parse", "--abbrev-ref", "HEAD"], { cwd: t.repo, env }).stdout.trim(), "main", "the main working tree is untouched");
      assert.deepEqual(plan.plan.argv.slice(1, -1), claudeArgsFor(env));

      // A second request for the same ticket: refused before any card.
      assert.deepEqual(await resolvePlan(handoff(t.repo, provider, "m-again"), d), { ok: false, code: "branch_exists" });
      assert.deepEqual(w.marks(), []);
    } finally {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    }
  });
}

test("a partial clone: the launcher fails closed (no lazy fetch, no hook), and removes the branch", { skip }, async () => {
  const root = tempRoot("mi7-partial");
  try {
    const env = isolatedEnv(root);
    const w = witness(root);
    const t = buildGitTrap(root, w, env);
    run([git!, "-c", "core.hooksPath=NUL", "checkout", "-q", "-B", "main", "origin/main"], { cwd: t.partial, env: { ...env, GIT_NO_LAZY_FETCH: "1", GIT_LFS_SKIP_SMUDGE: "1" } });
    w.clear();
    trust(env, t.partial);
    const { d, opened } = machine(root, env, "claude");
    const h = handoff(t.partial, "claude");
    // The trap's fetch witness is an upload-pack wrapper in the repository's configuration: refused as such (git-session-v2).
    assert.deepEqual(await resolvePlan(h, d), { ok: false, code: "unsupported" }, "remote.origin.uploadpack in the repository's configuration");
    // The same witness in the person's own configuration: not the repository's, the plan resolves.
    const g = (...a: string[]) => run([git!, "-c", "core.hooksPath=NUL", ...a], { cwd: t.partial, env });
    const wrapper = g("config", "--local", "remote.origin.uploadpack").stdout.trim();
    g("config", "--local", "--unset", "remote.origin.uploadpack");
    g("config", "--global", "remote.origin.uploadpack", wrapper);
    const plan = await resolvePlan(h, d);
    if (plan.ok) {
      const reports: unknown[] = [];
      await new WindowsMissionLauncher(d).start(h, plan.card.fingerprint, (s) => reports.push(s));
      assert.deepEqual(reports, ["accepted", { failed: "worktree" }], "missing blobs: the worktree fails instead of fetching");
    } else {
      // A recent git (2.56) stops `git grep` on a missing blob, where 2.51 skips it: refused before any card.
      assert.deepEqual(plan, { ok: false, code: "unsupported" });
    }
    assert.deepEqual(w.marks(), [], "no lazy fetch, no hook");
    assert.notEqual(run([git!, "-c", "core.hooksPath=NUL", "show-ref", "--verify", "--quiet", "refs/heads/mission/DEMO-137"], { cwd: t.partial, env }).status, 0, "branch removed");
    assert.equal(opened.length, 0, "nothing launched");
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
});
