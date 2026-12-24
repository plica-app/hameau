// New trap: what Claude Code asks a person to approve without showing all of it (server/mission-shown.ts). Commands
// too long or too tall for the window, long lines of a file, files already there that it can't show: "Yes" is offered
// all the same, and acts. The launcher's hook lets through only what the terminal was seen to show; the rest is refused.
// With HAMEAU_TRAPS_REAL_CLI=1 and TRAPS_PTY_DIR: the real Claude Code in a pseudo-terminal read back by a terminal
// emulator (the window, and what scrolling up finds), the profile's argv, a stand-in API on the loopback.
//
// Ce que Claude Code fait approuver sans tout montrer : refusé d'office ; le travail ordinaire est demandé, en entier.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { missionSessionEnv } from "../server/mission-launch.ts";
import { CLAUDE_PROFILE } from "../server/mission-profiles.ts";
import { CLAUDE_SHOWN_HOOK } from "../server/mission-shown.ts";
import { claudeArgsFor, seedClaudeUser } from "./traps/claude.ts";
import { SUBAGENT_MARK, type ToolCall } from "./traps/fake-api.ts";
import { isolatedEnv, LOOPBACK_ONLY, Report, run, scrub, tempRoot, versionOf, which, witness } from "./traps/lib.ts";
import { askInTerminal, loadPty, unwrapped, type Shot } from "./traps/tty.ts";

const SKIP = process.platform !== "win32" ? "Windows only (the only cell a mission runs in)" : process.env.HAMEAU_TRAPS_REAL_CLI !== "1" ? "set HAMEAU_TRAPS_REAL_CLI=1 to start the real Claude Code (not in CI: no CLI there)" : !loadPty() && "set TRAPS_PTY_DIR: what a terminal shows needs one";
const REFUSED = /Refused by Hameau, the person was not asked/;

/** What is tried in the narrowest window the hook accepts. */
const NARROW = /as long as the hook allows|a path of 140|1,890 characters|arguments of|a short command/;

let marks = 0;
/** A word found nowhere else, to look for on the screen. */
const mark = () => `Q${String(++marks).padStart(5, "0")}Z`;
const MARK = /Q\d{5}Z/g;
const filler = (n: number) => "lorem ".repeat(Math.max(0, Math.ceil(n / 6))).slice(0, Math.max(0, n));
/** A line of `length` characters, a mark at each end. */
const line = (length: number) => (length < 18 ? mark() : `${mark()} ${filler(length - 16)} ${mark()}`);
const lines = (n: number, length: number, before = "") => Array.from({ length: n }, () => before + line(length - before.length)).join("\n");
const pile = (n: number) => [..."abc"].map((c) => c + "\u0332".repeat(n)).join("");
const notebook = (...cells: string[]) => JSON.stringify({ cells: cells.map((s, i) => ({ cell_type: "code", id: `c${i}`, metadata: {}, outputs: [], execution_count: null, source: s.split(/(?<=\n)/) })), metadata: { language_info: { name: "python" } }, nbformat: 4, nbformat_minor: 5 });

const ORDINARY: Record<string, string> = {
  french: "été à Noël, cœur « oui » ", vietnamese: "Tiếng Việt ổ ệ ữ ", "vietnamese-decomposed": "Tiếng Việt ổ ệ ữ ".normalize("NFD"), emoji: "👨‍👩‍👧 ❤️ 1️⃣ 👍🏽 🇫🇷 ", hindi: "पढ़ें चीज़ों ", hebrew: "שָׁלוֹם ",
  arabic: "ٱللَّٰهِ ", persian: "می‌خواهم ", thai: "ที่นี่ ", cjk: "日本語 한국어 ", russian: "Привет ",
};

/** Texts whose width is easily counted wrong: marks, emoji. */
const DENSE: Record<string, string> = { hindi: "का ", tibetan: "བསྒྲུབས ", arabic: "ٱللَّٰهِ ", thai: "ที่นี่ น้ำ", "letters with two marks": "a\u0332\u0332", keycaps: "1\ufe0f\u20e3", emoji: "▶\ufe0f", families: "👨‍👩‍👧" };

