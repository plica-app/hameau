// From a request on the server to a card (docs/spec/missions.md, "Validation", "Statuses", "Local caps
// and lockout", "Redelivery and replay"). A fake server behind an injected fetch, a fake clock, a fake
// Francois: nothing leaves the process, nothing is launched.

import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MISSIONS_CONSENT_VERSION } from "../shared/missions-consent.ts";
import type { MissionCardPlan, MissionStatusBody } from "../shared/protocol.ts";
import { MissionInbox, RECHECK_MS, INVALID_LOCKOUT, MAX_VIEWS, START_DELAY_MS, type InboxDeps } from "./mission-inbox.ts";
import { MissionJournal } from "./mission-journal.ts";
import type { LinkMissions } from "./mission-links.ts";
import type { FrancoisProbe, FrancoisRoute, MissionLauncher, PreparedPlan, OfferAnswer } from "./mission-route.ts";
import { SeenStore } from "./mission-seen.ts";
import type { CloudLink } from "./publish.ts";

/** What a launcher's `prepare` gives the card (MI-7), with a fingerprint of the test's choosing. */
function cardPlan(fingerprint = "f".repeat(64)): MissionCardPlan {
  return { fingerprint, commit: { hash: "a".repeat(40), author: "x", date: "2026-12-17T00:00:00Z", subject: "s" }, branch: "mission/DEMO-137", worktree: "~/wt", tool: "~/claude.exe", account: "~/.claude", mode: "plan", argv: ["~/claude.exe"], brief: "Ticket DEMO-137.", userAllowRules: 0, networkOpen: false };
}

const OWNER = "u_8Hq2Lm4Np6Rt0000";
const WS = "k3Jx9QwErTyUiOpAsDfGhJ";
const T0 = 1_767_225_600_000;
/** A view of the Bureau (the id it draws for a card it shows). */
const V = "view0000A";
const tools = { claude: { installed: true, version: "1" }, codex: { installed: true, version: "1" }, grok: { installed: true, version: "1" }, francois: { installed: true, version: "1" } };
const machine = () => ({ halted: false, limits: { sessions: 1, cardsPerHour: 6, refusals: 3 } });

let n = 0;
const mid = () => `mission${String(++n).padStart(12, "0")}`;
const req = (o: Record<string, unknown> = {}) => ({ id: mid(), workspace: WS, ticket: "DEMO-137", provider: "claude", francois: false, createdAt: T0, requester: OWNER, ...o });

interface Posted {
  url: string;
  body: MissionStatusBody;
}

function setup(o: { platform?: NodeJS.Platform; francois?: Partial<FrancoisRoute> & { probeAs?: FrancoisProbe }; launcher?: MissionLauncher; dir?: string; statusAnswer?: () => number } = {}) {
  const dir = o.dir ?? fs.mkdtempSync(path.join(os.tmpdir(), "hameau-inbox-"));
  const folder = path.join(dir, "repo");
  fs.mkdirSync(folder, { recursive: true });
  const clock = { now: T0 };
  const missions: LinkMissions = { on: true, consent: MISSIONS_CONSENT_VERSION, owner: OWNER, alert: null, announced: true, workspaces: [{ id: WS, path: folder, label: "API", prefixes: ["DEMO"], providers: ["claude", "codex", "grok"], francois: true }] };
  const link: CloudLink = { id: "L1", url: "https://srv.test", token: "hmu_x", name: "Atelier", secret: "s", scope: { include: [dir], exclude: [] }, missions };
  const links = [link];
  const posted: Posted[] = [];
  const inits: RequestInit[] = [];
  let listing: string | (() => Response) = JSON.stringify({ v: 1, missions: [] });
  const fetchFake = (async (url: URL, init: RequestInit) => {
    inits.push(init);
    if (init.method === "GET") return typeof listing === "function" ? listing() : new Response(listing, { status: 200 });
    posted.push({ url: String(url), body: JSON.parse(String(init.body)) });
    return new Response(null, { status: o.statusAnswer?.() ?? 204 });
  }) as unknown as typeof fetch;
  const offers: unknown[] = [];
  const cancels: string[] = [];
  const francois: FrancoisRoute = {
    probe: async () => o.francois?.probeAs ?? "ok",
    offer: o.francois?.offer ?? (async (p) => (offers.push(p), { ok: true, state: "awaitingApproval" })),
    wait: o.francois?.wait ?? (() => new Promise<OfferAnswer>(() => {})),
    cancel: async (id) => (cancels.push(id), { ok: true, state: "cancelled" }),
  };
  const changes = { n: 0, caps: 0 };
  const store = new SeenStore(path.join(dir, "missions-seen.json"), () => clock.now);
  const journal = new MissionJournal(path.join(dir, "missions.log"), () => clock.now);
  const deps: InboxDeps = {
    store,
    journal,
    links: () => links,
    tools: () => tools,
    machine,
    fetch: fetchFake,
    now: () => clock.now,
    home: dir,
    platform: o.platform ?? "win32",
    francois,
    launcher: o.launcher,
    capabilitiesTick: () => changes.caps++,
    changed: () => changes.n++,
    lock: (id) => {
      const l = links.find((x) => x.id === id)!;
      (l.missions as LinkMissions).on = false;
      (l.missions as LinkMissions).alert = "locked";
    },
  };
  const inbox = new MissionInbox(deps);
  const list = async (...items: unknown[]) => {
    listing = JSON.stringify({ v: 1, missions: items });
    await inbox.poll(link);
    await inbox.flush();
  };
  const raw = async (body: string | (() => Response)) => {
    listing = body;
    await inbox.poll(link);
    await inbox.flush();
  };
  const statusOf = (id: string) => posted.filter((p) => p.url.endsWith(`/v1/missions/${id}/status`)).map((p) => (p.body.status === "refused" || p.body.status === "failed" ? `${p.body.status}:${p.body.code}` : p.body.status));
  return { dir, folder, clock, link, links, posted, inits, offers, cancels, inbox, deps, store, journal, list, raw, statusOf, changes };
}

