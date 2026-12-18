// What the agents consumed, per ticket and per day: tokens by kind and by model, an API-equivalent
// amount (server/prices.ts) and active working time. Read locally from Claude Code transcripts
// (~/.claude/projects/<project>/<session>.jsonl, and <session>/subagents/*.jsonl for subagents), in every
// account's folder (server/claude-dirs.ts).
//
// Everything stays on this machine except, per village link, a few numbers per ticket and per day
// (PublicCostDay): the ticket key, the amount in cents, the token total, the active minutes. Only on
// a link whose "direct" option the developer turned on under its current wording (CloudLink.costs),
// only for the ticket prefixes the village accepts, only for folders in the link's scope (a worktree counting as its main checkout), and only to
// a village that says it takes them (/v1/me `costs`). Never per session, never a model name, never a
// path, a branch name or anything from the conversation.
//
// Ticket of an entry: the key found in the git branch Claude Code recorded on that entry (`gitBranch`),
// so a session that changed branch is split correctly. Day: the UTC day of the entry's timestamp.
//
// ACTIVE TIME, precisely. In one transcript file, take the user and assistant entries in order. An
// entry is "agent work" when it is an assistant message, or a user entry that only carries tool
// results (the agent's own tool calls coming back). For each agent-work entry at time t whose previous
// entry is at time p (p < t), the agent was working during [max(p, t - IDLE_CAP), t]. The gap before a
// human prompt counts for nothing (the agent was waiting for a person), and no gap counts for more than
// IDLE_CAP (a long silence is someone away, or a permission prompt left open: at most 5 minutes of it
// count). Intervals are merged per ticket and per day across every session and subagent of this
// machine: two agents working at the same time on one ticket count once (wall-clock time during which
// at least one agent worked on it, never more than 24 h a day). An interval that crosses midnight UTC
// is split between the two days.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { COST_LIMITS, COSTS_PATH, type PublicCostDay, type PublicCosts } from "../shared/protocol.ts";
import { type Scope } from "../shared/scope.ts";
import { inScopeOrWorktree, mainCheckoutOf } from "./git.ts";
import { allowedKey, ticketKeysOf } from "../shared/ticket.ts";
import { costMicros, normalizeModel, tokensOf, totalTokens, type Tokens, type Usage } from "./prices.ts";
import { writeFileAtomic, isRecord } from "./files.ts";
import { onForgetLinks, readLinks, sendableNow, type CloudLink } from "./publish.ts";
import { paths } from "./paths.ts";
import { PROJECTS, linkFree, otherProjects } from "./claude-dirs.ts";

const HOME = os.homedir();

/** A silence longer than this counts as this much work at most. */
export const IDLE_CAP_MS = 5 * 60_000;
const DAY_MS = 86_400_000;

export const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const dayStart = (ms: number) => Math.floor(ms / DAY_MS) * DAY_MS;

/** The oldest UTC day a machine still sends (and the village still replaces): today and windowDays - 1 before. */
export const firstDay = (now: number) => dayOf(now - (COST_LIMITS.windowDays - 1) * DAY_MS);

/** Local only: tokens by kind for one model. */
export type ModelTokens = Tokens;

/** What one transcript recorded for one (day, folder, branch). */
export interface Bucket {
  day: string;
  cwd: string | null;
  branch: string | null;
  /** Local only, never sent: tokens by kind, per model. */
  models: Record<string, ModelTokens>;
  tokens: number;
  /** API-equivalent amount of the tokens whose model has a price, micro-dollars. */
  micros: number;
  /** Tokens whose amount is unknown (model not in the price table, fast mode). */
  unpriced: number;
  /** Active intervals [start, end] in ms, sorted and merged. */
  intervals: [number, number][];
}

interface Counted {
  key: string;
  model: string;
  t: Tokens;
  micros: number | null;
}

