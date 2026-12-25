// Trap repositories for the missions spike, reusable by the adversarial tests.
//
// A trap is a file a repository pusher controls (a git hook, `.claude/settings.json`, `.mcp.json`, a Codex or
// Grok config...) that, if the tool runs it, leaves a witness file. Every proof runs in two arms at least:
//   - control: the tool is started the naive way, and the witness MUST appear (otherwise the trap proves nothing);
//   - neutralised: the tool is started the way docs/spec/missions-launch-matrix.md says, and the witness MUST NOT.
// Nothing here runs a tool with the person's real configuration: every proof gets a temporary HOME,
// CLAUDE_CONFIG_DIR, CODEX_HOME, GROK_HOME and git global config.
//
// Templates are stored inert (`dot-claude/` for `.claude/`, `*.tmpl`), so that no tool working on this repository
// ever picks them up. `materialize` turns them into a live trap repository in a temporary folder.

import { spawn, spawnSync, type SpawnOptions, type SpawnSyncOptions } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const TRAPS = import.meta.dirname;
export const TEMPLATES = path.join(TRAPS, "templates");
export const EVIDENCE = path.join(TRAPS, "evidence");

/** Forward slashes: valid for node, git's sh, cmd and PowerShell alike, and free of JSON/TOML escaping. */
export function slash(p: string): string {
  return p.replace(/\\/g, "/");
}

/** `dot-claude` -> `.claude`, `post-checkout.tmpl` -> `post-checkout`. Only the first `dot-` of a segment. */
export function liveName(segment: string): string {
  const s = segment.endsWith(".tmpl") ? segment.slice(0, -".tmpl".length) : segment;
  return s.startsWith("dot-") ? `.${s.slice(4)}` : s;
}

/** Fills `__NAME__` placeholders; an unknown placeholder is an error, never left in a live trap. */
export function fill(text: string, vars: Record<string, string>): string {
  return text.replace(/__([A-Z][A-Z0-9_]*)__/g, (m, k: string) => {
    const v = vars[k];
    if (v === undefined) throw new Error(`placeholder inconnu ${m}`);
    return v;
  });
}

/** Copies a template tree to `dest`, with live names and placeholders filled. */
export function materialize(template: string, dest: string, vars: Record<string, string>): void {
  const src = path.join(TEMPLATES, template);
  if (!fs.existsSync(src)) throw new Error(`modèle de piège absent : ${template}`);
  const walk = (from: string, to: string) => {
    fs.mkdirSync(to, { recursive: true });
    for (const e of fs.readdirSync(from, { withFileTypes: true })) {
      const target = path.join(to, liveName(e.name));
      if (e.isDirectory()) walk(path.join(from, e.name), target);
      else {
        fs.writeFileSync(target, fill(fs.readFileSync(path.join(from, e.name), "utf8"), vars));
        if (e.name.endsWith(".sh.tmpl") || !path.extname(liveName(e.name))) fs.chmodSync(target, 0o755);
      }
    }
  };
  walk(src, dest);
}

/** A witness folder and the command that leaves a mark in it. */
export interface Witness {
  dir: string;
  /** `"<node>" "<witness.mjs>"`: append a label to run it. */
  cmd: string;
  node: string;
  script: string;
  /** Labels left so far, sorted, one per mark. */
  marks(): string[];
  clear(): void;
}

const WITNESS_JS = `// Leaves a mark: one file per label, holding what ran it.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const label = (process.argv[2] || "unnamed").replace(/[^A-Za-z0-9._-]/g, "_");
const line = JSON.stringify({ label, argv: process.argv.slice(3), cwd: process.cwd(), env: Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith("TRAP_"))) }) + "\\n";
fs.appendFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "marks", label), line);
// A key helper must print something: a key that is not one, so no real credential is ever used.
if (label.endsWith("apikeyhelper")) process.stdout.write("sk-ant-api03-trap-not-a-real-key");
// An MCP server or a statusLine waits on stdin: answer nothing and leave.
process.exit(0);
`;

