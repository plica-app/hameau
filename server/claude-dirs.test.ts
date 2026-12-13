import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WINDOWS, assertPrivate } from "./testkit.ts";

// Several Claude accounts (CLAUDE_CONFIG_DIR), all made up in a temporary home: nothing here reads the
// real ~/.claude, ~/.config/hameau, or another application's accounts.
const ROOT = path.resolve(import.meta.dirname, "..");
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hameau-accounts-")));
after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }));
const home = path.join(tmp, "home");
const main = path.join(home, ".claude");
const ENV = { HOME: home, USERPROFILE: home, HAMEAU_HOME: path.join(home, "cfg"), CLAUDE_SETTINGS: path.join(main, "settings.json"), CLAUDE_PROJECTS_DIR: path.join(main, "projects"), HAMEAU_SERVICE_NAME: "Hameau-test-none" };
Object.assign(process.env, ENV);

const { checkTranscript, isConfigDir, namedDirs, otherProjects } = await import("./claude-dirs.ts");
const { conversationMeta, loadConversation, locate } = await import("./transcripts.ts");
const { listSubagents } = await import("./subagents.ts");
const { CostScanner } = await import("./costs.ts");
const { ingestHook } = await import("./sources/hooks.ts");
const { uninstallPlan, runUninstall } = await import("./uninstall.ts");

let n = 0;
const newSession = () => `${String(++n).padStart(8, "0")}-aaaa-4bbb-8ccc-dddddddddddd`;
/** A configuration folder as Claude Code leaves it, with made-up credentials. */
function account(name: string, settings: object | null = { model: name }): string {
  const dir = path.join(tmp, "accounts", name);
  fs.mkdirSync(path.join(dir, "projects"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".claude.json"), JSON.stringify({ oauthAccount: { emailAddress: `${name}@example.com` } }));
  fs.writeFileSync(path.join(dir, ".credentials.json"), `{"made":"up","for":"${name}"}`);
  if (settings) fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify(settings));
  return dir;
}
const fileOf = (config: string, id: string, project = "-w-app") => path.join(config, "projects", project, `${id}.jsonl`);
const entry = (text: string, tokens: number, id: string) =>
  JSON.stringify({ type: "assistant", uuid: id, timestamp: new Date().toISOString(), cwd: "/w/app", gitBranch: "DEMO-1", message: { id, model: "claude-haiku-4-5", usage: { input_tokens: tokens }, content: [{ type: "text", text }] } }) + "\n";
/** A conversation with one subagent at work. */
function talk(config: string, id: string, text: string, tokens = 100): string {
  const f = fileOf(config, id);
  const sub = path.join(f.slice(0, -".jsonl".length), "subagents");
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(f, entry(text, tokens, `${text}-m`));
  fs.writeFileSync(path.join(sub, "agent-a1.meta.json"), JSON.stringify({ agentType: "Explore", description: `helps ${text}` }));
  fs.writeFileSync(path.join(sub, "agent-a1.jsonl"), entry(text, 1, `${text}-s`));
  return f;
}
const hook = (id: string, transcript: unknown, event = "UserPromptSubmit") => ingestHook({ session_id: id, hook_event_name: event, cwd: tmp, transcript_path: transcript }, {});
const lastText = async (id: string) => (await conversationMeta(id)).last?.text ?? null;
const tokensSeen = async () => {
  const s = new CostScanner();
  await s.scan();
  return [...s.buckets()].reduce((sum, b) => sum + b.tokens, 0);
};
/** A link to a folder: a junction under Windows, where the others need a privilege. */
const linkDir = (target: string, at: string) => {
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.symlinkSync(target, at, "junction");
};

fs.mkdirSync(path.join(main, "projects"), { recursive: true });
fs.writeFileSync(ENV.CLAUDE_SETTINGS, "{}");
fs.writeFileSync(path.join(home, ".claude.json"), "{}");

