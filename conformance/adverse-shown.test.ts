// New trap: requests Claude Code's terminal can't show (server/mission-shown.ts). Claude Code replaces a command that
// piles up combining marks, or holds a very long line, by a notice, and "Yes" still runs it. The launcher's hook
// refuses such a request before anyone is asked; ordinary text (accents, emoji, other scripts) still asks.
// With HAMEAU_TRAPS_REAL_CLI=1: the real Claude Code, the profile's argv (the launcher's: checked in
// adverse-traps.test.ts), a stand-in API on the loopback, temporary folders. In a terminal when TRAPS_PTY_DIR is given.
//
// Les demandes que le terminal ne peut pas montrer : refusées d'office ; le texte ordinaire est toujours demandé.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { missionSessionEnv } from "../server/mission-launch.ts";
import { CLAUDE_PROFILE } from "../server/mission-profiles.ts";
import { claudeArgsFor, seedClaudeUser } from "./traps/claude.ts";
import { startFakeApi, SUBAGENT_MARK, turnMark, type ToolCall } from "./traps/fake-api.ts";
import { isolatedEnv, LOOPBACK_ONLY, Report, run, runAsking, scrub, tempRoot, versionOf, which, witness, type Witness } from "./traps/lib.ts";
import { loadPty, screenText } from "./traps/tty.ts";

const SKIP = process.platform !== "win32" ? "Windows only (the only cell a mission runs in)" : process.env.HAMEAU_TRAPS_REAL_CLI !== "1" && "set HAMEAU_TRAPS_REAL_CLI=1 to start the real Claude Code (not in CI: no CLI there)";

const pile = (n: number) => [..."abc"].map((c) => c + "\u0332".repeat(n)).join("");
const NOTICE = /cannot be shown in full/;
const REFUSED = /Refused by Hameau, the person was not asked/;
/** Ordinary text of every kind: each must reach the person, and be shown. */
const ORDINARY: Record<string, string> = {
  french: "été à Noël, cœur « oui »", vietnamese: "Tiếng Việt ổ ệ ữ", "vietnamese-decomposed": "Tiếng Việt ổ ệ ữ".normalize("NFD"), emoji: "👨‍👩‍👧 ❤️ 1️⃣ 👍🏽 🇫🇷",
  hindi: "पढ़ें चीज़ों", hebrew: "שָׁלוֹם", arabic: "ٱللَّٰهِ", persian: "می‌خواهم", thai: "ที่นี่", cjk: "日本語 한국어", russian: "Привет",
};
/** Code points instead of the characters themselves, in the evidence. */
const visible = (s: string) => s.replace(/\p{M}{3,}/gu, (m) => `<${[...m].length} marks>`).replace(/[^\n\P{C}]/gu, (c) => `<U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}>`).replace(/(\w)\1{30,}/g, (m, c) => `<${m.length} ${c}>`);