test("a valid request: stored, a card in the Bureau, `pending` sent; no launch without MI-7", async () => {
  const t = setup();
  const r = req();
  await t.list(r);
  const card = t.inbox.state().card;
  assert.ok(card);
  assert.deepEqual(
    { ticket: card.ticket, provider: card.provider, francois: card.francois, startable: card.startable, label: card.workspace.label, link: card.link, expiresAt: card.expiresAt - card.receivedAt },
    { ticket: "DEMO-137", provider: "claude", francois: false, startable: false, label: "API", link: { id: "L1", url: "https://srv.test", name: "Atelier" }, expiresAt: 600_000 },
  );
  assert.notEqual(card.id, r.id, "the card's id is local, never the server's");
  assert.deepEqual(t.statusOf(r.id), ["received", "pending"]);
  assert.equal(t.store.get("L1", r.id)?.status, "pending");
  assert.equal(t.inbox.confirm(card.id, "f".repeat(64), V), false, "no launcher: Start does nothing");
});

test("GET over https only, no redirect followed, the token as Bearer; statuses too", async () => {
  const t = setup();
  await t.list(req());
  assert.ok(t.inits.length >= 2);
  for (const i of t.inits) {
    assert.equal(i.redirect, "error");
    assert.equal((i.headers as Record<string, string>).authorization, "Bearer hmu_x");
  }
  t.link.url = "http://127.0.0.1:1";
  const before = t.inits.length;
  await t.inbox.poll(t.link);
  assert.equal(t.inits.length, before, "http://, loopback included: never asked");
});

