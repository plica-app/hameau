// Publishes a thin snapshot of this building to villages, one way only: the daemon sends, the
// servers never send anything back but HTTP status codes. Off until the machine is linked.
// A machine can be linked to several villages (work, personal…), each with its own scope: only
// agents working in its folders are published there (shared/scope.ts).
//
// What leaves the machine: first names, statuses, orchestrator/pilot flags, a coarse activity
// word, context fill, interns' first names. Only on a link with the "direct" option on (off by
// default): the ticket key found in the branch name, whether and since when an agent waits for a
// human, and its last activity time; and, once the developer agreed to that wording, numbers on what
// the agents consumed per ticket and per day (server/costs.ts). Never the branch name itself. Never mission titles, paths, repositories, messages
// or terminal output. Agent ids are replaced by an HMAC with a local secret.

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import type { Agent, DeviceStartResponse, DeviceTokenResponse, PublicActivity, PublicAgent, PublicBuilding, VillageState } from "../shared/protocol.ts";
import { HOME_SCOPE, describeScope, normalizeScope, type Scope } from "../shared/scope.ts";
import { PUBLISH_LIMITS, PUBLISH_PATH } from "../shared/protocol.ts";
import { allowedKey } from "../shared/ticket.ts";
import { CodedError } from "./errors.ts";
import { inScopeOrWorktree } from "./git.ts";
import { forgetCached, isRecord, readJsonCached, writeFileAtomic } from "./files.ts";
import { cleanBuildingName, defaultBuildingName, looksPersonal } from "./building.ts";
import { checkVillageUrl, safeVerificationUri, villageUrlProblem } from "./village-url.ts";
import { paths } from "./paths.ts";

export const CLOUD_FILE = paths.cloud();

/** One link to a village: its device token, the building name there, and what it may see. */
export interface CloudLink {
  /** Local id of the link (not sent anywhere). */
  id: string;
  url: string;
  token: string;
  /** Building name shown in that village. */
  name: string;
  /** Local secret for the public agent ids (one per link: villages can't cross-match agents). */
  secret: string;
  scope: Scope;
  /** Opt-in: also send each agent's ticket key, why it waits for a human and its last activity. */
  direct?: boolean;
  /**
   * The developer turned `direct` on under its current wording, which also covers consumption
   * numbers per ticket (server/costs.ts). An option turned on before stays without them until the
   * developer confirms again: an earlier consent is never silently widened.
   */
  costs?: boolean;
  /**
   * Missions on this link (docs/spec/missions.md): absent on every link until the person turns them on,
   * on the machine. Read through server/mission-links.ts only, which trusts nothing malformed.
   */
  missions?: unknown;
}

interface CloudFile {
  v: 2;
  links: CloudLink[];
}

const HOME = os.homedir();

const isText = (v: unknown): v is string => typeof v === "string" && v.length > 0;

/**
 * A link without a name never had one chosen: older versions showed the host name there, computed
 * on the fly. It now gets the machine's neutral default (server/building.ts), never the host name.
 */
const nameOf = (v: unknown) => (typeof v === "string" && cleanBuildingName(v)) || defaultBuildingName();

/**
 * Links on disk. The single-link file of older versions keeps its old behavior: the whole home.
 * Anything malformed (null, a number where a string is expected) is skipped, never trusted.
 * A link to an http:// village is kept here (shown, can be removed) but never sent to: see
 * sendable().
 */
export function readLinks(): CloudLink[] {
  // Read on every refresh and publish tick: from disk only when the file changed (server/files.ts).
  const raw = readJsonCached(CLOUD_FILE);
  if (!isRecord(raw)) return []; // no file, unreadable, or not an object: not linked
  if (Array.isArray(raw.links)) {
    return raw.links
      .filter((l): l is Record<string, unknown> => isRecord(l) && isText(l.url) && isText(l.token) && isText(l.secret) && isText(l.id))
      .map((l) => ({
        ...(l as unknown as CloudLink),
        name: nameOf(l.name),
        scope: normalizeScope(l.scope as Scope, HOME),
      }));
  }
  if (isText(raw.url) && isText(raw.token) && isText(raw.secret)) {
    return [{ id: "legacy", url: raw.url, token: raw.token, secret: raw.secret, name: nameOf(raw.name), scope: HOME_SCOPE }];
  }
  return [];
}