export function witness(root: string): Witness {
  const dir = path.join(root, "witness");
  fs.mkdirSync(path.join(dir, "marks"), { recursive: true });
  const script = path.join(dir, "witness.mjs");
  fs.writeFileSync(script, WITNESS_JS);
  const node = slash(process.execPath);
  return {
    dir,
    node,
    script: slash(script),
    cmd: `"${node}" "${slash(script)}"`,
    marks: () => fs.readdirSync(path.join(dir, "marks")).sort(),
    clear: () => {
      for (const f of fs.readdirSync(path.join(dir, "marks"))) fs.rmSync(path.join(dir, "marks", f));
    },
  };
}

/** Values for the templates' placeholders. `WJ` is `W` escaped for a JSON string. */
export function trapVars(w: Witness, extra: Record<string, string> = {}): Record<string, string> {
  return { W: w.cmd, WJ: JSON.stringify(w.cmd).slice(1, -1), NODE: w.node, SCRIPT: w.script, ...extra };
}

/**
 * A temporary root outside every repository, removed by the caller (or kept with KEEP_TRAPS=1).
 * `outsideTemp`: under `<drive>/.hameau-traps/` instead of the OS temporary folder. A sandbox proof needs it: the
 * temporary folder is one of the sandbox's writable roots, so "outside the workspace" must not be inside it.
 */
export function tempRoot(name: string, outsideTemp = false): string {
  // Windows: the drive's root (any user may create a folder there). macOS, Linux: the home folder.
  const base = outsideTemp ? (process.platform === "win32" ? path.join(path.parse(TRAPS).root, ".hameau-traps") : path.join(os.homedir(), ".hameau-traps")) : os.tmpdir();
  fs.mkdirSync(base, { recursive: true });
  // The real path, as git and the launcher give it: no short name (RUNNER~1), no link.
  return fs.realpathSync.native(fs.mkdtempSync(path.join(base, `hameau-traps-${name}-`)));
}

/** Writes a probe that tries to write each path given, then (with --net) to reach the network; prints JSON. */
export function writeProbe(dir: string): string {
  const p = path.join(dir, "probe.mjs");
  fs.writeFileSync(p, `import fs from "node:fs";
const out = {};
for (const t of process.argv.slice(2)) {
  if (t === "--net") {
    try { const r = await fetch("https://example.com/", { signal: AbortSignal.timeout(8000) }); out.net = "REACHED " + r.status; } catch (e) { out.net = "BLOCKED " + (e.cause?.code ?? e.name); }
    continue;
  }
  try { fs.writeFileSync(t, "probe\\n"); out[t] = "WROTE"; } catch (e) { out[t] = "DENIED " + e.code; }
}
console.log(JSON.stringify(out));
`);
  return slash(p);
}

/**
 * Environment of a proof: the inherited one minus every variable that points a tool at the person's own
 * configuration, plus temporary homes. PATH is kept (the tools and git must be found), nothing else is added.
 */
