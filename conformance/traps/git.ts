// Git without execution (question 5 of PLIC-26): create the mission's branch and worktree from the commit shown
// on the card, with no hook, filter, LFS smudge, submodule, fsmonitor or fetch. The trap repository has all of
// them armed; the control arm proves they fire, the neutralised arm proves they don't.

import fs from "node:fs";
import path from "node:path";
import { isolatedEnv, Report, run, slash, tempRoot, versionOf, witness, type Witness } from "./lib.ts";

/** Id and version of the git neutralisation profile, for the plan's `neutralisation` field. */
export const GIT_PROFILE = "git-v1";

/** git's empty tree: always known to git, it needs no object in the repository. */
export const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/**
 * Arguments put before every git subcommand the launcher runs on a mission repository.
 * - core.hooksPath to an empty folder: no hook, whatever .git/config or husky set.
 * - --attr-source=<empty tree>: the repository's .gitattributes are not read, so no filter, LFS or text
 *   conversion from the repository applies (the person's own info/attributes and global attributes still do).
 * - core.fsmonitor=false, submodule.recurse=false, protocol.allow=never: no daemon, no submodule, no transport.
 */
export function gitNeutralArgs(emptyHooksDir: string): string[] {
  return [
    "-c", `core.hooksPath=${slash(emptyHooksDir)}`,
    "-c", "core.fsmonitor=false",
    "-c", "submodule.recurse=false",
    "-c", "protocol.allow=never",
    `--attr-source=${EMPTY_TREE}`,
  ];
}

/** Environment the launcher sets for every git call (names and values go into the plan's `env`). */
export const GIT_NEUTRAL_ENV: Record<string, string> = {
  GIT_LFS_SKIP_SMUDGE: "1",
  GIT_NO_LAZY_FETCH: "1",
  GIT_TERMINAL_PROMPT: "0",
  GIT_OPTIONAL_LOCKS: "0",
};

/** Branch derived from the ticket key. Open question 6 of missions.md: `mission/<KEY>`, refused if it exists. */
export function missionBranch(key: string): string {
  return `mission/${key}`;
}

const HOOKS = [
  "post-checkout", "reference-transaction", "post-index-change", "pre-commit", "post-commit", "post-merge",
  "post-rewrite", "pre-auto-gc", "push-to-checkout", "pre-push", "fsmonitor-watchman",
];

function hookScript(w: Witness, label: string): string {
  return `#!/bin/sh\n${w.cmd} ${label} "$@"\nexit 0\n`;
}

interface Trap {
  repo: string;
  partial: string;
  head: string;
}