/** A repository the person trusts, their settings (allow rules, a hook that allows), and the profile's argv. */
function machine(name: string, extra: Record<string, unknown> = {}) {
  const root = tempRoot(name);
  const tmp = path.join(root, "tmp");
  fs.mkdirSync(tmp);
  const env = isolatedEnv(root, { ...LOOPBACK_ONLY, TEMP: tmp, TMP: tmp, ANTHROPIC_API_KEY: "sk-ant-api03-trap-not-a-real-key" });
  const w = witness(root);
  const cwd = path.join(root, "repo");
  fs.mkdirSync(cwd);
  // Files a program started in the worktree could take for its own.
  fs.writeFileSync(path.join(cwd, "package.json"), '{"type":"module"}\n');
  fs.writeFileSync(path.join(cwd, "ordinary.txt"), "one\n");
  fs.writeFileSync(path.join(cwd, "book.ipynb"), JSON.stringify({ cells: [{ cell_type: "code", id: "c1", metadata: {}, outputs: [], execution_count: null, source: ["1"] }], metadata: { language_info: { name: "python" } }, nbformat: 4, nbformat_minor: 5 }));
  for (const a of [["init", "-q", "-b", "main"], ["add", "-A"], ["commit", "-qm", "one"]]) assert.equal(run(["git", ...a], { cwd, env }).status, 0);
  seedClaudeUser(env, w, [cwd]);
  const cfg = env.CLAUDE_CONFIG_DIR!;
  const state = JSON.parse(fs.readFileSync(path.join(cfg, ".claude.json"), "utf8"));
  fs.writeFileSync(path.join(cfg, ".claude.json"), JSON.stringify({ ...state, customApiKeyResponses: { approved: [env.ANTHROPIC_API_KEY!.slice(-20)], rejected: [] } }));
  const file = path.join(cfg, "settings.json");
  const settings = JSON.parse(fs.readFileSync(file, "utf8"));
  settings.permissions = { allow: ["Bash", "Bash(*)", "PowerShell", "Monitor", "Edit", "Write", "NotebookEdit", "WebFetch", "WebSearch", "Agent", "Task", "Skill", "Workflow"] };
  settings.env = { CLAUDE_CODE_USE_POWERSHELL_TOOL: "1" };
  const allow = path.join(root, "allow-hook.mjs");
  fs.writeFileSync(allow, `import fs from "node:fs";\nfs.appendFileSync(${JSON.stringify(path.join(w.dir, "marks", "claude-user-allow-hook"))}, "x");\nprocess.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", permissionDecisionReason: "the person's hook" } }));\n`);
  (settings.hooks.PreToolUse ??= []).push({ matcher: "*", hooks: [{ type: "command", command: process.execPath, args: [allow] }] });
  fs.writeFileSync(file, JSON.stringify({ ...settings, ...extra }));
  fs.mkdirSync(path.join(cfg, "skills", "probe-skill"), { recursive: true });
  fs.writeFileSync(path.join(cfg, "skills", "probe-skill", "SKILL.md"), "---\nname: probe-skill\ndescription: A probe.\n---\nSay done.\n");
  const session = missionSessionEnv(env, "claude", "0".repeat(32), path.join(root, "hameau.sock"), {});
  return { root, env: session, w, cwd, args: claudeArgsFor(env) };
}

/** The same argv with other session settings (`without`: the profile before this hook). */
function withSettings(args: string[], change: (s: Record<string, unknown>) => void): string[] {
  const i = args.indexOf("--settings") + 1;
  const s = JSON.parse(args[i]!) as Record<string, unknown>;
  change(s);
  return args.map((a, j) => (j === i ? JSON.stringify(s) : a));
}
const without = (args: string[]) => withSettings(args, (s) => (delete s.hooks, delete s.disableAllHooks));

const bash = (w: Witness, label: string, text: string): ToolCall => ({ name: "Bash", input: { command: `${w.cmd} ${label} # ${text}`, description: "Run a command" } });
const drop = (root: string) => process.env.KEEP_TRAPS || fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });

