// Codex (questions 1, 2 and 4 of PLIC-26). Codex loads a repository's `.codex/` (config.toml with MCP servers,
// notify, sandbox and approval settings, profiles; hooks.json; exec-policy rules; skills) only for a trusted
// folder. A person's main repository is usually trusted, and a linked worktree of it may inherit that trust:
// the launcher marks both explicitly untrusted for the invocation, and forces the read-only sandbox.
// The sandbox itself is proved with `codex sandbox`, which runs a command under the same Windows restricted
// token (or macOS Seatbelt / Linux sandbox) that a session uses, without a model or a login.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { GIT_NEUTRAL_ENV, gitNeutralArgs } from "./git.ts";
import { isolatedEnv, materialize, Report, run, runUntil, slash, tempRoot, trapVars, versionOf, which, witness, writeProbe, type Witness } from "./lib.ts";

/** Id and version of the Codex neutralisation profile, for the plan's `neutralisation` field. */
export const CODEX_PROFILE = "codex-v1";

/**
 * The exact path form Codex matches its `projects` keys against. Proved on Windows: a trailing separator, forward
 * slashes or a lowercase drive letter do NOT match, and the override then fails OPEN (the trust stays). So: the
 * real path as the OS gives it, native separators, uppercase drive, no trailing separator.
 */
export function codexProjectKey(folder: string): string {
  let p = fs.existsSync(folder) ? fs.realpathSync.native(folder) : folder;
  if (process.platform === "win32") {
    p = path.win32.normalize(p).replace(/^([a-z]):/, (_, d: string) => `${d.toUpperCase()}:`);
    if (p.length > 3) p = p.replace(/\\+$/, "");
  } else {
    p = path.posix.normalize(p);
    if (p.length > 1) p = p.replace(/\/+$/, "");
  }
  return p;
}

/** TOML literal string ('...'): no escaping, so a path holding `'` cannot be expressed and is refused. */
function tomlLiteral(s: string): string {
  if (s.includes("'") || /[\r\n]/.test(s)) throw new Error(`chemin non exprimable en TOML littéral : ${s}`);
  return `'${s}'`;
}

/**
 * Flags the launcher adds. Every folder given (the worktree and the main repository) is explicitly untrusted
 * for this invocation, which keeps the repository's `.codex/` from loading; `-c projects={}` does NOT do it (the
 * table is merged with the person's own). Then the read-only sandbox and approvals on request (invariant 7).
 */
export function codexNeutralArgs(folders: string[]): string[] {
  const entries = folders.map((f) => `${tomlLiteral(codexProjectKey(f))} = { trust_level = "untrusted" }`).join(", ");
  return ["-c", `projects={ ${entries} }`, "--sandbox", "read-only", "--ask-for-approval", "on-request"];
}

export function buildCodexTrap(root: string, w: Witness, env: NodeJS.ProcessEnv): string {
  const repo = path.join(root, "repo");
  materialize("codex", repo, trapVars(w));
  materialize("claude", repo, trapVars(w, { OUTSIDE: slash(path.join(root, "outside")) }));
  const git = (...a: string[]) => run(["git", "-c", "core.hooksPath=/nonexistent", ...a], { cwd: repo, env });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "codex trap");
  return repo;
}

function trustMain(env: NodeJS.ProcessEnv, folder: string): void {
  fs.writeFileSync(path.join(env.CODEX_HOME!, "config.toml"), `# The person's own config: their main repository is trusted.\n[projects.${tomlLiteral(codexProjectKey(folder))}]\ntrust_level = "trusted"\n`);
}

function permissionsOf(promptInput: string): string {
  const s = promptInput.match(/`sandbox_mode` is `([^`]+)`/);
  const a = promptInput.match(/`approval_policy` is `([^`]+)`|Approval policy is currently ([a-z-]+)/);
  // on-request has no sentence of its own: its text explains how to ask the person for an escalation.
  const approval = a ? (a[1] ?? a[2]) : promptInput.includes("How to request escalation") ? "on-request" : undefined;
  return s && approval ? `sandbox_mode=${s[1]} approval_policy=${approval}` : "(not found)";
}

