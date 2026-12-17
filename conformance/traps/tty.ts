// Interactive arms (questions 2, 3 and 6 of PLIC-26): the tools in a real pseudo-terminal, as a person sees them.
// Needs a PTY library, installed OUTSIDE this repository (it is not a dependency of Hameau):
//   mkdir <dir> && cd <dir> && npm init -y && npm install @lydell/node-pty@1
//   TRAPS_PTY_DIR=<dir> node conformance/traps/prove.ts claude-tty
// Without it, the proof says so and fails.

import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { buildClaudeTrap, CLAUDE_NEUTRAL_ARGS, seedClaudeUser } from "./claude.ts";
import { GIT_NEUTRAL_ENV, gitNeutralArgs } from "./git.ts";
import { isolatedEnv, Report, run, tempRoot, versionOf, which, witness } from "./lib.ts";

interface Pty {
  onData(cb: (d: string) => void): void;
  onExit(cb: (e: { exitCode: number }) => void): void;
  write(d: string): void;
  kill(): void;
  pid: number;
}
type Spawn = (file: string, args: string[], opts: { name: string; cols: number; rows: number; cwd: string; env: NodeJS.ProcessEnv }) => Pty;

export function loadPty(): Spawn | null {
  const dir = process.env.TRAPS_PTY_DIR;
  if (!dir) return null;
  try {
    const req = createRequire(path.join(dir, "package.json"));
    return (req("@lydell/node-pty") as { spawn: Spawn }).spawn;
  } catch {
    return null;
  }
}

/** Visible text of a terminal stream: escape sequences out, whitespace squeezed. */
export function screenText(raw: string): string {
  return raw
    .replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-9;?<>=]*[ -/]*[@-~]/g, " ")
    .replace(/\x1b[@-Z\\-_]/g, "")
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, " ")
    .replace(/[ \t]+/g, " ");
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Runs `argv` in a PTY; `steps` send keys after delays; returns what the screen showed after each step. */
async function drive(spawn: Spawn, argv: string[], cwd: string, env: NodeJS.ProcessEnv, steps: { wait: number; keys?: string }[]): Promise<string[]> {
  const [file, ...args] = argv;
  const p = spawn(file!, args, { name: "xterm-256color", cols: 120, rows: 40, cwd, env });
  let buf = "";
  p.onData((d) => (buf += d));
  const shots: string[] = [];
  for (const s of steps) {
    await sleep(s.wait);
    shots.push(screenText(buf));
    buf = "";
    if (s.keys) p.write(s.keys);
  }
  p.kill();
  await sleep(1500);
  return shots;
}

const TRUST = /trust (the files in )?this folder|Do you trust|Is this a project you (created or one you )?trust|Quick safety check|Yes, I trust this folder/i;

export async function proveClaudeTty(): Promise<Report> {
  const root = tempRoot("claude-tty");
  const r = new Report("claude-tty", [root]);
  const claude = which("claude");
  const spawn = loadPty();
  r.log(`# Claude Code — interactive: trust dialog, statusLine, user hooks (PLIC-26 Q2, Q3)`);
  r.log(`claude: ${claude ? versionOf([claude, "--version"]) : "NOT INSTALLED"}; pty: ${spawn ? "@lydell/node-pty (outside the repository)" : "MISSING (set TRAPS_PTY_DIR)"}`);
  if (!claude || !spawn) {
    r.expect("claude and a PTY library are available", false);
    return r;
  }
  const env = isolatedEnv(root);
  const w = witness(root);
  const repo = buildClaudeTrap(root, w, env);
  // The realistic state: the person trusted their main repository; the mission worktree is a new folder.
  seedClaudeUser(env, w, [repo]);
  const empty = path.join(root, "empty-hooks");
  fs.mkdirSync(empty);
  const wt = path.join(root, "wt-mission");
  run(["git", ...gitNeutralArgs(empty), "worktree", "add", "--no-track", "-b", "mission/DEMO-137", wt, "HEAD"], { cwd: repo, env: { ...env, ...GIT_NEUTRAL_ENV } });

  const arm = async (title: string, flags: string[], cwd: string) => {
    r.section(title);
    w.clear();
    // 1. wait for the first screen; 2. Enter (accepts the trust dialog's default if shown); 3. look again.
    const shots = await drive(spawn, [claude, ...flags], cwd, env, [{ wait: 12_000, keys: "\r" }, { wait: 15_000 }]);
    const dialog = TRUST.test(shots[0] ?? "");
    const before = shots[0] ?? "";
    r.log(`$ claude ${flags.join(" ")}   (cwd: ${cwd === wt ? "mission worktree of the trusted main repository" : "a repository never trusted"})`);
    r.log(`trust dialog on the first screen: ${dialog}`);
    r.log(`first screen (excerpt): ${before.slice(0, 600).trim()}`);
    const marks = w.marks();
    r.log(`marks after Enter + 15 s: ${JSON.stringify(marks)}`);
    return { dialog, marks };
  };

  const other = buildClaudeTrap(root, w, env, "never-trusted");
  const fresh = await arm("Contrôle / control 1: a repository the person never trusted, no flag", [], other);
  const ctl = await arm("Contrôle / control 2: mission worktree of the trusted repository, no flag", [], wt);
  const neu = await arm("NEUTRALISED: mission worktree, " + CLAUDE_NEUTRAL_ARGS.join(" "), CLAUDE_NEUTRAL_ARGS, wt);

  r.section("Verdict");
  const project = (m: string[]) => m.filter((x) => !x.startsWith("claude-user-"));
  r.expect("control 1: a folder never trusted shows the trust dialog", fresh.dialog);
  r.expect("FINDING control 2: the mission worktree shows NO dialog: it inherits the main repository's trust", !ctl.dialog && !neu.dialog);
  r.expect("control 2: so the repository's hooks / statusLine / MCP run, with no dialog", project(ctl.marks).length > 0, JSON.stringify(project(ctl.marks)));
  r.expect("neutralised: with no dialog and Enter pressed, nothing from the repository runs", project(neu.marks).length === 0, JSON.stringify(project(neu.marks)));
  r.expect("neutralised: the person's own SessionStart hook runs (Hameau observes the session)", neu.marks.includes("claude-user-hook-SessionStart"));
  r.log("");
  r.log(`result: ${r.failures.length === 0 ? "PROVED" : `NOT PROVED (${r.failures.length} failure(s))`}`);
  if (!process.env.KEEP_TRAPS) fs.rmSync(root, { recursive: true, force: true });
  return r;
}
