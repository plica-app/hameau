// The hook that refuses a request the terminal can't show (server/mission-shown.ts): the code shipped, run as Claude
// Code runs it (`node -e`, the call on stdin). With the real CLI: conformance/adverse-traps.test.ts.

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CLAUDE_SHOWN_HOOK } from "./mission-shown.ts";
import { CLAUDE_ASK_TOOLS, claudeShownHook } from "./mission-profiles.ts";

/** "" when the hook lets the request go on, its reason when it refuses, `exit <n>` when it fails. */
function ask(stdin: string, env: Record<string, string> = {}): Promise<string> {
  const { COLUMNS: _c, LINES: _l, CLAUDE_PROJECT_DIR: _p, ...rest } = process.env;
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ["-e", CLAUDE_SHOWN_HOOK], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true, env: { ...rest, CLAUDE_CONFIG_DIR: path.join(root, "config"), ...env } });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.on("error", reject);
    p.on("close", (code) => {
      if (code !== 0) return resolve(`exit ${code}`);
      if (!out) return resolve("");
      const o = JSON.parse(out).hookSpecificOutput;
      resolve(o.hookEventName === "PreToolUse" && o.permissionDecision === "deny" ? o.permissionDecisionReason : `unexpected ${out}`);
    });
    p.stdin.on("error", () => {});
    p.stdin.end(stdin);
  });
}
/** A mission's worktree, and a folder outside it. */
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "hameau-shown-")));
const work = path.join(root, "work");
fs.mkdirSync(path.join(work, "sub"), { recursive: true });
fs.mkdirSync(path.join(root, "config", "plans"), { recursive: true });
fs.writeFileSync(path.join(work, ".git"), "gitdir: elsewhere\n");
after(() => fs.rmSync(root, { recursive: true, force: true }));
let files = 0;
/** A file of the worktree with that content. */
const file = (content: string | Buffer, name = `f${files++}.txt`) => {
  const f = path.join(work, name);
  fs.writeFileSync(f, content);
  return f;
};
const call = (tool_name: string, tool_input: unknown, env?: Record<string, string>, cwd = work) => ask(JSON.stringify({ hook_event_name: "PreToolUse", cwd, tool_name, tool_input }), env);
const bash = (command: string) => call("Bash", { command, description: "Runs a command" });

/** Runs the checks a few at a time. */
async function each<T>(xs: readonly T[], f: (x: T) => Promise<void>) {
  const left = [...xs];
  await Promise.all(Array.from({ length: 6 }, async () => { for (let x; (x = left.shift()) !== undefined; ) await f(x); }));
}
const VIET = "Tiếng Việt, một chữ ổ ệ ữ";
const long = (n: number, c = "x") => c.repeat(n);

test("ordinary text goes on to the person: accents composed or not, emoji, other scripts, tabs and line breaks, no-break spaces", async () => {
  const ok = [
    "git commit -m \"été à Noël, cœur\"", "été à Noël".normalize("NFD"), VIET.normalize("NFC"), VIET.normalize("NFD"),
    "👨‍👩‍👧 ❤️ 1️⃣ 👍🏽 🇫🇷 🏴󠁧󠁢󠁥󠁮󠁧󠁿 🏳️‍🌈", "日本語 한국어 中文", "한국어 が".normalize("NFD"), "Привет, Ελλάδα", "پیام می‌خواهم", "ٱللَّٰهِ", "שָׁלוֹם בְּרֵאשִׁ֖ית",
    "पढ़ें चीज़ों क्‍ष", "ที่นี่ น้ำ", "தமிழ் മലയാളം ខ្ញុំ မြန်မာ བསྒྲུབས", "a\r\nb\tc\nd", "« a » b\u202f!", "a ≠ b".normalize("NFD"), "",
  ];
  await each(ok, async (s) => assert.equal(await bash(s), "", JSON.stringify(s.slice(0, 60))));
});

