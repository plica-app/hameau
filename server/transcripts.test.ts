import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const projects = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-transcripts-"));
// Temporary files of this test are removed when it ends.
after(() => fs.rmSync(projects, { recursive: true, force: true }));
process.env.CLAUDE_PROJECTS_DIR = projects;
process.env.HAMEAU_HOME = path.join(projects, "no-hameau"); // never this account's own list of folders
const { cachedSessions, conversationMeta, loadConversation, locate, summarizeTool } = await import("./transcripts.ts");

let n = 0;
const newSession = () => `${String(++n).padStart(8, "0")}-1111-2222-3333-444444444444`;
const fileOf = (id: string) => path.join(projects, "-w-app", `${id}.jsonl`);
const line = (text: string, i = 0) =>
  JSON.stringify({ type: "assistant", uuid: `u${i}`, timestamp: "2026-12-05T10:00:00.000Z", message: { content: [{ type: "text", text }] } }) + "\n";
const write = (id: string, data: string | Buffer) => {
  fs.mkdirSync(path.dirname(fileOf(id)), { recursive: true });
  fs.appendFileSync(fileOf(id), data);
};
const texts = async (id: string, now?: number) => ((await loadConversation(id, now))?.items ?? []).map((i) => ("text" in i ? i.text : ""));

test("a line read while half written, cut inside a character, comes out whole", async () => {
  const id = newSession();
  const bytes = Buffer.from(line("Réponse prête, déployée à l'été"));
  const cut = bytes.indexOf(Buffer.from("é")) + 1; // between the two bytes of "é"
  write(id, bytes.subarray(0, cut));
  assert.deepEqual(await texts(id), []);
  write(id, bytes.subarray(cut));
  assert.deepEqual(await texts(id), ["Réponse prête, déployée à l'été"]);
});

test("a large transcript is read whole, in chunks, and appended lines follow", async () => {
  const id = newSession();
  const big = "x".repeat(1024 * 1024);
  write(id, Array.from({ length: 6 }, (_, i) => line(`${i}${big}`, i)).join("")); // ~6 MB, over one chunk
  const first = await texts(id);
  assert.equal(first.length, 6);
  assert.ok(first[5]!.startsWith("5x"));
  write(id, line("fin", 99));
  assert.equal((await texts(id)).at(-1), "fin");
});

test("two readers at once (the refresh and a browser) never get the same lines twice", async () => {
  const id = newSession();
  write(id, line("un", 1) + line("deux", 2));
  const [a, b] = await Promise.all([loadConversation(id), loadConversation(id)]);
  assert.equal(a, b);
  assert.deepEqual(await texts(id), ["un", "deux"]);
});

test("conversations nobody looked at for a while are forgotten", async () => {
  const a = newSession();
  const b = newSession();
  write(a, line("a"));
  write(b, line("b"));
  const t0 = Date.now();
  await loadConversation(a, t0);
  await loadConversation(b, t0 + 29 * 60_000);
  assert.ok(cachedSessions().includes(a));
  await loadConversation(b, t0 + 31 * 60_000);
  assert.ok(!cachedSessions().includes(a), "idle for more than 30 minutes");
  assert.ok(cachedSessions().includes(b));
  // Asked again: read again from the file, same items.
  assert.deepEqual(await texts(a, t0 + 32 * 60_000), ["a"]);
});

test("a session with no transcript yet is not searched for on every refresh", () => {
  const id = newSession();
  const t0 = Date.now();
  assert.equal(locate(id, t0), null);
  write(id, line("hello"));
  assert.equal(locate(id, t0 + 1000), null, "the miss is remembered a few seconds");
  assert.equal(locate(id, t0 + 6000), fileOf(id));
});

test("paths under the home folder are shortened, whatever the platform", () => {
  assert.equal(summarizeTool("Read", { file_path: path.join(os.homedir(), "dev", "x.ts") }), path.join("~", "dev", "x.ts"));
  assert.equal(summarizeTool("Read", { file_path: "/tmp/x.ts" }), "/tmp/x.ts");
});

test("hostile entries are skipped without stopping the reader", async () => {
  const id = newSession();
  write(id, '{"type":"assistant","message":{"content":[null,{"type":"text","text":42}]}}\n[1,2]\nnull\n' + line("ok"));
  assert.deepEqual(await texts(id), ["ok"]);
  assert.equal((await conversationMeta(id)).last?.text, "ok");
});