test("two accounts at once: each session has its own conversation, context and subagents; costs add up, once each", async () => {
  const [a, b, c] = [newSession(), newSession(), newSession()];
  const second = account("second");
  const third = account("third");
  talk(main, a, "principal", 1000);
  const fb = talk(second, b, "deuxième", 200);
  const fc = talk(third, c, "troisième", 30);
  assert.equal(locate(b, 0), null, "another account's folder is not looked for, only told by its sessions");
  assert.equal(await tokensSeen(), 1001);

  hook(a, fileOf(main, a));
  hook(b, fb);
  hook(c, fc);
  assert.deepEqual([await lastText(a), await lastText(b), await lastText(c)], ["principal", "deuxième", "troisième"]);
  assert.equal((await conversationMeta(b)).context!.used, 200);
  assert.deepEqual([a, b, c].map((id) => listSubagents(id).map((s) => s.description)), [["helps principal"], ["helps deuxième"], ["helps troisième"]]);
  assert.equal(await tokensSeen(), 1001 + 201 + 31);
  assert.deepEqual(otherProjects().sort(), [path.join(second, "projects"), path.join(third, "projects")]);
});

test("after a restart, the other accounts' conversations and costs are still found", async () => {
  const file = path.join(ENV.HAMEAU_HOME, "claude-projects.json");
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).dirs.length, 2);
  if (!WINDOWS) assertPrivate(file); // Windows: its folder is closed, by the daemon
  const id = newSession();
  talk(path.join(tmp, "accounts", "second"), id, "relancée", 5);
  const code = `const { locate } = await import("./server/transcripts.ts"); const { CostScanner } = await import("./server/costs.ts");
    const s = new CostScanner(); await s.scan(); console.log(JSON.stringify([locate("${id}"), [...s.buckets()].reduce((n, b) => n + b.tokens, 0)]));`;
  const out = await new Promise<string>((r, no) => execFile(process.execPath, ["--input-type=module", "-e", code], { cwd: ROOT, env: { PATH: process.env.PATH!, ...ENV } }, (e, o) => (e ? no(e) : r(o))));
  assert.deepEqual(JSON.parse(out), [fileOf(path.join(tmp, "accounts", "second"), id), await tokensSeen()]);
});

test("the same session in two accounts: the one the session says, also when it moves back", async () => {
  const id = newSession();
  const moved = account("moved");
  const before = talk(main, id, "avant");
  const now = talk(moved, id, "maintenant");
  assert.equal(await lastText(id), "avant");
  hook(id.toUpperCase(), now);
  assert.equal(await lastText(id), "maintenant");
  assert.equal(await lastText(id.toUpperCase()), "maintenant", "whatever the case of the id asked for");
  hook(id, before, "Stop");
  assert.equal(await lastText(id), "avant");
});

test("a transcript_path that isn't one is ignored: the conversation stays the one known", async () => {
  const id = newSession();
  const cfg = account("strict");
  const good = talk(cfg, id, "la bonne");
  const other = newSession();
  talk(cfg, other, "une autre");
  talk(main, id, "une vieille copie");
  hook(id, good);
  const plain = path.join(tmp, "plain"); // not a Claude configuration
  talk(plain, id, "ailleurs");
  fs.writeFileSync(good.replace(/\.jsonl$/, ".txt"), "x");
  fs.writeFileSync(path.join(cfg, `${id}.jsonl`), "");
  fs.mkdirSync(path.join(home, "projects", "app"), { recursive: true });
  fs.writeFileSync(path.join(home, "projects", "app", `${id}.jsonl`), "");
  const s = path.sep;
  const bad: Record<string, unknown> = {
    "..": [cfg, "projects", "-w-app", "..", "-w-app", `${id}.jsonl`].join(s),
    ".. out of projects": [cfg, "projects", "-w-app", "..", "..", "..", "strict", "projects", "-w-app", `${id}.jsonl`].join(s),
    "another extension": good.replace(/\.jsonl$/, ".txt"),
    "another session": fileOf(cfg, other),
    "not in a project": path.join(cfg, `${id}.jsonl`),
    "not a Claude configuration": fileOf(plain, id),
    "the home folder's own projects": path.join(home, "projects", "app", `${id}.jsonl`),
    relative: path.relative(tmp, good),
    "a NUL": `${good}\0`,
    missing: fileOf(cfg, id, "-nowhere"),
    "not a text": { path: good },
    empty: "",
  };
  if (WINDOWS) {
    bad["a share"] = `\\\\localhost\\c$\\projects\\p\\${id}.jsonl`;
    bad["a share, with /"] = `//localhost/c$/projects/p/${id}.jsonl`;
    bad["a device path"] = `\\\\?\\${good}`;
    bad["no drive"] = good.slice(2);
    bad["a stream"] = `${good}:x`;
    bad["a name Windows shortens"] = good.replace(`${s}-w-app${s}`, `${s}-w-app. ${s}`);
  }
  for (const [why, p] of Object.entries(bad)) {
    assert.equal(checkTranscript(p, id), null, why);
    hook(id, p);
    assert.equal(locate(id), good, why);
    assert.equal(await lastText(id), "la bonne", why);
  }
  assert.ok(!otherProjects().includes(path.join(plain, "projects")), "never remembered");
  assert.equal(checkTranscript(good, "not-a-session"), null);
});

