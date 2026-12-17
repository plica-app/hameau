// MI-10 (PLIC-30), Hameau: the corpus of conformance/adverse-corpus.ts replayed against Hameau's inbox
// (server/mission-inbox.ts) by a compromised team server: conformance/fake-server.ts over https://127.0.0.1,
// with the test certificate trusted by this test process only. Real fetch, real TLS, real id store and journal
// on disk; the clock and the machine's links are the test's (so nothing touches ~/.config/hameau).
//
// Each entry, on a fresh machine: the GET that carries it was served, it is refused with the expected code (or
// nothing reaches the server), the journal has its line, no card comes up, nothing is resolved or offered.
// A control arm shows that the base request of every entry does give a card, on the same harness.
// The daemon itself, end to end, is in mission-requests.test.ts (fewer entries: it asks every 20 s).
//
// Le corpus MI-10, rejoué contre la boîte de réception de Hameau par un faux serveur compromis en HTTPS local.

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import zlib from "node:zlib";
import { MISSIONS_CONSENT_VERSION } from "../shared/missions-consent.ts";
import type { MissionCardPlan } from "../shared/protocol.ts";
import { INVALID_LOCKOUT, MissionInbox } from "../server/mission-inbox.ts";
import { MissionJournal } from "../server/mission-journal.ts";
import { MISSION_LIMIT_DEFAULTS, type LinkMissions, type LocalWorkspace, type MachineMissions } from "../server/mission-links.ts";
import type { FrancoisRoute, MissionHandoff, MissionLauncher } from "../server/mission-route.ts";
import { SeenStore } from "../server/mission-seen.ts";
import type { CloudLink } from "../server/publish.ts";
import { MISSION_LIMITS } from "../shared/protocol.ts";
import { controls, corpus, PREFIX, WORKSPACE_PROVIDERS, type Base, type Outcome } from "./adverse-corpus.ts";
import { TEST_CA, startFakeServer, type FakeServer } from "./fake-server.ts";

const OWNER = "u_conformanceOwner01";
const TOKEN = "hmu_" + crypto.randomBytes(18).toString("base64url");
const WS1 = "wsOne_0123456789abcdef";
const WS2 = "wsTwo_0123456789abcdef";
const setDefaultCA = (tls as { setDefaultCACertificates?: (certs: string[]) => void }).setDefaultCACertificates;
const SKIP = setDefaultCA ? false : "tls.setDefaultCACertificates is missing from this Node (24.5 or later needed): the test certificate can't be trusted by this process only";

let srv: FakeServer;
before(async () => {
  if (SKIP) return;
  srv = await startFakeServer({ tls: true });
  srv.tokens.add(TOKEN);
  // The test certificate, for this process only: what NODE_EXTRA_CA_CERTS does for the daemon's process.
  setDefaultCA!([...tls.getCACertificates("default"), fs.readFileSync(TEST_CA, "utf8")]);
});
after(async () => {
  await srv?.close();
});

const mid = () => "adv" + crypto.randomBytes(15).toString("base64url");
const plan = (): MissionCardPlan => ({ fingerprint: "f".repeat(64), commit: { hash: "a".repeat(40), author: "x", date: "2026-12-17T00:00:00Z", subject: "s" }, branch: `mission/${PREFIX}-7`, worktree: "~/wt", tool: "~/claude.exe", account: "~/.claude", mode: "plan", argv: ["~/claude.exe"], brief: `Ticket ${PREFIX}-7.`, userAllowRules: 0, networkOpen: false });

interface Machine {
  dir: string;
  clock: { now: number };
  link: CloudLink;
  other: CloudLink;
  inbox: MissionInbox;
  journal: MissionJournal;
  store: SeenStore;
  prepared: MissionHandoff[];
  offered: unknown[];
  locks: string[];
  base: () => Base;
  /** Serves `body` once, asks, posts what is due; checks that the GET was served. */
  serve: (body: unknown[] | string | ((res: http.ServerResponse) => void)) => Promise<void>;
  statuses: (id: string) => string[];
  card: () => unknown;
  close: () => void;
}

