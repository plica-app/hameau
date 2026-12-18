// POST /api/action: an allowlist, not a generic proxy. Each action checks its own parameters; only
// these reach herdr, the hooks installer or the village link.

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { markSeen, renameAgent } from "./roster.ts";
import { setBrand } from "./brand.ts";
import { setStoredLang } from "./lang.ts";
import { ConfigUnreadable } from "./config.ts";
import { codeOf } from "./errors.ts";
import { installHooks, uninstallAllHooks } from "./sources/hooks.ts";
import { logout, serverUrlMissing, renameLink, setDirect, setScope, startLogin } from "./publish.ts";
import { checkVillageUrl } from "./village-url.ts";
import { disableMissions, enableMissions, findLink, removeWorkspace, setHalted, setLimits, setWorkspace, type MissionsMe } from "./mission-links.ts";
import { MISSIONS_CONSENT, MISSIONS_CONSENT_VERSION } from "../shared/missions-consent.ts";
import { cleanBuildingName, defaultBuildingName } from "./building.ts";
import { normalizeScope, unreadableFolders, type Scope } from "../shared/scope.ts";
import { expandHome } from "./paths.ts";
import { BadRequest, str } from "./http.ts";
import type { Live } from "./live.ts";
import type { LocalAuth } from "./auth.ts";
import type { Host } from "./sources/types.ts";
import { isLang, type Action, type Agent, type MissionJournalEntry } from "../shared/protocol.ts";

export interface ActionDeps {
  host: Host;
  live: Live;
  auth: LocalAuth;
  /** The hook script copied by "Installer les hooks". */
  hookSource: string;
  /** Re-sends the consumption numbers now (a narrowed scope or a turned-off option withdraws them). */
  costsTick: () => void;
  /** Asks the village for the plan now. */
  refreshAccount: () => void;
  /** Announces or withdraws missions capabilities now (server/capabilities.ts). */
  capabilitiesTick?: () => void;
  /** A link's /v1/me as the server says it right now (asked again), for turning missions on. */
  missionsMe?: (linkId: string) => Promise<MissionsMe | null>;
  /** The missions inbox (server/mission-inbox.ts): the Bureau's card, the journal, revocations. */
  missionsInbox?: {
    refuse: (card: string) => boolean;
    /** Start on the Bureau's card, from one of its views, with the fingerprint of the plan it showed (MI-7). */
    start?: (card: string, fingerprint: string, view: string) => boolean;
    /** A view of the Bureau has the card in view, or not anymore: Start from that view counts its wait from this. */
    seen?: (card: string, view: string, visible: boolean) => boolean;
    journal: (link?: string) => MissionJournalEntry[];
    /** A setting changed: a card it concerns closes (`refused revoked`). */
    sync: () => void;
    /** Missions turned on again by the person: the lockout counters start over. */
    reset: (link: string) => void;
  };
}

/** The id a view of the Bureau draws for a card it shows. */
function viewId(v: unknown): string {
  if (typeof v !== "string" || !/^[A-Za-z0-9_-]{8,64}$/.test(v)) throw new BadRequest("view must be 8 to 64 of A-Z a-z 0-9 _ -");
  return v;
}

/** A link given by id or by address (the `hameau` command takes either). */
function linkId(ref: string): string {
  const link = findLink(ref);
  if (!link) throw new BadRequest(`liaison inconnue : ${ref}`, "unknownLink");
  return link.id;
}

/** A missions setting: refused with its code (the interface translates it), then announced at once. */
function mission<T>(d: ActionDeps, change: () => T): T {
  let out: T;
  try {
    out = change();
  } catch (e) {
    throw new BadRequest((e as Error).message, ...codeOf(e));
  }
  d.capabilitiesTick?.(); // also looks for the tools again
  d.missionsInbox?.sync(); // missions off, a workspace removed, the switch: the card concerned closes
  d.live.schedule(0);
  return out;
}

/** The agent, if the daemon can do `cap` with it. */
export function agentWith(live: Live, id: string, cap: keyof Agent["caps"]): Agent {
  const a = live.state.agents.find((x) => x.id === id);
  if (!a) throw new BadRequest(`agent inconnu : ${id}`, "unknownAgent", { id });
  if (!a.caps[cap]) throw new BadRequest(`${a.first} est en lecture seule (session lancée hors d'un hôte que Hameau pilote)`, "readOnly", { first: a.first });
  return a;
}

function expandDir(raw: string): string {
  const dir = path.resolve(expandHome(raw));
  let st: fs.Stats;
  try {
    st = fs.statSync(dir);
  } catch {
    throw new BadRequest(`dossier introuvable : ${raw}`, "noFolder", { path: raw });
  }
  if (!st.isDirectory()) throw new BadRequest(`ce n'est pas un dossier : ${raw}`, "notFolder", { path: raw });
  return dir;
}