test("links: the configuration folder may be one, nothing under its `projects` may", () => {
  const id = newSession();
  const cfg = account("linked");
  const good = talk(cfg, id, "réelle");
  const alias = path.join(tmp, "alias");
  linkDir(cfg, alias);
  assert.equal(checkTranscript(fileOf(alias, id), id), good);

  // The project folder leads elsewhere, then `projects` itself.
  const out = newSession();
  const secret = path.join(tmp, "secret");
  fs.mkdirSync(path.join(secret, "p"), { recursive: true });
  fs.writeFileSync(path.join(secret, `${out}.jsonl`), entry("secret", 7000, "secret"));
  fs.writeFileSync(path.join(secret, "p", `${out}.jsonl`), entry("secret", 7000, "secret"));
  linkDir(secret, path.join(cfg, "projects", "evil"));
  const whole = account("whole");
  fs.rmdirSync(path.join(whole, "projects"));
  linkDir(secret, path.join(whole, "projects"));
  hook(id, good); // `linked` is a known account: its folders are searched, links still left out
  for (const f of [fileOf(cfg, out, "evil"), fileOf(whole, out, "p")]) {
    assert.ok(fs.existsSync(f), "the link does lead there");
    assert.equal(checkTranscript(f, out), null, f);
    hook(out, f);
    assert.equal(locate(out, Date.now() + n++ * 10_000), null, f);
  }
});

test("a file that is a link is ignored", (t) => {
  const id = newSession();
  const cfg = account("filelink");
  const target = path.join(tmp, "target.jsonl");
  fs.writeFileSync(target, entry("secret", 1, "x"));
  fs.mkdirSync(path.dirname(fileOf(cfg, id)), { recursive: true });
  try {
    fs.symlinkSync(target, fileOf(cfg, id));
  } catch (e) {
    if (!WINDOWS || (e as NodeJS.ErrnoException).code !== "EPERM") throw e;
    return t.skip("links to files need a privilege there; folders: the test above");
  }
  hook(id, fileOf(cfg, id));
  assert.equal(checkTranscript(fileOf(cfg, id), id), null);
  assert.equal(locate(id), null);
});

test("linked files and folders of another account don't count in the costs, nor as subagents", async () => {
  const before = await tokensSeen();
  const id = newSession();
  const cfg = account("costs");
  const f = fileOf(cfg, id);
  fs.mkdirSync(f.slice(0, -6), { recursive: true });
  fs.writeFileSync(f, entry("coût", 11, "cost-m"));
  const elsewhere = path.join(tmp, "elsewhere");
  fs.mkdirSync(elsewhere);
  fs.writeFileSync(path.join(elsewhere, "agent-x.jsonl"), entry("x", 5000, "cost-x"));
  fs.writeFileSync(path.join(elsewhere, "agent-x.meta.json"), "{}");
  linkDir(elsewhere, path.join(f.slice(0, -6), "subagents"));
  hook(id, f);
  assert.equal(await tokensSeen(), before + 11);
  assert.deepEqual(listSubagents(id), []);
});