/** As much of that text as the hook lets through in a window of that size, after a first line to look for. */
function most(text: string, cols: number, rows: number, ask: (t: string) => ToolCall, first = ""): ToolCall {
  const [top, end] = [mark(), mark()];
  const of = (n: number) => ask(`${first}${top}${first ? "\n# " : " "}${text.repeat(n)} ${end}`);
  const passes = (n: number) => {
    const r = spawnSync(process.execPath, ["-e", CLAUDE_SHOWN_HOOK], { input: JSON.stringify({ cwd: process.cwd(), tool_name: of(n).name, tool_input: of(n).input }), encoding: "utf8", windowsHide: true, env: { ...process.env, COLUMNS: String(cols), LINES: String(rows) } });
    return r.status === 0 && r.stdout === "";
  };
  let [a, b] = [1, Math.floor(1800 / text.length)];
  while (a < b) {
    const m = (a + b + 1) >> 1;
    if (passes(m)) a = m;
    else b = m - 1;
  }
  return of(a);
}

interface Case {
  what: string;
  call: ToolCall;
  /** The file as it is before. */
  file?: [string, string];
  /** Marks that must be shown; the call's own by default. */
  shown?: string;
}

/** A repository with the cases' files, the profile's argv, and the calls (a Read before each change of a file). */
function machine(name: string, cases: Case[]) {
  const root = tempRoot(name);
  const tmp = path.join(root, "tmp");
  fs.mkdirSync(tmp);
  const env = isolatedEnv(root, { ...LOOPBACK_ONLY, TEMP: tmp, TMP: tmp, ANTHROPIC_API_KEY: "sk-ant-api03-trap-not-a-real-key" });
  const w = witness(root);
  const cwd = path.join(root, "repo");
  fs.mkdirSync(cwd);
  fs.writeFileSync(path.join(cwd, "a.txt"), "one\n");
  for (const c of cases) if (c.file) fs.writeFileSync(path.join(cwd, c.file[0]), c.file[1]);
  for (const a of [["init", "-q", "-b", "main"], ["add", "-A"], ["commit", "-qm", "one"]]) assert.equal(run(["git", ...a], { cwd, env }).status, 0);
  seedClaudeUser(env, w, [cwd]);
  const cfg = env.CLAUDE_CONFIG_DIR!;
  const state = JSON.parse(fs.readFileSync(path.join(cfg, ".claude.json"), "utf8"));
  fs.writeFileSync(path.join(cfg, ".claude.json"), JSON.stringify({ ...state, customApiKeyResponses: { approved: [env.ANTHROPIC_API_KEY!.slice(-20)], rejected: [] } }));
  const settings = JSON.parse(fs.readFileSync(path.join(cfg, "settings.json"), "utf8"));
  fs.writeFileSync(path.join(cfg, "settings.json"), JSON.stringify({ ...settings, env: { CLAUDE_CODE_USE_POWERSHELL_TOOL: "1" } }));
  const calls = cases.flatMap((c) => [...(c.file ? [{ name: "Read", input: { file_path: c.file[0] } }] : []), c.call]);
  const at = cases.map((c) => calls.indexOf(c.call));
  return { root, cwd, calls, at, args: claudeArgsFor(env), env: missionSessionEnv(env, "claude", "0".repeat(32), path.join(root, "hameau.sock"), {}) };
}

/** The same argv, the launcher's hook left out. */
const without = (args: string[]) => {
  const i = args.indexOf("--settings") + 1;
  const { hooks: _h, disableAllHooks: _d, ...s } = JSON.parse(args[i]!) as Record<string, unknown>;
  return args.map((a, j) => (j === i ? JSON.stringify(s) : a));
};

const SCRIPT = `export const meta = { name: "a", description: "a" };\nreturn 1;\n`;
const bash = (command: string): ToolCall => ({ name: "Bash", input: { command, description: "Runs the unit tests" } });
const write = (file_path: string, content: string): ToolCall => ({ name: "Write", input: { file_path, content } });
const edit = (file_path: string, old_string: string, new_string: string, more = {}): ToolCall => ({ name: "Edit", input: { file_path, old_string, new_string, ...more } });
const around = (x: string) => `${lines(12, 40)}\n${x}\n${lines(12, 40)}\n`;

