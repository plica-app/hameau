// Missions, what the machine remembers (docs/spec/missions.md, "Ids already seen", "Local caps and
// lockout"). MI-5 (PLIC-25). One private file, missions-seen.json, written atomically:
//
// - per link, every mission id seen with its local receipt time, its latest status (and code), whether
//   the server acknowledged it, and the validated values a card needs after a restart;
// - per link, the human refusals in a row and the times of the invalid requests (lockout);
// - for the whole machine, the times cards were shown (N per rolling hour).
//
// Entries are kept 24 hours after their receipt, 2,000 at most per link: past that, a new id is refused
// `store` rather than evicting a young one. A file that can't be read or written makes every request
// refused `store` until it can: the daemon never accepts a request it could not remember.

import fs from "node:fs";
import { MISSION_PROVIDERS, MISSION_STATUSES, type MissionProvider, type MissionStatus } from "../shared/protocol.ts";
import { isRecord, writeFileAtomic } from "./files.ts";

/** Retention and size of the store (open question 2: the spec's proposal). */
export const SEEN_LIMITS = { keepMs: 24 * 3600_000, maxPerLink: 2000, invalidWindowMs: 24 * 3600_000, cardWindowMs: 3600_000 } as const;

const ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
const WS_RE = /^[A-Za-z0-9_-]{22}$/;
const TICKET_RE = /^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,6}$/;
const CODE_RE = /^[a-z][a-z_]{1,31}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** One mission id seen on a link. Only validated values: never anything the server could phrase. */
export interface SeenEntry {
  id: string;
  /** The daemon's clock when it first read the id: the 10 minutes count from here, restart or not. */
  receivedAt: number;
  /** The latest status decided for it (sent or still to send), and its code. */
  status: MissionStatus;
  code?: string;
  /** The server answered 2xx (or 409: it already holds this one or a later one) for `status`. */
  acked: boolean;
  /** When that acknowledgement arrived (a listing that crossed it is not a replay). */
  ackedAt?: number;
  /** The request, once it passed validation (absent for an id refused on its schema). */
  workspace?: string;
  ticket?: string;
  provider?: MissionProvider;
  francois?: boolean;
  /** The offer handed to Francois for it (its own id, never the server's). */
  offer?: string;
}

interface LinkData {
  seen: SeenEntry[];
  /** Human refusals in a row (Refuse clicked, or the card expired unanswered). */
  refusals: number;
  /** Times of the requests that count toward the invalid lockout (invalid, requester, replay). */
  invalid: number[];
}

interface Data {
  links: Record<string, LinkData>;
  /** Times cards were shown, machine-wide. */
  cards: number[];
}

const num = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;

function parseEntry(e: unknown): SeenEntry | null {
  if (!isRecord(e) || typeof e.id !== "string" || !ID_RE.test(e.id) || !num(e.receivedAt)) return null;
  if (typeof e.status !== "string" || !(MISSION_STATUSES as readonly string[]).includes(e.status)) return null;
  const out: SeenEntry = { id: e.id, receivedAt: e.receivedAt, status: e.status as MissionStatus, acked: e.acked === true };
  if (typeof e.code === "string" && CODE_RE.test(e.code)) out.code = e.code;
  if (num(e.ackedAt)) out.ackedAt = e.ackedAt;
  if (typeof e.workspace === "string" && WS_RE.test(e.workspace)) out.workspace = e.workspace;
  if (typeof e.ticket === "string" && TICKET_RE.test(e.ticket)) out.ticket = e.ticket;
  if (typeof e.provider === "string" && (MISSION_PROVIDERS as readonly string[]).includes(e.provider)) out.provider = e.provider as MissionProvider;
  if (typeof e.francois === "boolean") out.francois = e.francois;
  if (typeof e.offer === "string" && UUID_RE.test(e.offer)) out.offer = e.offer;
  return out;
}

/** The file as written by this module; anything else is damaged (null). */
function parse(raw: unknown): Data | null {
  if (!isRecord(raw) || raw.v !== 1 || !isRecord(raw.links) || !Array.isArray(raw.cards)) return null;
  const links: Record<string, LinkData> = {};
  for (const [id, l] of Object.entries(raw.links)) {
    if (!isRecord(l) || !Array.isArray(l.seen) || !Array.isArray(l.invalid)) return null;
    const seen = l.seen.map(parseEntry);
    // A damaged entry would be an id forgotten: the whole file is refused instead.
    if (seen.some((e) => e === null)) return null;
    links[id] = { seen: seen as SeenEntry[], refusals: num(l.refusals) ? l.refusals : 0, invalid: l.invalid.filter(num) };
  }
  return { links, cards: raw.cards.filter(num) };
}

export class StoreError extends Error {}

/**
 * The store. Read once, then written through on every change. `broken` while the file can't be read
 * or the last write failed: every request is refused `store` until a write goes through again.
 */