/** The folders asked for. One that can't be understood is refused, never dropped in silence. */
function scopeFrom(raw: unknown): Scope {
  const scope = raw as Partial<Scope> | null | undefined;
  const [bad] = unreadableFolders(scope, os.homedir());
  if (bad !== undefined) throw new BadRequest(`dossier non accepté : ${bad}`, "scopeFolder", { path: bad });
  return normalizeScope(scope, os.homedir());
}

/**
 * A setting kept in config.json. A file that cannot be read is never replaced (server/config.ts):
 * the action is refused with a code the interface translates, instead of failing as a server error.
 */
function saved<T>(save: () => T): T {
  try {
    return save();
  } catch (e) {
    if (e instanceof ConfigUnreadable) throw new BadRequest(e.message, ...codeOf(e));
    throw e;
  }
}

export async function runAction(d: ActionDeps, body: Partial<Action> & Record<string, unknown>) {
  const { host, live } = d;
  const scheduleRefresh = live.schedule;
  switch (body.action) {
    case "prompt":
      return host.prompt(agentWith(live, str(body.agent, "agent"), "prompt").id, str(body.text, "text"));
    case "keys": {
      const keys = body.keys;
      if (!Array.isArray(keys) || !keys.every((k) => typeof k === "string")) throw new BadRequest("keys must be string[]");
      return host.keys(agentWith(live, str(body.agent, "agent"), "keys").id, keys);
    }
    case "focus":
      return host.focus(agentWith(live, str(body.agent, "agent"), "focus").id);
    case "set_name":
      try {
        renameAgent(str(body.key, "key"), str(body.name, "name"));
      } catch (e) {
        throw new BadRequest((e as Error).message, ...codeOf(e));
      }
      scheduleRefresh();
      return { ok: true };
    case "mark_seen": {
      const ok = markSeen(live.rawAgents, str(body.agent, "agent"));
      if (ok) scheduleRefresh();
      return { ok };
    }
    case "hire": {
      const cwd = expandDir(str(body.cwd, "cwd"));
      const name = typeof body.name === "string" ? body.name.replace(/[^\p{L}\p{N} _.-]/gu, "").trim().slice(0, 32) : "";
      const prompt = typeof body.prompt === "string" && body.prompt.trim() ? body.prompt : undefined;
      const token = `hire:${crypto.randomBytes(9).toString("base64url")}`;
      const id = await host.hire({ cwd, name: name || undefined, prompt, env: { HAMEAU_AGENT_ID: token } });
      live.hire(id, token);
      scheduleRefresh(0);
      return { id };
    }
    case "hooks": {
      if (body.install === true) {
        const backup = installHooks(d.hookSource);
        scheduleRefresh(0);
        return { installed: true, backup };
      }
      const removals = uninstallAllHooks();
      scheduleRefresh(0);
      const failed = removals.find((r) => r.error);
      if (failed) throw failed.error;
      const removed = removals.some((r) => r.removed);
      return { installed: false, removed };
    }
    case "village_login": {
      const missing = serverUrlMissing(body.url);
      if (missing) throw new BadRequest(missing, "serverUrlMissing");
      const url = (body.url as string).trim();
      // The device token and every snapshot go there: never in clear over the network.
      const insecure = await checkVillageUrl(url);
      if (insecure) throw new BadRequest(insecure, "insecureVillage");
      // Never the host or user name by default: it is published (see server/building.ts).
      const name = (typeof body.name === "string" && cleanBuildingName(body.name)) || defaultBuildingName();
      const scope = scopeFrom(body.scope);
      if (!scope.include.length) throw new BadRequest("choisis au moins un dossier à publier", "scopeEmpty");
      return startLogin(url, name, scope, () => {
        scheduleRefresh(0);
        d.refreshAccount(); // a new link brings its account
      });
    }
    case "village_logout":
      logout(str(body.link, "link"));
      scheduleRefresh(0);
      return { ok: true };
    case "rotate_token": {
      // "Déconnecter tous les navigateurs": every session dies, this one included.
      d.auth.rotate();
      return { ok: true };
    }
    case "village_rename": {
      try {
        const name = renameLink(str(body.link, "link"), str(body.name, "name"));
        scheduleRefresh(0);
        return { name };
      } catch (e) {
        throw new BadRequest((e as Error).message, ...codeOf(e));
      }
    }
    case "village_scope": {
      const wanted = scopeFrom(body.scope);
      try {
        const scope = setScope(str(body.link, "link"), wanted);
        scheduleRefresh(0);
        d.costsTick(); // folders narrowed: what they no longer cover is withdrawn
        d.capabilitiesTick?.(); // and a missions folder outside them is no longer offered
        d.missionsInbox?.sync(); // a card whose folder left them closes
        return { scope };
      } catch (e) {
        throw new BadRequest((e as Error).message, ...codeOf(e));
      }
    }
    case "village_direct": {
      try {
        const direct = setDirect(str(body.link, "link"), body.direct === true);
        scheduleRefresh(0);
        d.costsTick(); // turned off: the open days already sent are withdrawn
        if (direct) d.refreshAccount(); // the allow-list of ticket prefixes comes with /v1/me
        return { direct };
      } catch (e) {
        throw new BadRequest((e as Error).message, ...codeOf(e));
      }
    }
    case "set_brand": {
      const name = saved(() => setBrand(typeof body.name === "string" ? body.name : ""));
      scheduleRefresh(0);
      return { brand: name };
    }
    case "set_lang": {
      // Only the two languages the interface has: the value goes into the page the service serves.
      if (!isLang(body.lang)) throw new BadRequest("lang must be \"fr\" or \"en\"", "badLang");
      const lang = saved(() => setStoredLang(body.lang));
      scheduleRefresh(0); // every open window follows through the state stream
      return { lang };
    }
    // Missions (docs/spec/missions.md): local settings only. The daemon listens on this machine only
    // (loopback, its socket or pipe): no server can reach these. None takes the token alone, and Start, the
    // folders and the limits take the Bureau's session only (server/action-proofs.ts).
    case "missions_consent":
      // The wording to show before turning missions on, and its version (the `hameau` command).
      return { version: MISSIONS_CONSENT_VERSION, text: MISSIONS_CONSENT };
    case "missions_enable": {
      const link = linkId(str(body.link, "link"));
      const consent = typeof body.consent === "number" ? body.consent : -1;
      // The owner to pin is the one the server gives now, not an old cached answer.
      const me = d.missionsMe ? await d.missionsMe(link) : null;
      const m = mission(d, () => enableMissions(link, consent, me));
      if (m.on) d.missionsInbox?.reset(link);
      return { on: m.on };
    }
    case "missions_disable": {
      const link = linkId(str(body.link, "link"));
      const m = mission(d, () => disableMissions(link));
      return { on: m.on };
    }
    case "missions_workspace": {
      const link = str(body.link, "link");
      const ws = mission(d, () =>
        setWorkspace(link, {
          workspace: typeof body.workspace === "string" ? body.workspace : undefined,
          path: typeof body.path === "string" ? body.path : undefined,
          label: typeof body.label === "string" ? body.label : undefined,
          prefixes: body.prefixes,
          providers: body.providers,
          francois: body.francois,
        }),
      );
      return { workspace: ws.id, label: ws.label };
    }
    case "missions_workspace_remove": {
      const link = str(body.link, "link");
      const id = str(body.workspace, "workspace");
      mission(d, () => removeWorkspace(link, id));
      return { ok: true };
    }
    case "missions_halt": {
      if (typeof body.halted !== "boolean") throw new BadRequest("halted must be a boolean");
      const halted = body.halted;
      const m = mission(d, () => setHalted(halted));
      return { halted: m.halted };
    }
    case "missions_limits": {
      const limits = mission(d, () => setLimits({ sessions: body.sessions, cardsPerHour: body.cardsPerHour, refusals: body.refusals }));
      return { limits };
    }
    case "missions_card_start": {
      // Start on the Bureau's card (MI-7): only with the fingerprint of the plan that card showed. The
      // launcher resolves the plan again and launches only if nothing changed. No folder, prompt or argument
      // is taken from here: the card id and the fingerprint only.
      const card = str(body.card, "card");
      const fp = str(body.fingerprint, "fingerprint");
      if (!/^[0-9a-f]{64}$/.test(fp)) throw new BadRequest("fingerprint must be 64 hex characters");
      const done = d.missionsInbox?.start?.(card, fp, viewId(body.view)) ?? false;
      d.live.schedule(0);
      return { started: done };
    }
    case "missions_card_seen": {
      // Only the Bureau sends it (server/action-proofs.ts): the card is on screen, in a page that is visible.
      const card = str(body.card, "card");
      if (typeof body.visible !== "boolean") throw new BadRequest("visible must be a boolean");
      return { seen: d.missionsInbox?.seen?.(card, viewId(body.view), body.visible) ?? false };
    }
    case "missions_card_refuse": {
      // Refuse on the Bureau's card: nothing starts.
      const card = str(body.card, "card");
      const done = d.missionsInbox?.refuse(card) ?? false;
      d.live.schedule(0);
      return { refused: done };
    }
    case "missions_journal": {
      const link = typeof body.link === "string" ? linkId(body.link) : undefined;
      return { entries: d.missionsInbox?.journal(link) ?? [] };
    }
    default:
      throw new BadRequest(`unknown action: ${String(body.action)}`);
  }
}