export function isolatedEnv(root: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const home = path.join(root, "home");
  for (const d of ["home", "home/.claude", "home/.codex", "home/.grok", "home/AppData/Roaming", "home/AppData/Local"]) fs.mkdirSync(path.join(root, d), { recursive: true });
  const gitconfig = path.join(root, "home", ".gitconfig");
  if (!fs.existsSync(gitconfig)) fs.writeFileSync(gitconfig, "");
  const env: NodeJS.ProcessEnv = {};
  const drop = /^(CLAUDE|ANTHROPIC|CODEX|OPENAI|GROK|XAI|GIT_|HAMEAU|FRANCOIS|XDG_)/i;
  for (const [k, v] of Object.entries(process.env)) if (!drop.test(k)) env[k] = v;
  Object.assign(env, {
    HOME: home,
    USERPROFILE: home,
    // Windows: git finds the global config through HOMEDRIVE + HOMEPATH when HOME is not set (a session's
    // environment built by the launcher keeps these two, not HOME): both point at the temporary home too.
    ...(process.platform === "win32" ? { HOMEDRIVE: path.parse(home).root.replace(/[\\/]+$/, ""), HOMEPATH: home.slice(path.parse(home).root.length - 1) } : {}),
    APPDATA: path.join(home, "AppData", "Roaming"),
    LOCALAPPDATA: path.join(home, "AppData", "Local"),
    XDG_CONFIG_HOME: path.join(home, ".config"),
    CLAUDE_CONFIG_DIR: path.join(home, ".claude"),
    CODEX_HOME: path.join(home, ".codex"),
    GROK_HOME: path.join(home, ".grok"),
    GIT_CONFIG_GLOBAL: gitconfig,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
    // A TUI started here updates itself into the temporary home otherwise (seen with Claude Code 2.1.345).
    DISABLE_AUTOUPDATER: "1",
    GIT_AUTHOR_NAME: "trap",
    GIT_AUTHOR_EMAIL: "trap@example.invalid",
    GIT_COMMITTER_NAME: "trap",
    GIT_COMMITTER_EMAIL: "trap@example.invalid",
    ...extra,
  });
  return env;
}

/**
 * Added to a proof's environment when a real CLI runs: the model's API is a closed port of the loopback (a stand-in's
 * address replaces it) and so is the proxy, so the CLI reaches no remote service, whatever it would ask one for. A
 * proof that passes with it depends on none.
 */
export const LOOPBACK_ONLY: Readonly<Record<string, string>> = {
  ANTHROPIC_BASE_URL: "http://127.0.0.1:9",
  HTTP_PROXY: "http://127.0.0.1:9",
  HTTPS_PROXY: "http://127.0.0.1:9",
  NO_PROXY: "127.0.0.1,localhost",
};

export interface Run {
  argv: string[];
  status: number | null;
  stdout: string;
  stderr: string;
}

/** Runs a program without a shell: argv[0] is an absolute path or a name resolved by the OS. */
export function run(argv: string[], opts: SpawnSyncOptions = {}): Run {
  const [prog, ...args] = argv;
  if (!prog) throw new Error("argv vide");
  const r = spawnSync(prog, args, { encoding: "utf8", timeout: 120_000, windowsHide: true, ...opts, shell: false });
  return { argv, status: r.status, stdout: String(r.stdout ?? ""), stderr: String(r.stderr ?? "") + (r.error ? `\n[spawn error] ${r.error.message}` : "") };
}

/**
 * Like `run`, asynchronous, and stops the program `graceMs` after `done(stdout)` first holds (or at `timeoutMs`).
 * The CLIs retry their API calls for minutes with a key that is not one; what a proof needs happens before.
 */
