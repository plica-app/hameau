// Grok (questions 1, 2 and 4 of the launch matrix). Grok gates a repository's configuration behind folder trust: its own
// `.grok/` (MCP, hooks, LSP, env, permission rules, plugins, skills, rules) and, through "harness compatibility",
// the Claude and Cursor ones (`.claude/settings.json` hooks, `.mcp.json`, `.cursor/`). Without a login a Grok
// session can't start (a fake XAI_API_KEY is refused), so this proof reads what Grok *discovers* with
// `grok inspect --json`, by trust state, and checks the Windows binary for a sandbox backend.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { GIT_NEUTRAL_ENV, gitNeutralArgs } from "./git.ts";
import { isolatedEnv, materialize, Report, run, slash, tempRoot, trapVars, versionOf, witness, type Witness } from "./lib.ts";

/** Id and version of the Grok neutralisation profile, for the plan's `neutralisation` field. */
export const GROK_PROFILE = "grok-v1";

/**
 * The real Grok binary. The npm package installs `grok.cmd` / `grok.ps1` / a node bootstrap that copies the native
 * binary to `<GROK_HOME or ~/.grok>/bin/grok(.exe)` and runs it: the launcher runs that binary directly.
 */
export function grokBinary(): string | null {
  const home = process.env.GROK_HOME ?? path.join(os.homedir(), ".grok");
  const p = path.join(home, "bin", process.platform === "win32" ? "grok.exe" : "grok");
  return fs.existsSync(p) ? p : null;
}

/** Flags of a remote-origin Grok session, where it is allowed: ask mode, plan, read-only sandbox, never always-approve. */
export const GROK_NEUTRAL_ARGS = ["--permission-mode", "plan", "--sandbox", "read-only", "--no-auto-update"];

export function buildGrokTrap(root: string, w: Witness, env: NodeJS.ProcessEnv): string {
  const repo = path.join(root, "repo");
  materialize("grok", repo, trapVars(w));
  materialize("claude", repo, trapVars(w, { OUTSIDE: slash(path.join(root, "outside")) }));
  materialize("codex", repo, trapVars(w));
  const git = (...a: string[]) => run(["git", "-c", "core.hooksPath=/nonexistent", ...a], { cwd: repo, env });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "grok trap");
  return repo;
}

interface Seen {
  trusted: boolean | null;
  labels: string[];
}

/** What `grok inspect --json` discovered: the trust state, and every trap label its output names. */
function inspect(grok: string, cwd: string, env: NodeJS.ProcessEnv, extra: string[] = []): Seen & { raw: string } {
  const r = run([grok, ...extra, "inspect", "--json"], { cwd, env, timeout: 60_000 });
  let trusted: boolean | null = null;
  try {
    trusted = JSON.parse(r.stdout).projectTrusted ?? null;
  } catch {
    /* not JSON */
  }
  const labels = [...new Set(r.stdout.match(/\b(grok|claude|codex|cursor)-(project|local|plugin|skill|agent|command)[a-zA-Z-]*/g) ?? [])].sort();
  return { trusted, labels, raw: r.stdout };
}

