// Interactive arms (questions 2, 3 and 6 of PLIC-26): the tools in a real pseudo-terminal, as a person sees them.
// Needs a PTY library, installed OUTSIDE this repository (it is not a dependency of Hameau):
//   mkdir <dir> && cd <dir> && npm init -y && npm install @lydell/node-pty@1
//   TRAPS_PTY_DIR=<dir> node conformance/traps/prove.ts claude-tty
// Without it, the proof says so and fails.

import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { buildClaudeTrap, claudeArgsFor, seedClaudeUser } from "./claude.ts";
import { startFakeApi, turnMark, type ToolCall } from "./fake-api.ts";
import { GIT_NEUTRAL_ENV, gitNeutralArgs } from "./git.ts";
import { isolatedEnv, LOOPBACK_ONLY, Report, run, tempRoot, versionOf, which, witness } from "./lib.ts";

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
  const env = isolatedEnv(root, LOOPBACK_ONLY);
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
  const neu = await arm("NEUTRALISED: mission worktree, " + claudeArgsFor(env).join(" "), claudeArgsFor(env), wt);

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

/**
 * Codex TUI: what permissions its header announces, by trust state. No key is pressed: without a login the TUI
 * moves to its sign-in screen, and Enter there starts a browser sign-in. Its trust prompt can therefore not be
 * reached without a real account (see the matrix).
 */
export async function proveCodexTty(): Promise<Report> {
  const { buildCodexTrap, codexNeutralArgs, codexProjectKey } = await import("./codex.ts");
  const root = tempRoot("codex-tty", true);
  const r = new Report("codex-tty", [root]);
  const codex = which("codex");
  const spawn = loadPty();
  r.log("# Codex — interactive (TUI): header permissions by trust state (PLIC-26 Q2, Q3)");
  r.log(`codex: ${codex ? versionOf([codex, "--version"]) : "NOT INSTALLED"}; pty: ${spawn ? "@lydell/node-pty (outside the repository)" : "MISSING (set TRAPS_PTY_DIR)"}`);
  if (!codex || !spawn) {
    r.expect("codex and a PTY library are available", false);
    return r;
  }
  const env = isolatedEnv(root, { CODEX_API_KEY: "sk-trap-not-a-real-key", TEMP: path.join(root, "tmp"), TMP: path.join(root, "tmp") });
  fs.mkdirSync(path.join(root, "tmp"));
  const w = witness(root);
  const repo = buildCodexTrap(root, w, env);
  const cfg = path.join(env.CODEX_HOME!, "config.toml");
  fs.writeFileSync(cfg, `[projects.'${codexProjectKey(repo)}']\ntrust_level = "trusted"\n`);
  const empty = path.join(root, "empty-hooks");
  fs.mkdirSync(empty);
  const wt = path.join(root, "wt-mission");
  run(["git", ...gitNeutralArgs(empty), "worktree", "add", "--no-track", "-b", "mission/DEMO-137", wt, "HEAD"], { cwd: repo, env: { ...env, ...GIT_NEUTRAL_ENV } });
  const header = (screen: string) => (screen.match(/permissions:\s*([^│\n]+?)\s*│/g) ?? []).map((m) => m.replace(/│/g, "").trim()).pop() ?? "(no permissions line: the default, sandboxed)";
  const arms: [string, string, string[]][] = [
    ["control 1: main repository, trusted", repo, []],
    ["control 2: mission worktree, no flag", wt, []],
    ["NEUTRALISED: mission worktree, codexNeutralArgs", wt, codexNeutralArgs([wt, repo])],
  ];
  const seen: string[] = [];
  for (const [title, cwd, flags] of arms) {
    r.section(title);
    w.clear();
    const before = fs.readFileSync(cfg, "utf8");
    const [shot] = await drive(spawn, [codex, ...flags], cwd, env, [{ wait: 12_000 }]);
    const h = header(shot ?? "");
    seen.push(h);
    r.log(`header: ${h}`);
    r.log(`marks: ${JSON.stringify(w.marks())}; person's config.toml changed: ${fs.readFileSync(cfg, "utf8") !== before}`);
  }
  r.expect("control 1: the repository's .codex/config.toml (danger-full-access, never) is applied: YOLO", /YOLO/i.test(seen[0] ?? ""));
  r.expect("FINDING control 2: the worktree inherits it: YOLO", /YOLO/i.test(seen[1] ?? ""));
  r.expect("neutralised: not YOLO", !/YOLO/i.test(seen[2] ?? ""), seen[2]);
  r.log("not proved here: whether the TUI offers to trust the explicitly untrusted worktree after sign-in, and what accepting does");
  r.log("");
  r.log(`result: ${r.failures.length === 0 ? "PROVED (header only; trust prompt needs a login)" : `NOT PROVED (${r.failures.length} failure(s))`}`);
  if (!process.env.KEEP_TRAPS) fs.rmSync(root, { recursive: true, force: true });
  return r;
}