/** Reading state of one transcript file. */
export interface FileState {
  offset: number;
  partial: string;
  /** Time of the last user/assistant entry (main thread only). */
  prevTs: number | null;
  /** Responses already counted, by message id: Claude Code writes one entry per content block, each with the same usage. */
  seen: Map<string, Counted>;
  buckets: Map<string, Bucket>;
  /**
   * A sub-agent's own transcript (<session>/subagents/agent-*.jsonl): every entry there is marked
   * `isSidechain`, and its time is the sub-agent's work, so it counts.
   */
  subagent: boolean;
  /** Decodes UTF-8 across read chunks (a character cut at a chunk edge is kept for the next one). */
  decoder: StringDecoder;
  /** Takes a response id for this file; false when another file already counted it (never twice across files). */
  claim?: (id: string) => boolean;
}

export function newFileState(subagent = false, claim?: (id: string) => boolean): FileState {
  return { offset: 0, partial: "", prevTs: null, seen: new Map(), buckets: new Map(), subagent, decoder: new StringDecoder("utf8"), ...(claim ? { claim } : {}) };
}

/** A sub-agent's own transcript, from its path. */
export const isSubagentFile = (file: string) => path.basename(path.dirname(file)) === "subagents";

const str = (v: unknown) => (typeof v === "string" && v ? v : null);

function bucket(st: FileState, day: string, cwd: string | null, branch: string | null): Bucket {
  const key = `${day}\u0000${cwd ?? ""}\u0000${branch ?? ""}`;
  let b = st.buckets.get(key);
  if (!b) {
    b = { day, cwd, branch, models: {}, tokens: 0, micros: 0, unpriced: 0, intervals: [] };
    st.buckets.set(key, b);
  }
  return b;
}

/** Adds [s, e] to a sorted list of disjoint intervals, merging what touches. */
export function addInterval(list: [number, number][], s: number, e: number): void {
  if (!(e > s)) return;
  let i = 0;
  while (i < list.length && list[i]![1] < s) i++;
  let j = i;
  while (j < list.length && list[j]![0] <= e) {
    s = Math.min(s, list[j]![0]);
    e = Math.max(e, list[j]![1]);
    j++;
  }
  list.splice(i, j - i, [s, e]);
}

const isToolResultOnly = (content: unknown) => Array.isArray(content) && content.length > 0 && content.every((p) => p && typeof p === "object" && (p as { type?: unknown }).type === "tool_result");

function apply(b: Bucket, c: Counted, sign: 1 | -1) {
  const m = (b.models[c.model] ??= { input: 0, output: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0 });
  for (const k of Object.keys(m) as (keyof Tokens)[]) m[k] += sign * c.t[k];
  const total = totalTokens(c.t);
  b.tokens += sign * total;
  if (c.micros === null) b.unpriced += sign * total;
  else b.micros += sign * c.micros;
}

/** Takes one transcript entry into account. Pure apart from `st`. */
export function ingestEntry(st: FileState, e: Record<string, any>): void {
  if (!e || (e.type !== "user" && e.type !== "assistant")) return;
  const ts = Date.parse(e.timestamp);
  if (!Number.isFinite(ts)) return;
  const cwd = str(e.cwd);
  const branch = str(e.gitBranch);
  const here = () => bucket(st, dayOf(ts), cwd, branch);

  // Active time: the file's own thread. In a sub-agent's transcript every entry is marked `isSidechain`
  // and counts; in a main transcript, marked entries are older inline sub-agent entries, whose times
  // interleave with the main thread's: skipped for time (their tokens still count).
  if (!e.isSidechain || st.subagent) {
    const work = e.type === "assistant" || isToolResultOnly(e.message?.content);
    if (work && st.prevTs !== null && ts > st.prevTs) {
      const start = Math.max(st.prevTs, ts - IDLE_CAP_MS);
      const midnight = dayStart(ts);
      if (start < midnight) {
        addInterval(bucket(st, dayOf(start), cwd, branch).intervals, start, midnight);
        addInterval(here().intervals, midnight, ts);
      } else addInterval(here().intervals, start, ts);
    }
    if (st.prevTs === null || ts > st.prevTs) st.prevTs = ts;
  }

  // Tokens: once per API response (a repeat keeps the largest usage seen).
  const u = e.message?.usage as Usage | undefined;
  if (e.type !== "assistant" || !u || typeof u !== "object") return;
  const t = tokensOf(u);
  if (totalTokens(t) === 0) return;
  const id = str(e.message?.id) ?? str(e.requestId) ?? str(e.uuid) ?? `${ts}`;
  const model = normalizeModel(e.message?.model) ?? "unknown";
  const b = here();
  const c: Counted = { key: `${b.day}\u0000${cwd ?? ""}\u0000${branch ?? ""}`, model, t, micros: costMicros(e.message?.model, u) };
  const before = st.seen.get(id);
  if (!before && st.claim && !st.claim(id)) return;
  if (before) {
    if (totalTokens(before.t) >= totalTokens(t)) return;
    const old = st.buckets.get(before.key);
    if (old) apply(old, before, -1);
  }
  st.seen.set(id, c);
  apply(b, c, 1);
}