test("corpus: every hostile or wrong request is refused with a code, never a card", async () => {
  const cases: [string, () => Record<string, unknown> | unknown, string | null, Parameters<typeof setup>[0]?][] = [
    ["unknown field", () => req({ expiresAt: T0 + 1 }), "refused:invalid"],
    ["prompt", () => req({ prompt: "rm -rf ~" }), "refused:invalid"],
    ["path", () => req({ cwd: "C:\\Windows" }), "refused:invalid"],
    ["mode", () => req({ mode: "bypassPermissions" }), "refused:invalid"],
    ["type", () => req({ francois: "false" }), "refused:invalid"],
    ["ticket with a newline", () => req({ ticket: "DEMO-1\nrm" }), "refused:invalid"],
    ["ticket with markup", () => req({ ticket: "<img src=x>" }), "refused:invalid"],
    ["tool outside the list", () => req({ provider: "bash" }), "refused:invalid"],
    ["createdAt float", () => req({ createdAt: 1.5 }), "refused:invalid"],
    ["missing requester", () => ({ ...req(), requester: undefined }), "refused:invalid"],
    ["another requester", () => req({ requester: "u_someoneElse00000" }), "refused:requester"],
    ["clock: 3 minutes ahead", () => req({ createdAt: T0 + 180_000 }), "refused:clock"],
    ["clock: 3 minutes late", () => req({ createdAt: T0 - 180_000 }), "refused:clock"],
    ["unknown workspace", () => req({ workspace: "AAAAAAAAAAAAAAAAAAAAAA" }), "refused:workspace"],
    ["prefix not accepted", () => req({ ticket: "OPS-1" }), "refused:prefix"],
    ["grok under Windows", () => req({ provider: "grok" }), "received,refused:unsupported"],
    ["Linux without Francois", () => req(), "received,refused:unsupported", { platform: "linux" }],
    ["macOS without Francois", () => req(), "received,refused:unsupported", { platform: "darwin" }],
    ["Francois absent", () => req({ francois: true }), "received,refused:francois_unavailable", { francois: { probeAs: "unavailable" } }],
    ["Francois's pipe served by someone else", () => req({ francois: true }), "received,refused:francois_untrusted", { francois: { probeAs: "untrusted" } }],
    ["Francois refuses the folder", () => req({ francois: true }), "received,refused:folder", { francois: { offer: async () => ({ ok: false, error: "MISSION_UNKNOWN_PROJECT" }) } }],
    ["Francois off", () => req({ francois: true }), "received,refused:francois_unavailable", { francois: { offer: async () => ({ ok: false, error: "MISSION_DISABLED" }) } }],
  ];
  for (const [name, make, expected, opts] of cases) {
    const t = setup(opts);
    const item = make() as Record<string, unknown>;
    await t.list(JSON.parse(JSON.stringify(item)));
    assert.equal(t.inbox.state().card, null, name);
    assert.deepEqual(t.statusOf(item.id as string), expected ? expected.split(",") : [], name);
    for (const p of t.posted) assert.deepEqual(Object.keys(p.body).sort(), p.body.status === "refused" || p.body.status === "failed" ? ["code", "status", "v"] : ["status", "v"], name);
    if (name.includes("someone else")) assert.equal(t.inbox.state().francoisUntrusted, true);
  }
});

test("corpus: an id that isn't one, and responses ignored whole, send nothing at all", async () => {
  const t = setup();
  await t.list(req({ id: "../../v1/admin" }), req({ id: "short" }), { ...req(), id: 12 });
  assert.equal(t.posted.length, 0);
  assert.equal(t.inbox.state().card, null);
  const r = req();
  for (const body of [
    JSON.stringify({ v: 1, missions: [r, r, r, r, r] }),
    JSON.stringify({ v: 2, missions: [r] }),
    JSON.stringify({ v: 1, missions: [r], next: "x" }),
    JSON.stringify({ v: 1, missions: [r, "x"] }),
    `{"v":1,"missions":[${JSON.stringify(r).replace('"ticket"', '"ticket":"OPS-1","ticket"')}]}`,
    `{"v":1,"v":1,"missions":[${JSON.stringify(r)}]}`,
    JSON.stringify({ v: 1, missions: [r] }) + " ".repeat(5000),
    "<html>",
  ]) {
    await t.raw(body);
    assert.equal(t.posted.length, 0, body.slice(0, 60));
    assert.equal(t.inbox.state().card, null);
  }
  assert.ok(t.journal.read().some((e) => e.outcome === "response"));
  // __proto__ is an own key, refused as an unknown field, and pollutes nothing.
  const p = req();
  await t.raw(`{"v":1,"missions":[${JSON.stringify(p).slice(0, -1)},"__proto__":{"francois":true}}]}`);
  assert.deepEqual(t.statusOf(p.id), ["refused:invalid"]);
  assert.equal(({} as Record<string, unknown>).francois, undefined);
});

test("expiry counts from the local receipt, whatever createdAt says; Start after it is refused", async () => {
  const launched: string[] = [];
  const launcher: MissionLauncher = { prepare: async () => ({ ok: true, card: cardPlan() }), start: async (h) => void launched.push(h.mission) };
  const t = setup({ launcher });
  const r = req({ createdAt: T0 + 110_000 }); // within the skew, "younger" than the local clock
  await t.list(r);
  const card = t.inbox.state().card!;
  assert.equal(card.startable, true);
  assert.equal(card.expiresAt, T0 + 600_000);
  t.clock.now = T0 + 600_000;
  assert.equal(t.inbox.confirm(card.id, card.plan!.fingerprint, V), false);
  await t.inbox.flush();
  assert.deepEqual(launched, []);
  assert.equal(t.inbox.state().card, null);
  assert.deepEqual(t.statusOf(r.id), ["received", "pending", "refused:expired"]);
});