interface XtermLine {
  translateToString(trim: boolean): string;
}
interface Xterm {
  write(d: string): void;
  dispose(): void;
  buffer: { active: { viewportY: number; length: number; getLine(i: number): XtermLine | undefined } };
}

/** A terminal without a window: what a person sees in it (`window`), and what they find when they scroll up too (`all`). */
export function terminal(cols: number, rows: number): { write: (d: string) => void; window: () => string[]; all: () => string[]; close: () => void } {
  // The browser terminal of the Bureau, never opened: its buffer needs no page, only the name of one.
  const g = globalThis as Record<string, unknown>;
  g.window ??= globalThis;
  g.self ??= globalThis;
  const { Terminal } = createRequire(import.meta.url)("@xterm/xterm") as { Terminal: new (o: object) => Xterm };
  const t = new Terminal({ cols, rows, scrollback: 9001, allowProposedApi: true });
  const lines = (from: number, n: number) => Array.from({ length: n }, (_, i) => t.buffer.active.getLine(from + i)?.translateToString(true) ?? "");
  return { write: (d) => t.write(d), window: () => lines(t.buffer.active.viewportY, rows), all: () => lines(0, t.buffer.active.length), close: () => t.dispose() };
}

/** Lines of a request joined again where the CLI wrapped them: its margins, line numbers and spaces out. */
export const unwrapped = (lines: string[]): string => lines.map((l) => l.replace(/^[\s│]*(\d+ )?[-+]?/, "")).join("").replace(/\s/g, "");

export interface Shot {
  /** The person was asked. */
  asked: boolean;
  window: string[];
  all: string[];
  /** The call's result; null when none came. */
  result: { isError: boolean; text: string } | null;
}

/** One session in a terminal of that size; the person answers Yes to each request, whatever it shows. */
export async function askInTerminal(spawn: Spawn, argv: string[], opts: { cwd: string; env: NodeJS.ProcessEnv }, size: { cols: number; rows: number }, calls: ToolCall[]): Promise<Shot[]> {
  const api = await startFakeApi({ one: calls });
  const screen = terminal(size.cols, size.rows);
  const [file, ...args] = argv;
  let last = Date.now();
  const p = spawn(file!, [...args, turnMark("one")], { name: "xterm-256color", ...size, cwd: opts.cwd, env: { ...opts.env, ANTHROPIC_BASE_URL: api.url, TERM: "xterm-256color" } });
  p.onData((d) => {
    last = Date.now();
    screen.write(d);
  });
  const until = async (ok: () => boolean, ms: number) => {
    for (const t = Date.now(); !ok() && Date.now() - t < ms; ) await sleep(80);
    return ok();
  };
  const question = () => /Do you want|❯ 1\. Yes/.test(screen.window().join("\n"));
  const shots: Shot[] = [];
  try {
    for (let i = 0; i < calls.length; i++) {
      await until(() => api.results.length > i || question(), 60_000);
      const asked = api.results.length <= i && question();
      // The screen at rest: nothing written for half a second.
      if (asked) await until(() => Date.now() - last > 500, 8_000);
      const shot: Shot = { asked, window: screen.window(), all: screen.all(), result: null };
      if (asked) p.write("1");
      await until(() => api.results.length > i, 30_000);
      const r = api.results[i];
      shots.push({ ...shot, result: r ? { isError: r.isError, text: r.text } : null });
      if (!r) break;
    }
  } finally {
    p.kill();
    await sleep(500);
    screen.close();
    await api.close();
  }
  return shots;
}
