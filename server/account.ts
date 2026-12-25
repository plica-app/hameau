// The account as each linked server describes it (GET /v1/me with the device token), cached so it keeps
// showing offline for a while, with the ticket prefixes and the consumption numbers each server accepts.
//
// Hameau sells nothing and locks nothing: the account is shown only, as the server words it (a short
// label and a link to its own account page). The daemon never interprets a plan, a trial or a limit.
// See docs/spec/publication.md, "GET /v1/me".

import fs from "node:fs";
import type { Account } from "../shared/protocol.ts";
import { TICKET_PREFIX_RE } from "../shared/ticket.ts";
import { readLinks, sendableNow } from "./publish.ts";
import { OWNER_RE } from "./mission-links.ts";
import { isRecord, writeFileAtomic } from "./files.ts";
import { paths } from "./paths.ts";
import { safeVerificationUri } from "./village-url.ts";

const FILE = paths.account();
const REFRESH_MS = 10 * 60_000;
const LABEL_MAX = 60;

export const NO_ACCOUNT: Account = { login: null, label: null, url: null, checkedAt: null };

interface Cached {
  /** key: link id */
  [link: string]: { account: Account; validUntil: number; ticketPrefixes?: string[]; costs?: boolean; missions?: boolean; owner?: string | null };
}

let cache: Cached = load();

/** Only well-formed entries are kept: a `null` file or a hand-edited entry must not crash the daemon. */
export function load(file = FILE): Cached {
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return {};
  }
  if (!isRecord(raw)) return {};
  const out: Cached = {};
  for (const [id, c] of Object.entries(raw)) {
    if (!isRecord(c) || !isRecord(c.account) || typeof c.validUntil !== "number") continue;
    out[id] = c as unknown as Cached[string];
  }
  return out;
}

function save() {
  try {
    // The shared atomic write: an unpredictable temporary name (a fixed `account.json.tmp` could be a
    // planted symlink, or raced by a second daemon), a symlinked file stays a link, always 0600.
    writeFileAtomic(FILE, JSON.stringify(cache, null, 2), { mode: 0o600, force: true });
  } catch {
    /* read-only home: keep it in memory */
  }
}

/** The account to show: the first linked server that describes one, or none. */
export function currentAccount(now = Date.now()): Account {
  for (const l of readLinks()) {
    const c = cache[l.id];
    if (c && c.validUntil >= now && (c.account.login || c.account.label)) return c.account;
  }
  return NO_ACCOUNT;
}

/**
 * The ticket prefixes (Jira project keys) a link's server accepts, from its last good /v1/me.
 * None known, expired, or a server that does not say: empty, so no ticket is sent there.
 */
export function ticketPrefixesFor(linkId: string, now = Date.now()): string[] {
  const c = cache[linkId];
  return c && c.validUntil >= now && Array.isArray(c.ticketPrefixes) ? c.ticketPrefixes : [];
}

/**
 * Whether a link's server takes consumption numbers (POST /v1/costs): it says so in /v1/me. A server
 * that does not say gets nothing (it would refuse an unknown route or field anyway).
 */
export function costsAcceptedBy(linkId: string, now = Date.now()): boolean {
  const c = cache[linkId];
  return !!c && c.validUntil >= now && c.costs === true;
}

/**
 * What a link's server says about missions (docs/spec/missions.md): it serves version 1, and its
 * owner id. Unknown, expired, older than `since` or not said: null, and nothing is asked or announced.
 */
export function missionsMeFor(linkId: string, now = Date.now(), since = 0): { missions: boolean; owner: string | null } | null {
  const c = cache[linkId];
  if (!c || c.validUntil < now) return null;
  // `since`: only an answer the server gave from then on (turning missions on pins what it says now).
  if ((c.account.checkedAt ?? 0) < since) return null;
  return { missions: c.missions === true, owner: typeof c.owner === "string" && OWNER_RE.test(c.owner) ? c.owner : null };
}

interface MeResponse {
  ticketPrefixes?: unknown;
  costs?: unknown;
  missions?: unknown;
  owner?: unknown;
  login?: unknown;
  account?: { label?: unknown; url?: unknown };
  validUntil?: unknown;
}

/** Plain text, one line, bounded: the label is the server's words, shown as is. */
function cleanLabel(x: unknown): string | null {
  if (typeof x !== "string") return null;
  const s = x.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return s ? s.slice(0, LABEL_MAX) : null;
}

export function parse(me: unknown, serverUrl: string, now: number): { account: Account; validUntil: number; ticketPrefixes: string[]; costs: boolean; missions: boolean; owner: string | null } | null {
  if (!isRecord(me)) return null;
  const m = me as MeResponse;
  const prefixes = Array.isArray(m.ticketPrefixes)
    ? [...new Set(m.ticketPrefixes.filter((x): x is string => typeof x === "string").map((x) => x.toUpperCase()).filter((x) => TICKET_PREFIX_RE.test(x)))].slice(0, 200)
    : [];
  const acc = isRecord(m.account) ? (m.account as { label?: unknown; url?: unknown }) : {};
  return {
    ticketPrefixes: prefixes,
    // Protocol version of POST /v1/costs the server understands; only 1 exists.
    costs: m.costs === 1,
    // Missions protocol version the server serves (only 1 exists), and its owner's opaque id.
    missions: m.missions === 1,
    owner: typeof m.owner === "string" && OWNER_RE.test(m.owner) ? m.owner : null,
    account: {
      login: typeof m.login === "string" ? m.login.slice(0, 100) : null,
      label: cleanLabel(acc.label),
      // Same rule as the device flow's page: https://, or the server's own origin when it runs on this machine.
      url: safeVerificationUri(acc.url, serverUrl),
      checkedAt: now,
    },
    // Never trust a far-away date: at most a week of offline use.
    validUntil: Math.min(typeof m.validUntil === "number" ? m.validUntil : now, now + 7 * 24 * 3600_000),
  };
}

/** Asks every linked server; keeps the last good answer when a server can't be reached. */
export async function refreshAccount(): Promise<boolean> {
  const before = JSON.stringify(currentAccount());
  const links = readLinks();
  const now = Date.now();
  await Promise.all(
    links.map(async (l) => {
      if (!(await sendableNow(l))) return; // never send the device token in clear (http:// server)
      try {
        const res = await fetch(new URL("/v1/me", l.url), { headers: { authorization: `Bearer ${l.token}` }, signal: AbortSignal.timeout(8_000), redirect: "error" });
        if (res.status === 401) {
          delete cache[l.id]; // revoked: nothing to show for this link
          return;
        }
        if (!res.ok) return; // 404, 429, 5xx: keep what we had
        const parsed = parse(await res.json(), l.url, now);
        if (parsed) cache[l.id] = parsed;
      } catch {
        /* offline: keep the cached answer until it expires */
      }
    }),
  );
  for (const id of Object.keys(cache)) if (!links.some((l) => l.id === id)) delete cache[id];
  save();
  return JSON.stringify(currentAccount()) !== before;
}

export function startAccountWatch(onChange: () => void) {
  const run = () => void refreshAccount().then((changed) => changed && onChange());
  run();
  setInterval(run, REFRESH_MS);
  return run;
}
