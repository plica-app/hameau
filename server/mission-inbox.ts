// Missions, machine side: from a request on the server to a card, or to Francois (docs/spec/missions.md).
// MI-5 (PLIC-25). Nothing here launches anything, and nothing listens: the daemon asks.
//
// - Asks GET /v1/missions every 20 s, only on links where the person turned missions on (https://, no
//   redirect followed, 4 KiB read at most).
// - Each request is checked in the spec's order ("Validation"); the first failure decides, and a card is
//   never shown for a refused request. Its id is written to the store before any status is sent.
// - Statuses: codes only, forward only, posted again on failure (20 s, 1 min, 5 min) until 15 min after
//   the local receipt.
// - One card at a time on the machine, N per rolling hour; K human refusals in a row, or 3 invalid
//   requests in 24 hours, lock the link out (missions off, as if the person had done it).
// - Routes: without Francois, a card in the Bureau (MI-7's launcher starts it, if one is plugged in);
//   with Francois, an offer through its pipe, after checking who serves it (server/francois.ts).

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import {
  MISSION_FINAL_STATUSES,
  MISSION_LIMITS,
  MISSIONS_PATH,
  missionStatusCanFollow,
  missionStatusPath,
  type MissionBlock,
  type MissionCard,
  type MissionCardPlan,
  type MissionFailureCode,
  type MissionRefusalCode,
  type MissionRequest,
  type MissionStatus,
  type MissionStatusBody,
} from "../shared/protocol.ts";
import { pathKey, tildePath } from "../shared/scope.ts";
import { lockLink, missionsOf, missionsOn, missionsUrlOk, readMachine, workspaceInLinkScope, type LocalWorkspace, type MachineMissions } from "./mission-links.ts";
import type { MissionJournal } from "./mission-journal.ts";
import { idOf, parseMissionsResponse, readCapped, ticketPrefix, validateMission } from "./mission-request.ts";
import { launchSupported, failureForFrancois, refusalForFrancoisError, type FrancoisRoute, type MissionHandoff, type MissionLauncher, type OfferAnswer } from "./mission-route.ts";
import type { SeenEntry, SeenStore } from "./mission-seen.ts";
import type { ToolsFound } from "./mission-tools.ts";
import type { CloudLink } from "./publish.ts";

/** Waits of the poller after each kind of answer (spec, GET /v1/missions). */
export const POLL_WAITS = { ok: MISSION_LIMITS.pollIntervalMs, response: 5 * 60_000, gone: 3600_000, error: 60_000, unauthorized: 10 * 60_000, retryAfter: 60_000, retryAfterMin: 20_000 } as const;
/** Retries of a status post (spec, POST /v1/missions/{id}/status). */
export const STATUS_RETRIES = [20_000, 60_000, 5 * 60_000] as const;
/**
 * Start works only once the card has been in view this long without interruption (spec, "The card"), counted
 * here from the Bureau's own signal (`missions_card_seen`), not from when the card came up. The Bureau also
 * waits before enabling its button; this holds it for any other caller of the local API.
 */
export const START_DELAY_MS = 2_000;
/** How often the plan of a card that waits for the person (`blocked`) is resolved again. */
export const RECHECK_MS = 5_000;
/** Views of the Bureau followed for one card (a tab, the app's window…): one more lets the oldest go. */
export const MAX_VIEWS = 16;
/** Invalid requests (invalid, requester, replay) on one link in 24 hours before lockout. Not settable. */
export const INVALID_LOCKOUT = 3;

/** Refusals that don't count toward any lockout (spec, "Local caps and lockout"). */
const CAPABILITY_REFUSALS: readonly MissionRefusalCode[] = ["workspace", "prefix", "provider"];

export interface InboxDeps {
  store: SeenStore;
  journal: MissionJournal;
  links: () => CloudLink[];
  tools: () => ToolsFound;
  machine?: () => MachineMissions;
  fetch?: typeof fetch;
  now?: () => number;
  home?: string;
  platform?: NodeJS.Platform;
  francois: FrancoisRoute;
  /** MI-7: absent, a card only offers Refuse. */
  launcher?: MissionLauncher;
  /** A refusal that comes from capabilities the server still shows: send them again at once. */
  capabilitiesTick?: () => void;
  /** The Bureau's state changed (a card, an alert). */
  changed?: () => void;
  /** Lock a link out (default: server/mission-links.ts). */
  lock?: (linkId: string) => void;
  /**
   * What the link's last /v1/me said about missions (server/account.ts, missionsMeFor). A link is asked for
   * requests only while that answer says it serves them, with the owner pinned when missions were turned on.
   * Absent (tests): not checked.
   */
  me?: (linkId: string) => { missions: boolean; owner: string | null } | null;
}

