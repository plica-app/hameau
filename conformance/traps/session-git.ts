// After the launch: the CLIs run git themselves when a session starts (status, log...), in the mission worktree,
// with the repository's own git configuration. Does that run the repository's hooks, fsmonitor or filters?
// Uses the git trap (git.ts), launched with each tool's neutralisation profile.

import fs from "node:fs";
import path from "node:path";
import { claudeArgsFor, seedClaudeUser } from "./claude.ts";
import { codexNeutralArgs } from "./codex.ts";
import { buildGitTrap, GIT_NEUTRAL_ENV, gitNeutralArgs } from "./git.ts";
import { GIT_SESSION_PROFILE, gitSessionEnv } from "../../server/mission-profiles.ts";
import { isolatedEnv, LOOPBACK_ONLY, Report, run, runUntil, tempRoot, which, witness } from "./lib.ts";

export async function proveSessionGit(): Promise<Report> {
  const root = tempRoot("session-git", true);
  const r = new Report("session-git", [root]);
  r.log("# Git lancé par l'outil au démarrage / git run by the tool at session start (PLIC-26 Q5, after launch)");
  const env = isolatedEnv(root, { ...LOOPBACK_ONLY, CODEX_API_KEY: "sk-trap-not-a-real-key", TEMP: path.join(root, "tmp"), TMP: path.join(root, "tmp") });
  fs.mkdirSync(path.join(root, "tmp"));
  const w = witness(root);
  const t = buildGitTrap(root, w, env);
  seedClaudeUser(env, w);
  const empty = path.join(root, "empty-hooks");
  fs.mkdirSync(empty);
  const wt = path.join(root, "wt-mission");
  run(["git", ...gitNeutralArgs(empty), "worktree", "add", "--no-track", "-b", "mission/DEMO-137", wt, t.head], { cwd: t.repo, env: { ...env, ...GIT_NEUTRAL_ENV } });
  r.log("trap: the git trap (hooks via core.hooksPath=.husky and .git/hooks, filter driver in .git/config, LFS driver in the global config, fsmonitor), worktree created by the neutralised sequence");
  // The session's git environment, as the launcher sets it (its empty attributes file and hooks folder).
  const attrs = path.join(root, "empty-attributes");
  fs.writeFileSync(attrs, "");
  const sessionGit = gitSessionEnv(empty, attrs);
  r.log(`each tool runs twice: without the session's git environment (control), then with it (${GIT_SESSION_PROFILE}, ${sessionGit.GIT_CONFIG_COUNT} settings)`);

  const control: string[] = [];
  const results: Record<string, string[]> = {};
  const tools: [string, string[], (o: string) => boolean][] = [];
  const claude = which("claude");
  if (claude) tools.push(["claude", [claude, ...claudeArgsFor(env), "-p", "ok", "--output-format", "stream-json", "--verbose"], (o) => o.includes('"subtype":"init"')]);
  const codex = which("codex");
  if (codex) tools.push(["codex", [codex, ...codexNeutralArgs([wt, t.repo]), "exec", "--json", "ok"], (o) => o.includes("turn.started")]);
  for (const [name, argv, started] of tools) {
    for (const [arm, armEnv] of [["control", env], ["session", { ...env, ...sessionGit }]] as const) {
      w.clear();
      await runUntil(argv, { cwd: wt, env: armEnv, input: "" }, started, name === "codex" ? 8_000 : 10_000, 90_000);
      const marks = w.marks().filter((m) => m.startsWith("git-"));
      (arm === "control" ? control : (results[name] = [])).push(...marks);
      r.log(`${name} (neutralised, ${arm === "control" ? "without the session's git environment" : "with the session's git environment"}) — git marks: ${JSON.stringify(marks)}`);
    }
  }
  r.log(`control: what the tools' own git calls run without it (the person's and the repository's clean filters): ${JSON.stringify([...new Set(control)])}`);
  const all = Object.values(results).flat();
  r.expect("no repository hook fires from the tools' own git calls", !all.some((m) => m.includes("hooks-") || m.includes("husky-")), JSON.stringify(all));
  r.expect("no fsmonitor", !all.includes("git-fsmonitor"));
  r.expect("with the session's git environment, no filter either (the person's or the repository's): the tree's attributes are not read", all.length === 0, JSON.stringify(all));
  r.log("");
  r.log(`result: ${r.failures.length === 0 ? "PROVED" : `NOT PROVED (${r.failures.length} failure(s))`}`);
  if (!process.env.KEEP_TRAPS) fs.rmSync(root, { recursive: true, force: true });
  return r;
}