test("Refuse: `refused declined`; K refusals in a row lock the link out, with the Bureau told", async () => {
  const t = setup();
  for (let i = 0; i < 3; i++) {
    const r = req();
    await t.list(r);
    assert.ok(t.inbox.refuse(t.inbox.state().card!.id));
    await t.inbox.flush();
    assert.deepEqual(t.statusOf(r.id), ["received", "pending", "refused:declined"]);
  }
  const m = t.link.missions as LinkMissions;
  assert.equal(m.on, false);
  assert.equal(m.alert, "locked");
  assert.ok(t.journal.read().some((e) => e.outcome === "lockout"));
  assert.ok(t.changes.caps > 0, "capabilities withdrawn");
});

test("one card at a time (busy), N per hour (rate); busy and rate don't count toward lockout", async () => {
  const t = setup();
  const a = req();
  const b = req();
  await t.list(a, b);
  assert.deepEqual(t.statusOf(b.id).at(-1), "refused:busy");
  t.inbox.refuse(t.inbox.state().card!.id);
  t.store.setRefusals("L1", 0);
  for (let i = 0; i < 5; i++) {
    await t.list(req());
    t.inbox.refuse(t.inbox.state().card!.id);
    t.store.setRefusals("L1", 0);
  }
  const c = req();
  await t.list(c);
  assert.deepEqual(t.statusOf(c.id), ["received", "refused:rate"]);
  assert.equal((t.link.missions as LinkMissions).on, true);
  t.clock.now += 3600_000;
  const d = req({ createdAt: t.clock.now });
  await t.list(d);
  assert.deepEqual(t.statusOf(d.id), ["received", "pending"]);
});

test("3 invalid requests in 24 hours lock the link out; clock, workspace, prefix, provider don't", async () => {
  const t = setup();
  await t.list(req({ createdAt: 1 }), req({ workspace: "AAAAAAAAAAAAAAAAAAAAAA" }), req({ ticket: "OPS-1" }));
  assert.equal((t.link.missions as LinkMissions).on, true);
  assert.ok(t.changes.caps >= 2, "capabilities sent again after workspace and prefix refusals");
  for (let i = 0; i < INVALID_LOCKOUT - 1; i++) await t.list(req({ junk: 1 }));
  assert.equal((t.link.missions as LinkMissions).on, true);
  await t.list(req({ requester: "u_someoneElse00000" }));
  assert.equal((t.link.missions as LinkMissions).alert, "locked");
});

test("after a restart, a request already seen is refused: no new card, no new check", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-inbox-restart-"));
  const a = setup({ dir });
  const r = req();
  await a.list(r);
  a.inbox.refuse(a.inbox.state().card!.id);
  await a.inbox.flush();
  assert.deepEqual(a.statusOf(r.id), ["received", "pending", "refused:declined"]);
  a.inbox.stop();

  // A new daemon on the same disk; the server lists it again (as a hostile one would).
  const b = setup({ dir });
  b.clock.now = T0 + 60_000;
  await b.list(r);
  assert.equal(b.inbox.state().card, null);
  assert.deepEqual(b.statusOf(r.id), [], "acknowledged already: nothing posted (it would go backward)");
  assert.ok(b.journal.read().some((e) => e.outcome === "replay" && e.mission === r.id));
});

test("redelivery: a status not acknowledged is posted again, nothing else; 409 ends it", async () => {
  let answer = 500;
  const t = setup({ statusAnswer: () => answer });
  const r = req();
  await t.list(r);
  const card = t.inbox.state().card!;
  assert.deepEqual(t.statusOf(r.id), ["received", "pending"]);
  // Listed again (the server never got the status): the latest status again, the same card.
  await t.list(r);
  assert.deepEqual(t.statusOf(r.id), ["received", "pending", "pending"]);
  assert.equal(t.inbox.state().card!.id, card.id);
  // Retries with backoff (20 s, 1 min, 5 min; the repost above was one of them).
  t.clock.now += 59_000;
  await t.inbox.flush();
  assert.equal(t.statusOf(r.id).length, 3);
  t.clock.now += 1_000;
  await t.inbox.flush();
  assert.equal(t.statusOf(r.id).length, 4);
  answer = 409;
  t.clock.now += 300_000;
  await t.inbox.flush();
  assert.equal(t.store.get("L1", r.id)?.acked, true);
  t.clock.now += 300_000;
  await t.inbox.flush();
  assert.equal(t.statusOf(r.id).length, 5, "never retried after 409");
});