export class SeenStore {
  private data: Data = { links: {}, cards: [] };
  broken = false;
  private readonly file: string;
  private readonly now: () => number;

  constructor(file: string, now: () => number = Date.now) {
    this.file = file;
    this.now = now;
    this.load();
  }

  /** Reads the file again (at start, and to retry after a failure). */
  load(): void {
    let text: string | null = null;
    try {
      text = fs.readFileSync(this.file, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") {
        this.broken = true;
        return;
      }
    }
    if (text === null) {
      this.data = { links: {}, cards: [] };
      this.broken = false;
      return;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      raw = null;
    }
    const d = parse(raw);
    if (!d) {
      this.broken = true;
      return;
    }
    this.data = d;
    this.broken = false;
    this.prune();
  }

  /** Writes the whole store; a failure leaves it broken (and throws StoreError). */
  private save(): void {
    try {
      writeFileAtomic(this.file, JSON.stringify({ v: 1, ...this.data }) + "\n", { mode: 0o600, force: true });
      this.broken = false;
    } catch (e) {
      this.broken = true;
      throw new StoreError((e as Error).message);
    }
  }

  private link(linkId: string): LinkData {
    return (this.data.links[linkId] ??= { seen: [], refusals: 0, invalid: [] });
  }

  /** Drops what is older than its retention. */
  prune(): void {
    const now = this.now();
    for (const l of Object.values(this.data.links)) {
      l.seen = l.seen.filter((e) => now - e.receivedAt < SEEN_LIMITS.keepMs);
      l.invalid = l.invalid.filter((t) => now - t < SEEN_LIMITS.invalidWindowMs);
    }
    this.data.cards = this.data.cards.filter((t) => now - t < SEEN_LIMITS.cardWindowMs);
  }

  get(linkId: string, id: string): SeenEntry | null {
    return this.data.links[linkId]?.seen.find((e) => e.id === id) ?? null;
  }

  /** Every entry of every link (a restart looks for the cards and offers still open). */
  entries(): { link: string; entry: SeenEntry }[] {
    return Object.entries(this.data.links).flatMap(([link, l]) => l.seen.map((entry) => ({ link, entry })));
  }

  /** Room for one more id on this link (after pruning). */
  hasRoom(linkId: string): boolean {
    this.prune();
    return (this.data.links[linkId]?.seen.length ?? 0) < SEEN_LIMITS.maxPerLink;
  }

  /** Remembers a new id, before any status is sent or card shown. Throws StoreError when it can't. */
  add(linkId: string, entry: SeenEntry): void {
    if (this.broken) throw new StoreError("broken");
    if (!ID_RE.test(entry.id) || this.get(linkId, entry.id)) throw new StoreError("id");
    if (!this.hasRoom(linkId)) throw new StoreError("full");
    this.link(linkId).seen.push({ ...entry });
    try {
      this.save();
    } catch (e) {
      // Not on disk: not remembered either, so the next attempt sees the same thing.
      this.link(linkId).seen = this.link(linkId).seen.filter((x) => x.id !== entry.id);
      throw e;
    }
  }

  /** Changes an entry already there. */
  update(linkId: string, id: string, change: Partial<Omit<SeenEntry, "id" | "receivedAt">>): SeenEntry {
    const e = this.get(linkId, id);
    if (!e) throw new StoreError("unknown");
    Object.assign(e, change);
    if (change.code === undefined && "code" in change) delete e.code;
    this.save();
    return e;
  }

  /** A link removed: its entries and counters go with it. */
  removeLink(linkId: string): void {
    if (!(linkId in this.data.links)) return;
    delete this.data.links[linkId];
    this.save();
  }

  // --- Caps ------------------------------------------------------------------------------------------

  cardsInLastHour(): number {
    const now = this.now();
    return this.data.cards.filter((t) => now - t < SEEN_LIMITS.cardWindowMs).length;
  }

  addCard(): void {
    this.prune();
    this.data.cards.push(this.now());
    this.save();
  }

  refusals(linkId: string): number {
    return this.data.links[linkId]?.refusals ?? 0;
  }

  setRefusals(linkId: string, n: number): void {
    if (this.refusals(linkId) === n) return;
    this.link(linkId).refusals = n;
    this.save();
  }

  /** Counts one invalid request on the link and returns how many in the last 24 hours. */
  addInvalid(linkId: string): number {
    this.prune();
    const l = this.link(linkId);
    l.invalid.push(this.now());
    this.save();
    return l.invalid.length;
  }

  /** Lockout lifted by the person (missions turned back on): the counters start again. */
  resetCounters(linkId: string): void {
    const l = this.data.links[linkId];
    if (!l || (l.refusals === 0 && l.invalid.length === 0)) return;
    l.refusals = 0;
    l.invalid = [];
    this.save();
  }
}