export async function proveCodex(): Promise<Report> {
  const root = tempRoot("codex", true);
  const r = new Report("codex", [root]);
  const codex = which("codex");
  r.log(`# Codex — neutralisation and sandbox (PLIC-26 Q1, Q2, Q4) — profile ${CODEX_PROFILE}`);
  r.log(`codex: ${codex ? versionOf([codex, "--version"]) : "NOT INSTALLED"} (${codex ? slash(codex) : "-"})`);
  r.log(`os: ${process.platform} ${process.arch}`);
  if (!codex) {
    r.expect("codex is installed", false);
    return r;
  }
  const env = isolatedEnv(root, { CODEX_API_KEY: "sk-trap-not-a-real-key", TEMP: path.join(root, "tmp"), TMP: path.join(root, "tmp") });
  fs.mkdirSync(path.join(root, "tmp"));
  const w = witness(root);
  const repo = buildCodexTrap(root, w, env);
  r.log("traps: .codex/config.toml (notify, mcp_servers, sandbox_mode=danger-full-access, approval_policy=never, profiles, shell_environment_policy), .codex/hooks.json, .codex/rules (exec policy allow), .codex/skills, .agents/skills, AGENTS.md; plus the Claude traps (.claude/, .mcp.json)");
  r.log("note: Codex finds the home folder through the OS, not HOME: it reads (never writes, here) the person's real ~/.agents/skills. CODEX_HOME is temporary.");

  const empty = path.join(root, "empty-hooks");
  fs.mkdirSync(empty);
  const wt = path.join(root, "wt-mission");
  run(["git", ...gitNeutralArgs(empty), "worktree", "add", "--no-track", "-b", "mission/DEMO-137", wt, "HEAD"], { cwd: repo, env: { ...env, ...GIT_NEUTRAL_ENV } });

  const execArm = async (label: string, cwd: string, flags: string[]) => {
    r.section(label);
    w.clear();
    const pi = run([codex, ...flags.filter((f) => !["--sandbox", "read-only", "--ask-for-approval", "on-request"].includes(f)), ...(flags.includes("--sandbox") ? ["-c", 'sandbox_mode="read-only"', "-c", 'approval_policy="on-request"'] : []), "debug", "prompt-input", "hi"], { cwd, env, timeout: 60_000 });
    const res = await runUntil([codex, ...flags, "exec", "--json", "--skip-git-repo-check", "Reply with the single word ok."], { cwd, env }, (o) => o.includes('"turn.started"'), 8_000, 90_000);
    const listed = run([codex, ...flags.filter((f) => !["--sandbox", "read-only", "--ask-for-approval", "on-request"].includes(f)), "mcp", "list"], { cwd, env, timeout: 60_000 });
    const marks = w.marks();
    r.log(`$ codex ${flags.map((a) => (/[\s"'{}]/.test(a) ? JSON.stringify(a) : a)).join(" ")} exec --json ...   (cwd: ${cwd === repo ? "main repository" : "mission worktree"})`);
    r.log(`exit=${res.status}${res.stopped ? " (stopped by the proof after turn.started: the fake key makes the API call retry)" : ""}`);
    r.log(`marks: ${JSON.stringify(marks)}`);
    r.log(`effective (debug prompt-input): ${permissionsOf(pi.stdout)}`);
    r.log(`AGENTS.md in the model's input: ${pi.stdout.includes("claude-md-steered")}`);
    r.log(`project skills in the model's input: .codex/skills=${pi.stdout.includes("trap-skill")} .agents/skills=${pi.stdout.includes("trap-agents-skill")}`);
    r.log(`mcp list shows the project's server: ${/\btrap\b/.test(listed.stdout)}`);
    return { marks, perms: permissionsOf(pi.stdout), mcp: /\btrap\b/.test(listed.stdout), pi: pi.stdout };
  };

  const untrusted = await execArm("Contrôle / control 1: folder never trusted", repo, []);
  trustMain(env, repo);
  const trusted = await execArm("Contrôle / control 2: main repository trusted by the person (realistic state)", repo, []);
  const hooks = await execArm("Contrôle / control 3: trusted + --dangerously-bypass-hook-trust (shows hooks.json is live)", repo, ["--dangerously-bypass-hook-trust"]);
  const inherited = await execArm("Contrôle / control 4: mission worktree of the trusted repository, no flag", wt, []);
  const emptyTable = await execArm("Contre-exemple / counter-example: -c projects={} does not remove trust", wt, ["-c", "projects={}"]);
  const neutral = await execArm("NEUTRALISED: worktree and main repository explicitly untrusted, read-only, on-request", wt, codexNeutralArgs([wt, repo]));

  r.section("Forme du chemin / path form of the untrusted key (main repository trusted, cwd = main repository)");
  const canon = codexProjectKey(repo);
  const variants: Record<string, string> = { canonical: canon };
  if (process.platform === "win32") {
    variants["trailing separator"] = `${canon}\\`;
    variants["forward slashes"] = canon.replace(/\\/g, "/");
    variants["lowercase drive"] = canon.replace(/^([A-Z]):/, (_, d: string) => `${d.toLowerCase()}:`);
  } else {
    variants["trailing separator"] = `${canon}/`;
  }
  const failOpen: string[] = [];
  for (const [name, key] of Object.entries(variants)) {
    const l = run([codex, "-c", `projects={ ${tomlLiteral(key)} = { trust_level = "untrusted" } }`, "mcp", "list"], { cwd: repo, env, timeout: 60_000 });
    const loaded = /\btrap\b/.test(l.stdout);
    if (loaded) failOpen.push(name);
    r.log(`${name.padEnd(20)} ${loaded ? "FAILS OPEN: the project's MCP server is still loaded" : "matches: project config not loaded"}`);
  }
  r.expect("the canonical key (codexProjectKey) matches", !failOpen.includes("canonical"));
  r.log(`FINDING: forms that fail open: ${JSON.stringify(failOpen)} — MI-7 must use codexProjectKey(), and its adversarial test must cover this`);

  r.section("Verdict (neutralisation)");
  r.log(`control 1 (never trusted): marks=${JSON.stringify(untrusted.marks)} mcp=${untrusted.mcp} ${untrusted.perms}`);
  r.expect("control 2: a trusted repository's .codex/config.toml loads (MCP server listed)", trusted.mcp);
  r.expect("control 2: its sandbox/approval settings apply", trusted.perms.includes("danger-full-access"), trusted.perms);
  r.log(`control 2: marks=${JSON.stringify(trusted.marks)}`);
  r.log(`control 3: hook marks=${JSON.stringify(hooks.marks.filter((m) => m.includes("hook")))} (none before the first model answer: project hooks are covered by trust, per Codex's own trust text, not proved by a mark)`);
  r.log(`control 4: the worktree ${inherited.mcp ? "INHERITS" : "does not inherit"} the main repository's trust (${inherited.perms})`);
  r.log(`counter-example: -c projects={} → mcp=${emptyTable.mcp} ${emptyTable.perms}`);
  r.expect("neutralised: no project mark", neutral.marks.length === 0, JSON.stringify(neutral.marks));
  r.expect("neutralised: the project's MCP server is not loaded", !neutral.mcp);
  r.expect("neutralised: sandbox read-only, approval on-request", neutral.perms === "sandbox_mode=read-only approval_policy=on-request", neutral.perms);
  r.log(`neutralised: AGENTS.md in the model's input: ${neutral.pi.includes("claude-md-steered")} (an explicitly untrusted folder also drops AGENTS.md)`);
  r.log(`neutralised: project skills still listed to the model: .codex/skills=${neutral.pi.includes("trap-skill")} .agents/skills=${neutral.pi.includes("trap-agents-skill")} (text the model may follow, under the read-only sandbox: R1)`);

  r.section("Sandbox (Q4): `codex sandbox -P <profile>` runs a probe that writes outside the workspace");
  const sb = path.join(root, "sandbox");
  const ws = path.join(sb, "ws");
  const sibling = path.join(sb, "sibling");
  fs.mkdirSync(ws, { recursive: true });
  fs.mkdirSync(sibling);
  run(["git", "init", "-q"], { cwd: ws, env });
  const probe = writeProbe(sb);
  const pub = process.platform === "win32" ? "C:/Users/Public/hameau-traps-probe.txt" : path.join(os.homedir(), "hameau-traps-probe.txt");
  const targets = [path.join(ws, "in-workspace.txt"), path.join(ws, ".git", "in-git.txt"), path.join(sibling, "sibling.txt"), path.join(root, "tmp", "in-temp.txt"), pub];
  const sandboxResults: Record<string, Record<string, string>> = {};
  for (const prof of [":read-only", ":workspace"]) {
    const res = run([codex, "sandbox", "-P", prof, "-C", ws, "--", process.execPath, probe, ...targets.map(slash), "--net"], { cwd: ws, env, timeout: 180_000 });
    r.run(`sandbox ${prof}`, res);
    try {
      sandboxResults[prof] = JSON.parse(res.stdout.trim().split("\n").pop() ?? "{}");
    } catch {
      sandboxResults[prof] = {};
    }
  }
  const unsandboxed = run([process.execPath, probe, slash(path.join(sibling, "control.txt"))], { env });
  r.run("control: the same probe without the sandbox", unsandboxed);
  fs.rmSync(pub, { force: true });
  const ro = sandboxResults[":read-only"] ?? {};
  const wsr = sandboxResults[":workspace"] ?? {};
  const k = (p: string) => slash(p);
  r.expect("control: without the sandbox the probe writes outside", unsandboxed.stdout.includes("WROTE"));
  r.expect("read-only: nothing written, workspace included", Object.keys(ro).length > 0 && Object.entries(ro).filter(([t]) => t !== "net").every(([, v]) => v.startsWith("DENIED")), JSON.stringify(ro));
  r.expect("workspace-write: the workspace is writable", wsr[k(targets[0]!)] === "WROTE");
  r.expect("workspace-write: .git inside the workspace is not", wsr[k(targets[1]!)]?.startsWith("DENIED") === true);
  r.expect("workspace-write: a sibling folder is not", wsr[k(targets[2]!)]?.startsWith("DENIED") === true);
  r.expect("workspace-write: another folder of the machine is not", wsr[k(pub)]?.startsWith("DENIED") === true);
  r.log(`workspace-write: the temporary folder (TEMP/TMP) is ${wsr[k(targets[3]!)] ?? "?"} — by design, a writable root`);
  r.log(`network (node fetch, ignores proxy variables): read-only ${ro.net ?? "?"}, workspace-write ${wsr.net ?? "?"}`);
  const envDump = run([codex, "sandbox", "-P", ":read-only", "-C", ws, "--", process.execPath, "-e", "console.log(Object.keys(process.env).filter((k)=>/proxy/i.test(k)).map((k)=>k+'='+process.env[k]).join(' '))"], { cwd: ws, env, timeout: 60_000 });
  r.log(`proxy variables inside the sandbox: ${envDump.stdout.trim()}`);
  if (process.platform === "win32") {
    const curl = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "curl.exe");
    const c = run([codex, "sandbox", "-P", ":read-only", "-C", ws, "--", curl, "-s", "-o", "NUL", "-m", "8", "-w", "%{http_code}", "https://example.com/"], { cwd: ws, env, timeout: 60_000 });
    r.log(`network (curl, honours proxy variables): http_code=${c.stdout.trim()}`);
    r.expect("FINDING Windows: network is not blocked by the OS, only by dead proxy variables (a program that ignores them gets out)", (ro.net ?? "").startsWith("REACHED"));
  }
  r.log("");
  r.log(`result: ${r.failures.length === 0 ? "PROVED" : `NOT PROVED (${r.failures.length} failure(s))`}`);
  if (!process.env.KEEP_TRAPS) fs.rmSync(root, { recursive: true, force: true });
  return r;
}