test("statuses only move forward", async () => {
  const t = setup();
  const r = req();
  await t.list(r);
  t.inbox.refuse(t.inbox.state().card!.id);
  assert.equal(t.inbox.advance("L1", r.id, "pending"), false);
  assert.equal(t.inbox.advance("L1", r.id, "started"), false);
  assert.equal(t.inbox.advance("L1", r.id, "refused", "expired"), false);
  await t.inbox.flush();
  assert.deepEqual(t.statusOf(r.id), ["received", "pending", "refused:declined"]);
});

test("missions turned off, workspace removed: the card closes, `refused revoked`; a 401: closes, nothing sent", async () => {
  const t = setup();
  const r = req();
  await t.list(r);
  (t.link.missions as LinkMissions).on = false;
  t.inbox.sync();
  await t.inbox.flush();
  assert.equal(t.inbox.state().card, null);
  assert.deepEqual(t.statusOf(r.id), ["received", "pending", "refused:revoked"]);

  const u = setup();
  const s = req();
  await u.list(s);
  await u.raw(() => new Response(null, { status: 401 }));
  assert.equal(u.inbox.state().card, null);
  assert.deepEqual(u.statusOf(s.id), ["received", "pending"]);
});

test("with Francois: one offer (its own id, the local folder, the time left), a line, no card button", async () => {
  const t = setup();
  const r = req({ francois: true });
  await t.list(r);
  const card = t.inbox.state().card!;
  assert.equal(card.francois, true);
  assert.equal(card.startable, false);
  assert.equal(t.offers.length, 1);
  const o = t.offers[0] as Record<string, unknown>;
  assert.deepEqual(Object.keys(o).sort(), ["cwd", "offerId", "provider", "ticket", "ttlMs"]);
  assert.notEqual(o.offerId, r.id, "Francois never learns the server's id");
  assert.equal(o.cwd, t.folder);
  assert.equal(o.ttlMs, 600_000);
  assert.equal(t.inbox.refuse(card.id), false, "the answer is given in Francois");
  assert.deepEqual(t.statusOf(r.id), ["received", "pending"]);
});

test("with Francois: its answers move the mission forward, refusals count", async () => {
  const states: OfferAnswer[] = [
    { ok: true, state: "accepted" },
    { ok: true, state: "started" },
    { ok: true, state: "finished" },
  ];
  const t = setup({ francois: { wait: async () => states.shift() ?? new Promise(() => {}) } });
  const r = req({ francois: true });
  await t.list(r);
  await new Promise((res) => setTimeout(res, 20));
  await t.inbox.flush();
  assert.equal(t.inbox.state().card, null);
  assert.equal(t.store.get("L1", r.id)?.status, "finished");
});

test("ids are per link: another link's workspace id is unknown here", async () => {
  const t = setup();
  const other = crypto.createHmac("sha256", "other").update("x").digest("base64url").slice(0, 22);
  const r = req({ workspace: other });
  await t.list(r);
  assert.deepEqual(t.statusOf(r.id), ["refused:workspace"]);
});

test("the store can't be written: refused `store`, never a card", async () => {
  const t = setup();
  fs.writeFileSync(path.join(t.dir, "missions-seen.json"), "{damaged");
  t.store.load();
  const r = req();
  await t.list(r);
  assert.equal(t.inbox.state().card, null);
  assert.deepEqual(t.statusOf(r.id), ["refused:store"]);
});

test("a status decided long after receipt (finished) is still posted once, not retried past 15 minutes", async () => {
  let answer = 204;
  const reports: ((s: "accepted" | "started" | "finished" | { failed: "launch" }) => void)[] = [];
  const launcher: MissionLauncher = { prepare: async () => ({ ok: true, card: cardPlan() }), start: async (_h, _fp, report) => void reports.push(report) };
  const t = setup({ launcher, statusAnswer: () => answer });
  const r = req();
  await t.list(r);
  t.inbox.seen(t.inbox.state().card!.id, V, true);
  t.clock.now += 2_000;
  assert.ok(t.inbox.confirm(t.inbox.state().card!.id, "f".repeat(64), V));
  await new Promise((res) => setTimeout(res, 0));
  reports[0]!("accepted");
  reports[0]!("started");
  await t.inbox.flush();
  t.clock.now += 3600_000;
  answer = 500;
  reports[0]!("finished");
  await t.inbox.flush();
  assert.deepEqual(t.statusOf(r.id).slice(-1), ["finished"]);
  const n = t.statusOf(r.id).length;
  t.clock.now += 60_000;
  await t.inbox.flush();
  assert.equal(t.statusOf(r.id).length, n, "no retry past the window");
});