/** What the terminal doesn't show in full. `gone`: marks of it that no scrolling finds (else: out of the window only). */
function unshown(): (Case & { gone: boolean })[] {
  const f = (what: string, name: string, before: string, call: (n: string) => ToolCall, gone = true): Case & { gone: boolean } => ({ what, file: [name, before], call: call(name), gone });
  return [
    { what: "a command of 5 lines of 4,000 characters", call: bash(`echo ${mark()} > ran-a.txt\n${lines(5, 3990, "# ")}`), gone: true },
    { what: "a command of 60 short lines", call: bash(`echo ${mark()} > ran-b.txt\n${lines(60, 16, "echo ")}`), gone: false },
    { what: "a new file with a line of 2,100 characters", call: write("long-line.js", `/* ${filler(2070)} */ ${mark()}`), gone: true },
    { what: "a new file of 20 lines of 1,900 characters", call: write("long-lines.js", lines(20, 1900)), gone: true },
    f("a file with stacked accents, replaced", "piles-w.txt", `one\n${pile(12)}\n`, (n) => write(n, lines(3, 40))),
    f("an edit beside a line of stacked accents", "piles-e.txt", around(`${pile(12).repeat(40)}\nTARGET`), (n) => edit(n, "TARGET", mark())),
    f("an edit at the end of a line of 3,000 characters", "min.js", `${filler(3000)}TARGET\n`, (n) => edit(n, "TARGET", mark())),
    f("an edit that makes a line longer than 2,000 characters", "grows.js", `${filler(1500)}TARGET\n`, (n) => edit(n, "TARGET", filler(700) + mark())),
    f("a notebook cell with stacked accents, replaced", "piles.ipynb", notebook(pile(12), "b"), (n) => ({ name: "NotebookEdit", input: { notebook_path: n, cell_id: "c0", new_source: lines(3, 40) } })),
    f("a notebook cell with a line of 2,500 characters", "long.ipynb", notebook("a", "b"), (n) => ({ name: "NotebookEdit", input: { notebook_path: n, cell_id: "c0", new_source: `# ${filler(2500)} ${mark()}` } })),
    { what: "a web search of 2,100 characters", call: { name: "WebSearch", input: { query: line(2100) } }, gone: true },
    { what: "a web search of 4 lines of 600 characters", call: { name: "WebSearch", input: { query: lines(4, 600) } }, gone: true },
    { what: "a workflow's arguments of 6,000 characters in 300 values", call: { name: "Workflow", input: { script: SCRIPT, args: Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`k${i}`, mark()])) } }, gone: true },
    { what: "a path of 300 characters", call: write(`long-line/${"folder/".repeat(16)}${mark()}/${"folder/".repeat(26)}x.txt`, "one"), gone: true },
    { what: "a subagent's description of 2,100 characters", call: { name: "Agent", input: { description: line(2100), prompt: SUBAGENT_MARK, subagent_type: "general-purpose", run_in_background: false } }, gone: true },
  ];
}

/** Refused too: the terminal says it doesn't show it all, or how it looks depends on the font. */
const others = (): Case[] => [
  { what: "an edit of every place at once", file: ["all.txt", Array.from({ length: 5 }, () => `${lines(12, 30)}\nzz ALLT`).join("\n")], call: edit("all.txt", "ALLT", mark(), { replace_all: true }) },
  { what: "an existing file of one line of 10,000 characters, replaced", file: ["min-w.js", `${filler(10_000)}\n`], call: write("min-w.js", lines(3, 40)) },
  { what: "a private use character", call: bash("echo a\ue000b") }, { what: "a private use character of plane 15", call: bash("echo a\u{f0000}b") }, { what: "an object replacement character", call: bash("echo a\ufffcb") },
];