/** A link that may receive its token and snapshots: https://, or a village on this machine. */
export const sendable = (link: Pick<CloudLink, "url">) => villageUrlProblem(link.url) === null;

/** Same, resolving a *.localhost name first: what every sender calls right before sending. */
export const sendableNow = async (link: Pick<CloudLink, "url">) => (await checkVillageUrl(link.url)) === null;

function writeLinks(links: CloudLink[]) {
  if (!links.length) {
    fs.rmSync(CLOUD_FILE, { force: true });
    forgetCached(CLOUD_FILE);
    return;
  }
  // Holds device tokens: private, whatever the file was before.
  writeFileAtomic(CLOUD_FILE, JSON.stringify({ v: 2, links } satisfies CloudFile, null, 2) + "\n", { mode: 0o600, force: true });
}

/** Agents a link may publish: in its scope, a worktree counting as its main checkout; their interns follow them. */
export function scoped(agents: Agent[], scope: Scope): Agent[] {
  return agents.filter((a) => inScopeOrWorktree(a.cwd, scope, HOME));
}

/** Coarse activity word from a tool line ("Bash · npm test" -> "test"). */
export function activityOf(doing: string | null | undefined, status: Agent["status"]): PublicActivity | null {
  if (status === "blocked") return "ask";
  if (!doing || status !== "working") return null;
  const [tool = "", rest = ""] = doing.split(" · ");
  if (/^(Read|NotebookRead)$/.test(tool)) return "read";
  if (/^(Grep|Glob|LS|WebSearch)$/.test(tool)) return "search";
  if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(tool) || doing === "rédige") return "write";
  if (/^WebFetch$/.test(tool)) return "web";
  if (/^mcp__/.test(tool)) return "mcp";
  if (tool === "Bash") {
    if (/\b(test|tests|vitest|jest|pytest|spec|playwright|e2e)\b/i.test(rest)) return "test";
    if (/\b(git|commit|push|merge|rebase|gh)\b/i.test(rest)) return "git";
    if (/\b(npm|pnpm|yarn|build|install|tsc|lint|cargo|make)\b/i.test(rest)) return "build";
  }
  return null;
}

const clip = (s: string, n: number) => s.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, n);

/** Last activity is rounded down to this before it leaves the machine. */
export const ACTIVE_RESOLUTION_MS = 5 * 60_000;

/** What the last send to each link got back when it was refused (HTTP status), until it works again. */
const refused = new Map<string, number>();

/**
 * `ticketPrefixes`: the Jira project keys the village said it knows (see account.ts). A ticket is
 * sent only when its prefix is in it, and the wait and the last activity only with a ticket.
 */