interface Active {
  card: MissionCard;
  handoff: MissionHandoff;
  /** With Francois: the offer's id. */
  offer?: string;
  /** When this card came up (the daemon's clock). */
  openedAt: number;
  /** When its plan was last resolved (a `blocked` card's is, again and again). */
  checkedAt: number;
  /** For each view of the Bureau that has it in view: since when, without interruption. */
  seen: Map<string, number>;
  /** The plan's fingerprint `seen` was counted for: another one empties it. */
  seenFor?: string;
  timer?: NodeJS.Timeout;
}

interface Outgoing {
  attempt: number;
  nextAt: number;
}

/** What the plan step gives the card; without a launcher, no plan at all. */
type CardPlan = { ok: true; card?: MissionCardPlan } | { ok: false; code: MissionRefusalCode; blocked?: MissionBlock };

const key = (link: string, id: string) => `${link}\n${id}`;

export class MissionInbox {
  private readonly d: InboxDeps;
  private readonly now: () => number;
  private readonly doFetch: typeof fetch;
  private readonly machine: () => MachineMissions;
  private readonly home: string;
  private readonly nextPoll = new Map<string, number>();
  private readonly polling = new Set<string>();
  private readonly outbox = new Map<string, Outgoing>();
  /** Links whose token the server refused: nothing more is sent there until it answers again. */
  private readonly revoked = new Set<string>();
  private active: Active | null = null;
  /** A request is between its checks and its card: a second one is `busy`. */
  private reserved = false;
  /** A `blocked` card's plan is being resolved again. */
  private checking = false;
  /** Offers accepted in Francois, still followed to their end (not cards anymore). */
  private readonly following = new Set<string>();
  /** Sessions started before a restart, still running: `finished` once their process ends. */
  private readonly watched = new Set<string>();
  francoisUntrusted = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(d: InboxDeps) {
    this.d = d;
    this.now = d.now ?? Date.now;
    this.doFetch = d.fetch ?? fetch;
    this.machine = d.machine ?? readMachine;
    this.home = d.home ?? os.homedir();
  }

  // --- Running ---------------------------------------------------------------------------------------