// --- MI-7: the card carries the launcher's plan, Start its fingerprint -------------------------------------

test("MI-7: the card shows the launcher's plan; Start needs that plan's fingerprint, and hands it to the launcher", async () => {
  const got: string[] = [];
  const launcher: MissionLauncher = { prepare: async () => ({ ok: true, card: cardPlan("1".repeat(64)) }), start: async (_h, fp) => void got.push(fp) };
  const t = setup({ launcher });
  const r = req();
  await t.list(r);
  const card = t.inbox.state().card!;
  assert.equal(card.startable, true);
  assert.equal(card.plan?.fingerprint, "1".repeat(64));
  t.clock.now += 5_000;
  assert.equal(t.inbox.confirm(card.id, "1".repeat(64), V), false, "never said to be in view: refused, however long it has been up");
  assert.ok(t.inbox.seen(card.id, V, true));
  assert.equal(t.inbox.confirm(card.id, "1".repeat(64), V), false, "within 2 s of being in view: refused, whoever calls");
  t.clock.now += 1_500;
  assert.ok(t.inbox.seen(card.id, V, false), "out of view (another tab, the window hidden)");
  assert.ok(t.inbox.seen(card.id, V, true));
  t.clock.now += 1_999;
  assert.equal(t.inbox.confirm(card.id, "1".repeat(64), V), false, "the wait started over when it came back in view");
  assert.equal(t.inbox.seen("another-card", V, true), false);
  t.clock.now += 1;
  assert.equal(t.inbox.confirm(card.id, "2".repeat(64), V), false, "another fingerprint: refused, the card stays");
  assert.ok(t.inbox.state().card);
  assert.ok(t.inbox.confirm(card.id, "1".repeat(64), V));
  assert.deepEqual(got, ["1".repeat(64)]);
  assert.equal(t.inbox.state().card, null);
});

test("MI-7: a plan refused before the card (branch_exists, busy, unsupported) is the refusal sent, no card", async () => {
  for (const code of ["branch_exists", "busy", "unsupported", "head", "folder"] as const) {
    const t = setup({ launcher: { prepare: async () => ({ ok: false, code }), start: async () => {} } });
    const r = req();
    await t.list(r);
    assert.equal(t.inbox.state().card, null);
    assert.deepEqual(t.statusOf(r.id), ["received", `refused:${code}`]);
  }
});

test("a plan the person can unblock: the card says why and can't start, shows the plan once it resolves, and Start's wait begins then", async () => {
  let answer: PreparedPlan = { ok: false, code: "unsupported", blocked: "trust" };
  let prepared = 0;
  const started: string[] = [];
  const t = setup({ launcher: { prepare: async () => (prepared++, answer), start: async (_h, fp) => void started.push(fp) } });
  const r = req();
  await t.list(r);
  const card = t.inbox.state().card!;
  assert.equal(card.blocked, "trust");
  assert.equal(card.startable, false);
  assert.equal(card.plan, undefined);
  assert.deepEqual(t.statusOf(r.id), ["received", "pending"], "nothing of the reason is sent");
  t.inbox.seen(card.id, V, true);
  t.clock.now += 2_000;
  assert.equal(t.inbox.confirm(card.id, "f".repeat(64), V), false, "no plan: nothing starts");
  const before = prepared;
  await t.inbox.tick();
  assert.equal(prepared, before, "not at every tick");
  t.clock.now += RECHECK_MS;
  answer = { ok: false, code: "unsupported", blocked: "version" };
  await t.inbox.tick();
  assert.equal(t.inbox.state().card!.blocked, "version");
  t.clock.now += RECHECK_MS;
  answer = { ok: true, card: cardPlan() };
  await t.inbox.tick();
  const open = t.inbox.state().card!;
  assert.equal(open.id, card.id);
  assert.equal(open.blocked, undefined);
  assert.ok(open.startable && open.plan);
  assert.equal(t.inbox.confirm(card.id, "f".repeat(64), V), false, "seen before the plan was shown: doesn't count");
  t.inbox.seen(card.id, V, true);
  t.clock.now += 2_000;
  assert.ok(t.inbox.confirm(card.id, "f".repeat(64), V));
  assert.deepEqual(started, ["f".repeat(64)]);
});