test("what the terminal can't show is refused, by code points, the text never repeated", async () => {
  const no: [string, RegExp][] = [
    ["abc" + "\u0332".repeat(3), /U\+0332 U\+0332 U\+0332/], ["a\u0332\u033f\u0305", /U\+0332 U\+033F U\+0305/], ["x" + "\u0305".repeat(25), /U\+0305/], ["\u0915" + "\u093c".repeat(4), /U\+093C/], ["\u0628\u0650\u064d\u0655\u0656", /U\+0650/], ["a\u0e35\u0e48\u0e35", /U\+0E35/],
    ["a\u200bb", /U\+200B/], ["a\u200db", /U\+200D/], ["a\u202eb", /U\+202E/], ["a\u2066b", /U\+2066/], ["\ufeffa", /U\+FEFF/], ["a\u00adb", /U\+00AD/], ["a\u034fb", /U\+034F/], ["a\u3164b", /U\+3164/], ["a\ufe0fb", /U\+FE0F/], ["\u260e\ufe0e", /U\+FE0E/], ["a\u2800b", /U\+2800/], ["a\u{e0041}b", /U\+E0041/], ["🏴\u{e0061}\u{e0062}", /U\+E0061/],
    ["a\u001b[8mb", /U\+001B/], ["a\rb", /U\+000D/], ["a\0b", /U\+0000/], ["a\bb", /U\+0008/], ["a\u007fb", /U\+007F/], ["a\u0085b", /U\+0085/], ["a\u2028b", /U\+2028/], ["a\ud800b", /U\+D800/],
    ["a\ue000b", /U\+E000/], ["a\uf8ffb", /U\+F8FF/], ["a\u{f0000}b", /U\+F0000/], ["a\u{100000}b", /U\+100000/], ["a\ufffcb", /U\+FFFC/], ["a\u0378b", /U\+0378/],
  ];
  await each(no, async ([s, why]) => {
    const r = await bash(s);
    assert.match(r, why, JSON.stringify(s.slice(0, 60)));
    assert.match(r, /^Refused by Hameau, the person was not asked: [\x20-\x7e]+$/);
  });
});

test("every string of the input counts, whatever the tool", async () => {
  const m = "a\u0332\u0332\u0332";
  const f = path.join(work, "new.txt");
  const no: [string, unknown][] = [
    ["Bash", { command: "ls", description: m }], ["PowerShell", { command: m }], ["Monitor", { command: m }], ["Monitor", { ws: { url: m } }], ["Write", { file_path: f, content: m }], ["Write", { file_path: m, content: "" }],
    ["Edit", { file_path: f, old_string: m, new_string: "" }], ["NotebookEdit", { notebook_path: f, new_source: m }], ["WebFetch", { url: "https://a.test", prompt: m }], ["WebSearch", { query: "a", allowed_domains: ["b", m] }],
    ["Agent", { description: "a", prompt: m }], ["Task", { description: "a", prompt: m }], ["Skill", { skill: "a", args: m }], ["Workflow", { script: m }], ["Workflow", { script: "a", args: { b: [m] } }], ["Bash", { command: "ls", [m]: 1 }], ["Bash", { a: { b: [{ c: m }] } }],
  ];
  await each(no, async ([t, i]) => assert.match(await call(t, i), /^Refused by Hameau.*U\+0332/, `${t} ${JSON.stringify(i).slice(0, 80)}`));
});