  /** Picks up what a restart left (cards, offers, statuses not acknowledged), then ticks every second. */
  run(everyMs = 1_000): void {
    this.resume();
    if (everyMs > 0) {
      this.timer = setInterval(() => void this.tick(), everyMs);
      this.timer.unref();
    }
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.active?.timer) clearTimeout(this.active.timer);
  }

  /** One pass: revocations, due polls, due status posts. */
  async tick(): Promise<void> {
    this.sync();
    for (const k of [...this.watched]) {
      const [linkId, id] = k.split("\n") as [string, string];
      if (this.d.launcher?.running?.(linkId, id)) continue;
      this.watched.delete(k);
      this.advance(linkId, id, "finished");
    }
    const now = this.now();
    const jobs: Promise<unknown>[] = [];
    for (const link of this.d.links()) {
      if (!missionsOn(link, this.machine()) || this.polling.has(link.id) || !this.meAllows(link)) continue;
      if ((this.nextPoll.get(link.id) ?? 0) > now) continue;
      jobs.push(this.poll(link));
    }
    jobs.push(this.flush(), this.unblock());
    await Promise.all(jobs);
  }

  /** The link's last /v1/me still says it serves missions, for the owner pinned on the link. */
  private meAllows(link: CloudLink): boolean {
    if (!this.d.me) return true;
    const me = this.d.me(link.id);
    return !!me && me.missions && !!me.owner && me.owner === missionsOf(link).owner;
  }

  /** The local journal, newest first (the Bureau's view). */
  journal(link?: string) {
    return this.d.journal.read(link);
  }

  /** Missions turned on again by the person after a lockout: the counters start over. */
  resetCounters(linkId: string): void {
    try {
      this.d.store.resetCounters(linkId);
    } catch {
      /* broken store: requests are refused `store` anyway */
    }
  }

  /** For the Bureau. */
  state(): { card: MissionCard | null; francoisUntrusted: boolean } {
    return { card: this.active ? { ...this.active.card } : null, francoisUntrusted: this.francoisUntrusted };
  }

  // --- GET /v1/missions --------------------------------------------------------------------------------

  async poll(link: CloudLink): Promise<void> {
    if (!missionsUrlOk(link.url)) return; // https:// only, no loopback exception
    this.polling.add(link.id);
    const startedAt = this.now();
    const wait = (ms: number) => this.nextPoll.set(link.id, startedAt + Math.max(ms, MISSION_LIMITS.pollIntervalMs));
    try {
      let res: Response;
      try {
        res = await this.doFetch(new URL(MISSIONS_PATH, link.url), {
          method: "GET",
          headers: { accept: "application/json", authorization: `Bearer ${link.token}` },
          signal: AbortSignal.timeout(10_000),
          redirect: "error", // a redirect could carry the token elsewhere, or to http://
        });
      } catch {
        return void wait(POLL_WAITS.error);
      }
      if (res.status === 401) {
        void res.body?.cancel().catch(() => {});
        this.unauthorized(link.id);
        return void wait(POLL_WAITS.unauthorized);
      }
      this.revoked.delete(link.id);
      if (res.status === 404 || res.status === 405) {
        void res.body?.cancel().catch(() => {});
        return void wait(POLL_WAITS.gone);
      }
      if (res.status === 429) {
        void res.body?.cancel().catch(() => {});
        const s = Number(res.headers.get("retry-after"));
        return void wait(Math.max(POLL_WAITS.retryAfterMin, Number.isFinite(s) && s > 0 ? s * 1000 : POLL_WAITS.retryAfter));
      }
      if (res.status !== 200) {
        void res.body?.cancel().catch(() => {});
        return void wait(POLL_WAITS.error);
      }
      const body = await readCapped(res, MISSION_LIMITS.maxResponseBytes);
      const parsed = body.ok ? parseMissionsResponse(body.text) : ({ ok: false } as const);
      if (!parsed.ok) {
        // Ignored whole: no mission of it is looked at.
        this.d.journal.write({ link: link.id, outcome: "response" });
        return void wait(POLL_WAITS.response);
      }
      wait(POLL_WAITS.ok);
      // One at a time, in order: the same id twice in one answer is seen the second time.
      for (const item of parsed.items) await this.receive(link, item, startedAt);
    } finally {
      this.polling.delete(link.id);
    }
  }

  // --- One request -----------------------------------------------------------------------------------

  /** Everything that happens to one item of a response. `listedAt`: when the GET that carried it started. */
  async receive(link: CloudLink, item: unknown, listedAt: number): Promise<void> {
    const now = this.now();
    const id = idOf(item);
    // Already seen: the answer never depends on what the server sends this time.
    if (id) {
      if (this.d.store.broken) this.d.store.load();
      const seen = this.d.store.get(link.id, id);
      if (seen) {
        if (!seen.acked) {
          // Redelivery: its latest status is posted again, nothing else.
          const o = this.outbox.get(key(link.id, id));
          if (!o || o.nextAt > now) this.outbox.set(key(link.id, id), { attempt: o?.attempt ?? 0, nextAt: now });
          return;
        }
        // Acknowledged while this listing was on its way: not a replay.
        if ((seen.ackedAt ?? 0) >= listedAt) return;
        this.d.journal.write({ link: link.id, mission: id, outcome: "replay" });
        this.countInvalid(link);
        return;
      }
    }

    const v = validateMission(item);
    if (!v.ok) {
      this.d.journal.write({ link: link.id, ...(id ? { mission: id } : {}), outcome: "refused", code: "invalid" });
      if (id) this.record(link, { id, receivedAt: now }, "refused", "invalid");
      this.countInvalid(link);
      return;
    }
    const m = v.value;
    const entry: SeenEntry = { id: m.id, receivedAt: now, status: "received", acked: false, workspace: m.workspace, ticket: m.ticket, provider: m.provider, francois: m.francois };

    // The store must be usable before anything else happens to it.
    if (this.d.store.broken) this.d.store.load();
    if (this.d.store.broken || !this.d.store.hasRoom(link.id)) return this.refuseUnstored(link, m, "store");

    const checked = this.check(link, m, now);
    if (!checked.ok) {
      this.record(link, entry, "refused", checked.code);
      if (checked.code === "requester") this.countInvalid(link);
      if (CAPABILITY_REFUSALS.includes(checked.code)) this.d.capabilitiesTick?.();
      return;
    }
    if (!this.record(link, entry, "received")) return;
    await this.route(link, m, checked.workspace, now);
  }

  /** The checks that need nothing but local data, in the spec's order. */
  private check(link: CloudLink, m: MissionRequest, now: number): { ok: true; workspace: LocalWorkspace } | { ok: false; code: MissionRefusalCode } {
    const lm = missionsOf(link);
    if (!missionsOn(link, this.machine())) return { ok: false, code: lm.alert === "locked" ? "locked" : "off" };
    if (!lm.owner || m.requester !== lm.owner) return { ok: false, code: "requester" };
    if (Math.abs(m.createdAt - now) > MISSION_LIMITS.clockSkewMs) return { ok: false, code: "clock" };
    const ws = lm.workspaces.find((w) => w.id === m.workspace);
    if (!ws || !workspaceInLinkScope(ws.path, link, this.home)) return { ok: false, code: "workspace" };
    if (!ws.prefixes.includes(ticketPrefix(m.ticket))) return { ok: false, code: "prefix" };
    if (!ws.providers.includes(m.provider) || this.d.tools()[m.provider]?.installed !== true) return { ok: false, code: "provider" };
    if (m.francois && !ws.francois) return { ok: false, code: "francois" };
    return { ok: true, workspace: ws };
  }

  /** Francois's presence, busy, rate, the plan; then the card or the offer. */
  private async route(link: CloudLink, m: MissionRequest, ws: LocalWorkspace, receivedAt: number): Promise<void> {
    if (m.francois) {
      const probe = await this.d.francois.probe().catch(() => "unavailable" as const);
      if (probe === "untrusted") {
        this.francoisUntrusted = true;
        this.d.changed?.();
      }
      if (probe !== "ok") return void this.advance(link.id, m.id, "refused", probe === "untrusted" ? "francois_untrusted" : "francois_unavailable");
      if (this.francoisUntrusted) {
        this.francoisUntrusted = false;
        this.d.changed?.();
      }
    }
    // Checked and taken in one step (no await in between): two links can't both get the slot.
    if (this.active || this.reserved) return void this.advance(link.id, m.id, "refused", "busy");
    if (this.d.store.cardsInLastHour() >= this.machine().limits.cardsPerHour) return void this.advance(link.id, m.id, "refused", "rate");
    this.reserved = true;
    try {
      const handoff: MissionHandoff = {
        link: { id: link.id, url: link.url, name: link.name },
        mission: m.id,
        ticket: m.ticket,
        provider: m.provider,
        workspace: ws,
        receivedAt,
        expiresAt: receivedAt + MISSION_LIMITS.cardTtlMs,
      };
      if (m.francois) await this.offer(handoff);
      else await this.showCard(handoff);
    } finally {
      this.reserved = false;
    }
  }

  /**
   * A card that waits for the person to settle something (`blocked`): its plan is resolved again now and then. Once it
   * resolves, the card shows it and can start (the wait before Start begins then); any other refusal closes it.
   */
  private async unblock(): Promise<void> {
    const a = this.active;
    if (!a?.card.blocked || this.checking || this.now() - a.checkedAt < RECHECK_MS) return;
    this.checking = true;
    try {
      const plan = await this.plan(a.handoff);
      a.checkedAt = this.now();
      if (this.active !== a || this.expired(a.handoff)) return;
      if (plan.ok) {
        const { blocked: _, ...card } = a.card;
        a.card = { ...card, startable: !!plan.card, ...(plan.card ? { plan: plan.card } : {}) };
      } else if (!plan.blocked) {
        this.close();
        return void this.advance(a.handoff.link.id, a.handoff.mission, "refused", plan.code);
      } else if (plan.blocked === a.card.blocked) return;
      else a.card = { ...a.card, blocked: plan.blocked };
      this.d.changed?.();
    } finally {
      this.checking = false;
    }
  }

  /** Without Francois: the plan resolves, then the card. */
  private async showCard(h: MissionHandoff): Promise<void> {
    if (!launchSupported(h.provider, this.d.platform ?? process.platform)) return void this.advance(h.link.id, h.mission, "refused", "unsupported");
    const plan = await this.plan(h);
    if (!plan.ok && !plan.blocked) return void this.advance(h.link.id, h.mission, "refused", plan.code);
    if (this.expired(h)) return void this.advance(h.link.id, h.mission, "refused", "expired");
    this.open(h, undefined, false, plan);
    this.advance(h.link.id, h.mission, "pending");
  }

  /** The launcher's plan for the card (MI-7); without a launcher, only whether the folder is there. */
  private async plan(h: MissionHandoff): Promise<CardPlan> {
    if (!this.d.launcher) return folderExists(h.workspace.path) ? { ok: true } : { ok: false, code: "folder" };
    return this.d.launcher.prepare(h).catch(() => ({ ok: false as const, code: "unsupported" as const }));
  }

  /** After a restart: the card comes back only with a plan resolved again (the old one is not kept). */
  private async reopen(h: MissionHandoff, restored: boolean): Promise<void> {
    this.reserved = true;
    try {
      const plan = await this.plan(h);
      if (!plan.ok && !plan.blocked) return void this.advance(h.link.id, h.mission, "refused", plan.code);
      if (this.expired(h)) return void this.advance(h.link.id, h.mission, "refused", "expired");
      if (this.active) return void this.advance(h.link.id, h.mission, "refused", "revoked");
      this.open(h, undefined, restored, plan);
      if (!restored) this.advance(h.link.id, h.mission, "pending");
    } finally {
      this.reserved = false;
    }
  }

  /** `restored`: the same card after a restart, already counted toward N per hour. */
  private open(h: MissionHandoff, offer?: string, restored = false, resolved?: CardPlan): void {
    const plan = resolved?.ok ? resolved.card : undefined;
    const blocked = resolved && !resolved.ok ? resolved.blocked : undefined;
    try {
      if (!restored) this.d.store.addCard();
    } catch {
      /* the store refuses the next requests while it stays broken */
    }
    const card: MissionCard = {
      id: crypto.randomUUID(),
      link: { ...h.link },
      ticket: h.ticket,
      provider: h.provider,
      francois: offer !== undefined,
      workspace: { label: h.workspace.label, path: tildePath(h.workspace.path, this.home) },
      receivedAt: h.receivedAt,
      expiresAt: h.expiresAt,
      startable: offer === undefined && !!this.d.launcher && !!plan,
      ...(plan ? { plan } : {}),
      ...(blocked ? { blocked } : {}),
    };
    const a: Active = { card, handoff: h, openedAt: this.now(), checkedAt: this.now(), seen: new Map(), seenFor: plan?.fingerprint, ...(offer ? { offer } : {}) };
    a.timer = setTimeout(() => this.expire(card.id), Math.max(0, h.expiresAt - this.now()));
    a.timer.unref();
    this.active = a;
    this.d.changed?.();
  }

  private close(): Active | null {
    const a = this.active;
    if (!a) return null;
    if (a.timer) clearTimeout(a.timer);
    this.active = null;
    this.d.changed?.();
    return a;
  }

  private expired(h: MissionHandoff): boolean {
    return this.now() >= h.expiresAt;
  }

  /** The card's time ran out: nothing starts. */
  expire(cardId: string): void {
    const a = this.active;
    if (!a || a.card.id !== cardId) return;
    this.close();
    if (a.offer) void this.d.francois.cancel(a.offer).catch(() => {});
    this.advance(a.handoff.link.id, a.handoff.mission, "refused", "expired");
    this.humanRefusal(a.handoff.link.id);
  }

  /** Refuse clicked on the Bureau's card. */
  refuse(cardId: string): boolean {
    const a = this.active;
    if (!a || a.card.id !== cardId || a.offer) return false;
    this.close();
    this.advance(a.handoff.link.id, a.handoff.mission, "refused", "declined");
    this.humanRefusal(a.handoff.link.id);
    return true;
  }

  /**
   * A view of the Bureau has the card in view, or not anymore. Each view counts on its own: one hidden (another
   * tab) doesn't reset one in view; in view again after a gap, that view's wait starts over. Returns whether it is
   * this card.
   */
  seen(cardId: string, view: string, visible: boolean): boolean {
    const a = this.active;
    if (!a || a.card.id !== cardId || a.offer) return false;
    this.seenForPlan(a);
    if (!visible) a.seen.delete(view);
    else if (!a.seen.has(view)) {
      // A page reloaded doesn't always say it went away: the oldest view is let go, never the newest refused.
      while (a.seen.size >= MAX_VIEWS) a.seen.delete(a.seen.keys().next().value!);
      a.seen.set(view, this.now());
    }
    return true;
  }

  /** The views' waits count for one plan: when its fingerprint changes, every wait starts over. */
  private seenForPlan(a: Active): void {
    const fp = a.card.plan?.fingerprint;
    if (a.seenFor === fp) return;
    a.seen.clear();
    a.seenFor = fp;
  }

  /**
   * Start clicked on the Bureau's card (MI-7), with the fingerprint of the plan that card showed. Refused
   * after expiry, even by a millisecond, and for any other fingerprint (a card the Bureau showed before it
   * changed). Returns whether the launcher was handed the mission.
   */
  confirm(cardId: string, fp: string, view: string): boolean {
    const a = this.active;
    if (!a || a.card.id !== cardId || a.offer || !this.d.launcher || !a.card.plan || a.card.plan.fingerprint !== fp) return false;
    if (this.expired(a.handoff)) {
      this.expire(cardId);
      return false;
    }
    // Not in view in that view, or not long enough: the card stays (Start again, a moment later).
    this.seenForPlan(a);
    const since = a.seen.get(view);
    if (since === undefined || this.now() - since < START_DELAY_MS) return false;
    this.close();
    const { link, mission } = a.handoff;
    void this.d.launcher
      .start(a.handoff, fp, (s) => {
        if (typeof s === "object") this.advance(link.id, mission, "failed", s.failed);
        else {
          this.advance(link.id, mission, s);
          if (s === "started") this.d.store.setRefusals(link.id, 0);
        }
      })
      .catch(() => this.advance(link.id, mission, "failed", "launch"));
    return true;
  }

  // --- With Francois ---------------------------------------------------------------------------------

  private async offer(h: MissionHandoff, resumeOffer?: string): Promise<void> {
    const offerId = resumeOffer ?? crypto.randomUUID();
    if (!resumeOffer) {
      try {
        this.d.store.update(h.link.id, h.mission, { offer: offerId });
      } catch {
        return void this.advance(h.link.id, h.mission, "refused", "store");
      }
      const ttlMs = Math.min(MISSION_LIMITS.cardTtlMs, Math.max(1_000, h.expiresAt - this.now()));
      const ans = await this.d.francois.offer({ offerId, ticket: h.ticket, provider: h.provider, cwd: h.workspace.path, ttlMs }).catch((): OfferAnswer => ({ ok: false, error: "unavailable" }));
      if (!ans.ok) {
        if (ans.error === "UNTRUSTED") {
          this.francoisUntrusted = true;
          this.d.changed?.();
        }
        return void this.advance(h.link.id, h.mission, "refused", refusalForFrancoisError(ans.error));
      }
      if (ans.state !== "awaitingApproval") {
        void this.d.francois.cancel(offerId).catch(() => {});
        return void this.advance(h.link.id, h.mission, "refused", "francois_unavailable");
      }
    }
    this.open(h, offerId);
    this.advance(h.link.id, h.mission, "pending");
    void this.follow(h, offerId);
  }

  /** mission.wait until a final state; the card (a line in the Bureau) closes once Francois has an answer. */
  private async follow(h: MissionHandoff, offerId: string): Promise<void> {
    const k = key(h.link.id, h.mission);
    if (this.following.has(k)) return;
    this.following.add(k);
    let misses = 0;
    try {
      for (;;) {
        const entry = this.d.store.get(h.link.id, h.mission);
        if (!entry || MISSION_FINAL_STATUSES.includes(entry.status)) return;
        const awaiting = this.active?.offer === offerId;
        if (awaiting && this.expired(h)) return void this.expire(this.active!.card.id);
        const timeoutMs = awaiting ? Math.min(110_000, Math.max(1_000, h.expiresAt - this.now())) : 110_000;
        const ans = await this.d.francois.wait(offerId, timeoutMs).catch((): OfferAnswer => ({ ok: false, error: "unavailable" }));
        if (!ans.ok) {
          if (ans.error === "MISSION_NOT_FOUND" || (!awaiting && ++misses >= 3)) {
            if (this.active?.offer === offerId) this.close();
            return void this.advance(h.link.id, h.mission, "failed", "francois");
          }
          await new Promise((r) => setTimeout(r, 5_000).unref());
          continue;
        }
        misses = 0;
        if (ans.timedOut || ans.state === "awaitingApproval") continue;
        if (this.active?.offer === offerId) this.close();
        switch (ans.state) {
          case "declined":
          case "expired":
            this.advance(h.link.id, h.mission, "refused", ans.state);
            this.humanRefusal(h.link.id);
            return;
          case "cancelled":
            return; // Hameau cancelled it, and already said why
          case "accepted":
            this.advance(h.link.id, h.mission, "accepted");
            continue;
          case "started":
            this.advance(h.link.id, h.mission, "started");
            this.d.store.setRefusals(h.link.id, 0);
            continue;
          case "finished":
            return void this.advance(h.link.id, h.mission, "finished");
          case "failed":
            return void this.advance(h.link.id, h.mission, "failed", failureForFrancois(ans.code));
        }
      }
    } finally {
      this.following.delete(k);
    }
  }

  // --- Revocation and restarts -----------------------------------------------------------------------

  /** Missions off, a workspace removed, the machine's switch, a link removed: the card concerned closes. */
  sync(): void {
    const a = this.active;
    if (!a) return;
    const link = this.d.links().find((l) => l.id === a.handoff.link.id);
    if (!link) {
      // Link removed: its token is gone, no status is sent.
      this.close();
      if (a.offer) void this.d.francois.cancel(a.offer).catch(() => {});
      return;
    }
    const ws = missionsOf(link).workspaces.find((w) => w.id === a.handoff.workspace.id);
    if (missionsOn(link, this.machine()) && ws && this.stillAccepted(link, ws, a)) return;
    this.close();
    if (a.offer) void this.d.francois.cancel(a.offer).catch(() => {});
    this.advance(link.id, a.handoff.mission, "refused", "revoked");
  }

  /**
   * The card's request, checked again against the settings as they are now: the same folder, still inside the
   * link's folders, its ticket prefix and tool still accepted there, the tool still installed, Francois still
   * allowed for an offer. Any change closes the card (`refused revoked`): a new request gets a new card.
   */
  private stillAccepted(link: CloudLink, ws: LocalWorkspace, a: Active): boolean {
    const h = a.handoff;
    if (pathKey(ws.path) !== pathKey(h.workspace.path) || !workspaceInLinkScope(ws.path, link, this.home)) return false;
    if (!ws.prefixes.includes(ticketPrefix(h.ticket)) || !ws.providers.includes(h.provider)) return false;
    if (this.d.tools()[h.provider]?.installed !== true) return false;
    return a.offer ? ws.francois : true;
  }

  /** The server refused the link's token: its card closes, nothing more is sent there. */
  private unauthorized(linkId: string): void {
    this.revoked.add(linkId);
    for (const k of [...this.outbox.keys()]) if (k.startsWith(linkId + "\n")) this.outbox.delete(k);
    const a = this.active;
    if (a?.handoff.link.id === linkId) {
      this.close();
      if (a.offer) void this.d.francois.cancel(a.offer).catch(() => {});
    }
  }

  /** A link removed (its token about to be forgotten): its ids go (spec); its journal lines stay, 30 days. */
  forgetLink(linkId: string): void {
    const a = this.active;
    if (a?.handoff.link.id === linkId) {
      this.close();
      if (a.offer) void this.d.francois.cancel(a.offer).catch(() => {});
    }
    for (const k of [...this.outbox.keys()]) if (k.startsWith(linkId + "\n")) this.outbox.delete(k);
    this.nextPoll.delete(linkId);
    try {
      this.d.store.removeLink(linkId);
    } catch {
      /* the store says it is broken: requests are refused until it is fixed */
    }
  }

  /** After a restart: statuses to post again, a card or an offer still within its 10 minutes. */
  private resume(): void {
    const now = this.now();
    for (const { link: linkId, entry } of this.d.store.entries()) {
      if (!entry.acked && now < entry.receivedAt + MISSION_LIMITS.statusRetryMs) this.outbox.set(key(linkId, entry.id), { attempt: 0, nextAt: now });
      if (MISSION_FINAL_STATUSES.includes(entry.status)) continue;
      const link = this.d.links().find((l) => l.id === linkId);
      if (!link) continue;
      const ws = missionsOf(link).workspaces.find((w) => w.id === entry.workspace);
      if (entry.status === "accepted" && !entry.francois) {
        this.advance(linkId, entry.id, "failed", "interrupted");
        continue;
      }
      // Started here before the restart: it runs on in its own window; ended meanwhile, it is finished.
      if (entry.status === "started" && !entry.francois) {
        if (!this.d.launcher?.running?.(linkId, entry.id)) this.advance(linkId, entry.id, "finished");
        else this.watched.add(key(linkId, entry.id));
        continue;
      }
      if (!ws || !entry.ticket || !entry.provider) {
        this.advance(linkId, entry.id, entry.status === "received" || entry.status === "pending" ? "refused" : "failed", entry.status === "received" || entry.status === "pending" ? "revoked" : "francois");
        continue;
      }
      const h: MissionHandoff = { link: { id: link.id, url: link.url, name: link.name }, mission: entry.id, ticket: entry.ticket, provider: entry.provider, workspace: ws, receivedAt: entry.receivedAt, expiresAt: entry.receivedAt + MISSION_LIMITS.cardTtlMs };
      const awaiting = entry.status === "received" || entry.status === "pending";
      if (entry.francois && entry.offer) {
        // Francois keeps its offers: follow it again (a card line while it waits for an answer).
        if (awaiting && !this.active && !this.expired(h)) this.open(h, entry.offer, true);
        void this.follow(h, entry.offer);
        continue;
      }
      if (!awaiting || this.expired(h) || this.active) {
        this.advance(linkId, entry.id, "refused", awaiting && this.expired(h) ? "expired" : "revoked");
        continue;
      }
      if (!missionsOn(link, this.machine())) {
        this.advance(linkId, entry.id, "refused", "revoked");
        continue;
      }
      if (entry.francois) {
        this.advance(linkId, entry.id, "refused", "francois_unavailable");
        continue;
      }
      // The card comes back with the time it has left: a restart doesn't reset the 10 minutes.
      if (!launchSupported(h.provider, this.d.platform ?? process.platform)) {
        this.advance(linkId, entry.id, "refused", "unsupported");
        continue;
      }
      if (this.d.launcher) {
        void this.reopen(h, entry.status === "pending");
        continue;
      }
      this.open(h, undefined, entry.status === "pending");
      if (entry.status === "received") this.advance(linkId, entry.id, "pending");
    }
  }

  // --- Counters --------------------------------------------------------------------------------------

  private countInvalid(link: CloudLink): void {
    let n = 0;
    try {
      n = this.d.store.addInvalid(link.id);
    } catch {
      return;
    }
    if (n >= INVALID_LOCKOUT) this.lockout(link.id);
  }

  private humanRefusal(linkId: string): void {
    const n = this.d.store.refusals(linkId) + 1;
    try {
      this.d.store.setRefusals(linkId, n);
    } catch {
      /* broken store: requests are refused anyway */
    }
    if (n >= this.machine().limits.refusals) this.lockout(linkId);
  }

  /** Missions off for the link, as if the person had done it; the Bureau and a notification say why. */
  private lockout(linkId: string): void {
    const link = this.d.links().find((l) => l.id === linkId);
    if (!link || missionsOf(link).alert === "locked") return;
    (this.d.lock ?? lockLink)(linkId);
    this.d.journal.write({ link: linkId, outcome: "lockout" });
    this.sync();
    this.d.capabilitiesTick?.();
    this.d.changed?.();
  }

  // --- Statuses ----------------------------------------------------------------------------------------

  /** Records a new entry with the status decided for it, then queues that status. False: not stored. */
  private record(link: CloudLink, e: Pick<SeenEntry, "id" | "receivedAt"> & Partial<SeenEntry>, status: MissionStatus, code?: MissionRefusalCode): boolean {
    const entry: SeenEntry = { ...e, status, acked: false, ...(code ? { code } : {}) } as SeenEntry;
    try {
      this.d.store.add(link.id, entry);
    } catch {
      this.refuseUnstored(link, e as { id: string }, "store");
      return false;
    }
    this.d.journal.write({ link: link.id, mission: e.id, ticket: e.ticket, provider: e.provider, francois: e.francois, outcome: status, ...(code ? { code } : {}) });
    this.outbox.set(key(link.id, e.id), { attempt: 0, nextAt: this.now() });
    void this.flush();
    return true;
  }

  /** The store can't remember it: refused `store`, posted once, never kept. */
  private refuseUnstored(link: CloudLink, m: { id: string; ticket?: string; provider?: MissionRequest["provider"]; francois?: boolean }, code: "store"): void {
    this.d.journal.write({ link: link.id, mission: m.id, ticket: m.ticket, provider: m.provider, francois: m.francois, outcome: "refused", code });
    void this.post(link, m.id, { v: 1, status: "refused", code });
  }

  /**
   * Moves a mission forward and queues its status. A status that would go backward is never sent.
   * MI-7 and MI-8 report through here (accepted, started, finished, failed).
   */
  advance(linkId: string, id: string, status: MissionStatus, code?: MissionRefusalCode | MissionFailureCode): boolean {
    const e = this.d.store.get(linkId, id);
    if (!e || !missionStatusCanFollow(status, e.status)) {
      this.d.journal.write({ link: linkId, mission: id, outcome: "backward", code: status });
      return false;
    }
    try {
      this.d.store.update(linkId, id, { status, code, acked: false, ackedAt: undefined });
    } catch {
      /* changed in memory; sent all the same */
    }
    this.d.journal.write({ link: linkId, mission: id, ticket: e.ticket, provider: e.provider, francois: e.francois, outcome: status, ...(code ? { code } : {}) });
    this.outbox.set(key(linkId, id), { attempt: 0, nextAt: this.now() });
    void this.flush();
    return true;
  }

  private flushRun: Promise<void> | null = null;
  private flushAgain = false;
  /** Posts what is due. One pass at a time; asked during a pass, another one follows it. */
  flush(): Promise<void> {
    if (this.flushRun) {
      this.flushAgain = true;
      return this.flushRun;
    }
    this.flushRun = (async () => {
      try {
        do {
          this.flushAgain = false;
          await this.flushOnce();
        } while (this.flushAgain);
      } finally {
        this.flushRun = null;
      }
    })();
    return this.flushRun;
  }

  private async flushOnce(): Promise<void> {
    {
      const now = this.now();
      for (const [k, o] of [...this.outbox]) {
        if (o.nextAt > now) continue;
        const [linkId, id] = k.split("\n") as [string, string];
        const link = this.d.links().find((l) => l.id === linkId);
        const e = this.d.store.get(linkId, id);
        // Retried until 15 minutes after the local receipt; a status decided later (finished…) gets its one try.
        if (!link || !e || e.acked || this.revoked.has(linkId) || (o.attempt > 0 && now >= e.receivedAt + MISSION_LIMITS.statusRetryMs)) {
          this.outbox.delete(k);
          continue;
        }
        const status = e.status;
        const body = (status === "refused" || status === "failed" ? { v: 1, status, code: e.code } : { v: 1, status }) as MissionStatusBody;
        const res = await this.post(link, id, body);
        const after = this.d.store.get(linkId, id);
        // Moved on meanwhile: the new status is queued already.
        if (!after || after.status !== status) continue;
        if (res === "done" || res === "conflict" || res === "gone") {
          this.outbox.delete(k);
          try {
            this.d.store.update(linkId, id, { acked: true, ackedAt: this.now() });
          } catch {
            /* posted again later: the server answers 409, which ends it */
          }
          if (res !== "done") this.d.journal.write({ link: linkId, mission: id, outcome: res === "conflict" ? "status_conflict" : "status_gone", code: status });
        } else if (res === "unauthorized") {
          this.unauthorized(linkId);
        } else {
          const delay = STATUS_RETRIES[Math.min(o.attempt, STATUS_RETRIES.length - 1)]!;
          this.outbox.set(k, { attempt: o.attempt + 1, nextAt: this.now() + delay });
        }
      }
    }
  }

  private async post(link: CloudLink, id: string, body: MissionStatusBody): Promise<"done" | "conflict" | "gone" | "unauthorized" | "retry"> {
    if (!missionsUrlOk(link.url) || this.revoked.has(link.id)) return "retry";
    const text = JSON.stringify(body);
    if (Buffer.byteLength(text) > MISSION_LIMITS.statusMaxBodyBytes) return "gone";
    try {
      const res = await this.doFetch(new URL(missionStatusPath(id), link.url), {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${link.token}` },
        body: text,
        signal: AbortSignal.timeout(5_000),
        redirect: "error",
      });
      void res.body?.cancel().catch(() => {});
      if (res.ok) return "done";
      if (res.status === 409) return "conflict"; // the server already has this status or a later one
      if (res.status === 404) return "gone";
      if (res.status === 401) return "unauthorized";
      return "retry";
    } catch {
      return "retry";
    }
  }
}

function folderExists(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}