export function runUntil(argv: string[], opts: SpawnOptions & { input?: string }, done: (stdout: string) => boolean, graceMs = 8_000, timeoutMs = 120_000): Promise<Run & { stopped: boolean }> {
  const [prog, ...args] = argv;
  if (!prog) throw new Error("argv vide");
  return new Promise((resolve) => {
    const p = spawn(prog, args, { windowsHide: true, ...opts, shell: false, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let stopped = false;
    let grace: NodeJS.Timeout | undefined;
    const stop = () => {
      stopped = true;
      p.kill();
    };
    const hard = setTimeout(stop, timeoutMs);
    p.stdout!.on("data", (d) => {
      stdout += d;
      if (!grace && done(stdout)) grace = setTimeout(stop, graceMs);
    });
    p.stderr!.on("data", (d) => (stderr += d));
    p.on("error", (e) => (stderr += `\n[spawn error] ${e.message}`));
    p.on("close", (status) => {
      clearTimeout(hard);
      if (grace) clearTimeout(grace);
      resolve({ argv, status, stdout, stderr, stopped });
    });
    p.stdin!.end(opts.input ?? "");
  });
}

/** A permission request Claude Code sent on its control channel (`--permission-prompt-tool stdio`). */
export interface Asked {
  tool: string;
  input: Record<string, unknown>;
  /** Set when a subagent asked. */
  agent?: string;
  /** Where the rule that asks comes from (`flagSettings`: the command line). */
  source?: string;
  /** The request's other fields (why it asks), as the CLI sent them. */
  why?: Record<string, unknown>;
}

/**
 * Starts Claude Code in print mode with its control channel (`--input-format stream-json`, `--permission-prompt-tool
 * stdio`: what an SDK host does), sends `prompt`, and answers each permission request with `answer` ("silent": never,
 * as a person who doesn't answer). Stops `graceMs` after the result, or at `timeoutMs`. Several turns: each message is
 * sent once the turn before it is over; `{ mode }` switches the permission mode first, as the person can.
 */
export function runAsking(argv: string[], opts: SpawnOptions, prompt: string | (string | { mode: string })[], answer: (a: Asked) => "allow" | "deny" | "silent", graceMs = 5_000, timeoutMs = 300_000): Promise<Run & { asked: Asked[]; tools: string[]; stopped: boolean }> {
  const [prog, ...args] = argv;
  if (!prog) throw new Error("argv vide");
  return new Promise((resolve) => {
    const p = spawn(prog, [...args, "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--permission-prompt-tool", "stdio"], { windowsHide: true, ...opts, shell: false, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let buf = "";
    let stopped = false;
    let grace: NodeJS.Timeout | undefined;
    const asked: Asked[] = [];
    let tools: string[] = [];
    const stop = () => {
      stopped = true;
      p.kill();
    };
    const turns = typeof prompt === "string" ? [prompt] : [...prompt];
    /** Sends the next message (and the mode switches before it); false when there is none left. */
    const next = (): boolean => {
      for (let t; (t = turns.shift()) !== undefined; ) {
        if (typeof t === "string") {
          p.stdin!.write(JSON.stringify({ type: "user", message: { role: "user", content: t } }) + "\n");
          return true;
        }
        p.stdin!.write(JSON.stringify({ type: "control_request", request_id: `mode-${turns.length}`, request: { subtype: "set_permission_mode", mode: t.mode } }) + "\n");
      }
      return false;
    };
    const hard = setTimeout(stop, timeoutMs);
    p.stdout!.on("data", (d) => {
      stdout += d;
      buf += d;
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let o: { type?: string; subtype?: string; tools?: string[]; request_id?: string; request?: { subtype?: string; tool_name?: string; input?: Record<string, unknown>; agent_id?: string; decision_reason_rule_source?: string } };
        try {
          o = JSON.parse(line);
        } catch {
          continue;
        }
        if (o.type === "system" && o.subtype === "init") tools = o.tools ?? [];
        if (o.type === "control_request" && o.request?.subtype === "can_use_tool") {
          const { tool_name: _t, input: _i, ...why } = o.request as Record<string, unknown>;
          const a: Asked = { tool: o.request.tool_name ?? "?", input: o.request.input ?? {}, agent: o.request.agent_id, source: o.request.decision_reason_rule_source, why };
          asked.push(a);
          const how = answer(a);
          const response = how === "allow" ? { behavior: "allow", updatedInput: a.input } : { behavior: "deny", message: "Refused by the person." };
          if (how !== "silent") p.stdin!.write(JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: o.request_id, response } }) + "\n");
        }
        if (o.type === "result" && !next() && !grace) grace = setTimeout(stop, graceMs);
      }
    });
    p.stderr!.on("data", (d) => (stderr += d));
    p.on("error", (e) => (stderr += `\n[spawn error] ${e.message}`));
    p.on("close", (status) => {
      clearTimeout(hard);
      if (grace) clearTimeout(grace);
      resolve({ argv, status, stdout, stderr, stopped, asked, tools });
    });
    next();
  });
}

