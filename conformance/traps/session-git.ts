// After the launch: the CLIs run git themselves when a session starts (status, log...), in the mission worktree,
// with the repository's own git configuration. Does that run the repository's hooks, fsmonitor or filters?
// Uses the git trap (git.ts), launched with each tool's neutralisation profile.

import fs from "node:fs";
import path from "node:path";
import { CLAUDE_NEUTRAL_ARGS, seedClaudeUser } from "./claude.ts";
import { codexNeutralArgs } from "./codex.ts";
import { buildGitTrap, GIT_NEUTRAL_ENV, gitNeutralArgs } from "./git.ts";
import { isolatedEnv, Report, run, runUntil, tempRoot, which, witness } from "./lib.ts";

export async function proveSessionGit(): Promise<Report> {
  const root = tempRoot("session-git", true);
  const r = new Report("session-git", [root]);
  r.log("# Git lancé par l'outil au démarrage / git run by the tool at session start (PLIC-26 Q5, after launch)");
  const env = isolatedEnv(root, { CODEX_API_KEY: "sk-trap-not-a-real-key", TEMP: path.join(root, "tmp"), TMP: path.join(root, "tmp") });
  fs.mkdirSync(path.join(root, "tmp"));
  const w = witness(root);
  const t = buildGitTrap(root, w, env);
  seedClaudeUser(env, w);
  const empty = path.join(root, "empty-hooks");
  fs.mkdirSync(empty);
  const wt = path.join(root, "wt-mission");
  run(["git", ...gitNeutralArgs(empty), "worktree", "add", "--no-track", "-b", "mission/DEMO-137", wt, t.head], { cwd: t.repo, env: { ...env, ...GIT_NEUTRAL_ENV } });
  r.log("trap: the git trap (hooks via core.hooksPath=.husky and .git/hooks, filter driver in .git/config, LFS driver in the global config, fsmonitor), worktree created by the neutralised sequence");

  const results: Record<string, string[]> = {};
  const claude = which("claude");
  if (claude) {
    w.clear();
    await runUntil([claude, ...CLAUDE_NEUTRAL_ARGS, "-p", "ok", "--output-format", "stream-json", "--verbose"], { cwd: wt, env, input: "" }, (o) => o.includes('"subtype":"init"'), 10_000);
    results.claude = w.marks().filter((m) => m.startsWith("git-"));
    r.log(`claude (neutralised) — git marks: ${JSON.stringify(results.claude)}`);
  }
  const codex = which("codex");
  if (codex) {
    w.clear();
    await runUntil([codex, ...codexNeutralArgs([wt, t.repo]), "exec", "--json", "ok"], { cwd: wt, env, input: "" }, (o) => o.includes("turn.started"), 8_000, 90_000);
    results.codex = w.marks().filter((m) => m.startsWith("git-"));
    r.log(`codex (neutralised) — git marks: ${JSON.stringify(results.codex)}`);
  }
  const all = Object.values(results).flat();
  r.expect("no repository hook fires from the tools' own git calls", !all.some((m) => m.includes("hooks-") || m.includes("husky-")), JSON.stringify(all));
  r.expect("no fsmonitor", !all.includes("git-fsmonitor"));
  r.log(`FINDING: clean filters configured by the person (local or global config) run when the repository's .gitattributes select them: ${JSON.stringify([...new Set(all.filter((m) => m.includes("clean")))])}`);
  r.log("They are the person's own programs (git-lfs, git-crypt...), fed with repository content: residual risk, same class as R4.");
  r.log("");
  r.log(`result: ${r.failures.length === 0 ? "PROVED" : `NOT PROVED (${r.failures.length} failure(s))`}`);
  if (!process.env.KEEP_TRAPS) fs.rmSync(root, { recursive: true, force: true });
  return r;
}