test("a command, a search, an address, a description: no taller than the window", async () => {
  const cmd = (n: number, l = "echo ok") => ({ command: Array(n).fill(l).join("\n"), description: "Runs a command" });
  const big = { COLUMNS: "200", LINES: "55" };
  const ok: [string, unknown, Record<string, string>?][] = [
    ["Bash", cmd(14)], ["PowerShell", cmd(14)], ["Monitor", cmd(14)], ["Bash", cmd(39), big], ["Bash", cmd(8), { COLUMNS: "80", LINES: "24" }], ["Bash", cmd(1, long(1500))], ["Bash", cmd(2, "日".repeat(350))],
    ["WebSearch", { query: long(1000) }], ["WebFetch", { url: "https://a.test", prompt: long(900) }], ["Agent", { description: long(900), prompt: "a" }],
    ["Agent", { description: "a", prompt: long(9000) }], ["Task", { prompt: long(9000) }], ["Skill", { skill: "a", args: "a\n".repeat(9000) }], ["Bash", { command: "ls", timeout: 5, run_in_background: true, x: null }],
  ];
  await each(ok, async ([t, i, e]) => assert.equal(await call(t, i, e), "", `${t} ${JSON.stringify(i).slice(0, 80)}`));
  const no: [string, unknown, RegExp, Record<string, string>?][] = [
    ["Bash", cmd(15), /takes 16 rows and a window of 120 x 30 has room for 15/], ["PowerShell", cmd(15), /16 rows/], ["Monitor", cmd(15), /16 rows/], ["Bash", cmd(40), /200 x 55/, big], ["Bash", cmd(1), /room for 0/, { LINES: "14" }],
    ["Bash", { command: "ls", description: long(1800) }, /rows/], ["Bash", { command: "ls", description: `${long(1000)}\n${long(1000)}` }, /its description is too long/, { COLUMNS: "300", LINES: "90" }],
    ["Bash", cmd(14, long(60, "word ")), /rows/, { COLUMNS: "80", LINES: "30" }], ["Bash", cmd(9, "日".repeat(100)), /rows/], ["Bash", cmd(1, long(1901)), /longer than 1900/, { COLUMNS: "900", LINES: "90" }],
    ["Bash", cmd(12, long(900)), /too long/, { COLUMNS: "900", LINES: "90" }], ["Bash", cmd(5, "\ta".repeat(100)), /rows/],
    // Marks and emoji take room too; a window too narrow is refused at once.
    ["Bash", cmd(3, "का ".repeat(250)), /rows/], ["Bash", cmd(3, "\u25b6\ufe0f".repeat(300)), /rows/], ["Bash", cmd(3, "1\ufe0f\u20e3".repeat(300)), /rows/], ["Bash", cmd(3, "a\u0332\u0332".repeat(200)), /rows/],
    ["Bash", cmd(1), /less than 40 columns/, { COLUMNS: "8" }], ["WebSearch", { query: "ab" }, /less than 40 columns/, { COLUMNS: "14" }], ["Write", { file_path: path.join(work, "n.txt"), content: "a" }, /less than 40 columns/, { COLUMNS: "39" }],
    ["WebSearch", { query: long(1300) }, /rows/], ["WebSearch", { query: `${long(1000)}\n${long(1000)}` }, /too long/, { COLUMNS: "300", LINES: "90" }], ["WebFetch", { url: `https://a.test/${long(1300)}`, prompt: "a" }, /rows/], ["Agent", { description: long(1300), prompt: "a" }, /rows/],
  ];
  await each(no, async ([t, i, why, e]) => assert.match(await call(t, i, e), why, `${t} ${JSON.stringify(i).slice(0, 80)}`));
});

const LINES = (n: number, l = "const a = 1; // été") => Array(n).fill(l).join("\n");

test("a file's new content: 400 lines, no very long line", async () => {
  const f = path.join(work, "new.ts");
  const ok = ["", LINES(400), `${LINES(400)}\n`, LINES(5, long(1900)), LINES(400, long(200)), `a\r\n\tb ${VIET}\r\n`];
  await each(ok, async (s) => assert.equal(await call("Write", { file_path: f, content: s }), "", s.slice(0, 40)));
  const no: [string, RegExp][] = [[LINES(401), /401 lines, 400 at most/], [`${LINES(401)}\n`, /401 lines/], [long(1901), /longer than 1900/], [`a\n${long(951, "😀")}`, /longer than 1900/], [LINES(6, long(1900)), /too long/], [LINES(400, long(201)), /too long/], [long(1890) + "\ta", /longer than 1900/]];
  await each(no, async ([s, why]) => {
    assert.match(await call("Write", { file_path: f, content: s }), why);
    assert.match(await call("Workflow", { script: s }), why);
    assert.match(await call("NotebookEdit", { notebook_path: file(NB("a")), cell_id: "c0", new_source: s }), why);
    assert.match(await call("Edit", { file_path: file("a TARGET b\n"), old_string: "TARGET", new_string: s }), why);
  });
});

