import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// The live state with a fake host: nothing here reads the real ~/.config/hameau or ~/.claude.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-live-"));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
process.env.HOME = tmp;
process.env.USERPROFILE = tmp; // what Node reads under Windows instead of HOME
process.env.HAMEAU_HOME = path.join(tmp, "cfg");
process.env.CLAUDE_PROJECTS_DIR = path.join(tmp, "projects");
process.env.CLAUDE_SETTINGS = path.join(tmp, "settings.json");
const { Live, pruneHired, HIRED_GRACE_MS } = await import("./live.ts");

test("pruneHired: an agent the host no longer lists is forgotten, once past the grace period", () => {
  const hired = new Map([
    ["herdr:a", "hire:a"],
    ["herdr:b", "hire:b"],
    ["herdr:c", "hire:c"],
  ]);
  const at = new Map([
    ["herdr:a", 0],
    ["herdr:b", 0],
    ["herdr:c", 100_000],
  ]);
  pruneHired(hired, at, new Set(["herdr:a"]), 100_000 + 1000);
  assert.deepEqual([...hired.keys()], ["herdr:a", "herdr:c"], "b is gone; c was just hired and may not be listed yet");
  pruneHired(hired, at, new Set(["herdr:a"]), 100_000 + HIRED_GRACE_MS + 1);
  assert.deepEqual([...hired.keys()], ["herdr:a"]);
  assert.deepEqual([...at.keys()], ["herdr:a"]);
});

test("Live: hire tokens of closed terminals are dropped; an unreachable host drops nothing", async () => {
  let panes: string[] = [];
  let down = false;
  const host = {
    kind: "herdr" as const,
    version: () => null,
    list: async () => {
      if (down) throw new Error("herdr down");
      return panes.map((id) => ({ id, source: "herdr" as const, sessionId: null, label: id, title: id, subtitle: "", status: "idle" as const, cwd: null, group: { key: "g", label: "g", order: 0 }, place: "", caps: { prompt: true, keys: true, terminal: true, focus: true } }));
    },
  };
  const live = new Live({ host: host as never, changed: () => {} });
  const old = Date.now() - HIRED_GRACE_MS - 1;
  live.hire("herdr:1", "hire:1", old);
  live.hire("herdr:2", "hire:2", old);
  panes = ["herdr:1", "herdr:2"];
  await live.refresh();
  assert.equal(live.hired.size, 2);
  panes = ["herdr:1"];
  down = true;
  await live.refresh();
  assert.equal(live.hired.size, 2, "host down: nobody is known to be gone");
  down = false;
  await live.refresh();
  assert.deepEqual([...live.hired.keys()], ["herdr:1"]);
  assert.deepEqual(live.state.agents.map((a) => a.id), ["herdr:1"]);
});