export function ingestText(st: FileState, text: string): void {
  const lines = (st.partial + text).split("\n");
  st.partial = lines.pop() ?? "";
  for (const line of lines) {
    // Only user and assistant entries matter; skip the rest (some are very large) before parsing.
    if (!line.includes('"type":"assistant"') && !line.includes('"type":"user"')) continue;
    try {
      ingestEntry(st, JSON.parse(line));
    } catch {
      /* malformed line */
    }
  }
}

/** Total length of a list of intervals after merging them. */
export function unionMs(lists: [number, number][][]): number {
  const all: [number, number][] = [];
  for (const l of lists) for (const [s, e] of l) addInterval(all, s, e);
  return all.reduce((sum, [s, e]) => sum + (e - s), 0);
}

/**
 * The numbers one village may receive: per allowed ticket and per day in the window, summed over the
 * buckets in the link's scope. Days with nothing are left out. Most recent days first, at most maxDays.
 */
export function costDays(
  buckets: Iterable<Bucket>,
  o: { allowed: ReadonlySet<string>; scope: Scope; home?: string; now: number; mainOf?: (cwd: string) => string | null },
): PublicCostDay[] {
  const from = firstDay(o.now);
  const to = dayOf(o.now);
  const groups = new Map<string, { ticket: string; day: string; micros: number; unpriced: number; tokens: number; intervals: [number, number][][] }>();
  const keyOf = new Map<string, string | null>();
  // A worktree counts as its main checkout (server/git.ts); asked once per folder.
  const mainOf = o.mainOf ?? mainCheckoutOf;
  const scopeOf = new Map<string, boolean>();
  const inScopeHere = (cwd: string | null) => {
    if (!cwd) return false;
    let v = scopeOf.get(cwd);
    if (v === undefined) scopeOf.set(cwd, (v = inScopeOrWorktree(cwd, o.scope, o.home ?? HOME, mainOf)));
    return v;
  };
  for (const b of buckets) {
    if (b.day < from || b.day > to) continue;
    if (!b.branch || !inScopeHere(b.cwd)) continue;
    let ticket = keyOf.get(b.branch);
    if (ticket === undefined) keyOf.set(b.branch, (ticket = allowedKey(ticketKeysOf(b.branch), o.allowed)));
    if (!ticket) continue;
    const k = `${ticket} ${b.day}`;
    const g = groups.get(k) ?? { ticket, day: b.day, micros: 0, unpriced: 0, tokens: 0, intervals: [] };
    groups.set(k, g);
    g.micros += b.micros;
    g.unpriced += b.unpriced;
    g.tokens += b.tokens;
    g.intervals.push(b.intervals);
  }
  const out: PublicCostDay[] = [];
  for (const g of groups.values()) {
    const minutes = Math.min(COST_LIMITS.maxMinutes, Math.round(unionMs(g.intervals) / 60_000));
    const tokens = Math.min(COST_LIMITS.maxTokens, Math.max(0, Math.round(g.tokens)));
    if (!tokens && !minutes) continue;
    out.push({
      ticket: g.ticket,
      day: g.day,
      cents: Math.min(COST_LIMITS.maxCents, Math.max(0, Math.round(g.micros / 10_000))),
      unpriced: Math.min(tokens, Math.max(0, Math.round(g.unpriced))),
      tokens,
      minutes,
    });
  }
  out.sort((a, b) => b.day.localeCompare(a.day) || a.ticket.localeCompare(b.ticket));
  return out.slice(0, COST_LIMITS.maxDays);
}

// ---------------------------------------------------------------------------
// Reading the transcripts (incremental) and sending
// ---------------------------------------------------------------------------

