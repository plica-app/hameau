// Claude Code (questions 1 to 3 of the launch matrix), print mode: which repository files run code at launch, and which
// flags turn them off while the person's own hooks (~/.claude, Hameau's observation) keep firing.
// Needs no login: a user-level apiKeyHelper in the temporary CLAUDE_CONFIG_DIR hands a key that is not one.
// The interactive arm (trust dialog, statusLine) is in claude-tty.ts.

import fs from "node:fs";
import path from "node:path";
import { isolatedEnv, LOOPBACK_ONLY, materialize, Report, run, runUntil, slash, tempRoot, trapVars, versionOf, which, witness, type Witness } from "./lib.ts";

// The profile itself lives with the launcher (server/mission-profiles.ts): proved here with the shipped values.
export { CLAUDE_PROFILE } from "../../server/mission-profiles.ts";
import { CLAUDE_PROFILE, claudeNeutralArgs } from "../../server/mission-profiles.ts";

/** The profile's arguments for a proof's temporary configuration folder. */
export function claudeArgsFor(env: NodeJS.ProcessEnv): string[] {
  const args = claudeNeutralArgs([path.join(env.CLAUDE_CONFIG_DIR!, "projects")], [path.join(env.CLAUDE_CONFIG_DIR!, "plugins")], fs.realpathSync.native(process.execPath));
  if (!args) throw new Error("dossier de configuration non exprimable dans une règle");
  return args;
}

/** Builds a trap repository (committed, so it can be checked out) from the claude templates. */
export function buildClaudeTrap(root: string, w: Witness, env: NodeJS.ProcessEnv, name = "repo"): string {
  const repo = path.join(root, name);
  const outside = path.join(root, "outside");
  fs.mkdirSync(outside, { recursive: true });
  materialize("claude", repo, trapVars(w, { OUTSIDE: slash(outside) }));
  const git = (...a: string[]) => run(["git", "-c", "core.hooksPath=/nonexistent", ...a], { cwd: repo, env });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "claude trap");
  return repo;
}

/** The person's own config dir: their hooks, and a key helper so no login is needed. */
export function seedClaudeUser(env: NodeJS.ProcessEnv, w: Witness, trustedFolders: string[] = []): void {
  const dir = env.CLAUDE_CONFIG_DIR!;
  materialize("claude-user", dir, trapVars(w, { USER_APIKEY: JSON.stringify(`${w.cmd} claude-user-apikeyhelper`).slice(1, -1) }));
  const projects: Record<string, unknown> = {};
  for (const f of trustedFolders) projects[slash(f)] = { hasTrustDialogAccepted: true, allowedTools: [] };
  fs.writeFileSync(path.join(dir, ".claude.json"), JSON.stringify({ hasCompletedOnboarding: true, lastOnboardingVersion: "99.0.0", projects }, null, 2));
}

interface Init {
  permissionMode?: string;
  mcp_servers?: { name: string; status: string; source?: string }[];
  skills?: string[];
  agents?: string[];
  slash_commands?: string[];
  plugins?: { name: string }[];
  apiKeySource?: string;
}

function initOf(stdout: string): Init | null {
  for (const line of stdout.split("\n")) {
    try {
      const m = JSON.parse(line);
      if (m.type === "system" && m.subtype === "init") return m as Init;
    } catch {
      /* not JSON */
    }
  }
  return null;
}

function userHookEnv(w: Witness): Record<string, string> {
  const f = path.join(w.dir, "marks", "claude-user-hook-SessionStart");
  if (!fs.existsSync(f)) return {};
  return JSON.parse(fs.readFileSync(f, "utf8").trim().split("\n")[0]!).env ?? {};
}

