// The hook that refuses a request the terminal can't show (server/mission-shown.ts): the code shipped, run as Claude
// Code runs it (`node -e`, the call on stdin). With the real CLI: conformance/adverse-traps.test.ts.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { CLAUDE_SHOWN_HOOK } from "./mission-shown.ts";
import { CLAUDE_ASK_TOOLS, claudeShownHook } from "./mission-profiles.ts";

/** "" when the hook lets the request go on, its reason when it refuses, `exit <n>` when it fails. */
function ask(stdin: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ["-e", CLAUDE_SHOWN_HOOK], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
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
const call = (tool_name: string, tool_input: unknown) => ask(JSON.stringify({ hook_event_name: "PreToolUse", tool_name, tool_input }));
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
    "👨‍👩‍👧 ❤️ 1️⃣ 👍🏽 🇫🇷 🏴󠁧󠁢󠁥󠁮󠁧󠁿 🏳️‍🌈 ☎︎", "日本語 한국어 中文", "한국어 が".normalize("NFD"), "Привет, Ελλάδα", "پیام می‌خواهم", "ٱللَّٰهِ", "שָׁלוֹם בְּרֵאשִׁ֖ית",
    "पढ़ें चीज़ों क्‍ष", "ที่นี่ น้ำ", "தமிழ் മലയാളം ខ្ញុំ မြန်မာ བསྒྲུབས", "a\r\nb\tc\nd", "« a » b\u202f!", "a ≠ b".normalize("NFD"), "",
    long(4096), `${long(4096)}\n${long(4096)}`, "echo ok\n".repeat(20_000),
  ];
  await each(ok, async (s) => assert.equal(await bash(s), "", JSON.stringify(s.slice(0, 60))));
});

test("what the terminal can't show is refused, by code points, the text never repeated", async () => {
  const no: [string, RegExp][] = [
    ["abc" + "\u0332".repeat(3), /U\+0332 U\+0332 U\+0332/], ["a\u0332\u033f\u0305", /U\+0332 U\+033F U\+0305/], ["x" + "\u0305".repeat(25), /U\+0305/], ["\u0915" + "\u093c".repeat(4), /U\+093C/], ["\u0628\u0650\u064d\u0655\u0656", /U\+0650/], ["a\u0e35\u0e48\u0e35", /U\+0E35/],
    ["a\u200bb", /U\+200B/], ["a\u200db", /U\+200D/], ["a\u202eb", /U\+202E/], ["a\u2066b", /U\+2066/], ["\ufeffa", /U\+FEFF/], ["a\u00adb", /U\+00AD/], ["a\u034fb", /U\+034F/], ["a\u3164b", /U\+3164/], ["a\ufe0fb", /U\+FE0F/], ["a\u2800b", /U\+2800/], ["a\u{e0041}b", /U\+E0041/], ["🏴\u{e0061}\u{e0062}", /U\+E0061/],
    ["a\u001b[8mb", /U\+001B/], ["a\rb", /U\+000D/], ["a\0b", /U\+0000/], ["a\bb", /U\+0008/], ["a\u007fb", /U\+007F/], ["a\u0085b", /U\+0085/], ["a\u2028b", /U\+2028/], ["a\ud800b", /U\+D800/],
    [long(4097), /longer than 4096/], [`echo a\n${long(4097)}\necho b`, /longer than 4096/], [long(2049, "😀"), /longer than 4096/], ["\ta".repeat(600), /longer than 4096/],
  ];
  await each(no, async ([s, why]) => {
    const r = await bash(s);
    assert.match(r, why, JSON.stringify(s.slice(0, 60)));
    assert.match(r, /^Refused by Hameau, the person was not asked: [\x20-\x7e]+$/);
  });
});

test("every string of the input counts, whatever the tool; only what the request never shows may hold a long line", async () => {
  const m = "a\u0332\u0332\u0332";
  const no: [string, unknown][] = [
    ["Bash", { command: "ls", description: m }], ["PowerShell", { command: m }], ["Monitor", { command: m }], ["Write", { file_path: "a.txt", content: m }], ["Write", { file_path: m, content: "" }],
    ["Edit", { file_path: "a", old_string: m, new_string: "" }], ["NotebookEdit", { notebook_path: "a", new_source: m }], ["WebFetch", { url: "https://a.test", prompt: m }], ["WebSearch", { query: "a", allowed_domains: ["b", m] }],
    ["Agent", { description: "a", prompt: m }], ["Task", { description: "a", prompt: m }], ["Skill", { skill: "a", args: m }], ["Workflow", { script: m }], ["Bash", { [m]: 1 }], ["Bash", { a: { b: [{ c: m }] } }],
    ["Agent", { description: long(4097), prompt: "a" }], ["Workflow", { script: long(4097) }], ["Write", { file_path: "a", content: long(4097) }],
  ];
  await each(no, async ([t, i]) => assert.match(await call(t, i), /^Refused by Hameau/, `${t} ${JSON.stringify(i).slice(0, 80)}`));
  await each([["Agent", { description: "a", prompt: long(9000) }], ["Task", { prompt: long(9000) }], ["Skill", { skill: "a", args: long(9000) }], ["Bash", { command: "ls", timeout: 5, run_in_background: true, x: null }]] as const, async ([t, i]) => assert.equal(await call(t, i), "", t));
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