const CHUNK = 4 * 1024 * 1024;
/** Directory entries looked at between two hand-backs to the event loop while listing transcripts. */
const YIELD_EVERY = 200;

/** Reads the transcripts touched in the window, incrementally. One instance per daemon. */
export class CostScanner {
  readonly files = new Map<string, FileState>();
  private readonly dir: string | null;
  /** `dir`: only that `projects` folder, instead of every account's. */
  constructor(dir: string | null = null) {
    this.dir = dir;
  }

  /**
   * The transcripts written since `since`: asynchronous, and it hands the event loop back every
   * YIELD_EVERY directory entries, so a machine with thousands of transcripts never blocks the daemon.
   */
  private async list(since: number): Promise<string[]> {
    const out = await this.listIn(this.dir ?? PROJECTS, since);
    // The other accounts' folders are real paths: a file that isn't where it seems to be is left out.
    if (!this.dir) for (const dir of otherProjects()) out.push(...(await this.listIn(dir, since)).filter(linkFree));
    return out;
  }

  private async listIn(dir: string, since: number): Promise<string[]> {
    const out: string[] = [];
    let n = 0;
    const breathe = async () => {
      if (++n % YIELD_EVERY === 0) await new Promise<void>((r) => setImmediate(r));
    };
    const add = async (f: string) => {
      await breathe();
      const st = await fs.promises.stat(f).catch(() => null);
      if (st && st.mtimeMs >= since) out.push(f);
    };
    const projects = await fs.promises.readdir(dir).catch(() => [] as string[]);
    for (const p of projects) {
      await breathe();
      const pdir = path.join(dir, p);
      // Folders are not skipped by their own date: appending to an old session does not change it.
      const pst = await fs.promises.stat(pdir).catch(() => null);
      if (!pst?.isDirectory()) continue;
      const names = await fs.promises.readdir(pdir).catch(() => [] as string[]);
      for (const name of names) {
        if (name.endsWith(".jsonl")) await add(path.join(pdir, name));
        else if (!name.includes(".")) {
          const sub = path.join(pdir, name, "subagents");
          for (const s of await fs.promises.readdir(sub).catch(() => [] as string[])) if (s.endsWith(".jsonl")) await add(path.join(sub, s));
        }
      }
    }
    return out;
  }

  /** Reads what was appended to every transcript written in the window; forgets the others. */
  async scan(now = Date.now()): Promise<void> {
    const since = dayStart(now) - (COST_LIMITS.windowDays - 1) * DAY_MS;
    const current = new Set(await this.list(since));
    for (const [f, st] of [...this.files]) {
      if (current.has(f)) continue;
      this.release(f, st);
      this.files.delete(f);
    }
    for (const f of current) {
      await new Promise<void>((r) => setImmediate(r)); // one file at a time, the daemon keeps answering
      try {
        await this.read(f);
      } catch {
        /* unreadable: try again next time */
      }
    }
  }

  private async read(file: string): Promise<void> {
    let st = this.files.get(file);
    const { size } = await fs.promises.stat(file);
    if (!st || size < st.offset) {
      if (st) this.release(file, st);
      st = newFileState(isSubagentFile(file), (id) => this.claim(id, file)); // new, or rewritten: start over
      this.files.set(file, st);
    }
    if (size === st.offset) return;
    const fh = await fs.promises.open(file, "r");
    try {
      while (st.offset < size) {
        const buf = Buffer.alloc(Math.min(CHUNK, size - st.offset));
        const { bytesRead } = await fh.read(buf, 0, buf.length, st.offset);
        if (!bytesRead) break;
        st.offset += bytesRead;
        ingestText(st, st.decoder.write(buf.subarray(0, bytesRead)));
      }
    } finally {
      await fh.close();
    }
  }

  /** Which file counted each response id (a response is counted in one file only). */
  private readonly owners = new Map<string, string>();

  private claim(id: string, file: string): boolean {
    const owner = this.owners.get(id);
    if (owner !== undefined && owner !== file) return false;
    this.owners.set(id, file);
    return true;
  }

  private release(file: string, st: FileState): void {
    for (const id of st.seen.keys()) if (this.owners.get(id) === file) this.owners.delete(id);
  }