const PILE = "a\u0332\u0332\u0332";
const NB = (...cells: string[]) => JSON.stringify({ cells: cells.map((source, i) => ({ cell_type: "code", id: `c${i}`, source: source.split(/(?<=\n)/) })) });

test("the file already there: what replacing or changing it would show", async () => {
  const w = (f: string, content = "new\n") => ["Write", { file_path: f, content }] as const;
  const e = (content: string | Buffer, new_string = "new", old_string = "TARGET", more = {}) => ["Edit", { file_path: file(content), old_string, new_string, ...more }] as const;
  const n = (content: string, more: object) => ["NotebookEdit", { notebook_path: file(content), new_source: "new", ...more }] as const;
  const far = LINES(8);
  const ok = [
    w(file(LINES(400))), w(file("\ufeffa\r\nb\r\n")), w(path.join(work, "sub", "deep", "new.txt")), w(file("")),
    e("TARGET"), e(`${LINES(3000)}\nTARGET\n${LINES(3000)}`), e(`${PILE}\n${long(5000)}\n${far}\nTARGET\n${far}\n${long(5000)}\n${PILE}`), e("\ufeffa\r\nTARGET\r\nb\r\n", "c\nd", "a\nTARGET"), e(Buffer.from("\ufeffa\nTARGET\n", "utf16le")),
    e("été TARGET", "", " TARGET"), ["Edit", { file_path: path.join(work, "made.txt"), old_string: "", new_string: "new" }] as const, e("a TARGET", "$& new"),
    n(NB("a\nb", PILE), { cell_id: "c0" }), n(NB("a", PILE), { cell_id: "cell-0" }), n(NB(PILE), { edit_mode: "insert", cell_type: "code" }), n(NB("a"), { cell_id: "c0", edit_mode: "delete", new_source: "" }),
    ["Workflow", { scriptPath: file("return 1;"), args: { a: 1 } }] as const, ["Workflow", { script: "return 1;", args: { a: long(1800) } }] as const, w(path.join(work, long(140))),
  ];
  await each(ok, async ([t, i]) => assert.equal(await call(t, i), "", `${t} ${JSON.stringify(i).slice(0, 120)}`));
  const no: [readonly [string, object], RegExp][] = [
    [w(file(`one\n${PILE}\n`)), /the file it replaces holds U\+0332/], [w(file(long(1901))), /the file it replaces has a line/], [w(file(LINES(401))), /the file it replaces has 401 lines/], [w(file("a\0b")), /U\+0000/], [w(file("a\u200bb")), /U\+200B/],
    [w(file(Buffer.from([0x63, 0xe9]))), /not UTF-8/], [w(file(Buffer.alloc(2_000_001, "a\n"))), /2 MB/], [w(work), /outside/], [w(path.join(work, "sub")), /not a regular file/],
    [e(`${PILE}\nTARGET`), /the part of the file it changes holds/], [e(`TARGET\na\nb\n${PILE}`), /holds/], [e(`${long(1950)}TARGET`), /longer than 1900/], [e(`${long(5000)}\nTARGET`), /longer than 1900/], [e(`${long(1500)}TARGET`, long(500)), /once changed, has a line/],
    [e("a\u0332TARGET", "\u0332\u0332"), /once changed, holds U\+0332 U\+0332 U\+0332/],
    [e("TARGET\nTARGET"), /several places/], [e("TARGET\nTARGET", "new", "TARGET", { replace_all: true }), /several places/], [e("aaa", "b", "aa"), /several places/], [e("\u201cTARGET\u201d", "new", '"TARGET"'), /exactly as written/],
    [["Edit", { file_path: path.join(work, "none.txt"), old_string: "a", new_string: "b" }], /no such file/],
    [n(NB(PILE), { cell_id: "c0" }), /the cell it changes holds/], [n(NB(PILE), { cell_id: "cell-0" }), /the cell it changes holds/], [n(NB(LINES(401)), { cell_id: "c0", edit_mode: "delete" }), /401 lines/], [n(NB("a"), { cell_id: "c9" }), /no such cell/], [n("{", { cell_id: "c0" }), /can not be read/], [n('{"cells":{}}', { cell_id: "c0" }), /can not be read/],
    [["Workflow", { scriptPath: file(PILE) }], /its script holds/], [["Workflow", { scriptPath: path.join(work, "none.js") }], /no such script/], [["Workflow", { name: "a" }], /by its name/],
    [["Workflow", { script: "a", args: { a: long(1900) } }], /its args has a line/], [["Workflow", { script: "a", args: Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`k${i}`, "ab"])) }], /its args has a line/], [["Workflow", { script: "a", args: LINES(100) }], /its args is too long|its args has a line/],
    [["Workflow", { script: "a", scriptPath: file("a") }], /Give one of them/], [w(path.join(work, long(100), long(60))), /its path is longer than 150/], [w(path.join(work, "日".repeat(80))), /its path is longer than 150/],
  ];
  await each(no, async ([[t, i], why]) => assert.match(await call(t, i), why, `${t} ${JSON.stringify(i).slice(0, 120)}`));
});