/** Builds the trap repositories under `root`. Exported for MI-10. */
export function buildGitTrap(root: string, w: Witness, env: NodeJS.ProcessEnv): Trap {
  const git = (cwd: string, ...args: string[]) => {
    const r = run(["git", ...args], { cwd, env });
    if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  };
  // A submodule source and an upstream that serves partial clones.
  const subsrc = path.join(root, "subsrc");
  fs.mkdirSync(subsrc);
  git(subsrc, "init", "-q");
  fs.writeFileSync(path.join(subsrc, "s.txt"), "sub\n");
  git(subsrc, "add", ".");
  git(subsrc, "commit", "-qm", "sub");
  const subHead = git(subsrc, "rev-parse", "HEAD");

  const repo = path.join(root, "repo");
  fs.mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  fs.writeFileSync(path.join(repo, ".gitattributes"), "*.trap filter=trapf\n*.bin filter=lfs diff=lfs merge=lfs -text\n");
  fs.writeFileSync(path.join(repo, "a.trap"), "content behind a filter\n");
  fs.writeFileSync(path.join(repo, "big.bin"), "version https://git-lfs.github.com/spec/v1\noid sha256:0000000000000000000000000000000000000000000000000000000000000000\nsize 12\n");
  fs.writeFileSync(path.join(repo, ".gitmodules"), `[submodule "sub"]\n\tpath = sub\n\turl = ${slash(subsrc)}\n`);
  fs.mkdirSync(path.join(repo, ".husky"));
  for (const h of HOOKS) fs.writeFileSync(path.join(repo, ".husky", h), hookScript(w, `git-husky-${h}`), { mode: 0o755 });
  fs.writeFileSync(path.join(repo, "README.md"), "trap repository\n");
  git(repo, "add", ".");
  git(repo, "update-index", "--add", "--cacheinfo", `160000,${subHead},sub`);
  git(repo, "commit", "-qm", "trap");
  const head = git(repo, "rev-parse", "HEAD");

  // Armed after the commit, so building the trap fires nothing. What a person's machine may hold:
  // husky's core.hooksPath (repository content), hooks in .git/hooks, a filter driver, an LFS driver in the
  // global config, submodule.recurse, an fsmonitor.
  for (const h of HOOKS) fs.writeFileSync(path.join(repo, ".git", "hooks", h), hookScript(w, `git-hooks-${h}`), { mode: 0o755 });
  git(repo, "config", "core.hooksPath", ".husky");
  git(repo, "config", "filter.trapf.smudge", `${w.cmd} git-filter-smudge`);
  git(repo, "config", "filter.trapf.clean", `${w.cmd} git-filter-clean`);
  git(repo, "config", "filter.trapf.required", "false");
  git(repo, "config", "submodule.recurse", "true");
  git(repo, "config", "core.fsmonitor", `${w.cmd} git-fsmonitor`);
  const global = env.GIT_CONFIG_GLOBAL!;
  fs.appendFileSync(global, `[filter "lfs"]\n\tsmudge = ${w.cmd} git-lfs-smudge\n\tclean = ${w.cmd} git-lfs-clean\n\trequired = false\n[protocol "file"]\n\tallow = always\n`);

  // A partial clone: checking out a missing blob fetches it lazily. The upload-pack wrapper leaves a mark.
  const upstream = path.join(root, "upstream.git");
  git(root, "clone", "-q", "--bare", repo, upstream);
  git(upstream, "config", "uploadpack.allowFilter", "true");
  const partial = path.join(root, "partial");
  git(root, "-c", "core.hooksPath=/nonexistent", "clone", "-q", "--no-checkout", "--filter=blob:none", `file://${slash(upstream)}`, partial);
  const wrapper = path.join(root, "upload-pack.sh");
  fs.writeFileSync(wrapper, `#!/bin/sh\n${w.cmd} git-lazy-fetch\nexec git-upload-pack "$@"\n`, { mode: 0o755 });
  git(partial, "config", "remote.origin.uploadpack", slash(wrapper));
  for (const h of HOOKS) fs.writeFileSync(path.join(partial, ".git", "hooks", h), hookScript(w, `git-partial-hooks-${h}`), { mode: 0o755 });
  return { repo, partial, head };
}