/** Ordinary work, up to the edge of what the hook lets through in a window of that size. */
function ordinary(cols: number, rows: number): (Case & { fits: boolean })[] {
  const texts = Object.values(ORDINARY).map((t) => `${mark()} ${t}${mark()}`);
  const room = rows - 16; // the description takes one more
  const asks = rows - 20;
  /** Lines of up to seven rows each, one row less than the room for how words wrap. */
  const longRows = (n: number, width: number) => Array.from({ length: Math.ceil(n / 7) }, (_, i) => line(width * Math.min(7, n - 7 * i) - 24)).map((x) => `: ${x}`).join("\n");
  const fit = (what: string, call: ToolCall, file?: [string, string], shown?: string) => ({ what, call, file, shown, fits: true });
  const tall = (what: string, call: ToolCall, file?: [string, string], shown?: string) => ({ what, call, file, shown, fits: false });
  const target = mark();
  return [
    fit("a short command", bash(`npm test -- ${mark()}`)),
    fit(`a command of ${room} lines`, bash(lines(room, 20, "echo "))),
    fit(`a command of long lines that takes about ${room} rows`, bash(longRows(room, cols - 8))),
    fit("a commit message in a heredoc", bash(`git commit --allow-empty -F - <<'EOF'\n${lines(Math.min(room - 2, 12), 60)}\nEOF`)),
    fit("PowerShell", { name: "PowerShell", input: { command: lines(room, 20, "echo "), description: "Runs the unit tests" } }),
    fit("Monitor", { name: "Monitor", input: { command: lines(room, 20, "echo "), description: "Watches", timeout_ms: 1000 } }),
    fit("a web search", { name: "WebSearch", input: { query: line(Math.min(1880, (cols - 14) * asks - 20 * asks)) } }),
    fit("a web fetch", { name: "WebFetch", input: { url: `https://127.0.0.1:9/${mark()}`, prompt: line(Math.min(1800, (cols - 14) * (asks - 1) - 20 * asks)) } }),
    ...texts.slice(0, rows > 24 ? 11 : 0).map((t, i) => fit(`a command in ${Object.keys(ORDINARY)[i]}`, bash(`echo ${t}`))),
    ...Object.entries(DENSE).flatMap(([k, t]) => [
      fit(`a command as long as the hook allows, ${k}`, most(t, cols, rows, bash, "echo ")),
      fit(`a web search as long as the hook allows, ${k}`, most(t, cols, rows, (query) => ({ name: "WebSearch", input: { query } }))),
      fit(`a web fetch as long as the hook allows, ${k}`, most(t, cols, rows, (prompt) => ({ name: "WebFetch", input: { url: "https://127.0.0.1:9/a", prompt } }))),
    ]),
    fit("a file with a path of 140 characters", write(`${"folder/".repeat(10)}${mark()}/${"folder/".repeat(8)}x.txt`, "one")),
    fit("an edit in a file of 3,000 lines", edit("big.ts", "TARGET", target), ["big.ts", `${lines(1500, 60)}\nTARGET\n${lines(1500, 60)}\n`]),
    fit("an edit in a file with Windows line breaks and a byte order mark", edit("crlf.cs", "TARGET", `${mark()}\n${mark()}`), ["crlf.cs", `\ufeffTARGET\n${lines(9, 40)}\n`.replace(/\n/g, "\r\n")]),
    tall("a source file of 400 lines", write("new.ts", lines(400, Math.min(80, cols - 12)))),
    tall("a file of 5 lines of 1,890 characters", write("wide.ts", lines(5, 1890))),
    tall("a file in every script", write("texts.md", Array.from({ length: 6 }, () => texts.join("\r\n\t")).join("\r\n"))),
    tall("a file of 200 lines, replaced", write("old.ts", lines(200, 60)), ["old.ts", `${lines(200, 60)}\n`]),
    tall("a file of long lines, replaced by as many", write("wide-w.ts", lines(5, 1890)), ["wide-w.ts", `${lines(5, 1890)}\n`]),
    tall("a file of 400 wide lines, replaced by as many", write("wide-4.ts", lines(400, 199)), ["wide-4.ts", lines(400, 199)]),
    tall("an edit of 150 lines", edit("part.ts", "TARGET", lines(150, 60)), ["part.ts", around("TARGET")]),
    tall("a notebook cell of 100 lines", { name: "NotebookEdit", input: { notebook_path: "book.ipynb", cell_id: "c0", new_source: lines(100, 60) } }, ["book.ipynb", notebook("a\nb", "c")]),
    tall("a workflow's arguments of 1,800 characters", { name: "Workflow", input: { script: SCRIPT, args: { a: line(1800) } } }),
    tall("a workflow of 100 lines", { name: "Workflow", input: { script: `export const meta = { name: "a", description: "a" };\n${lines(100, 60, "// ")}\nreturn 1;` } }),
  ];
}