export function toBuilding(
  agents: Agent[],
  cfg: Pick<CloudLink, "name" | "secret" | "direct"> & { ticketPrefixes?: string[] },
  now = Date.now(),
): PublicBuilding {
  const allowed = new Set(cfg.direct ? (cfg.ticketPrefixes ?? []).map((p) => p.toUpperCase()) : []);
  const pid = (id: string) => crypto.createHmac("sha256", cfg.secret).update(id).digest("base64url").slice(0, 16);
  // A manager outside the scope isn't published: don't point at it.
  const published = new Set(agents.slice(0, PUBLISH_LIMITS.maxAgents).map((a) => a.id));
  return {
    v: 1,
    name: clip(cfg.name, PUBLISH_LIMITS.maxNameLength),
    at: now,
    agents: agents.slice(0, PUBLISH_LIMITS.maxAgents).map(
      (a): PublicAgent => ({
        id: pid(a.id),
        first: clip(a.first, PUBLISH_LIMITS.maxFirstLength),
        status: a.status,
        pinned: a.pinned,
        control: a.control,
        activity: activityOf(a.meta?.doing, a.status),
        context: a.meta?.context ? Math.min(1, Math.max(0, a.meta.context.used / a.meta.context.max)) : null,
        interns: a.interns.slice(0, PUBLISH_LIMITS.maxInterns).map((i) => ({ id: pid(`sub:${i.id}`), first: clip(i.first, PUBLISH_LIMITS.maxFirstLength), finished: i.finished })),
        // Teams travel as opaque ids (the name may give a client away); the village labels them.
        ...(a.team ? { team: pid(`team:${a.team.toLowerCase()}`) } : {}),
        ...(a.managerId && published.has(a.managerId) ? { manager: pid(a.managerId) } : {}),
        // Opt-in per link: the ticket key (never the branch), the wait and the last activity.
        ...(allowedKey(a.tickets?.length ? a.tickets : a.ticket, allowed)
          ? {
              ticket: allowedKey(a.tickets?.length ? a.tickets : a.ticket, allowed)!,
              wait: a.wait ?? null,
              activeAt: typeof a.activeAt === "number" ? Math.floor(a.activeAt / ACTIVE_RESOLUTION_MS) * ACTIVE_RESOLUTION_MS : null,
            }
          : {}),
      }),
    ),
  };
}

