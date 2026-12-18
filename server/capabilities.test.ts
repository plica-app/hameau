// POST /v1/capabilities: only after the local opt-in, never a path, withdrawn when off or removed.

import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import AjvModule from "ajv";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-capabilities-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
process.env.HAMEAU_CLOUD_FILE = path.join(tmp, "cloud.json");
process.env.HAMEAU_MISSIONS_FILE = path.join(tmp, "missions.json");
process.env.HAMEAU_ACCOUNT_FILE = path.join(tmp, "account.json");

const ml = await import("./mission-links.ts");
const { startCapabilityPublisher, capabilitiesFor } = await import("./capabilities.ts");
const { readLinks, logout } = await import("./publish.ts");
const account = await import("./account.ts");

const OWNER = "u_8Hq2Lm4Np6Rt0000";
const work = path.join(tmp, "Client-Secret-Corp");
const api = path.join(work, "payments-api");
const web = path.join(work, "web");
for (const d of [api, web]) fs.mkdirSync(d, { recursive: true });

/** The schema of the spec (docs/spec/missions.md, "POST /v1/capabilities"), word for word. */
const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["v", "workspaces"],
  properties: {
    v: { const: 1 },
    workspaces: {
      type: "array",
      maxItems: 16,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "label", "prefixes", "providers", "francois"],
        properties: {
          id: { type: "string", pattern: "^[A-Za-z0-9_-]{22}$" },
          label: { type: "string", minLength: 1, maxLength: 40, pattern: "^[^\\u0000-\\u001f\\u007f]+$" },
          prefixes: { type: "array", minItems: 1, maxItems: 16, uniqueItems: true, items: { type: "string", pattern: "^[A-Z][A-Z0-9]{1,9}$" } },
          providers: { type: "array", minItems: 1, maxItems: 3, uniqueItems: true, items: { enum: ["claude", "codex", "grok"] } },
          francois: { type: "boolean" },
        },
      },
    },
  },
};
type Validate = ((x: unknown) => boolean) & { errors?: unknown };
const Ajv = (AjvModule as unknown as { default?: typeof AjvModule }).default ?? AjvModule;
const validate = new (Ajv as unknown as new (o: object) => { compile: (s: object) => Validate })({ strict: true }).compile(SCHEMA);

const TOOLS = {
  claude: { installed: true, version: "2.1.345" },
  codex: { installed: true, version: "0.155.1" },
  grok: { installed: false, version: null },
  francois: { installed: true, version: "0.106.1" },
};

function freshLinks(url = "https://team.example") {
  const link = (id: string) => ({ id, url, token: `hmu_token_${id}`, name: `Atelier ${id}`, secret: `secret-${id}`, scope: { include: [work], exclude: [] } });
  fs.writeFileSync(process.env.HAMEAU_CLOUD_FILE!, JSON.stringify({ v: 2, links: [link("A"), link("B")] }, null, 2) + "\n");
  fs.rmSync(process.env.HAMEAU_MISSIONS_FILE!, { force: true });
}

interface Sent {
  url: string;
  auth: string;
  body: string;
}
function harness(o: { me?: Record<string, { missions: boolean; owner: string | null } | null>; status?: (s: Sent) => number; headers?: Record<string, string> } = {}) {
  const sent: Sent[] = [];
  let now = 1_000_000;
  const me = o.me ?? { A: { missions: true, owner: OWNER }, B: { missions: true, owner: OWNER } };
  const pub = startCapabilityPublisher(
    {
      me: (id) => me[id] ?? null,
      tools: () => TOOLS,
      fetch: (async (url: URL, init: RequestInit) => {
        const s = { url: String(url), auth: String((init.headers as Record<string, string>).authorization), body: String(init.body) };
        sent.push(s);
        return new Response(null, { status: o.status?.(s) ?? 204, headers: o.headers });
      }) as typeof fetch,
      now: () => now,
      platform: "win32",
    },
    0,
  );
  return { sent, pub, me, advance: (ms: number) => (now += ms) };
}