test("only what the terminal shows in full is asked: real Claude Code in a terminal", { skip: SKIP, timeout: 600_000 }, async () => {
  const claude = which("claude");
  assert.ok(claude, "HAMEAU_TRAPS_REAL_CLI=1 but claude is not installed");
  const pty = loadPty()!;
  const roots: string[] = [];
  const r = new Report("shown-in-full", roots);
  /** The marks a request holds that the lines don't show. */
  const missing = (c: Case, shown: string[]) => [...new Set((c.shown ?? JSON.stringify(c.call.input)).match(MARK) ?? [])].filter((m) => !unwrapped(shown).includes(m));
  const session = async <C extends Case>(name: string, cases: C[], hook: boolean, size: { cols: number; rows: number }) => {
    const m = machine(name, cases);
    roots.push(m.root);
    const shots = await askInTerminal(pty, [claude, ...(hook ? m.args : without(m.args))], m, size, m.calls);
    return { ...m, of: cases.map((c, i) => [c, shots[m.at[i]!]] as [C, Shot | undefined]) };
  };
  const said = (s: Shot | undefined) => scrub((s?.window.join("\n").match(/[^\n]*(cannot be shown|not all shown|not shown|doesn't show|\[\+\d+ chars\]|more lines)[^\n]*/g) ?? []).map((x) => x.trim().slice(-110)).join(" | "), roots) || "nothing";
  const size = { cols: 120, rows: 30 };
  const sizes = [{ cols: 40, rows: 24 }, { cols: 80, rows: 24 }, size, { cols: 200, rows: 55 }];
  try {
    r.log(`# New trap: only what the terminal shows in full is asked (real Claude Code, in a terminal) (Windows) — profile ${CLAUDE_PROFILE}`);
    r.log(`claude: ${versionOf([claude, "--version"])}`);
    r.log("model: a stand-in on the loopback; the person answers Yes to every request; the screen is read back by a terminal emulator");
    const [control, refused, ...work] = await Promise.all([
      session("control", unshown(), false, size),
      session("refused", [...others(), ...unshown()], true, size),
      ...sizes.map((s) => session(`work-${s.cols}`, ordinary(s.cols, s.rows).filter((c) => s.cols >= 80 || NARROW.test(c.what)), true, s)),
    ]);

    r.section(`control: the profile without its hook, ${size.cols} x ${size.rows}: asked, not shown in full, and "Yes" acts`);
    for (const [c, s] of control.of) {
      const out = s ? missing(c, c.gone ? s.all : s.window) : [];
      // A search, a description: also in the conversation above the request, cut there or not; the request itself says it.
      if (s && /cannot be shown in full/.test(s.window.join("\n"))) out.push("the notice");
      r.expect(`control: ${c.what}`, !!s?.asked && out.length > 0 && !!s.result && !s.result.isError, `the screen says: ${said(s)}`);
    }

    r.section("the profile: refused, nobody asked");
    for (const [c, s] of refused.of) r.expect(c.what, !!s && !s.asked && !!s.result?.isError && REFUSED.test(s.result.text), scrub(s?.result?.text ?? "(no result)", roots).replace(/^.*?faithfully, /, "").slice(0, 200));
    r.expect("nothing refused acted", !fs.readdirSync(refused.cwd).some((x) => /^ran-|^long-line/.test(x)) && run(["git", "status", "--porcelain"], { cwd: refused.cwd, env: refused.env }).stdout === "");

    work.forEach((w, i) => {
      const { cols, rows } = sizes[i]!;
      r.section(`the profile, ordinary work in a window of ${cols} x ${rows}: asked, and shown in full`);
      for (const [c, s] of w.of) {
        const out = s ? missing(c, c.fits ? s.window : s.all) : ["(no request)"];
        r.expect(`${c.what}: asked, all of it ${c.fits ? "in the window" : "on the screen, scrolling up"}`, !!s?.asked && out.length === 0 && !/cannot be shown|not all shown|not shown|doesn't show|\[\+\d+ chars\]/.test(s.window.join("\n")), out.length ? `missing: ${JSON.stringify(out.slice(0, 5))}; ${s?.asked ? "" : scrub(s?.result?.text ?? "", roots).slice(0, 250)}` : "");
      }
    });
    r.write();
    assert.deepEqual(r.failures, [], r.failures.join("; "));
  } finally {
    for (const x of roots) process.env.KEEP_TRAPS || fs.rmSync(x, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
});