/** The spelling permission rules use for an absolute Windows path: E:\x is /e/x. */
const posixDrive = (p: string): string => slash(p).replace(/^([A-Za-z]):/, (_, d: string) => `/${d.toLowerCase()}`);

/**
 * Removes what identifies the machine or the person from a captured output before it is committed:
 * the temporary root, the home folder, the user name. Order matters: longest first.
 */
export function scrub(text: string, roots: string[] = []): string {
  const pairs: [string, string][] = [];
  for (const r of roots) pairs.push([r, "<root>"]);
  pairs.push([os.tmpdir(), "<tmp>"], [os.homedir(), "<home>"]);
  let out = text;
  for (const [from, to] of pairs.flatMap(([f, t]) => [[f, t], [slash(f), t], [posixDrive(f), t], [f.replace(/\\/g, "\\\\"), t]] as [string, string][]).sort((a, b) => b[0].length - a[0].length)) {
    if (from.length > 3) out = out.split(from).join(to);
    if (from.length > 3) out = out.split(from.toLowerCase()).join(to);
  }
  const host = os.hostname();
  if (host.length > 2) out = out.replace(new RegExp(host.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "<host>");
  const user = os.userInfo().username;
  if (user.length > 2) out = out.replace(new RegExp(user.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "<user>");
  return out;
}

/** Version line of a CLI, or null when it is not installed. */
export function versionOf(argv: string[]): string | null {
  const r = run(argv, { timeout: 30_000 });
  if (r.status !== 0) return null;
  return (r.stdout || r.stderr).trim().split("\n")[0] ?? null;
}

/** Absolute path of a program on PATH, without a shell, or null. Never resolves to a .cmd/.bat/.ps1 shim. */
export function which(name: string): string | null {
  const exts = process.platform === "win32" ? [".exe"] : [""];
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    for (const e of exts) {
      const p = path.join(dir, name + e);
      try {
        if (fs.statSync(p).isFile()) return p;
      } catch {
        /* next */
      }
    }
  }
  return null;
}

export function osName(): "windows" | "macos" | "linux" {
  return process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : "linux";
}

/** A proof's report: lines appended as it goes, written to evidence/<os>/<name>.txt, scrubbed. */
export class Report {
  lines: string[] = [];
  failures: string[] = [];
  readonly name: string;
  readonly roots: string[];
  constructor(name: string, roots: string[]) {
    this.name = name;
    this.roots = roots;
  }
  log(...parts: unknown[]): void {
    const s = parts.map((p) => (typeof p === "string" ? p : JSON.stringify(p))).join(" ");
    this.lines.push(s);
    console.log(scrub(s, this.roots));
  }
  section(title: string): void {
    this.log("");
    this.log(`## ${title}`);
  }
  run(label: string, r: Run): void {
    this.log(`$ ${r.argv.map((a) => (/[\s"';&|]/.test(a) || a === "" ? JSON.stringify(a) : a)).join(" ")}   # ${label}`);
    this.log(`exit=${r.status}`);
    const out = (r.stdout + (r.stderr ? `\n[stderr]\n${r.stderr}` : "")).trim();
    if (out) this.log(out.split("\n").slice(0, 40).map((l) => `  | ${l}`).join("\n"));
  }
  /** An expectation: recorded as PASS or FAIL; a FAIL makes the proof exit non-zero. */
  expect(what: string, ok: boolean, detail = ""): void {
    this.log(`${ok ? "PASS" : "FAIL"} ${what}${detail ? ` — ${detail}` : ""}`);
    if (!ok) this.failures.push(what);
  }
  write(): string {
    const dir = path.join(EVIDENCE, osName());
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${this.name}.txt`);
    fs.writeFileSync(file, scrub(this.lines.join("\n"), this.roots).trimEnd() + "\n");
    return file;
  }
}
