import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const projects = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-subagents-"));
// Temporary files of this test are removed when it ends.
after(() => fs.rmSync(projects, { recursive: true, force: true }));
process.env.CLAUDE_PROJECTS_DIR = projects;
process.env.HAMEAU_HOME = path.join(projects, "no-hameau"); // never this account's own list of folders
const { listSubagents, activityCacheSize } = await import("./subagents.ts");

const SESSION = "0000000d-1111-2222-3333-444444444444";
const dir = path.join(projects, "-w-app", SESSION, "subagents");
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(projects, "-w-app", `${SESSION}.jsonl`), "");
const tool = (name: string, input: object) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name, input }] } }) + "\n";
const add = (id: string, meta: object, log: string) => {
  fs.writeFileSync(path.join(dir, `agent-${id}.meta.json`), JSON.stringify(meta));
  fs.writeFileSync(path.join(dir, `agent-${id}.jsonl`), log);
};

test("active subagents with their last tool call; odd metadata does not leak NaN", () => {
  add("a1", { agentType: "Explore", description: "Find the parser", spawnDepth: "deep" }, tool("Grep", { pattern: "parse" }));
  const [s] = listSubagents(SESSION);
  assert.equal(s!.type, "Explore");
  assert.equal(s!.doing, "Grep · parse");
  assert.equal(s!.depth, 1);
});

test("the activity cache forgets subagents gone for good", () => {
  add("a2", { agentType: "agent" }, tool("Read", { file_path: "/x" }));
  const now = Date.now();
  listSubagents(SESSION, now);
  assert.ok(activityCacheSize() >= 2);
  listSubagents(SESSION, now + 3600_000); // an hour later every file is stale
  assert.equal(activityCacheSize(), 0);
});
