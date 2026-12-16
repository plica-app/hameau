import { test } from "node:test";
import fs from "node:fs";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";

process.env.HAMEAU_DECLARATIONS = path.join(os.tmpdir(), `hameau-decl-${process.pid}.json`);
delete process.env.HAMEAU_PIN_SPACE;
// Never read nor write the real ~/.config/hameau (agents.ts loads the roster).
process.env.HAMEAU_STATE = path.join(os.tmpdir(), `hameau-roster-${process.pid}.json`);
process.env.HAMEAU_CONFIG = path.join(os.tmpdir(), `hameau-config-${process.pid}.json`);
// Temporary files of this test are removed at exit (not in after(): a debounced write may still
// recreate them once the tests are done).
process.on("exit", () => {
  for (const f of [process.env.HAMEAU_DECLARATIONS!, process.env.HAMEAU_STATE!, process.env.HAMEAU_CONFIG!]) fs.rmSync(f, { force: true });
});
const { declare } = await import("./declare.ts");
const { buildAgents, buildBoard } = await import("./agents.ts");
const { parseBoard, boardConfigs } = await import("./missions.ts");
const NO_BOARDS = { entries: {}, orchestrators: [{ agent: "orchestrator", space: null, team: null }] };

const raw = (id: string, session: string, label: string | null = null) => ({
  id,
  source: "herdr" as const,
  sessionId: session,
  label,
  title: id,
  subtitle: "",
  status: "working" as const,
  cwd: "/tmp",
  group: { key: "g", label: "g", order: 0 },
  place: id,
  caps: { prompt: true, keys: true, terminal: true, focus: true },
  activeAt: null,
});
const S = (n: number) => `${String(n).padStart(8, "0")}-0000-0000-0000-000000000000`;
const build = (raws: ReturnType<typeof raw>[]) =>
  buildAgents({ raws, names: {}, boards: NO_BOARDS, metas: new Map(), subagents: new Map() });

test("two orchestrators, each with its team", () => {
  declare(S(1), { role: "orchestrator", team: "acme" });
  declare(S(2), { role: "orchestrator", team: "cohorte" });
  declare(S(3), { team: "acme", control: "piloted", title: "DEMO-1" });
  declare(S(4), { team: "cohorte" });
  declare(S(5), { manager: S(2), control: "observed" });
  const a = build([raw("o1", S(1)), raw("o2", S(2)), raw("w", S(3)), raw("c", S(4)), raw("x", S(5)), raw("free", S(6))]);
  const by = Object.fromEntries(a.map((x) => [x.id, x]));
  assert.equal(by.o1!.pinned, true);
  assert.equal(by.o2!.pinned, true);
  assert.equal(by.o1!.name, "Orchestrateur · acme");
  assert.equal(by.w!.managerId, "o1");
  assert.equal(by.w!.control, "piloted");
  assert.equal(by.w!.name, "DEMO-1");
  assert.equal(by.c!.managerId, "o2");
  assert.equal(by.c!.control, "piloted"); // in a team with an orchestrator: piloted by default
  assert.equal(by.x!.managerId, "o2");
  assert.equal(by.x!.control, "observed");
  assert.equal(by.x!.team, "cohorte"); // inherits its manager's team
  assert.equal(by.free!.managerId, null);
  assert.equal(by.free!.control, "free");
  assert.deepEqual(buildBoard(NO_BOARDS, a).map((r) => [r.title, r.team]), [["DEMO-1", "acme"]]);
});

test("a declared agent is never an orchestrator, even named so", () => {
  declare(S(7), { role: "agent" });
  const [a] = build([raw("n", S(7), "orchestrator")]);
  assert.equal(a!.pinned, false);
});

test("legacy: the agent named orchestrator still pilots the board's sessions", () => {
  const a = build([raw("lead", S(8), "orchestrator"), raw("w", S(9))]);
  assert.equal(a.find((x) => x.id === "lead")!.pinned, true);
});

test("clearing", () => {
  declare(S(3), { title: "", team: "" });
  const [w] = build([raw("w", S(3))]);
  assert.equal(w!.mission, null);
  assert.equal(w!.team, null);
});