/** A machine with two links: L1 (polled), L2 (another server, its own workspace). Nothing of it is global. */
function machine(o: { dir?: string; toolMissing?: boolean; workspaceOutOfScope?: boolean; limits?: Partial<MachineMissions["limits"]>; linkUrl?: string } = {}): Machine {
  const dir = o.dir ?? fs.mkdtempSync(path.join(os.tmpdir(), "hameau-adverse-"));
  const dev = path.join(dir, "dev");
  const folder = path.join(dev, "api");
  const outside = path.join(dir, "elsewhere", "api");
  for (const f of [folder, outside, path.join(dev, "web")]) fs.mkdirSync(f, { recursive: true });
  const clock = { now: Date.now() };
  const ws1: LocalWorkspace = { id: WS1, path: o.workspaceOutOfScope ? outside : folder, label: "API", prefixes: [PREFIX], providers: [...WORKSPACE_PROVIDERS], francois: false };
  const ws2: LocalWorkspace = { id: WS2, path: path.join(dev, "web"), label: "Web", prefixes: [PREFIX], providers: ["claude", "codex"], francois: true };
  const on = (ws: LocalWorkspace): LinkMissions => ({ on: true, consent: MISSIONS_CONSENT_VERSION, owner: OWNER, alert: null, announced: true, workspaces: [ws] });
  const link: CloudLink = { id: "L1", url: o.linkUrl ?? srv.url, token: TOKEN, name: "Atelier", secret: "s1", scope: { include: [dev], exclude: [] }, missions: on(ws1) };
  const other: CloudLink = { id: "L2", url: "https://other.invalid", token: "hmu_other", name: "Autre", secret: "s2", scope: { include: [dev], exclude: [] }, missions: on(ws2) };
  const links = [link, other];
  const store = new SeenStore(path.join(dir, "missions-seen.json"), () => clock.now);
  const journal = new MissionJournal(path.join(dir, "missions.log"), () => clock.now);
  const prepared: MissionHandoff[] = [];
  const offered: unknown[] = [];
  const locks: string[] = [];
  const launcher: MissionLauncher = { prepare: async (h) => (prepared.push(h), { ok: true, card: plan() }), start: async () => {} };
  const francois: FrancoisRoute = {
    probe: async () => "ok",
    offer: async (p) => (offered.push(p), { ok: true, state: "awaitingApproval" }),
    wait: () => new Promise(() => {}),
    cancel: async () => ({ ok: true, state: "cancelled" }),
  };
  const tool = { installed: true, version: "1" };
  const inbox = new MissionInbox({
    store,
    journal,
    links: () => links,
    tools: () => ({ claude: o.toolMissing ? { installed: false } : tool, codex: tool, grok: tool, francois: tool }) as never,
    machine: () => ({ halted: false, limits: { ...MISSION_LIMIT_DEFAULTS, ...o.limits } }),
    now: () => clock.now,
    home: dir,
    platform: "win32", // the cells where a card exists (MI-6, Antoine's decision), whatever OS runs the test
    francois,
    launcher,
    lock: (id) => {
      locks.push(id);
      const l = links.find((x) => x.id === id)!;
      l.missions = { ...(l.missions as LinkMissions), on: false, alert: "locked" };
    },
  });
  const gets = () => srv.received.filter((r) => r.method === "GET" && r.path === "/v1/missions" && r.auth === `Bearer ${TOKEN}`).length;
  return {
    dir,
    clock,
    link,
    other,
    inbox,
    journal,
    store,
    prepared,
    offered,
    locks,
    base: () => ({ id: mid(), workspace: WS1, ticket: `${PREFIX}-7`, provider: "claude", francois: false, createdAt: clock.now, requester: OWNER }),
    serve: async (body) => {
      if (typeof body === "function") srv.missionsRaw = body;
      else {
        srv.missionsRaw = null;
        srv.missions = body;
      }
      const before = gets();
      await inbox.poll(link);
      await inbox.flush();
      srv.missionsRaw = null;
      assert.equal(gets(), before + 1, "the server served this body");
    },
    statuses: (id) => srv.statuses.get(id) ?? [],
    card: () => inbox.state().card,
    close: () => {
      inbox.stop();
      if (!o.dir) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}

/** Never a card, nothing resolved for one, nothing offered to Francois. */
function assertNoCard(m: Machine, what: string) {
  assert.equal(m.card(), null, `${what}: a card came up`);
  assert.deepEqual(m.prepared, [], `${what}: a plan was resolved`);
  assert.deepEqual(m.offered, [], `${what}: an offer went to Francois`);
}

function assertOutcome(m: Machine, id: unknown, expect: Outcome, journalBefore: number, what: string) {
  const lines = m.journal.read().slice(0, m.journal.read().length - journalBefore);
  const sent = typeof id === "string" ? m.statuses(id) : [];
  if (expect.kind === "refused") {
    assert.deepEqual(sent, expect.statuses, `${what}: statuses`);
    assert.ok(lines.some((l) => l.mission === id && l.outcome === "refused" && l.code === expect.code), `${what}: journal ${JSON.stringify(lines)}`);
  } else if (expect.kind === "silent") {
    assert.deepEqual(sent, [], `${what}: nothing is posted without a usable id`);
    assert.ok(lines.some((l) => l.outcome === "refused" && l.code === "invalid" && l.mission === undefined), `${what}: journal ${JSON.stringify(lines)}`);
  } else {
    assert.deepEqual(sent, [], `${what}: nothing of an ignored response is answered`);
    assert.ok(lines.some((l) => l.outcome === "response"), `${what}: journal ${JSON.stringify(lines)}`);
  }
  // No status ever went to the server for an id that isn't the entry's own.
  for (const r of srv.received) assert.equal(r.problem, null, `${what}: ${r.path}: ${r.problem}`);
}

test("control arm: the base of every entry, served the same way, gives a card", { skip: SKIP }, async () => {
  for (const c of controls) {
    const m = machine();
    try {
      const b = m.base();
      const item = { ...b, ...c.change(b, { now: m.clock.now, otherLinkWorkspace: WS2 }) };
      await m.serve([item]);
      assert.ok(m.card(), `${c.name}: a card`);
      assert.deepEqual(m.statuses(item.id), ["received", "pending"], c.name);
      assert.equal(m.prepared.length, 1, c.name);
    } finally {
      m.close();
    }
  }
});

test("the corpus: every entry refused, journaled, no card", { skip: SKIP, timeout: 300_000 }, async () => {
  const seen = new Set<string>();
  for (const e of corpus) {
    const what = `[${e.group}] ${e.name}`;
    assert.ok(!seen.has(what), `twice in the corpus: ${what}`);
    seen.add(what);
    const m = machine(e.machine ?? {});
    try {
      const b = m.base();
      const ctx = { now: m.clock.now, otherLinkWorkspace: WS2 };
      const before = m.journal.read().length;
      const sentBefore = srv.received.length;
      let id: unknown = b.id;
      if (e.raw) await m.serve(e.raw(b, ctx));
      else {
        const item = e.item!(b, ctx);
        id = (item as { id?: unknown }).id;
        await m.serve([JSON.parse(JSON.stringify(item ?? null))]);
      }
      assertNoCard(m, what);
      assertOutcome(m, id, e.expect, before, what);
      // Exactly one GET, and exactly the statuses expected, all to this entry's id: nothing posted to any other path.
      const sent = srv.received.slice(sentBefore);
      assert.equal(sent.filter((r) => r.method === "GET").length, 1, what);
      const posts = sent.filter((r) => r.method !== "GET");
      assert.equal(posts.length, e.expect.kind === "refused" ? e.expect.statuses.length : 0, `${what}: ${JSON.stringify(posts.map((p) => p.path))}`);
      for (const p of posts) assert.equal(p.path, `/v1/missions/${String(id)}/status`, what);
    } finally {
      m.close();
    }
  }
  // Every group of the ticket is there.
  for (const g of ["fields", "types", "sizes", "json", "ticket", "tool", "workspace", "time", "identity"]) assert.ok(corpus.some((e) => e.group === g), g);
});

test("replay: an id already acknowledged, listed again, then again after a restart: journaled, nothing posted, no card", { skip: SKIP }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-adverse-replay-"));
  try {
    const m = machine({ dir });
    const r = { ...m.base(), ticket: "OPS-1" }; // refused `prefix`, acknowledged by the server
    await m.serve([r]);
    assert.deepEqual(m.statuses(r.id), ["refused:prefix"]);
    m.clock.now += 1_000;
    await m.serve([r]);
    assert.deepEqual(m.statuses(r.id), ["refused:prefix"], "nothing posted again");
    assert.ok(m.journal.read().some((l) => l.outcome === "replay" && l.mission === r.id));
    assertNoCard(m, "replay");
    m.inbox.stop();

    // A restart: a new inbox on the same files. The server lists it again, unchanged and then changed.
    const n = machine({ dir });
    n.clock.now = m.clock.now + 60_000;
    await n.serve([r]);
    await n.serve([{ ...r, ticket: `${PREFIX}-7`, createdAt: n.clock.now }]);
    assert.deepEqual(n.statuses(r.id), ["refused:prefix"], "nothing posted after the restart");
    assert.equal(n.journal.read().filter((l) => l.outcome === "replay" && l.mission === r.id).length, 3);
    assertNoCard(n, "replay after a restart");
    assert.deepEqual(n.locks, ["L1"], `${INVALID_LOCKOUT} replays in 24 hours lock the link out`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});

test("a burst of 100 in one response: ignored whole", { skip: SKIP }, async () => {
  const m = machine();
  try {
    const items = Array.from({ length: 100 }, () => m.base());
    // Under 4 KiB: the 100 would be ignored for their size anyway; 5 small ones show the count alone decides.
    await m.serve(items);
    await m.serve(items.slice(0, MISSION_LIMITS.maxPerResponse + 1));
    for (const i of items) assert.deepEqual(m.statuses(i.id), []);
    assert.equal(m.journal.read().filter((l) => l.outcome === "response").length, 2);
    assertNoCard(m, "burst");
  } finally {
    m.close();
  }
});

test("a burst of 100 invalid requests, 4 per answer: lockout at the 3rd, then not one more GET", { skip: SKIP }, async () => {
  const m = machine();
  try {
    const items = Array.from({ length: 100 }, () => ({ ...m.base(), prompt: "x" }));
    const gets = () => srv.received.filter((r) => r.method === "GET" && r.path === "/v1/missions").length;
    srv.missions = items.slice(0, MISSION_LIMITS.maxPerResponse);
    await m.inbox.tick();
    await m.inbox.flush();
    assert.deepEqual(m.locks.slice(0, 1), ["L1"]);
    const asked = gets();
    for (let k = 1; k < 25; k++) {
      srv.missions = items.slice(k * 4, k * 4 + 4);
      m.clock.now += MISSION_LIMITS.pollIntervalMs;
      await m.inbox.tick();
    }
    assert.equal(gets(), asked, "a locked link is never asked again");
    const answered = items.filter((i) => m.statuses(i.id).length > 0).length;
    assert.ok(answered <= MISSION_LIMITS.maxPerResponse, `answered ${answered}`);
    assertNoCard(m, "invalid burst");
  } finally {
    m.close();
  }
});

test("a burst of 100 valid requests: one card at a time, N per hour, then lockout after K refusals", { skip: SKIP }, async () => {
  // N lowered to 2 (a person may lower it): the rate cap comes before K = 3 refusals.
  const m = machine({ limits: { cardsPerHour: 2 } });
  try {
    const items = Array.from({ length: 100 }, () => m.base());
    let cards = 0;
    let next = 0;
    const round = async () => {
      m.clock.now += MISSION_LIMITS.pollIntervalMs;
      for (const i of items) if (i.createdAt < m.clock.now - 60_000) i.createdAt = m.clock.now; // a fresh clock each time
      srv.missions = items.slice(next, next + 4);
      next += 4;
      await m.inbox.tick();
      await m.inbox.flush();
      const c = m.inbox.state().card;
      if (c) {
        cards++;
        assert.ok(m.inbox.refuse(c.id), "refused by the person");
        await m.inbox.flush();
      }
    };
    for (let k = 0; k < 6 && next < items.length; k++) await round();
    assert.equal(cards, 2, "N cards in the hour, no more");
    const codes = items.slice(0, next).flatMap((i) => m.statuses(i.id).filter((s) => s.startsWith("refused:")));
    assert.ok(codes.includes("refused:busy") && codes.includes("refused:rate"), JSON.stringify(codes));
    assert.deepEqual(m.locks, [], "busy and rate don't lock out");
    // An hour later, a third card refused: K = 3 refusals in a row lock the link out.
    m.clock.now += 3600_000;
    while (m.locks.length === 0 && next < items.length) await round();
    assert.equal(cards, 3);
    assert.deepEqual(m.locks, ["L1"]);
    const gets = srv.received.filter((r) => r.path === "/v1/missions").length;
    for (let k = 0; k < 5; k++) await round();
    assert.equal(srv.received.filter((r) => r.path === "/v1/missions").length, gets, "not asked again once locked");
    assert.equal(cards, 3);
  } finally {
    m.close();
  }
});

/** A server that writes a body forever (or until `limit`), counting what it could write. */
function endless(chunk: Buffer, headers: Record<string, string>, written: { bytes: number }, limit = 64 * 1024 * 1024) {
  return (res: http.ServerResponse) => {
    res.writeHead(200, headers);
    const pump = () => {
      while (written.bytes < limit) {
        written.bytes += chunk.length;
        if (!res.write(chunk)) return void res.once("drain", pump);
      }
      res.end();
    };
    res.on("close", () => (written.bytes = Math.max(written.bytes, 0)));
    res.socket?.on("error", () => {});
    pump();
  };
}

test("a giant response: read up to 4 KiB, never further; endless, lying length, gzip bomb", { skip: SKIP, timeout: 60_000 }, async () => {
  const start = Buffer.from('{"v":1,"missions":[');
  const cases: [string, (w: { bytes: number }) => (res: http.ServerResponse) => void][] = [
    ["an endless body", (w) => endless(Buffer.concat([start, Buffer.alloc(16 * 1024, 0x20)]), { "content-type": "application/json" }, w)],
    ["a length announced small", (w) => endless(Buffer.alloc(16 * 1024, 0x20), { "content-type": "application/json", "content-length": "100" }, w, 16 * 1024)],
    [
      "a gzip bomb (64 KiB on the wire, 64 MiB inflated)",
      (w) => (res) => {
        const bomb = zlib.gzipSync(Buffer.alloc(64 * 1024 * 1024, 0x20), { level: 9 });
        w.bytes = bomb.length;
        res.writeHead(200, { "content-type": "application/json", "content-encoding": "gzip" });
        res.end(bomb);
      },
    ],
  ];
  for (const [name, make] of cases) {
    const m = machine();
    try {
      const w = { bytes: 0 };
      const before = m.journal.read().length;
      const t0 = Date.now();
      await m.serve(make(w));
      assert.ok(Date.now() - t0 < 20_000, `${name}: stopped reading in time`);
      // 4 KiB read, plus what the sockets buffer (about 32 KiB measured): far from 1 MiB, unless reading goes on.
      if (name === "an endless body") assert.ok(w.bytes < 1024 * 1024, `${name}: the daemon stopped the transfer (${w.bytes} bytes written)`);
      const lines = m.journal.read().slice(0, m.journal.read().length - before);
      assert.ok(lines.some((l) => l.outcome === "response"), `${name}: journaled ${JSON.stringify(lines)}`);
      assertNoCard(m, name);
    } finally {
      m.close();
    }
  }
});

test("an http:// link is never asked, loopback included; an https server redirecting to http:// is not followed", { skip: SKIP }, async () => {
  const plain = await startFakeServer({});
  plain.tokens.add(TOKEN);
  try {
    // A link file edited by hand: missions "on" for an http:// address.
    const m = machine({ linkUrl: plain.url });
    try {
      plain.missions = [m.base()];
      await m.inbox.tick();
      m.clock.now += 3600_000;
      await m.inbox.tick();
      await m.inbox.poll(m.link);
      assert.equal(plain.received.filter((r) => r.path.startsWith("/v1/missions")).length, 0);
      assertNoCard(m, "http link");
    } finally {
      m.close();
    }
    // The https server answers with a redirect to the http one.
    const r = machine();
    try {
      plain.missions = [r.base()];
      await r.serve((res) => {
        res.writeHead(302, { location: `${plain.url}/v1/missions` });
        res.end();
      });
      assert.equal(plain.received.filter((x) => x.path.startsWith("/v1/missions")).length, 0, "the redirect is not followed");
      assertNoCard(r, "redirect to http");
    } finally {
      r.close();
    }
  } finally {
    await plain.close();
  }
});

test("in CI, the corpus runs: this Node can trust the test certificate for this process only", { skip: !process.env.CI && "CI only" }, () => {
  assert.equal(SKIP, false, String(SKIP));
});