test("default account: found as before, with or without transcript_path, in a linked folder too", async () => {
  const id = newSession();
  const f = talk(main, id, "défaut");
  assert.equal(locate(id), f);
  hook(id, f);
  assert.equal(locate(id), f);
  const linked = newSession();
  const real = path.join(tmp, "dotfiles");
  fs.mkdirSync(real);
  fs.writeFileSync(path.join(real, `${linked}.jsonl`), entry("liée", 1, "linked"));
  linkDir(real, path.join(main, "projects", "-w-linked"));
  hook(linked, fileOf(main, linked, "-w-linked"));
  assert.equal((await loadConversation(linked))!.items.length, 1);
  assert.ok(!otherProjects().includes(path.join(main, "projects")));
});

test("the home folder is not a configuration folder, though ~/.claude.json is there", () => {
  assert.equal(isConfigDir(home), false);
  assert.equal(isConfigDir(main), true);
});

// --- hooks install | status | uninstall ------------------------------------------------------------

const cli = (...args: string[]) =>
  new Promise<{ code: number; out: string }>((resolve) => {
    const p = execFile(process.execPath, [path.join(ROOT, "server", "cli.ts"), ...args], { env: { PATH: process.env.PATH!, SystemRoot: process.env.SystemRoot ?? "", ...ENV } }, (err, stdout, stderr) => resolve({ code: err ? ((err as { code?: number }).code ?? 1) : 0, out: stdout + stderr }));
    p.stdin!.end();
  });
const read = (dir: string, f = "settings.json") => fs.readFileSync(path.join(dir, f), "utf8");
const has = (dir: string) => /hameau-hook\.(sh|mjs)/.test(read(dir));
const dropBackups = (dir: string) => {
  for (const f of fs.readdirSync(dir)) if (f.includes(".hameau-backup-")) fs.rmSync(path.join(dir, f));
};
const theirs = { Stop: [{ hooks: [{ type: "command", command: "their-hook" }] }] };

test("hooks: only the folders named are changed; uninstalling takes them out of every one, and nothing else", async () => {
  const one = account("un é", { hooks: theirs });
  const two = account("deux", null);
  const never = account("jamais");
  const untouched = [one, two, never].flatMap((d) => [".claude.json", ".credentials.json"].map((f) => [d, f, read(d, f)] as const));
  const settings = read(never);
  const mine = read(main);

  let r = await cli("hooks", "install", one, two);
  assert.equal(r.code, 0, r.out);
  assert.ok(has(one) && has(two));
  assert.equal(read(main), mine, "~/.claude was not named");
  assert.deepEqual(namedDirs(), [one, two]);

  r = await cli("hooks", "install");
  assert.ok(has(main), r.out);
  r = await cli("hooks", "status");
  for (const d of [main, one, two]) assert.ok(r.out.includes(`installés (${path.join(d, "settings.json")})`), r.out);
  assert.ok(!r.out.includes(never));

  r = await cli("hooks", "uninstall", two);
  assert.deepEqual([has(main), has(one), has(two)], [true, true, false], r.out);
  assert.deepEqual(namedDirs(), [one, two], "its backup is still there: `npm run uninstall` must find it");
  assert.ok(uninstallPlan(ROOT).some((s) => s.kind === "remove" && path.dirname(s.path) === two));
  dropBackups(two);

  r = await cli("hooks", "uninstall");
  assert.equal(r.code, 0, r.out);
  assert.deepEqual([has(main), has(one), has(two)], [false, false, false]);
  assert.deepEqual(JSON.parse(read(one)).hooks, theirs);
  dropBackups(one);
  assert.match((await cli("hooks", "uninstall")).out, /Aucun hook Hameau installé/);
  assert.deepEqual(namedDirs(), []);
  assert.equal(read(never), settings);
  for (const [d, f, was] of untouched) assert.equal(read(d, f), was, `${d} ${f}`);
});