test("two orchestrators in the same team: each session finds its own", () => {
  declare(S(11), { role: "orchestrator", team: "acme" });
  declare(S(12), { role: "orchestrator", team: "acme" });
  declare(S(13), { team: "acme", manager: S(12) });
  declare(S(14), { team: "acme" });
  const o1 = { ...raw("o1", S(11)), group: { key: "sp1", label: "sp1", order: 0 } };
  const o2 = { ...raw("o2", S(12)), group: { key: "sp2", label: "sp2", order: 1 } };
  const named = raw("named", S(13));
  const sameSpace = { ...raw("near", S(14)), group: { key: "sp2", label: "sp2", order: 1 } };
  const by = Object.fromEntries(build([o1, o2, named, sameSpace]).map((x) => [x.id, x]));
  assert.equal(by.named!.managerId, "o2"); // declared manager wins
  assert.equal(by.near!.managerId, "o2"); // same herdr space
  assert.equal(by.o1!.name, "Orchestrateur · acme 1");
  assert.equal(by.o2!.name, "Orchestrateur · acme 2");
});

test("two orchestrators in the same team: a session goes to its parent folder's, Windows paths included", () => {
  declare(S(50), { role: "orchestrator", team: "atelier" });
  declare(S(51), { role: "orchestrator", team: "atelier" });
  declare(S(52), { team: "atelier" });
  const managerOf = (other: string, parent: string, cwd: string) => {
    const at = (id: string, n: number, dir: string) => ({ ...raw(id, S(n)), cwd: dir, group: { key: id, label: id, order: 0 } });
    return build([at("other", 50, other), at("parent", 51, parent), at("w", 52, cwd)]).find((a) => a.id === "w")!.managerId;
  };
  assert.equal(managerOf("E:\\hameau", "E:\\hameau-perso", "e:/Hameau-Perso\\server"), "parent");
  assert.equal(managerOf("E:\\autre", "e:\\", "E:\\x"), "parent");
  assert.equal(managerOf("/w/hameau", "/w/hameau-perso", "/w/hameau-perso/server"), "parent");
  assert.equal(managerOf("/w/autre", "/w/Hameau", "/w/hameau/x"), "other", "POSIX: the case counts, so the first one");
});

test("a configured board: its own vocabulary, and its sessions form a team", () => {
  const cfg = {
    path: "x",
    team: "board-team",
    columns: { title: "Mission", status: "État", agent: "Qui" },
    control: { piloted: /^conduit/i, observed: /^regard/i },
    done: /^fini/i,
    orchestrator: { agent: "chef", space: null },
  };
  const md = [
    "| Ticket | Mission | État | Qui |",
    "|---|---|---|---|",
    `| T-1 | Refonte CI | conduit · en cours | — |`,
    `| T-2 | Audit | regardé | bob |`,
    `| T-3 | Vieux truc | fini | carl |`,
  ].join("\n").replace("| — |", `| ${S(21)} |`);
  const entries = parseBoard(md, cfg);
  assert.equal(entries[S(21)]!.mission.title, "Refonte CI");
  assert.equal(entries[S(21)]!.control, "piloted");
  assert.equal(entries["agent:bob"]!.control, "observed");
  assert.equal(entries["agent:carl"]!.done, true);
  const boards = { entries, orchestrators: [{ agent: "chef", space: null, team: "board-team" }] };
  const a = buildAgents({ raws: [raw("lead", S(20), "chef"), raw("w", S(21)), raw("b", S(22), "bob")], names: {}, boards, metas: new Map(), subagents: new Map() });
  const by = Object.fromEntries(a.map((x) => [x.id, x]));
  assert.equal(by.lead!.pinned, true);
  assert.equal(by.lead!.team, "board-team");
  assert.equal(by.w!.managerId, "lead");
  assert.equal(by.w!.control, "piloted");
  assert.equal(by.b!.control, "observed");
  assert.equal(by.b!.team, "board-team");
  assert.deepEqual(buildBoard(boards, a).map((r) => r.title).sort(), ["Audit", "Refonte CI"]);
});

test("no config file: the environment describes one board", () => {
  assert.ok(Array.isArray(boardConfigs()));
});