  clear(): void {
    this.files.clear();
    this.owners.clear();
  }

  *buckets(): Iterable<Bucket> {
    for (const st of this.files.values()) yield* st.buckets.values();
  }
}

/** A (ticket, day) already sent to a village: what may have to be withdrawn later. Keys and days only. */
export interface SentKey {
  ticket: string;
  day: string;
}

/** Keys already sent, per link, kept across restarts (0600, next to the other settings). Never a number. */
export const COSTS_SENT_FILE = paths.costsSent();
const SENT_KEY_RE = /^[A-Z][A-Z0-9_]{1,19}-\d{1,7}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function readSent(): Record<string, SentKey[]> {
  try {
    const raw = JSON.parse(fs.readFileSync(COSTS_SENT_FILE, "utf8")) as unknown;
    if (!isRecord(raw)) return {};
    const out: Record<string, SentKey[]> = {};
    for (const [id, list] of Object.entries(raw).slice(0, 50)) {
      if (!Array.isArray(list)) continue;
      out[id] = list
        .filter((k): k is SentKey => !!k && typeof k.ticket === "string" && SENT_KEY_RE.test(k.ticket) && typeof k.day === "string" && DAY_RE.test(k.day))
        .slice(0, 1000)
        .map((k) => ({ ticket: k.ticket, day: k.day }));
    }
    return out;
  } catch {
    return {};
  }
}

export function writeSent(sent: Record<string, SentKey[]>): void {
  const kept = Object.fromEntries(Object.entries(sent).filter(([, l]) => l.length));
  try {
    if (!Object.keys(kept).length) {
      fs.rmSync(COSTS_SENT_FILE, { force: true });
      return;
    }
    writeFileAtomic(COSTS_SENT_FILE, JSON.stringify(kept) + "\n", { mode: 0o600, force: true });
  } catch {
    /* read-only home: keep it in memory for this run */
  }
}

const keyOf = (k: SentKey) => `${k.ticket} ${k.day}`;
const zero = (k: SentKey): PublicCostDay => ({ ticket: k.ticket, day: k.day, cents: 0, unpriced: 0, tokens: 0, minutes: 0 });

/**
 * The days to send to one link: zeros first, for what it was sent before and no longer gets (so a
 * withdrawal is never crowded out), then today's numbers, at most maxDays in all.
 */
export function payloadFor(current: PublicCostDay[], previous: SentKey[], now: number): PublicCosts {
  const from = firstDay(now);
  const have = new Set(current.map(keyOf));
  const gone = previous.filter((d) => d.day >= from && !have.has(keyOf(d))).map(zero);
  return { v: 1, days: [...gone, ...current].slice(0, COST_LIMITS.maxDays) };
}

/** What stays to withdraw after a successful send: today's keys, and the zeros that did not fit. */
export function sentAfter(body: PublicCosts, current: PublicCostDay[], previous: SentKey[], now: number): SentKey[] {
  const from = firstDay(now);
  const withdrawn = new Set(body.days.filter((d) => !d.cents && !d.unpriced && !d.tokens && !d.minutes).map(keyOf));
  const out = new Map<string, SentKey>();
  for (const k of [...previous, ...current]) if (k.day >= from && !withdrawn.has(keyOf(k))) out.set(keyOf(k), { ticket: k.ticket, day: k.day });
  return [...out.values()];
}

export interface CostPublisherDeps {
  /** Ticket prefixes the link's village accepts (account.ts). */
  prefixes: (linkId: string) => string[];
  /** The link's village takes consumption numbers (account.ts, /v1/me `costs`). */
  accepted: (linkId: string) => boolean;
  links?: () => CloudLink[];
  scanner?: CostScanner;
  fetch?: typeof fetch;
  now?: () => number;
}

/** A link may receive numbers: option on under its current wording, the village takes them and accepts some prefix. */
export function sendsCosts(link: CloudLink, deps: Pick<CostPublisherDeps, "prefixes" | "accepted">): boolean {
  return link.direct === true && link.costs === true && deps.accepted(link.id) && deps.prefixes(link.id).length > 0;
}