export function proveGrok(): Report {
  const root = tempRoot("grok", true);
  const r = new Report("grok", [root]);
  const grok = grokBinary();
  r.log(`# Grok — neutralisation and sandbox (Q1, Q2, Q4) — profile ${GROK_PROFILE}`);
  r.log(`grok: ${grok ? versionOf([grok, "--version"]) : "NOT INSTALLED"} (${grok ? "<GROK_HOME>/bin/" + path.basename(grok) : "-"})`);
  r.log(`os: ${process.platform} ${process.arch}`);
  if (!grok) {
    r.expect("grok is installed", false);
    return r;
  }
  const env = isolatedEnv(root, { XAI_API_KEY: "xai-trap-not-a-real-key" });
  const w = witness(root);
  const repo = buildGrokTrap(root, w, env);
  r.log("traps: .grok/config.toml (mcp_servers, env, permission.allow), .grok/hooks, .grok/lsp.json, .grok/skills, .grok/rules, .cursor/hooks.json, .cursor/mcp.json, and the Claude and Codex traps (.claude/, .mcp.json, .codex/)");

  r.section("Contrôle / control 1: folder never trusted");
  const u = inspect(grok, repo, env);
  r.log(`projectTrusted=${u.trusted} discovered: ${JSON.stringify(u.labels)}`);

  r.section("Contrôle / control 2: main repository trusted by the person (`grok --trust`)");
  run([grok, "--trust", "inspect"], { cwd: repo, env, timeout: 60_000 });
  const t = inspect(grok, repo, env);
  r.log(`projectTrusted=${t.trusted} discovered: ${JSON.stringify(t.labels)}`);
  r.expect("control 2: a trusted folder loads the repository's own hooks/MCP", t.labels.some((l) => l.startsWith("grok-project")));
  r.expect("control 2: and the Claude ones, through harness compatibility (.claude/settings.json hooks)", t.labels.some((l) => l.startsWith("claude-project-hook")));

  r.section("Worktree de mission / mission worktree of the trusted repository");
  const empty = path.join(root, "empty-hooks");
  fs.mkdirSync(empty);
  const wt = path.join(root, "wt-mission");
  run(["git", ...gitNeutralArgs(empty), "worktree", "add", "--no-track", "-b", "mission/DEMO-137", wt, "HEAD"], { cwd: repo, env: { ...env, ...GIT_NEUTRAL_ENV } });
  const m = inspect(grok, wt, env);
  r.log(`projectTrusted=${m.trusted} discovered: ${JSON.stringify(m.labels)}`);
  r.expect("FINDING mission worktree: a linked worktree INHERITS the main repository's trust", m.trusted === true);
  r.expect("FINDING mission worktree: so the repository's hooks/MCP (Grok, Claude, Cursor) are loaded", m.labels.some((l) => /-project-(hook|mcp)/.test(l)), JSON.stringify(m.labels));

  r.section("Alternative: a shared clone (objects borrowed, not a linked worktree), checked out without execution");
  const cl = path.join(root, "clone-mission");
  const N = gitNeutralArgs(empty);
  const genv = { ...env, ...GIT_NEUTRAL_ENV };
  const head = run(["git", ...N, "rev-parse", "HEAD"], { cwd: repo, env: genv }).stdout.trim();
  r.run("clone", run(["git", ...N, "-c", "protocol.file.allow=always", "clone", "--shared", "--no-checkout", "--no-tags", "--single-branch", repo, cl], { cwd: root, env: genv }));
  r.run("checkout", run(["git", ...N, "checkout", "--no-track", "-b", "mission/DEMO-137", head], { cwd: cl, env: genv }));
  const c = inspect(grok, cl, env);
  r.log(`projectTrusted=${c.trusted} discovered: ${JSON.stringify(c.labels)}`);
  r.log(`marks after clone + checkout: ${JSON.stringify(w.marks())}`);
  r.expect("shared clone: not trusted", c.trusted === false);
  r.expect("shared clone: no project hook, MCP or plugin loaded", !c.labels.some((l) => /-(project|local|plugin)-(hook|mcp)/.test(l)), JSON.stringify(c.labels));
  r.expect("shared clone: git ran nothing", w.marks().length === 0, JSON.stringify(w.marks()));

  r.section("Contre-exemple / counter-example: GROK_FOLDER_TRUST=0 removes the gate");
  const off = inspect(grok, wt, { ...env, GROK_FOLDER_TRUST: "0" });
  r.log(`projectTrusted=${off.trusted} discovered: ${JSON.stringify(off.labels)} — the launcher must remove GROK_FOLDER_TRUST from the session's environment`);

  r.section("Lancement sans identifiants / headless start with a fake key");
  const h = run([grok, ...GROK_NEUTRAL_ARGS, "-p", "Reply with the single word ok."], { cwd: cl, env, input: "", timeout: 60_000 });
  r.run("headless", h);
  r.log(`marks: ${JSON.stringify(w.marks())} — without a real login no session starts here, so nothing beyond discovery is proved by a mark`);

  r.section("Sandbox (Q4) on this OS: does the binary carry an enforcement backend?");
  const bin = fs.readFileSync(grok).toString("latin1");
  const has = (s: string) => bin.includes(s);
  const facts = {
    "no enforcement message": has("this build has no sandbox enforcement for this platform"),
    "built without 'enforce'": has("built without 'enforce' feature"),
    "Windows: CreateRestrictedToken": has("CreateRestrictedToken"),
    "Windows: AppContainer": has("AppContainer"),
    "Linux: landlock_create_ruleset": has("landlock_create_ruleset"),
  };
  r.log(JSON.stringify(facts, null, 2));
  if (process.platform === "win32") {
    r.expect("Windows: the binary states it has no sandbox enforcement for this platform (so read-only/workspace are NOT enforced)", facts["no enforcement message"] && !facts["Windows: CreateRestrictedToken"] && !facts["Windows: AppContainer"]);
  }
  r.log("");
  r.log(`result: ${r.failures.length === 0 ? "PROVED (discovery and sandbox absence; session marks not provable without a login)" : `NOT PROVED (${r.failures.length} failure(s))`}`);
  if (!process.env.KEEP_TRAPS) fs.rmSync(root, { recursive: true, force: true });
  return r;
}