const enableA = () => ml.enableMissions("A", ml.MISSIONS_CONSENT_VERSION, { missions: true, owner: OWNER });
const linkOf = (id: string) => readLinks().find((l) => l.id === id)!;

test("an existing link, a server that serves missions: nothing is announced until the person acts", async () => {
  freshLinks();
  const before = fs.readFileSync(process.env.HAMEAU_CLOUD_FILE!, "utf8");
  const h = harness();
  await h.pub.tick();
  h.advance(7 * 3600_000);
  await h.pub.tick();
  assert.equal(h.sent.length, 0);
  // Workspaces chosen but missions still off: still nothing.
  ml.setWorkspace("A", { path: api, prefixes: ["DEMO"], providers: ["claude"], francois: false });
  await h.pub.tick();
  assert.equal(h.sent.length, 0);
  assert.notEqual(before, fs.readFileSync(process.env.HAMEAU_CLOUD_FILE!, "utf8"), "the workspace itself was saved");
});

test("the body of /v1/capabilities holds no path, folder name, version or account, and fits the strict schema", async () => {
  freshLinks();
  ml.setWorkspace("A", { path: api, prefixes: ["DEMO", "OPS"], providers: ["claude", "codex", "grok"], francois: true });
  ml.setWorkspace("A", { path: web, label: "Front", prefixes: ["WEB"], providers: ["grok"], francois: false });
  enableA();
  const h = harness();
  await h.pub.tick();
  assert.equal(h.sent.length, 1);
  const [s] = h.sent;
  assert.equal(s!.url, "https://team.example/v1/capabilities");
  assert.equal(s!.auth, "Bearer hmu_token_A");
  const body = JSON.parse(s!.body);
  assert.ok(validate(body), JSON.stringify(validate.errors));
  assert.deepEqual(body, {
    v: 1,
    // "Front" only accepts grok, which is not installed: not offered at all (minItems 1). Codex is installed but not
    // launched (without Francois, nor by Francois today): not offered either.
    workspaces: [{ id: ml.workspaceId("secret-A", api), label: "Workspace 1", prefixes: ["DEMO", "OPS"], providers: ["claude"], francois: false }],
  });
  for (const secret of [tmp, work, api, web, "Client-Secret-Corp", "payments-api", os.homedir(), os.userInfo().username, "2.1.345", "0.155.1", "0.106.1", "\\", "/"]) {
    assert.ok(!s!.body.includes(secret), `the body must not contain ${secret}`);
  }
});

test("Francois is announced only when it takes missions (MI-5); the person's no always wins", () => {
  freshLinks();
  ml.setWorkspace("A", { path: api, prefixes: ["DEMO"], providers: ["claude"], francois: true });
  ml.setWorkspace("A", { path: web, prefixes: ["WEB"], providers: ["claude"], francois: false });
  assert.deepEqual(capabilitiesFor(linkOf("A"), TOOLS, { platform: "win32" }).workspaces.map((w) => w.francois), [false, false]);
  assert.deepEqual(capabilitiesFor(linkOf("A"), TOOLS, { platform: "win32", francois: () => true }).workspaces.map((w) => w.francois), [true, false]);
});

test("a tool is offered only when it would really be launched: installed, and launched by Hameau or by Francois", () => {
  freshLinks();
  ml.setWorkspace("A", { path: api, prefixes: ["DEMO"], providers: ["claude", "codex"], francois: false });
  ml.setWorkspace("A", { path: web, prefixes: ["WEB"], providers: ["codex", "grok"], francois: true });
  const all = { ...TOOLS, grok: { installed: true, version: "1.0.106" } };
  const of = (platform: NodeJS.Platform, francois: boolean) => capabilitiesFor(linkOf("A"), all, { platform, francois: () => francois }).workspaces.map((w) => [w.label, w.providers, w.francois]);
  // Windows: Claude Code only; the workspace that only takes Codex and Grok is not offered.
  assert.deepEqual(of("win32", false), [["Workspace 1", ["claude"], false]]);
  // Francois answering: it launches Claude Code only, Codex and Grok stay out.
  assert.deepEqual(of("win32", true), [["Workspace 1", ["claude"], false]]);
  // Elsewhere, without Francois: nothing is launched, nothing is offered.
  assert.deepEqual(of("linux", false), []);
  assert.deepEqual(of("darwin", false), []);
});