test("a blocked card whose plan is then refused for another reason closes with that code", async () => {
  let answer: PreparedPlan = { ok: false, code: "unsupported", blocked: "trust" };
  const t = setup({ launcher: { prepare: async () => answer, start: async () => {} } });
  const r = req();
  await t.list(r);
  answer = { ok: false, code: "branch_exists" };
  t.clock.now += RECHECK_MS;
  await t.inbox.tick();
  await t.inbox.flush();
  assert.equal(t.inbox.state().card, null);
  assert.deepEqual(t.statusOf(r.id), ["received", "pending", "refused:branch_exists"]);
});

test("MI-7: a launcher whose prepare throws refuses `unsupported`, never shows a card", async () => {
  const t = setup({ launcher: { prepare: async () => { throw new Error("boom"); }, start: async () => {} } });
  const r = req();
  await t.list(r);
  assert.equal(t.inbox.state().card, null);
  assert.deepEqual(t.statusOf(r.id), ["received", "refused:unsupported"]);
});

test("MI-7: after a restart, a session started here still running sends nothing; once its process ends, `finished`", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-inbox-started-"));
  let alive = true;
  const launcher: MissionLauncher = {
    prepare: async () => ({ ok: true, card: cardPlan() }),
    start: async (_h, _fp, report) => {
      report("accepted");
      report("started");
    },
    running: () => alive,
  };
  const a = setup({ dir, launcher });
  const r = req();
  await a.list(r);
  a.inbox.seen(a.inbox.state().card!.id, V, true);
  a.clock.now += 2_000;
  assert.ok(a.inbox.confirm(a.inbox.state().card!.id, "f".repeat(64), V));
  await new Promise((res) => setTimeout(res, 0));
  await a.inbox.flush();
  assert.deepEqual(a.statusOf(r.id), ["received", "pending", "accepted", "started"]);
  a.inbox.stop();

  const b = setup({ dir, launcher });
  b.clock.now = a.clock.now + 60_000;
  b.inbox.run(0);
  await b.inbox.flush();
  assert.deepEqual(b.statusOf(r.id), [], "still running: nothing (never a status going backward)");
  alive = false;
  await b.inbox.tick();
  await b.inbox.flush();
  assert.deepEqual(b.statusOf(r.id), ["finished"]);
});

test("a card open when a setting changes is checked again: a prefix, a tool, the folder or Francois no longer accepted close it `revoked`", async () => {
  const changes: [string, (t: ReturnType<typeof setup>) => void][] = [
    ["prefix removed", (t) => ((t.link.missions as LinkMissions).workspaces[0]!.prefixes = ["OTHER"])],
    ["tool removed from the folder", (t) => ((t.link.missions as LinkMissions).workspaces[0]!.providers = ["codex"])],
    ["folder out of the link's folders", (t) => (t.link.scope = { include: [path.join(t.dir, "elsewhere")], exclude: [] })],
    ["folder moved", (t) => ((t.link.missions as LinkMissions).workspaces[0]!.path = path.join(t.dir, "moved"))],
    ["tool uninstalled", (t) => (t.deps.tools = () => ({ ...tools, claude: { installed: false, version: null } }) as never)],
  ];
  for (const [what, change] of changes) {
    const t = setup({ launcher: { prepare: async () => ({ ok: true, card: cardPlan() }), start: async () => {} } });
    const r = req();
    await t.list(r);
    assert.ok(t.inbox.state().card, what);
    t.inbox.sync();
    assert.ok(t.inbox.state().card, `${what}: nothing changed yet, the card stays`);
    change(t);
    t.inbox.sync();
    await t.inbox.flush();
    assert.equal(t.inbox.state().card, null, what);
    assert.deepEqual(t.statusOf(r.id).slice(-1), ["refused:revoked"], what);
  }
  // With Francois: the folder no longer allows it.
  const f = setup();
  await f.list(req({ francois: true }));
  assert.ok(f.inbox.state().card?.francois);
  (f.link.missions as LinkMissions).workspaces[0]!.francois = false;
  f.inbox.sync();
  assert.equal(f.inbox.state().card, null);
  assert.equal(f.cancels.length, 1, "the offer is cancelled in Francois");
});