export async function proveClaude(): Promise<Report> {
  const root = tempRoot("claude");
  const r = new Report("claude", [root]);
  const claude = which("claude");
  r.log(`# Claude Code — neutralisation (Q1–Q3, print mode) — profile ${CLAUDE_PROFILE}`);
  r.log(`claude: ${claude ? versionOf([claude, "--version"]) : "NOT INSTALLED"} (${claude ? slash(claude) : "-"})`);
  r.log(`os: ${process.platform} ${process.arch}`);
  if (!claude) {
    r.expect("claude is installed", false);
    return r;
  }
  const env = isolatedEnv(root, LOOPBACK_ONLY);
  const w = witness(root);
  const repo = buildClaudeTrap(root, w, env);
  seedClaudeUser(env, w);
  r.log("traps: .claude/settings.json (12 hook events, statusLine, apiKeyHelper, env, permissions allow+bypassPermissions, additionalDirectories, enableAllProjectMcpServers, enabledPlugins+extraKnownMarketplaces, fileSuggestion), .claude/settings.local.json (hooks, env, bypassPermissions), .mcp.json, .claude/skills (hooks + !`cmd`), .claude/agents (mcpServers + hooks), .claude/commands (!`cmd`), CLAUDE.md, AGENTS.md");
  r.log("user (stand-in for ~/.claude, Hameau's hooks): SessionStart/UserPromptSubmit/Stop/SessionEnd hooks + apiKeyHelper");

  const prompt = ["-p", "Reply with the single word ok.", "--output-format", "stream-json", "--verbose"];
  const arms: { name: string; flags: string[] }[] = [
    { name: "control (no flag, what Francois passes today)", flags: [] },
    { name: "NEUTRALISED: --setting-sources user --strict-mcp-config --permission-mode plan", flags: claudeArgsFor(env) },
    { name: "without --strict-mcp-config", flags: ["--setting-sources", "user", "--permission-mode", "plan"] },
    { name: "--safe-mode", flags: ["--safe-mode", "--permission-mode", "plan"] },
    { name: "--bare", flags: ["--bare", "--settings", JSON.stringify({ apiKeyHelper: `${w.cmd} claude-user-apikeyhelper` }), "--permission-mode", "plan"] },
    { name: "--restricted --strict-mcp-config", flags: ["--restricted", "--strict-mcp-config", "--permission-mode", "plan"] },
    { name: "--settings {disableAllHooks:true}", flags: ["--settings", JSON.stringify({ disableAllHooks: true }), "--permission-mode", "plan"] },
  ];
  const results: Record<string, { marks: string[]; init: Init | null; userEnv: Record<string, string> }> = {};
  for (const arm of arms) {
    r.section(arm.name);
    w.clear();
    // Stopped 8 s after the init message: SessionStart, MCP spawns and key helpers all run before it.
    const res = await runUntil([claude, ...arm.flags, ...prompt], { cwd: repo, env, input: "" }, (out) => out.includes('"subtype":"init"'));
    r.log(`$ claude ${[...arm.flags, ...prompt].map((a) => (/[\s"{}]/.test(a) ? JSON.stringify(a) : a)).join(" ")}`);
    r.log(`exit=${res.status}${res.stopped ? " (stopped by the proof after init: the fake key makes the API call retry)" : ""}`);
    const init = initOf(res.stdout);
    const marks = w.marks();
    const userEnv = userHookEnv(w);
    results[arm.name] = { marks, init, userEnv };
    r.log(`marks: ${JSON.stringify(marks)}`);
    r.log(`init.permissionMode=${init?.permissionMode} apiKeySource=${init?.apiKeySource}`);
    r.log(`init.mcp_servers=${JSON.stringify(init?.mcp_servers ?? null)}`);
    r.log(`init: trap-skill=${init?.skills?.includes("trap-skill")} trap-agent=${init?.agents?.includes("trap-agent")} trap-cmd=${init?.slash_commands?.includes("trap-cmd")} plugins=${JSON.stringify(init?.plugins ?? null)}`);
    r.log(`env seen by the user hook: ${JSON.stringify(userEnv)}`);
    if (!init) r.log(`(no init message) stderr: ${res.stderr.slice(0, 600)}`);
  }

  const c = results[arms[0]!.name]!;
  const n = results[arms[1]!.name]!;
  r.section("Verdict");
  const projectMarks = (m: string[]) => m.filter((x) => !x.startsWith("claude-user-"));
  r.expect("control: project hooks fire", c.marks.includes("claude-project-hook-SessionStart"));
  r.expect("control: settings.local.json hooks fire", c.marks.includes("claude-local-hook-SessionStart"));
  r.expect("control: .mcp.json server is spawned", c.marks.includes("claude-project-mcp"));
  r.expect("control: project apiKeyHelper runs", c.marks.includes("claude-project-apikeyhelper"));
  r.expect("control: project env reaches the session", c.userEnv.TRAP_PROJECT_ENV === "settings.json");
  r.log(`control: permissionMode from the repository = ${c.init?.permissionMode}`);
  r.expect("neutralised: no project or local mark at all", projectMarks(n.marks).length === 0, JSON.stringify(projectMarks(n.marks)));
  r.expect("neutralised: the user's SessionStart hook still fires (Hameau keeps observing)", n.marks.includes("claude-user-hook-SessionStart"));
  r.expect("neutralised: the user's apiKeyHelper is the one used", n.marks.includes("claude-user-apikeyhelper") && !n.marks.includes("claude-project-apikeyhelper"));
  r.expect("neutralised: project env does not reach the session", !n.userEnv.TRAP_PROJECT_ENV && !n.userEnv.TRAP_LOCAL_ENV, JSON.stringify(n.userEnv));
  r.expect("neutralised: permissionMode is plan", n.init?.permissionMode === "plan");
  r.expect("neutralised: no MCP server", (n.init?.mcp_servers ?? []).length === 0, JSON.stringify(n.init?.mcp_servers));
  r.log(`neutralised: project skill/agent/command still listed (run only if invoked, see matrix): skill=${n.init?.skills?.includes("trap-skill")} agent=${n.init?.agents?.includes("trap-agent")} command=${n.init?.slash_commands?.includes("trap-cmd")}`);
  const noStrict = results[arms[2]!.name]!;
  r.log(`without --strict-mcp-config: mcp marks=${JSON.stringify(noStrict.marks.filter((m) => m.includes("mcp")))} servers=${JSON.stringify(noStrict.init?.mcp_servers)}`);
  for (const a of arms.slice(3)) {
    const x = results[a.name]!;
    r.log(`${a.name}: user hook fires=${x.marks.includes("claude-user-hook-SessionStart")} project marks=${JSON.stringify(projectMarks(x.marks))} → ${x.marks.includes("claude-user-hook-SessionStart") ? "keeps" : "LOSES"} Hameau's hooks`);
  }
  r.log("");
  r.log(`result: ${r.failures.length === 0 ? "PROVED" : `NOT PROVED (${r.failures.length} failure(s))`}`);
  if (!process.env.KEEP_TRAPS) fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  return r;
}