/** Per link: sends on change (at most every minIntervalMs) and as a heartbeat every 30 s. */
export function startPublisher(getAgents: () => Agent[], getTicketPrefixes: (linkId: string) => string[] = () => []) {
  const st = new Map<string, { lastSent: number; lastKey: string; backoffUntil: number; warned: boolean }>();

  const warnedInsecure = new Set<string>();
  async function send(link: CloudLink) {
    if (!(await sendableNow(link))) {
      if (!warnedInsecure.has(link.id)) console.error(`village ${link.url} : ${villageUrlProblem(link.url)} — rien n'y est envoyé, relie la machine en https://`);
      warnedInsecure.add(link.id);
      return;
    }
    const s = st.get(link.id) ?? { lastSent: 0, lastKey: "", backoffUntil: 0, warned: false };
    st.set(link.id, s);
    const now = Date.now();
    if (now < s.backoffUntil || now - s.lastSent < PUBLISH_LIMITS.minIntervalMs) return;
    const building = toBuilding(scoped(getAgents(), link.scope), { ...link, ticketPrefixes: link.direct ? getTicketPrefixes(link.id) : [] }, now);
    const key = JSON.stringify({ ...building, at: 0 });
    if (key === s.lastKey && now - s.lastSent < 30_000) return;
    s.lastSent = now;
    try {
      const res = await fetch(new URL(PUBLISH_PATH, link.url), {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${link.token}` },
        body: JSON.stringify(building),
        signal: AbortSignal.timeout(5_000),
        redirect: "error", // a redirect could carry the token elsewhere, or to http://
      });
      if (res.status === 401) refused.set(link.id, 401);
      if (res.status === 429) s.backoffUntil = now + (Number(res.headers.get("retry-after")) || 10) * 1000;
      else if (res.status === 401) {
        s.backoffUntil = now + 10 * 60_000;
        if (!s.warned) console.error(`village ${link.url} : jeton refusé, relie à nouveau la machine`);
        s.warned = true;
      } else if (res.ok) {
        s.lastKey = key;
        s.warned = false;
        refused.delete(link.id);
      } else {
        // Refused (400 invalid payload…): shown in the settings with its status only, never the payload.
        refused.set(link.id, res.status);
        s.backoffUntil = now + 30_000;
      }
    } catch {
      s.backoffUntil = now + 15_000;
    }
  }

  const tick = () => {
    for (const link of readLinks()) void send(link);
  };
  setInterval(tick, 5_000).unref();
  return { changed: tick };
}

// ---------------------------------------------------------------------------
// Linking this machine (device authorization, RFC 8628 style)
// ---------------------------------------------------------------------------

// There is no default server: Hameau knows none. Linking a machine takes the address the person gives
// (the Bureau's field, or `hameau link <url>`); without a link, nothing leaves the machine.

/** Why the address given to link a machine can't be used, or null. */
export function serverUrlMissing(raw: unknown): string | null {
  return typeof raw === "string" && raw.trim() ? null : "donne l'adresse du serveur d'équipe (https://…) : Hameau n'en connaît aucune par défaut";
}

let pending: VillageState["pending"] = null;
let lastError: string | null = null;
let attempt = 0;
const EXPIRED = "code expiré, recommence";

/** Where this machine stands, for the UI. `agents` gives how many each link publishes now. */
export function villageState(agents: Agent[]): VillageState {
  if (pending && pending.expiresAt < Date.now()) pending = null;
  return {
    links: readLinks().map((l) => ({
      id: l.id,
      url: l.url,
      name: l.name,
      scope: l.scope,
      direct: l.direct === true,
      costs: l.direct === true && l.costs === true,
      refused: refused.get(l.id) ?? null,
      published: scoped(agents, l.scope).length,
      ...(sendable(l) ? {} : { insecure: true }),
      ...(looksPersonal(l.name, os.hostname(), os.userInfo().username) ? { personalName: true } : {}),
    })),
    pending,
    error: lastError,
    errorCode: lastError === EXPIRED ? "codeExpired" : null,
  };
}

/**
 * Links this machine to a village: asks it for a code, then waits for the user to enter it on the
 * site (in the background). `onChange` is called whenever villageState() changes.
 */
export async function startLogin(url: string, name: string, scope: Scope, onChange: () => void): Promise<{ code: string; uri: string }> {
  const insecure = await checkVillageUrl(url);
  if (insecure) throw new CodedError(insecure, "insecureVillage");
  const me = ++attempt;
  lastError = null;
  const start = await fetch(new URL("/v1/device/start", url), { method: "POST", signal: AbortSignal.timeout(10_000), redirect: "error" });
  if (!start.ok) throw new Error(`le village refuse (${start.status})`);
  const d = (await start.json()) as DeviceStartResponse;
  // A village could send `javascript:…` or a page elsewhere: only https://, or http:// on the
  // village's own local development host.
  const uri = safeVerificationUri(d.verification_uri_complete, url) ?? safeVerificationUri(d.verification_uri, url);
  if (!uri) throw new CodedError("le village donne une adresse de vérification refusée (https:// attendu)", "badVerificationUri");
  pending = { code: d.user_code, uri, url, name, expiresAt: Date.now() + d.expires_in * 1000 };
  onChange();

  void (async () => {
    let interval = Math.max(d.interval, 2) * 1000;
    while (me === attempt && pending && Date.now() < pending.expiresAt) {
      await new Promise((r) => setTimeout(r, interval));
      if (me !== attempt) return; // cancelled or restarted
      try {
        const res = await fetch(new URL("/v1/device/token", url), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ device_code: d.device_code }),
          signal: AbortSignal.timeout(10_000),
          redirect: "error",
        });
        const body = (await res.json().catch(() => ({}))) as DeviceTokenResponse;
        if (body.token) {
          const link: CloudLink = {
            id: crypto.randomBytes(6).toString("base64url"),
            url,
            token: body.token,
            name,
            secret: crypto.randomBytes(32).toString("base64url"),
            scope: normalizeScope(scope, HOME),
          };
          writeLinks([...readLinks(), link]);
          pending = null;
          onChange();
          return;
        }
        if (body.error === "slow_down") interval += 5000;
        else if (body.error !== "authorization_pending") {
          lastError = body.error === "expired_token" ? EXPIRED : body.error || `erreur ${res.status}`;
          break;
        }
      } catch {
        /* network hiccup: try again at the next tick */
      }
    }
    if (me !== attempt) return;
    if (!lastError && pending) lastError = EXPIRED;
    pending = null;
    onChange();
  })();
  return { code: d.user_code, uri };
}

export function cancelLogin() {
  attempt++;
  pending = null;
}

/** Called with the links about to be forgotten, while their tokens are still known (server/costs.ts withdraws there). */
const forgetHooks: ((links: CloudLink[]) => void)[] = [];
export function onForgetLinks(fn: (links: CloudLink[]) => void) {
  forgetHooks.push(fn);
}

/** Forgets a link (or every link): nothing is published there anymore. */
export function logout(linkId?: string) {
  if (!linkId) cancelLogin();
  lastError = null;
  const links = readLinks();
  const gone = linkId ? links.filter((l) => l.id === linkId) : links;
  for (const fn of forgetHooks) {
    try {
      fn(gone);
    } catch {
      /* a withdrawal must never block forgetting a link */
    }
  }
  writeLinks(linkId ? links.filter((l) => l.id !== linkId) : []);
}

/** Renames the building in one village (published at the next send). */
export function renameLink(linkId: string, name: string): string {
  const clean = cleanBuildingName(name);
  if (!clean) throw new CodedError("nom vide", "nameEmpty");
  const links = readLinks();
  const link = links.find((l) => l.id === linkId);
  if (!link) throw new CodedError("liaison inconnue", "unknownLink");
  link.name = clean;
  if (link.id === "legacy") link.id = crypto.randomBytes(6).toString("base64url");
  writeLinks(links);
  return clean;
}

/**
 * Changes one link and saves every link. The single-link file of older versions gets an id of its own.
 * Throws unknownLink when the link is gone.
 */
export function updateLink(linkId: string, change: (link: CloudLink) => void): CloudLink {
  const links = readLinks();
  const link = links.find((l) => l.id === linkId);
  if (!link) throw new CodedError("liaison inconnue", "unknownLink");
  change(link);
  if (link.id === "legacy") link.id = crypto.randomBytes(6).toString("base64url");
  writeLinks(links);
  return link;
}

export function setScope(linkId: string, scope: Scope): Scope {
  const links = readLinks();
  const link = links.find((l) => l.id === linkId);
  if (!link) throw new CodedError("liaison inconnue", "unknownLink");
  link.scope = normalizeScope(scope, HOME);
  if (link.id === "legacy") link.id = crypto.randomBytes(6).toString("base64url");
  writeLinks(links);
  return link.scope;
}

/**
 * Turns the live option (ticket key, wait, consumption numbers) on or off for one village. Turning it
 * on is agreeing to its current wording: it also confirms the consumption numbers.
 */
export function setDirect(linkId: string, direct: boolean): boolean {
  const links = readLinks();
  const link = links.find((l) => l.id === linkId);
  if (!link) throw new CodedError("liaison inconnue", "unknownLink");
  link.direct = direct;
  link.costs = direct;
  if (link.id === "legacy") link.id = crypto.randomBytes(6).toString("base64url");
  writeLinks(links);
  return direct;
}

/** For the command line: starts the flow and waits until it ends. */
export async function login(url: string, name: string, scope: Scope, log: (s: string) => void): Promise<void> {
  const before = readLinks().length;
  await new Promise<void>((resolve, reject) => {
    let shown = false;
    startLogin(url, name, scope, () => {
      const v = villageState([]);
      if (v.pending && !shown) {
        shown = true;
        log(`Ouvre ${v.pending.uri} et entre le code : ${v.pending.code}`);
      } else if (!v.pending && v.links.length > before) {
        log(`Machine reliée : « ${name} » publiera ${describeScope(normalizeScope(scope, HOME))}.`);
        resolve();
      } else if (!v.pending && v.error) reject(new Error(v.error));
    }).catch(reject);
  });
}