test("a workspace outside the link's folders after they were narrowed is no longer offered", () => {
  freshLinks();
  ml.setWorkspace("A", { path: api, prefixes: ["DEMO"], providers: ["claude"], francois: false });
  const narrowed = { ...linkOf("A"), scope: { include: [web], exclude: [] } };
  assert.deepEqual(capabilitiesFor(narrowed, TOOLS).workspaces, []);
});

test("withdrawal: turning missions off sends an empty list until the server takes it, then nothing", async () => {
  freshLinks();
  ml.setWorkspace("A", { path: api, prefixes: ["DEMO"], providers: ["claude"], francois: false });
  enableA();
  let refuse = true;
  const h = harness({ status: (s) => (s.body.includes('"workspaces":[]') && refuse ? 429 : 204), headers: { "retry-after": "30" } });
  await h.pub.tick();
  assert.equal(ml.missionsOf(linkOf("A")).announced, true);
  ml.disableMissions("A");
  await h.pub.tick();
  assert.equal(h.sent.at(-1)!.body, '{"v":1,"workspaces":[]}');
  assert.equal(ml.missionsOf(linkOf("A")).announced, true, "refused: still to withdraw");
  await h.pub.tick();
  assert.equal(h.sent.length, 2, "Retry-After is respected");
  h.advance(31_000);
  refuse = false;
  await h.pub.tick();
  assert.equal(h.sent.length, 3);
  assert.equal(ml.missionsOf(linkOf("A")).announced, false);
  h.advance(7 * 3600_000);
  await h.pub.tick();
  assert.equal(h.sent.length, 3, "nothing more once withdrawn");
});

test("withdrawal survives a restart: the mark is on disk", async () => {
  freshLinks();
  ml.setWorkspace("A", { path: api, prefixes: ["DEMO"], providers: ["claude"], francois: false });
  enableA();
  await harness().pub.tick();
  ml.disableMissions("A");
  const h = harness(); // a new daemon
  await h.pub.tick();
  assert.deepEqual(h.sent.map((s) => s.body), ['{"v":1,"workspaces":[]}']);
});

test("removing the last workspace, the emergency switch, and another owner all withdraw", async () => {
  freshLinks();
  const w = ml.setWorkspace("A", { path: api, prefixes: ["DEMO"], providers: ["claude"], francois: false });
  enableA();
  const h = harness();
  await h.pub.tick();
  ml.removeWorkspace("A", w.id);
  await h.pub.tick();
  assert.equal(h.sent.at(-1)!.body, '{"v":1,"workspaces":[]}');

  ml.setWorkspace("A", { path: api, prefixes: ["DEMO"], providers: ["claude"], francois: false });
  await h.pub.tick();
  assert.notEqual(h.sent.at(-1)!.body, '{"v":1,"workspaces":[]}');
  ml.setHalted(true);
  await h.pub.tick();
  assert.equal(h.sent.at(-1)!.body, '{"v":1,"workspaces":[]}');
  ml.setHalted(false);

  enableA();
  await h.pub.tick();
  assert.notEqual(h.sent.at(-1)!.body, '{"v":1,"workspaces":[]}');
  h.me.A = { missions: true, owner: "u_someoneElse00000" };
  await h.pub.tick();
  assert.equal(h.sent.at(-1)!.body, '{"v":1,"workspaces":[]}');
  assert.equal(ml.missionsOf(linkOf("A")).alert, "ownerChanged");
  assert.equal(ml.missionsOf(linkOf("A")).on, false);
});

