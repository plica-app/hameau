// POST /v1/capabilities (docs/spec/missions.md): what the person allowed on a link, so the server's
// screen only offers launches the machine would take. MI-4 (PLIC-24).
//
// - Sent only after the local opt-in (server/mission-links.ts), to an https:// link whose last good
//   /v1/me says `missions: 1` with the pinned owner. Sent when it changes, when missions are turned on,
//   and at least every 6 hours while on.
// - Withdrawn (`"workspaces": []`) when missions are turned off, the machine's switch is on, the owner
//   changed, the last workspace is removed, or the link is removed (while its token is still known).
//   Until a withdrawal gets a 2xx, the link stays marked `announced` on disk and it is sent again.
// - The body is built field by field: an opaque id, the local label, prefixes, tools, Francois yes/no.
//   Never a path, a folder name, a tool version or an account name.

import os from "node:os";
import { CAPABILITIES_PATH, CAPABILITY_LIMITS, type MissionProvider, type PublicCapabilities, type PublicCapabilityWorkspace } from "../shared/protocol.ts";
import { missionsOf, missionsOn, missionsUrlOk, readMachine, setAnnounced, checkOwner, workspaceInLinkScope, type MissionsMe } from "./mission-links.ts";
import type { ToolsFound } from "./mission-tools.ts";
import { onForgetLinks, readLinks, type CloudLink } from "./publish.ts";
import { launchSupported } from "./mission-route.ts";

/**
 * Francois takes missions right now (open question 9: announce `true` only when it does). The daemon
 * passes `francois`, the last answer of Francois's checked pipe (server/francois.ts); without it, no
 * workspace is announced with Francois.
 */
export function francoisAnswers(): boolean {
  return false;
}

/** The tools Francois launches for a mission today (it refuses the others): Claude Code only. */
export const FRANCOIS_LAUNCHES: readonly MissionProvider[] = ["claude"];

/**
 * A tool is offered only when a request for it would really be launched: installed, and launched by Hameau on this
 * platform (server/mission-route.ts, launchSupported) or, for a workspace announced with Francois, by Francois.
 * Anything else would only be refused `unsupported`, and use up one of the server's requests.
 */
export function offered(p: MissionProvider, tools: ToolsFound, viaFrancois: boolean, platform: NodeJS.Platform): boolean {
  if (tools[p]?.installed !== true) return false;
  return viaFrancois ? FRANCOIS_LAUNCHES.includes(p) : launchSupported(p, platform);
}

/** The body for one link, or null when missions are not to be announced there (then `[]` if announced). */
export function capabilitiesFor(link: CloudLink, tools: ToolsFound, opts: { home?: string; francois?: () => boolean; platform?: NodeJS.Platform } = {}): PublicCapabilities {
  const home = opts.home ?? os.homedir();
  const platform = opts.platform ?? process.platform;
  const francois = (opts.francois ?? francoisAnswers)();
  const workspaces: PublicCapabilityWorkspace[] = [];
  for (const w of missionsOf(link).workspaces) {
    // The link's folders may have been narrowed since: a workspace outside them is not offered.
    if (!workspaceInLinkScope(w.path, link, home)) continue;
    const viaFrancois = w.francois && francois;
    const providers = w.providers.filter((p: MissionProvider) => offered(p, tools, viaFrancois, platform));
    if (!providers.length) continue; // minItems 1: one bad item would get the whole body refused
    workspaces.push({ id: w.id, label: w.label, prefixes: [...w.prefixes], providers, francois: viaFrancois });
    if (workspaces.length >= CAPABILITY_LIMITS.maxWorkspaces) break;
  }
  return { v: 1, workspaces };
}

/** Missions may be announced on this link now: on, https://, server serves them, same owner. */
export function announces(link: CloudLink, me: MissionsMe | null, machine = readMachine()): boolean {
  const m = missionsOf(link);
  return missionsOn(link, machine) && !!me?.missions && !!me.owner && me.owner === m.owner;
}