/**
 * Per link: reads the transcripts only when some link may receive numbers, then sends each link its
 * running totals when they changed (at most every COST_LIMITS.minIntervalMs) and every 30 minutes.
 *
 * Withdrawals: the keys sent are kept on disk (COSTS_SENT_FILE). What a link no longer gets (folders or
 * prefixes narrowed) is sent again as zeros; when the option is turned off, or the village stops taking
 * numbers, every open day sent before is sent as zeros, then forgotten; a link being removed gets its
 * zeros before it is forgotten (onForgetLinks). Returns `tick` (also called when settings change).
 */
export function startCostPublisher(deps: CostPublisherDeps, every = 60_000) {
  const scanner = deps.scanner ?? new CostScanner();
  const links = deps.links ?? readLinks;
  const doFetch = deps.fetch ?? fetch;
  const clock = deps.now ?? Date.now;
  const st = new Map<string, { lastSent: number; lastKey: string; backoffUntil: number }>();
  const sent = readSent();
  let running = false;

  async function post(link: CloudLink, body: PublicCosts): Promise<Response | null> {
    if (!(await sendableNow(link))) return null; // http:// village: neither the token nor the numbers go out in clear
    try {
      return await doFetch(new URL(COSTS_PATH, link.url), {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${link.token}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(5_000),
        redirect: "error",
      });
    } catch {
      return null;
    }
  }

  async function tick(): Promise<void> {
    if (running) return;
    running = true;
    try {
      const all = links();
      const now = clock();
      // A link that is gone: nothing can be sent to it any more (its zeros went with onForgetLinks).
      let dirty = false;
      for (const id of Object.keys(sent)) {
        if (!all.some((l) => l.id === id)) {
          delete sent[id];
          dirty = true;
        }
      }
      const work = all.filter((l) => sendsCosts(l, deps) || (sent[l.id] ?? []).some((k) => k.day >= firstDay(now)));
      for (const id of [...st.keys()]) if (!work.some((l) => l.id === id)) st.delete(id);
      const targets = work.filter((l) => sendsCosts(l, deps));
      if (targets.length) await scanner.scan(now);
      else scanner.clear(); // nothing to send anywhere: keep nothing in memory either
      for (const link of work) {
        const s = st.get(link.id) ?? { lastSent: 0, lastKey: "", backoffUntil: 0 };
        st.set(link.id, s);
        if (now < s.backoffUntil || now - s.lastSent < COST_LIMITS.minIntervalMs) continue;
        const on = targets.includes(link);
        const days = on ? costDays(scanner.buckets(), { allowed: new Set(deps.prefixes(link.id).map((p) => p.toUpperCase())), scope: link.scope, now }) : [];
        const previous = sent[link.id] ?? [];
        const body = payloadFor(days, previous, now);
        const key = JSON.stringify(body);
        if (!body.days.length) {
          if (previous.length) {
            delete sent[link.id]; // only closed days left: the village no longer replaces them
            dirty = true;
          }
          continue;
        }
        if (key === s.lastKey && now - s.lastSent < 30 * 60_000) continue;
        s.lastSent = now;
        const res = await post(link, body);
        if (res?.ok) {
          s.lastKey = key;
          sent[link.id] = sentAfter(body, days, previous, now);
          dirty = true;
        } else if (!res) s.backoffUntil = now + 60_000;
        else if (res.status === 429) s.backoffUntil = now + (Number(res.headers.get("retry-after")) || 60) * 1000;
        else if (res.status === 404 || res.status === 405) s.backoffUntil = now + 3600_000; // an older village after all
        else s.backoffUntil = now + 10 * 60_000; // 400, 401, 413, 5xx: never retried in a loop
      }
      if (dirty) writeSent(sent);
    } finally {
      running = false;
    }
  }

  /** A link is about to be forgotten: withdraw its open days while its token is still known (best effort). */
  async function forget(gone: CloudLink[]): Promise<void> {
    const now = clock();
    for (const link of gone) {
      const previous = sent[link.id] ?? [];
      const body = payloadFor([], previous, now);
      delete sent[link.id];
      if (body.days.length) await post(link, body);
    }
    writeSent(sent);
  }
  onForgetLinks((gone) => void forget(gone));

  setInterval(() => void tick(), every).unref();
  setTimeout(() => void tick(), 15_000).unref();
  return { tick, forget };
}
