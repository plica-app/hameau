// Missions, machine side (docs/spec/missions.md, "Turning missions on, on the machine"): off by default,
// turned on per link with a consent, workspaces as opaque ids valid on one link only.

import { after, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { assertPrivate } from "./testkit.ts";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-mission-links-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
process.env.HAMEAU_CLOUD_FILE = path.join(tmp, "cloud.json");
process.env.HAMEAU_MISSIONS_FILE = path.join(tmp, "missions.json");
process.env.HAMEAU_ACCOUNT_FILE = path.join(tmp, "account.json");

const ml = await import("./mission-links.ts");
const { readLinks } = await import("./publish.ts");
const { pathKey } = await import("../shared/scope.ts");

const OWNER = "u_8Hq2Lm4Np6Rt0000";
const ME = { missions: true, owner: OWNER };
const work = path.join(tmp, "work");
const api = path.join(work, "api");
const front = path.join(work, "front");
const outside = path.join(tmp, "private");
for (const d of [api, front, outside]) fs.mkdirSync(d, { recursive: true });

/** Two links, as an older version left them: no `missions` anywhere. */
function writeOldLinks(urlA = "https://a.example", urlB = "https://b.example") {
  const link = (id: string, url: string) => ({ id, url, token: `hmu_${id}`, name: `Atelier ${id}`, secret: `secret-${id}`, scope: { include: [work], exclude: [] } });
  const text = JSON.stringify({ v: 2, links: [link("A", urlA), link("B", urlB)] }, null, 2) + "\n";
  fs.writeFileSync(process.env.HAMEAU_CLOUD_FILE!, text);
  fs.rmSync(process.env.HAMEAU_MISSIONS_FILE!, { force: true });
  return text;
}
const ws = (over: Partial<Parameters<typeof ml.setWorkspace>[1]> = {}) => ({ path: api, prefixes: ["DEMO"], providers: ["claude" as const], francois: false, ...over });
const linkOf = (id: string) => readLinks().find((l) => l.id === id)!;

test("workspace id: the spec's formula, 22 base64url characters, one id per folder key", () => {
  const expected = crypto.createHmac("sha256", "s3cret").update("hameau-missions/1 workspace\n" + pathKey("/home/x/dev/api")).digest("base64url").slice(0, 22);
  assert.equal(ml.workspaceId("s3cret", "/home/x/dev/api"), expected);
  // Fixed vector: a change of the formula is a change of protocol.
  assert.equal(ml.workspaceId("s3cret", "/home/x/dev/api"), "bzMdwYnWq4CXICJhGeTUWM");
  assert.match(expected, /^[A-Za-z0-9_-]{22}$/);
  // Same folder written differently on Windows: same id.
  assert.equal(ml.workspaceId("k", "E:\\Dev\\api"), ml.workspaceId("k", "e:/dev/api/"));
  // Another link's secret: another id.
  assert.notEqual(ml.workspaceId("k1", "/w"), ml.workspaceId("k2", "/w"));
  // Never equal to an agent id of the same link (another prefix, another length).
  assert.notEqual(ml.workspaceId("k", "/w").slice(0, 16), crypto.createHmac("sha256", "k").update("/w").digest("base64url").slice(0, 16));
});

test("an existing link gains nothing: off, no workspace, nothing written by reading", () => {
  const before = writeOldLinks();
  for (const l of readLinks()) {
    const m = ml.missionsOf(l);
    assert.equal(m.on, false);
    assert.deepEqual(m.workspaces, []);
    assert.equal(ml.missionsOn(l), false);
  }
  const st = ml.missionsState({ me: () => ME });
  assert.ok(st.links.every((l) => !l.on && !l.workspaces.length));
  assert.equal(st.halted, false);
  assert.equal(fs.readFileSync(process.env.HAMEAU_CLOUD_FILE!, "utf8"), before, "cloud.json untouched");
  assert.equal(fs.existsSync(process.env.HAMEAU_MISSIONS_FILE!), false, "no file created");
});

test("malformed settings on disk are off, never trusted", () => {
  writeOldLinks();
  const raw = JSON.parse(fs.readFileSync(process.env.HAMEAU_CLOUD_FILE!, "utf8"));
  raw.links[0].missions = { on: "yes", consent: 1, owner: OWNER, workspaces: [{ id: "x", path: 3 }] };
  raw.links[1].missions = { on: true, consent: 1, owner: "short", workspaces: "nope" };
  fs.writeFileSync(process.env.HAMEAU_CLOUD_FILE!, JSON.stringify(raw));
  for (const l of readLinks()) {
    assert.equal(ml.missionsOn(l), false);
    assert.deepEqual(ml.missionsOf(l).workspaces, []);
  }
});

test("turning on: https only (loopback included), the current wording, a server that serves missions, pins the owner", () => {
  writeOldLinks("http://127.0.0.1:9", "https://b.example");
  assert.throws(() => ml.enableMissions("A", ml.MISSIONS_CONSENT_VERSION, ME), { code: "missionsInsecure" });
  assert.throws(() => ml.enableMissions("B", ml.MISSIONS_CONSENT_VERSION + 1, ME), { code: "missionsConsent" });
  assert.throws(() => ml.enableMissions("B", 0, ME), { code: "missionsConsent" });
  assert.throws(() => ml.enableMissions("B", ml.MISSIONS_CONSENT_VERSION, { missions: false, owner: OWNER }), { code: "missionsUnsupported" });
  assert.throws(() => ml.enableMissions("B", ml.MISSIONS_CONSENT_VERSION, { missions: true, owner: null }), { code: "missionsUnsupported" });
  assert.throws(() => ml.enableMissions("nope", ml.MISSIONS_CONSENT_VERSION, ME), { code: "unknownLink" });
  assert.throws(() => ml.enableMissions("B", ml.MISSIONS_CONSENT_VERSION, null), { code: "missionsUnreachable" }, "no fresh /v1/me: nothing pinned");
  ml.enableMissions("B", ml.MISSIONS_CONSENT_VERSION, ME);
  const b = linkOf("B");
  assert.equal(ml.missionsOn(b), true);
  assert.equal(ml.missionsOf(b).owner, OWNER);
  assert.equal(ml.missionsOn(linkOf("A")), false);
  assertPrivate(process.env.HAMEAU_CLOUD_FILE!);
});

test("an earlier consent is never widened: a new wording turns the option off until confirmed again", () => {
  writeOldLinks();
  ml.enableMissions("A", ml.MISSIONS_CONSENT_VERSION, ME);
  const raw = JSON.parse(fs.readFileSync(process.env.HAMEAU_CLOUD_FILE!, "utf8"));
  raw.links[0].missions.consent = ml.MISSIONS_CONSENT_VERSION - 1;
  fs.writeFileSync(process.env.HAMEAU_CLOUD_FILE!, JSON.stringify(raw));
  assert.equal(ml.missionsOn(linkOf("A")), false);
  assert.equal(ml.missionsState({ me: () => ME }).links.find((l) => l.id === "A")!.reconfirm, true);
});

test("workspaces: inside the link's folders, checked fields, neutral default label, one per folder", () => {
  writeOldLinks();
  assert.throws(() => ml.setWorkspace("A", ws({ path: outside })), { code: "workspaceScope" });
  assert.throws(() => ml.setWorkspace("A", ws({ path: path.join(work, "missing") })), { code: "workspaceFolder" });
  assert.throws(() => ml.setWorkspace("A", ws({ path: "\\\\server\\share\\x" })), { code: "workspaceNetwork" });
  assert.throws(() => ml.setWorkspace("A", ws({ path: "//server/share/x" })), { code: "workspaceNetwork" });
  assert.throws(() => ml.setWorkspace("A", ws({ prefixes: [] })), { code: "workspacePrefixes" });
  assert.throws(() => ml.setWorkspace("A", ws({ prefixes: ["DEMO_X"] })), { code: "workspacePrefixes" });
  assert.throws(() => ml.setWorkspace("A", ws({ prefixes: ["ABCDEFGHIJK"] })), { code: "workspacePrefixes" });
  assert.throws(() => ml.setWorkspace("A", ws({ prefixes: Array.from({ length: 17 }, (_, i) => `P${String.fromCharCode(65 + i)}`) })), { code: "workspacePrefixes" });
  assert.throws(() => ml.setWorkspace("A", ws({ providers: [] })), { code: "workspaceProviders" });
  assert.throws(() => ml.setWorkspace("A", ws({ providers: ["cursor" as never] })), { code: "workspaceProviders" });
  assert.throws(() => ml.setWorkspace("A", ws({ label: "a\nb" })), { code: "workspaceLabel" });
  assert.throws(() => ml.setWorkspace("A", ws({ label: "x".repeat(41) })), { code: "workspaceLabel" });

  const w1 = ml.setWorkspace("A", ws({ prefixes: ["demo", "DEMO", "OPS"], providers: ["codex", "claude", "codex"] }));
  assert.equal(w1.label, "Workspace 1", "neutral, never the folder's name");
  assert.deepEqual(w1.prefixes, ["DEMO", "OPS"]);
  assert.deepEqual(w1.providers, ["claude", "codex"]);
  assert.equal(w1.id, ml.workspaceId("secret-A", api));
  assert.throws(() => ml.setWorkspace("A", ws({ path: api + path.sep })), { code: "workspaceDuplicate" });
  const w2 = ml.setWorkspace("A", ws({ path: front, label: "  Client X  " }));
  assert.equal(w2.label, "Client X");
  // Editing keeps the folder and the id.
  const w1b = ml.setWorkspace("A", { workspace: w1.id, path: outside, label: "API", prefixes: ["OPS"], providers: ["grok"], francois: true });
  assert.equal(w1b.id, w1.id);
  assert.equal(w1b.path, api);
  assert.deepEqual([w1b.label, w1b.prefixes, w1b.providers, w1b.francois], ["API", ["OPS"], ["grok"], true]);
  assert.throws(() => ml.setWorkspace("A", { workspace: "k3Jx9QwErTyUiOpAsDfGhJ", label: "x", prefixes: ["OPS"], providers: ["grok"], francois: false }), { code: "unknownWorkspace" });
  ml.removeWorkspace("A", w2.id);
  assert.deepEqual(ml.missionsOf(linkOf("A")).workspaces.map((w) => w.id), [w1.id]);
  assert.throws(() => ml.removeWorkspace("A", w2.id), { code: "unknownWorkspace" });
});

test("a workspace announced on link A is refused when it comes back through link B", () => {
  writeOldLinks();
  const a = ml.setWorkspace("A", ws());
  const b = ml.setWorkspace("B", ws());
  assert.notEqual(a.id, b.id, "same folder, another link: another id");
  assert.equal(ml.resolveWorkspace("A", a.id)?.path, api);
  assert.equal(ml.resolveWorkspace("B", a.id), null);
  assert.equal(ml.resolveWorkspace("A", b.id), null);
  assert.equal(ml.resolveWorkspace("C", a.id), null);
  assert.equal(ml.resolveWorkspace("B", b.id)?.path, api);
});

test("a later /v1/me with another owner turns missions off and says why", () => {
  writeOldLinks();
  ml.enableMissions("A", ml.MISSIONS_CONSENT_VERSION, ME);
  assert.equal(ml.checkOwner("A", OWNER), false, "same owner: nothing changes");
  assert.equal(ml.checkOwner("A", null), false, "no owner said: nothing to compare");
  assert.equal(ml.checkOwner("A", "u_someoneElse00000"), true);
  assert.equal(ml.missionsOn(linkOf("A")), false);
  assert.equal(ml.missionsOf(linkOf("A")).alert, "ownerChanged");
  ml.enableMissions("A", ml.MISSIONS_CONSENT_VERSION, { missions: true, owner: "u_someoneElse00000" });
  assert.equal(ml.missionsOf(linkOf("A")).alert, null);
});

test("lockout (for MI-5) and turning off keep the workspaces", () => {
  writeOldLinks();
  ml.setWorkspace("A", ws());
  ml.enableMissions("A", ml.MISSIONS_CONSENT_VERSION, ME);
  ml.lockLink("A");
  assert.equal(ml.missionsOn(linkOf("A")), false);
  assert.equal(ml.missionsOf(linkOf("A")).alert, "locked");
  assert.equal(ml.missionsOf(linkOf("A")).workspaces.length, 1);
  ml.enableMissions("A", ml.MISSIONS_CONSENT_VERSION, ME);
  ml.disableMissions("A");
  assert.equal(ml.missionsOn(linkOf("A")), false);
  assert.equal(ml.missionsOf(linkOf("A")).workspaces.length, 1);
});

test("emergency switch: every link off, turning on refused until released, release turns nothing back on", () => {
  writeOldLinks();
  ml.enableMissions("A", ml.MISSIONS_CONSENT_VERSION, ME);
  ml.setHalted(true);
  assert.equal(ml.readMachine().halted, true);
  assert.equal(ml.missionsOn(linkOf("A")), false);
  assert.throws(() => ml.enableMissions("B", ml.MISSIONS_CONSENT_VERSION, ME), { code: "missionsHalted" });
  assertPrivate(process.env.HAMEAU_MISSIONS_FILE!);
  ml.setHalted(false);
  assert.equal(ml.missionsOn(linkOf("A")), false, "each link is turned on again by hand");
  // A damaged file is a halted machine, never an open one.
  fs.writeFileSync(process.env.HAMEAU_MISSIONS_FILE!, "{ nope");
  assert.equal(ml.readMachine().halted, true);
  ml.setHalted(false);
  assert.equal(ml.readMachine().halted, false);
});

test("local limits: defaults, N and K lower only, every value bounded", () => {
  fs.rmSync(process.env.HAMEAU_MISSIONS_FILE!, { force: true });
  assert.deepEqual(ml.readMachine().limits, ml.MISSION_LIMIT_DEFAULTS);
  assert.deepEqual(ml.MISSION_LIMIT_DEFAULTS, { sessions: 1, cardsPerHour: 6, refusals: 3 });
  assert.deepEqual(ml.setLimits({ cardsPerHour: 2, refusals: 1 }), { sessions: 1, cardsPerHour: 2, refusals: 1 });
  assert.throws(() => ml.setLimits({ cardsPerHour: 7 }), { code: "missionsLimit" });
  assert.throws(() => ml.setLimits({ refusals: 4 }), { code: "missionsLimit" });
  assert.throws(() => ml.setLimits({ sessions: 0 }), { code: "missionsLimit" });
  assert.throws(() => ml.setLimits({ sessions: 1.5 }), { code: "missionsLimit" });
  assert.deepEqual(ml.setLimits({ sessions: 3 }).sessions, 3);
  // Hand-edited out of bounds: clamped on read, never widened.
  fs.writeFileSync(process.env.HAMEAU_MISSIONS_FILE!, JSON.stringify({ v: 1, halted: false, limits: { sessions: 99, cardsPerHour: 99, refusals: 99 } }));
  assert.deepEqual(ml.readMachine().limits, { sessions: 4, cardsPerHour: 6, refusals: 3 });
});

test("the consent wording: both languages, plain text the command can print as is, R1 to R4 named", async () => {
  const { MISSIONS_CONSENT, MISSIONS_CONSENT_VERSION } = await import("../shared/missions-consent.ts");
  assert.equal(ml.MISSIONS_CONSENT_VERSION, MISSIONS_CONSENT_VERSION);
  for (const lang of ["fr", "en"] as const) {
    const t = MISSIONS_CONSENT[lang];
    assert.doesNotMatch(t, /\\|[\u0000-\u0009\u000b-\u001f\u007f]/, lang);
    assert.doesNotMatch(t, /","en":"|"}}/, "the shell command cuts the text on these");
    for (const r of ["R1", "R2", "R3", "R4", "CLAUDE.md", "~/.claude", "hameau missions off"]) assert.ok(t.includes(r), `${lang}: ${r}`);
  }
});