export interface CapabilityDeps {
  me: (linkId: string) => MissionsMe | null;
  tools: () => ToolsFound;
  links?: () => CloudLink[];
  fetch?: typeof fetch;
  now?: () => number;
  home?: string;
  francois?: () => boolean;
  platform?: NodeJS.Platform;
}

/**
 * Per link: announces, or withdraws what was announced. Returns `tick` (called by every setting that
 * changes missions) and `forget` (a link about to be removed).
 */
export function startCapabilityPublisher(d: CapabilityDeps, every = 60_000) {
  const links = d.links ?? readLinks;
  const doFetch = d.fetch ?? fetch;
  const clock = d.now ?? Date.now;
  const st = new Map<string, { lastKey: string; lastSent: number; backoffUntil: number }>();
  let running = false;

  async function post(link: CloudLink, body: PublicCapabilities): Promise<Response | null> {
    // https:// only, no loopback exception: nothing about missions goes out in clear.
    if (!missionsUrlOk(link.url)) return null;
    const text = JSON.stringify(body);
    if (Buffer.byteLength(text) > CAPABILITY_LIMITS.maxBodyBytes) return null;
    try {
      return await doFetch(new URL(CAPABILITIES_PATH, link.url), {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${link.token}` },
        body: text,
        signal: AbortSignal.timeout(5_000),
        redirect: "error",
      });
    } catch {
      return null;
    }
  }

  let again = false;
  async function tick(): Promise<void> {
    // A setting changed while a pass runs: one more pass right after, never two at once.
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      const all = links();
      for (const id of [...st.keys()]) if (!all.some((l) => l.id === id)) st.delete(id);
      const now = clock();
      for (let link of all) {
        const me = d.me(link.id);
        // Another owner in /v1/me: the link belongs to someone else now, missions go off and are withdrawn.
        if (missionsOf(link).on && checkOwner(link.id, me?.owner ?? null)) link = links().find((l) => l.id === link.id) ?? link;
        const on = announces(link, me);
        const m = missionsOf(link);
        if (!on && !m.announced) continue; // nothing to say, nothing was said
        const body: PublicCapabilities = on ? capabilitiesFor(link, d.tools(), { home: d.home, francois: d.francois, platform: d.platform }) : { v: 1, workspaces: [] };
        const key = JSON.stringify(body);
        const s = st.get(link.id) ?? { lastKey: "", lastSent: 0, backoffUntil: 0 };
        st.set(link.id, s);
        if (now < s.backoffUntil) continue;
        if (key === s.lastKey && now - s.lastSent < CAPABILITY_LIMITS.everyMs && (body.workspaces.length > 0 || !m.announced)) continue;
        // Something may be on the server from the moment it is sent: recorded before.
        if (body.workspaces.length) setAnnounced(link.id, true);
        s.lastSent = now;
        const res = await post(link, body);
        if (res?.ok) {
          s.lastKey = key;
          s.backoffUntil = 0;
          if (!body.workspaces.length) setAnnounced(link.id, false);
        } else if (!res) s.backoffUntil = now + 60_000;
        else if (res.status === 429) s.backoffUntil = now + Math.max(1, Number(res.headers.get("retry-after")) || 60) * 1000;
        else if (res.status === 404 || res.status === 405) s.backoffUntil = now + 3600_000;
        else s.backoffUntil = now + 10 * 60_000;
      }
    } finally {
      running = false;
    }
    if (again) {
      again = false;
      await tick();
    }
  }

  /** A link is about to be removed: withdraw what it announced while its token is still known (best effort). */
  async function forget(gone: CloudLink[]): Promise<void> {
    for (const link of gone) {
      if (missionsOf(link).announced) await post(link, { v: 1, workspaces: [] });
      st.delete(link.id);
    }
  }
  onForgetLinks((gone) => void forget(gone));

  if (every > 0) {
    setInterval(() => void tick(), every).unref();
    setTimeout(() => void tick(), 10_000).unref();
  }
  return { tick, forget };
}