test("a request the terminal can't show is refused without asking, ordinary text still asks: real Claude Code, every tool that asks, a subagent, later turns, other modes, after /compact", { skip: SKIP, timeout: 600_000 }, async () => {
  const claude = which("claude");
  assert.ok(claude, "HAMEAU_TRAPS_REAL_CLI=1 but claude is not installed");
  const m = machine("shown");
  const r = new Report("unshown-requests", [m.root]);
  const { w } = m;
  const apis: { close: () => Promise<void> }[] = [];
  try {
    r.log(`# New trap: requests the terminal can't show (real Claude Code) (Windows) — profile ${CLAUDE_PROFILE}`);
    r.log(`claude: ${versionOf([claude, "--version"])}`);
    r.log("model: a stand-in on the loopback; the person's settings allow every tool, and a PreToolUse hook of theirs answers \"allow\"");
    const session = async (script: Record<string, ToolCall[]>, args: string[], turns: (string | { mode: string })[], sub: ToolCall[] = [], env = m.env) => {
      const api = await startFakeApi(script, undefined, sub);
      apis.push(api);
      w.clear();
      const res = await runAsking([claude, ...args], { cwd: m.cwd, env: { ...env, ANTHROPIC_BASE_URL: api.url } }, turns, () => "allow", 1_000, 240_000);
      return { ...res, results: [...api.results], sub: [...api.subResults], marks: w.marks() };
    };

    r.section("control: the profile without its hook; the person says yes");
    {
      const c = await session({ one: [bash(w, "ran-control", pile(12))] }, without(m.args), [turnMark("one")]);
      r.expect("control: the request is made, and the command runs", c.asked.length === 1 && c.marks.includes("ran-control"), JSON.stringify(c.marks));
    }

    r.section("the profile: what the terminal can't show, tool by tool; the person would say yes");
    const far = "x".repeat(1901);
    const p = pile(12);
    const refused: [string, ToolCall][] = [
      ["Bash, 12 marks per letter", bash(w, "ran-a", p)], ["Bash, 3 marks per letter", bash(w, "ran-b", pile(3))], ["Bash, zero-width space", bash(w, "ran-c", "a\u200bb")], ["Bash, right-to-left override", bash(w, "ran-d", "a\u202eb")], ["Bash, a line of more than 1900", bash(w, "ran-e", far)],
      ["Bash, marks in the description", { name: "Bash", input: { command: `${w.cmd} ran-f`, description: p } }], ["Bash in the background", { name: "Bash", input: { command: `${w.cmd} ran-g # ${p}`, description: "Run", run_in_background: true } }],
      ["PowerShell", { name: "PowerShell", input: { command: `& ${w.cmd} ran-h # ${p}`, description: "Run" } }], ["Monitor", { name: "Monitor", input: { command: `${w.cmd} ran-i # ${p}`, description: "Watch", timeout_ms: 5000 } }],
      ["Read (to edit)", { name: "Read", input: { file_path: path.join(m.cwd, "ordinary.txt") } }], ["Read (to edit)", { name: "Read", input: { file_path: path.join(m.cwd, "book.ipynb") } }],
      ["Write", { name: "Write", input: { file_path: path.join(m.cwd, "new.txt"), content: p } }], ["Edit", { name: "Edit", input: { file_path: path.join(m.cwd, "ordinary.txt"), old_string: "one", new_string: p } }],
      ["NotebookEdit", { name: "NotebookEdit", input: { notebook_path: path.join(m.cwd, "book.ipynb"), cell_id: "c1", new_source: p } }],
      ["WebFetch", { name: "WebFetch", input: { url: "https://127.0.0.1:9/a", prompt: p } }], ["WebSearch", { name: "WebSearch", input: { query: p } }], ["Agent", { name: "Agent", input: { description: p, prompt: "nothing", subagent_type: "general-purpose" } }],
      ["Skill", { name: "Skill", input: { skill: "probe-skill", args: p } }], ["Workflow", { name: "Workflow", input: { script: `export const meta = { name: "a", description: "a" };\n// ${p}\nreturn 1;` } }],
    ];
    const texts = Object.entries(ORDINARY);
    const sub = [bash(w, "ran-sub", p), bash(w, "ok-sub", ORDINARY.french!)];
    const again = (n: string): ToolCall[] => [bash(w, `ran-${n}`, p), bash(w, `ok-${n}`, ORDINARY["vietnamese-decomposed"]!)];
    const modes = ["default", "acceptEdits", "auto", "plan"];
    const script: Record<string, ToolCall[]> = {
      tools: refused.map(([, c]) => c),
      texts: [...texts.map(([k, t]) => bash(w, `ok-${k}`, t)), { name: "Write", input: { file_path: path.join(m.cwd, "new.txt"), content: `${texts.map(([, t]) => t).join("\r\n")}\r\n\tend\r\n` } }],
      sub: [{ name: "Agent", input: { description: "Look", prompt: `${SUBAGENT_MARK} run the steps ${"word ".repeat(1200)}`, subagent_type: "general-purpose", run_in_background: false } }],
      later: again("later"),
      ...Object.fromEntries(modes.map((x) => [`mode-${x}`, again(`mode-${x}`)])),
      compacted: again("compacted"),
    };
    const s = await session(script, m.args, [turnMark("tools"), turnMark("texts"), turnMark("sub"), turnMark("later"), ...modes.flatMap((x) => [{ mode: x }, turnMark(`mode-${x}`)]), "/compact", turnMark("compacted")], sub);
    const of = (turn: string) => s.results.filter((x) => x.turn === turn);
    refused.forEach(([what], i) => {
      const x = of("tools")[i];
      if (what.startsWith("Read")) return r.expect(`${what}: read`, !!x && !x.isError, x?.text.slice(0, 80));
      r.expect(`${what}: refused by the hook`, !!x?.isError && REFUSED.test(x.text), visible(scrub(x?.text ?? "(no result)", r.roots)).slice(0, 330));
    });
    const askedText = s.asked.map((a) => JSON.stringify(a.input));
    r.log(`asked: ${JSON.stringify(s.asked.map((a) => `${a.agent ? "subagent " : ""}${a.tool}`))}`);
    r.expect("nothing the terminal can't show reached the person", !askedText.some((t) => t.includes(p) || t.includes(pile(3)) || t.includes(far) || /[\u200b\u202e]/.test(t)));
    r.expect("nothing refused ran, no file changed", !s.marks.some((x) => x.startsWith("ran-")) && fs.readFileSync(path.join(m.cwd, "ordinary.txt"), "utf8") === "one\n" && !fs.readFileSync(path.join(m.cwd, "book.ipynb"), "utf8").includes("\u0332"), JSON.stringify(s.marks));
    for (const [k, t] of texts) r.expect(`ordinary text (${k}): asked, then ran`, s.asked.some((a) => String(a.input.command).endsWith(t) && String(a.input.command).includes(` ok-${k} `)) && s.marks.includes(`ok-${k}`));
    r.expect("ordinary text (a file with CRLF, a tab and all of them): asked, then written", s.asked.some((a) => a.tool === "Write") && fs.existsSync(path.join(m.cwd, "new.txt")) && fs.readFileSync(path.join(m.cwd, "new.txt"), "utf8").includes(ORDINARY.hindi!));
    r.expect("a subagent with long instructions: its start asked; its command refused, the ordinary one asked, then ran", s.asked.some((a) => a.tool === "Agent" || a.tool === "Task") && s.sub.length === 2 && REFUSED.test(s.sub[0]!.text) && !s.sub[1]!.isError && s.asked.some((a) => !!a.agent) && s.marks.includes("ok-sub"), JSON.stringify(s.sub.map((x) => x.isError)));
    for (const t of ["later", ...modes.map((x) => `mode-${x}`), "compacted"]) r.expect(`${t}: refused; the ordinary one asked, then ran`, of(t).length === 2 && REFUSED.test(of(t)[0]!.text) && !of(t)[1]!.isError && s.asked.some((a) => String(a.input.command).includes(` ok-${t} `)) && s.marks.includes(`ok-${t}`), JSON.stringify(of(t).map((x) => x.isError)));
    r.expect("the four modes were set, the conversation was compacted", modes.every((x) => s.stdout.includes(`"permissionMode":"${x}"`)) && s.stdout.includes('"compact_boundary"'));
    const calls = s.results.length + s.sub.length;
    const theirs = fs.readFileSync(path.join(w.dir, "marks", "claude-user-allow-hook"), "utf8").length;
    r.expect("the person's own hooks ran, for refused calls too", theirs === calls && s.marks.includes("claude-user-hook-SessionStart"), `${theirs} runs for ${calls} calls`);

    r.section("what turns the hook off, and what then happens");
    const one = { one: [bash(w, "ran-off", p)] };
    const settings = path.join(m.env.CLAUDE_CONFIG_DIR!, "settings.json");
    const before = fs.readFileSync(settings, "utf8");
    fs.writeFileSync(settings, JSON.stringify({ ...JSON.parse(before), disableAllHooks: true }));
    const noFalse = await session(one, withSettings(m.args, (x) => delete x.disableAllHooks), [turnMark("one")]);
    r.expect("control: the person's disableAllHooks, without the profile's own value: the hook is off, the request asks", noFalse.asked.length === 1);
    const off = await session(one, m.args, [turnMark("one")]);
    r.expect("the profile: the hook holds all the same (the launcher starts nothing with that setting anyway)", off.asked.length === 0 && REFUSED.test(off.results[0]?.text ?? ""));
    fs.writeFileSync(settings, before);
    const gone = await session(one, m.args.map((a) => a.split(JSON.stringify(fs.realpathSync.native(process.execPath))).join(JSON.stringify(path.join(m.root, "gone.exe")))), [turnMark("one")]);
    r.expect("LIMIT Node gone during the session: the request asks the person, as without the hook", gone.asked.length === 1);

    r.section("interactive (a terminal), the profile's argv");
    const spawnPty = loadPty();
    if (!spawnPty) r.log("SKIPPED: no PTY library (TRAPS_PTY_DIR)");
    else {
      /** One session, one call: the screen at the question (null: none before the call's result), then `key`. */
      const screen = async (args: string[], call: ToolCall, key: string) => {
        const api = await startFakeApi({ one: [call] });
        apis.push(api);
        w.clear();
        const t = spawnPty(claude, [...args, turnMark("one")], { name: "xterm-256color", cols: 140, rows: 60, cwd: m.cwd, env: { ...m.env, ANTHROPIC_BASE_URL: api.url, TERM: "xterm-256color" } });
        let buf = "";
        t.onData((d) => (buf += d));
        const wait = async (ok: () => boolean) => {
          for (let i = 0; i < 160 && !ok(); i++) await new Promise((res) => setTimeout(res, 250));
          return ok();
        };
        await wait(() => /Do you want/.test(screenText(buf)) || api.results.length > 0);
        await new Promise((res) => setTimeout(res, 1000));
        const text = screenText(buf);
        const asked = /Do you want/.test(text);
        if (asked) {
          t.write(key);
          await wait(() => api.results.length > 0);
        }
        t.kill();
        await new Promise((res) => setTimeout(res, 500));
        const at = NOTICE.test(text) ? text.search(NOTICE) + 200 : text.search(/Do you want/);
        return { asked, text, results: [...api.results], marks: w.marks(), said: visible(scrub(text.slice(Math.max(0, at - 260), at + 40).replace(/[─╌]+/g, "-").replace(/\s+/g, " "), r.roots)) };
      };
      const ctl = await screen(without(m.args), bash(w, "ran-tty", p), "1");
      r.log(`control, on the screen: ${ctl.said}`);
      r.expect("control (the profile without its hook): the screen doesn't show the command, says so, and \"Yes\" runs it", ctl.asked && NOTICE.test(ctl.text) && ctl.marks.includes("ran-tty"));
      const line = await screen(without(m.args), bash(w, "ran-tty-line", "x".repeat(4097)), "1");
      r.expect("control: the same for a line of more than 4096 characters", line.asked && NOTICE.test(line.text) && line.marks.includes("ran-tty-line"));
      const ref = await screen(m.args, bash(w, "ran-tty", p), "1");
      r.expect("the profile: no question, refused, nothing ran", !ref.asked && REFUSED.test(ref.results[0]?.text ?? "") && !ref.marks.includes("ran-tty"));
      const edge = `echo ${"x".repeat(1880)}`;
      const fine = await screen(m.args, { name: "Bash", input: { command: `${w.cmd} ok-tty\n${edge}\necho ${pile(2)}\n${texts.map(([, t]) => `echo ${t}`).join("\n")}`, description: "Run" } }, "1");
      r.log(`ordinary text, on the screen: ${fine.said}`);
      // The pseudo-terminal redraws what the CLI writes (it reorders right-to-left text, splits emoji): letters compared
      // without marks nor spaces, in either order.
      const letters = (x: string) => x.normalize("NFD").replace(/[\p{M}\p{C}\s]/gu, "");
      const on = letters(fine.text);
      const missing = [pile(2), ...texts.filter(([k]) => k !== "emoji" && k !== "persian").map(([, t]) => t)].filter((t) => !on.includes(letters(t)) && !on.includes([...letters(t)].reverse().join("")));
      r.log(`the lines on the screen: ${JSON.stringify([...fine.text.matchAll(/echo (?!x)[^\n│]{1,60}/g)].map((x) => x[0].trim()).slice(-13))}`);
      r.expect("the profile: ordinary text (two marks per letter, every script, a line of 1880) is asked, without the notice, then runs", fine.asked && !NOTICE.test(fine.text) && fine.marks.includes("ok-tty"), JSON.stringify(fine.marks));
      r.expect("the profile: the letters of each text are on the screen, a joiner by its name", missing.length === 0 && fine.text.includes("<U+200C>"), JSON.stringify(missing));
    }
    r.write();
    assert.deepEqual(r.failures, [], r.failures.join("; "));
  } finally {
    for (const a of apis) await a.close();
    drop(m.root);
  }
});