test("hooks install: a folder that is missing, isn't a configuration or isn't a full path changes nothing at all", async () => {
  const good = account("bon");
  const before = read(good);
  const notOne = path.join(tmp, "projet");
  fs.mkdirSync(notOne);
  for (const bad of [path.join(tmp, "typo"), notOne, home, "accounts/bon", "--all"]) {
    const r = await cli("hooks", "install", good, bad);
    assert.equal(r.code, 1, bad);
    assert.equal(read(good), before, bad);
  }
  assert.ok(!fs.existsSync(path.join(tmp, "typo")));
  assert.deepEqual(namedDirs(), []);
});

test("a folder whose settings are ~/.claude's own (a link): not changed from there", async () => {
  const alias = path.join(tmp, "same-account");
  linkDir(main, alias);
  await cli("hooks", "install");
  const before = read(main);
  for (const cmd of ["install", "uninstall"]) {
    const r = await cli("hooks", cmd, alias);
    assert.match(r.out, /est le même fichier que/);
    assert.equal(read(main), before, cmd);
  }
  await cli("hooks", "uninstall");
  assert.ok(!has(main));
});

test("a failure in one folder doesn't stop the others, and that folder stays listed", async () => {
  const [x, y] = [account("cassé"), account("sain")];
  await cli("hooks", "install", x, y);
  const whole = read(x);
  fs.writeFileSync(path.join(x, "settings.json"), whole.slice(0, -3));
  for (const d of [x, y]) dropBackups(d);
  let r = await cli("hooks", "uninstall");
  assert.equal(r.code, 1, r.out);
  assert.ok(!has(y));
  assert.deepEqual(namedDirs(), [x]);
  fs.writeFileSync(path.join(x, "settings.json"), whole);
  r = await cli("hooks", "uninstall");
  assert.equal(r.code, 0, r.out);
  assert.ok(!has(x));
  // An account removed since: forgotten, not an error.
  const gone = account("parti");
  await cli("hooks", "install", gone);
  fs.rmSync(gone, { recursive: true });
  assert.equal((await cli("hooks", "uninstall")).code, 0);
  assert.deepEqual(namedDirs(), []);
});

test("hooks copied by another application are shown, never removed on their own", async () => {
  const source = account("source");
  await cli("hooks", "install", source);
  const copy = account("copie", JSON.parse(read(source)));
  const id = newSession();
  hook(id, talk(copy, id, "copiée"));
  await cli("hooks", "uninstall", source);
  dropBackups(source);
  const r = await cli("hooks", "uninstall");
  assert.ok(r.out.includes(`npm run hooks:uninstall -- "${copy}"`), r.out);
  assert.ok(has(copy));
  await cli("hooks", "uninstall", copy);
  assert.ok(!has(copy));
});

test("npm run uninstall covers every folder the hooks were installed in, with the backups; conversations and credentials stay", async () => {
  const dir = account("dernier");
  await cli("hooks", "install");
  await cli("hooks", "install", dir);
  const id = newSession();
  const f = talk(dir, id, "gardée");
  const creds = read(dir, ".credentials.json");
  const plan = uninstallPlan(ROOT).filter((s) => s.kind !== "task" && s.kind !== "service");
  assert.deepEqual(plan.filter((s) => s.kind === "hooks").map((s) => s.file), [ENV.CLAUDE_SETTINGS, path.join(dir, "settings.json")]);
  assert.equal(runUninstall(plan, () => {}), 0);
  assert.ok(!has(main) && !has(dir));
  assert.deepEqual(fs.readdirSync(dir).sort(), [".claude.json", ".credentials.json", "projects", "settings.json"]);
  assert.ok(fs.existsSync(f));
  assert.equal(read(dir, ".credentials.json"), creds);
  assert.ok(!fs.existsSync(ENV.HAMEAU_HOME));
});