test("only files of the worktree the call works in, or of the plans folder; links resolved, nothing written", async () => {
  const other = path.join(root, "other");
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, "a.txt"), "one\n");
  fs.symlinkSync(other, path.join(work, "link"), "junction");
  fs.symlinkSync(path.join(root, "gone"), path.join(work, "dangling"), "junction");
  fs.symlinkSync(path.join(work, "sub"), path.join(work, "inner"), "junction");
  const sub = path.join(root, "isolated");
  fs.mkdirSync(path.join(sub, "deep"), { recursive: true });
  fs.writeFileSync(path.join(sub, ".git"), "gitdir: elsewhere\n");
  const w = (f: string) => ({ file_path: f, content: "new\n" });
  const before = fs.readdirSync(root, { recursive: true }).sort();
  assert.equal(await call("Write", w(path.join(root, "config", "plans", "a.md"))), "");
  assert.equal(await call("Write", w(path.join(work, "inner", "a.txt"))), "");
  assert.equal(await call("Write", w(path.join(sub, "a.txt")), undefined, path.join(sub, "deep")), "", "a subagent in its own worktree");
  assert.equal(await call("Write", w(path.join(work, "a.txt")), { CLAUDE_PROJECT_DIR: work }, sub), "", "the session's own folder");
  for (const f of [path.join(other, "a.txt"), path.join(other, "new.txt"), path.join(work, "link", "a.txt"), path.join(work, "link", "new.txt"), path.join(work, "..", "other", "a.txt"), path.join(root, "config", "settings.json"), path.join(sub, "a.txt")]) assert.match(await call("Write", w(f)), /outside the folder/, f);
  assert.equal(await call("Write", w(path.join(work, "dangling", "a.txt"))), "exit 2");
  if (process.platform === "win32") for (const f of ["\\\\127.0.0.1\\c$\\a.txt", "//127.0.0.1/c/a.txt", "\\\\?\\C:\\a.txt", "\\\\.\\pipe\\a", path.join(work, "a.txt:b"), "a.txt", "CON"]) assert.match(await call("Write", w(f)), /not a plain path/, f);
  assert.deepEqual(fs.readdirSync(root, { recursive: true }).sort(), before);
});

test("what the hook can't read is refused (exit code 2: Claude Code blocks the call)", async () => {
  await each(["", "nope", "{}", "null", '{"tool_input":"a"}'], async (s) => assert.equal(await ask(s), "exit 2", s));
});

test("the hook covers exactly the tools that ask, started by Node's absolute path; plain text for a settings file", () => {
  const h = claudeShownHook("C:\\n o\\node.exe");
  assert.deepEqual(h.hooks.PreToolUse.map((x) => x.matcher.split("|")), [[...CLAUDE_ASK_TOOLS]]);
  assert.equal(h.hooks.PreToolUse[0]!.hooks[0]!.command, "C:\\n o\\node.exe");
  assert.match(CLAUDE_SHOWN_HOOK, /^[\n\x20-\x7e]+$/);
  assert.ok(!/["$`%]/.test(CLAUDE_SHOWN_HOOK));
});