test("requests are asked for only while the link's last /v1/me says it serves missions, for the pinned owner", async () => {
  let me: { missions: boolean; owner: string | null } | null = null;
  const t = setup();
  t.deps.me = () => me;
  const gets = () => t.inits.filter((i) => i.method === "GET").length;
  await t.inbox.tick();
  assert.equal(gets(), 0, "no answer from /v1/me (unknown, expired): nothing asked");
  me = { missions: false, owner: OWNER };
  await t.inbox.tick();
  assert.equal(gets(), 0, "the server no longer serves missions");
  me = { missions: true, owner: "u_someoneElse000000" };
  await t.inbox.tick();
  assert.equal(gets(), 0, "another owner than the one pinned");
  me = { missions: true, owner: OWNER };
  await t.inbox.tick();
  assert.equal(gets(), 1);
});

test("Start counts per view of the Bureau: a hidden view (another tab) doesn't reset one in view; Start from a view that never had it in view is refused", async () => {
  const got: string[] = [];
  const t = setup({ launcher: { prepare: async () => ({ ok: true, card: cardPlan("1".repeat(64)) }), start: async (_h, fp) => void got.push(fp) } });
  await t.list(req());
  const card = t.inbox.state().card!;
  assert.ok(t.inbox.seen(card.id, "viewShown", true));
  t.clock.now += 1_000;
  assert.ok(t.inbox.seen(card.id, "viewHidden", false), "another tab, hidden from the start");
  t.clock.now += 1_000;
  assert.equal(t.inbox.confirm(card.id, "1".repeat(64), "viewHidden"), false, "never in view in that view");
  assert.equal(t.inbox.confirm(card.id, "1".repeat(64), "viewOther"), false, "a view the daemon never heard of");
  assert.ok(t.inbox.confirm(card.id, "1".repeat(64), "viewShown"), "in view 2 s there, whatever the hidden tab said");
  assert.deepEqual(got, ["1".repeat(64)]);
});

test("views of the Bureau beyond the limit: the oldest is let go, the newest counts (a reloaded page can always Start)", async () => {
  const got: string[] = [];
  const t = setup({ launcher: { prepare: async () => ({ ok: true, card: cardPlan("1".repeat(64)) }), start: async (_h, fp) => void got.push(fp) } });
  await t.list(req());
  const card = t.inbox.state().card!;
  // Pages reloaded again and again, none of which said it went away.
  for (let i = 0; i < MAX_VIEWS; i++) assert.ok(t.inbox.seen(card.id, `old${i}`, true));
  t.clock.now += 1;
  assert.ok(t.inbox.seen(card.id, "fresh", true));
  t.clock.now += START_DELAY_MS;
  assert.equal(t.inbox.confirm(card.id, "1".repeat(64), "old0"), false, "the oldest view was let go");
  assert.ok(t.inbox.confirm(card.id, "1".repeat(64), "fresh"), "the newest view counts");
  assert.deepEqual(got, ["1".repeat(64)]);
});

test("the plan's fingerprint changes under an open card: every view's wait starts over", async () => {
  const got: string[] = [];
  const t = setup({ launcher: { prepare: async () => ({ ok: true, card: cardPlan("1".repeat(64)) }), start: async (_h, fp) => void got.push(fp) } });
  await t.list(req());
  const card = t.inbox.state().card!;
  assert.ok(t.inbox.seen(card.id, V, true));
  t.clock.now += START_DELAY_MS;
  // Today any change closes the card (sync); this holds should a plan ever be replaced in place.
  (t.inbox as unknown as { active: { card: { plan: unknown } } }).active.card.plan = cardPlan("3".repeat(64));
  assert.equal(t.inbox.confirm(card.id, "3".repeat(64), V), false, "seen for the old plan: not for this one");
  assert.ok(t.inbox.seen(card.id, V, true));
  t.clock.now += START_DELAY_MS - 1;
  assert.equal(t.inbox.confirm(card.id, "3".repeat(64), V), false);
  t.clock.now += 1;
  assert.ok(t.inbox.confirm(card.id, "3".repeat(64), V));
  assert.deepEqual(got, ["3".repeat(64)]);
});