test("removing the link withdraws with its token before it is forgotten", async () => {
  freshLinks();
  ml.setWorkspace("A", { path: api, prefixes: ["DEMO"], providers: ["claude"], francois: false });
  enableA();
  const h = harness();
  await h.pub.tick();
  logout("A");
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(h.sent.at(-1), { url: "https://team.example/v1/capabilities", auth: "Bearer hmu_token_A", body: '{"v":1,"workspaces":[]}' });
  assert.equal(readLinks().some((l) => l.id === "A"), false);
});

test("sent again every 6 hours while on, and when it changes", async () => {
  freshLinks();
  ml.setWorkspace("A", { path: api, prefixes: ["DEMO"], providers: ["claude"], francois: false });
  enableA();
  const h = harness();
  await h.pub.tick();
  h.advance(3600_000);
  await h.pub.tick();
  assert.equal(h.sent.length, 1);
  ml.setWorkspace("A", { workspace: ml.workspaceId("secret-A", api), prefixes: ["DEMO", "OPS"], providers: ["claude"], francois: false });
  await h.pub.tick();
  assert.equal(h.sent.length, 2);
  h.advance(6 * 3600_000 + 1);
  await h.pub.tick();
  assert.equal(h.sent.length, 3);
});

test("never to a server that doesn't serve missions, nor over http://, even with settings forced on disk", async () => {
  freshLinks();
  ml.setWorkspace("A", { path: api, prefixes: ["DEMO"], providers: ["claude"], francois: false });
  enableA();
  const h = harness({ me: { A: { missions: false, owner: OWNER } } });
  const raw = JSON.parse(fs.readFileSync(process.env.HAMEAU_CLOUD_FILE!, "utf8"));
  raw.links[0].missions.announced = false;
  raw.links[1] = { ...raw.links[0], id: "B", url: "http://127.0.0.1:8787", missions: { ...raw.links[0].missions, announced: true } };
  fs.writeFileSync(process.env.HAMEAU_CLOUD_FILE!, JSON.stringify(raw));
  h.me.B = { missions: true, owner: OWNER };
  await h.pub.tick();
  assert.equal(h.sent.length, 0);
});

test("/v1/me: missions and owner are read strictly", () => {
  const p = (x: unknown) => account.parse(x, "https://team.example", 0)!;
  assert.deepEqual([p({ missions: 1, owner: OWNER }).missions, p({ missions: 1, owner: OWNER }).owner], [true, OWNER]);
  assert.equal(p({ missions: 2 }).missions, false);
  assert.equal(p({ missions: "1" }).missions, false);
  assert.equal(p({ owner: "ana@example.com" }).owner, null);
  assert.equal(p({ owner: "short" }).owner, null);
  assert.equal(p({}).missions, false);
});

test("turning on pins only a fresh /v1/me: an answer from before, or none (offline), is not one", async () => {
  freshLinks();
  const real = globalThis.fetch;
  let online = true;
  globalThis.fetch = (async () => {
    if (!online) throw new Error("offline");
    return new Response(JSON.stringify({ missions: 1, owner: OWNER, validUntil: Date.now() + 3600_000 }), { status: 200 });
  }) as typeof fetch;
  try {
    await account.refreshAccount();
    assert.deepEqual(account.missionsMeFor("A"), { missions: true, owner: OWNER });
    await new Promise((r) => setTimeout(r, 5));
    const since = Date.now();
    online = false;
    await account.refreshAccount(); // fails: the cached answer stays, but it is older than `since`
    assert.deepEqual(account.missionsMeFor("A"), { missions: true, owner: OWNER }, "still good for showing");
    assert.equal(account.missionsMeFor("A", Date.now(), since), null, "not for pinning");
    online = true;
    await account.refreshAccount();
    assert.deepEqual(account.missionsMeFor("A", Date.now(), since), { missions: true, owner: OWNER });
  } finally {
    globalThis.fetch = real;
  }
});