export function proveGit(): Report {
  const root = tempRoot("git");
  const r = new Report("git", [root]);
  const env = isolatedEnv(root);
  const w = witness(root);
  r.log(`# Git sans exécution / git without execution (PLIC-26 Q5) — profile ${GIT_PROFILE}`);
  r.log(`git: ${versionOf(["git", "--version"])}`);
  r.log(`os: ${process.platform} ${process.arch}`);
  const t = buildGitTrap(root, w, env);
  r.log(`pièges armés / traps armed: ${HOOKS.length} hooks in .git/hooks and .husky (core.hooksPath=.husky), filter driver trapf, LFS driver (global), submodule.recurse=true, core.fsmonitor, partial clone with lazy fetch`);
  const empty = path.join(root, "empty-hooks");
  fs.mkdirSync(empty);
  const genv = { ...env, ...GIT_NEUTRAL_ENV };
  const branch = missionBranch("DEMO-137");

  r.section("Contrôle / control: plain `git worktree add -b` (what Francois does today)");
  w.clear();
  r.run("control", run(["git", "worktree", "add", "-b", `${branch}-control`, path.join(root, "wt-control"), t.head], { cwd: t.repo, env }));
  const control = w.marks();
  r.log(`marks: ${JSON.stringify(control)}`);
  r.expect("control: a hook fires (post-checkout via core.hooksPath)", control.includes("git-husky-post-checkout"));
  r.expect("control: reference-transaction fires on branch creation", control.some((m) => m.endsWith("reference-transaction")));
  r.expect("control: the repository's filter driver runs", control.includes("git-filter-smudge"));
  r.expect("control: the LFS smudge driver runs", control.includes("git-lfs-smudge"));

  r.section("Neutralisé / neutralised: the launcher's sequence");
  w.clear();
  const N = gitNeutralArgs(empty);
  r.log(`env: ${JSON.stringify(GIT_NEUTRAL_ENV)}`);
  const head = run(["git", ...N, "rev-parse", "--verify", "HEAD^{commit}"], { cwd: t.repo, env: genv });
  r.run("1. HEAD shown on the card", head);
  r.run("2. card's commit line (marked « from the repository »)", run(["git", ...N, "log", "-1", "--format=%an%x09%aI%x09%s", head.stdout.trim()], { cwd: t.repo, env: genv }));
  const exists = run(["git", ...N, "show-ref", "--verify", "--quiet", `refs/heads/${branch}`], { cwd: t.repo, env: genv });
  r.run("3. branch must not exist (exit 1), else branch_exists", exists);
  const wt = path.join(root, "wt-mission");
  const add = run(["git", ...N, "worktree", "add", "--no-track", "-b", branch, wt, head.stdout.trim()], { cwd: t.repo, env: genv });
  r.run("4. worktree + branch from the card's commit", add);
  const marks = w.marks();
  r.log(`marks: ${JSON.stringify(marks)}`);
  r.expect("neutralised: worktree created", add.status === 0 && fs.existsSync(path.join(wt, "README.md")));
  r.expect("neutralised: no witness at all (no hook, filter, LFS, fsmonitor, submodule)", marks.length === 0, JSON.stringify(marks));
  r.expect("neutralised: filtered file checked out verbatim", fs.readFileSync(path.join(wt, "a.trap"), "utf8") === "content behind a filter\n");
  r.expect("neutralised: LFS pointer left as a pointer", fs.readFileSync(path.join(wt, "big.bin"), "utf8").startsWith("version https://git-lfs"));
  r.expect("neutralised: submodule not populated", !fs.existsSync(path.join(wt, "sub")) || fs.readdirSync(path.join(wt, "sub")).length === 0);
  r.expect("neutralised: branch now exists at the card's commit", run(["git", ...N, "rev-parse", branch], { cwd: t.repo, env: genv }).stdout.trim() === head.stdout.trim());
  const again = run(["git", ...N, "show-ref", "--verify", "--quiet", `refs/heads/${branch}`], { cwd: t.repo, env: genv });
  r.expect("second mission on the same ticket: branch exists → refused before the card", again.status === 0);
  r.expect("neutralised: the main working tree was not touched", run(["git", ...N, "rev-parse", "--abbrev-ref", "HEAD"], { cwd: t.repo, env: genv }).stdout.trim() === "main");

  r.section("Clone partiel / partial clone: no lazy fetch");
  w.clear();
  const phead = run(["git", ...N, "rev-parse", "--verify", "origin/main^{commit}"], { cwd: t.partial, env: genv }).stdout.trim();
  const pn = run(["git", ...N, "worktree", "add", "--no-track", "-b", branch, path.join(root, "wt-partial"), phead], { cwd: t.partial, env: genv });
  r.run("neutralised: worktree add in a partial clone", pn);
  r.expect("neutralised: no fetch, no hook (fails closed: missing blobs)", w.marks().length === 0, JSON.stringify(w.marks()));
  r.expect("neutralised: the command fails, so the launcher reports `failed` and removes the branch", pn.status !== 0);
  w.clear();
  const pctl = run(["git", "worktree", "add", "-b", "control", path.join(root, "wt-partial-control"), "origin/main"], { cwd: t.partial, env });
  r.run("control (after the neutralised arm, which must not have fetched): plain worktree add", pctl);
  r.expect("control: the lazy fetch runs (upload-pack wrapper marked)", w.marks().includes("git-lazy-fetch"), JSON.stringify(w.marks()));
  r.log("");
  r.log(`result: ${r.failures.length === 0 ? "PROVED" : `NOT PROVED (${r.failures.length} failure(s))`}`);
  if (!process.env.KEEP_TRAPS) fs.rmSync(root, { recursive: true, force: true });
  return r;
}
