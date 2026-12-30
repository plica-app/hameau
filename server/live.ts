// The live state: what the sources report (herdr, Claude Code hooks), turned into neutral agents,
// refreshed on every host event, hook and poll tick. One refresh at a time; a change is pushed to
// whoever listens (the event streams, the village publisher).

import os from "node:os";
import { paths } from "./paths.ts";
import { conversationMeta } from "./transcripts.ts";
import { loadBoards } from "./missions.ts";
import { applyRoster, nameSubagents } from "./roster.ts";
import { listSubagents } from "./subagents.ts";
import { buildAgents, buildBoard } from "./agents.ts";
import { currentAccount } from "./account.ts";
import { PROTOCOL_VERSION } from "../shared/protocol.ts";
import { brand, brandIsDefault } from "./brand.ts";
import { storedLang } from "./lang.ts";
import { hooksInstalled, hooksLastEventAt } from "./sources/hooks.ts";
import { mergeHooks } from "./sources/merge.ts";
import { outdatedHookScripts } from "./sources/install.ts";
import { readLinks, villageState } from "./publish.ts";
import type { Host, RawAgent } from "./sources/types.ts";
import type { ConversationMeta, HameauState, Subagent } from "../shared/protocol.ts";

/** A hired agent missing from the host is forgotten after this long (it may not be listed yet). */
export const HIRED_GRACE_MS = 60_000;

/**
 * Forgets the hire tokens of agents the host no longer has (terminal closed, host restarted): the
 * table would otherwise grow for as long as the daemon runs (weeks under launchd), and a pane id the
 * host reuses later would inherit a dead agent's token. Only called with a list the host really gave.
 */
export function pruneHired(hired: Map<string, string>, hiredAt: Map<string, number>, present: Set<string>, now: number, grace = HIRED_GRACE_MS) {
  for (const id of hired.keys()) {
    if (present.has(id)) continue;
    if (now - (hiredAt.get(id) ?? 0) < grace) continue;
    hired.delete(id);
    hiredAt.delete(id);
  }
}

/** `lang` in the state only once someone chose a language: absent, not null, until then. */
function langField(): Pick<HameauState, "lang"> {
  const lang = storedLang();
  return lang ? { lang } : {};
}

export interface LiveDeps {
  host: Host;
  /** Called at the start of each refresh (the daemon checks its token there). */
  tick?: () => void;
  /** Called with each new state. */
  changed: (state: HameauState) => void;
  /** Missions as the Bureau shows them (server/mission-links.ts). */
  missions?: () => HameauState["missions"];
}

export class Live {
  state: HameauState;
  /** Agents as the sources reported them, before the roster patches statuses. */
  rawAgents: RawAgent[] = [];
  /** Hire token (HAMEAU_AGENT_ID) of each hired agent, key: agent id. */
  readonly hired = new Map<string, string>();
  /** When each hired agent was started (ms), for pruneHired's grace period. */
  private hiredAt = new Map<string, number>();
  private key = "";
  private refreshing = false;
  private queued = false;
  private debounce: NodeJS.Timeout | undefined;
  private deps: LiveDeps;

  constructor(deps: LiveDeps) {
    this.deps = deps;
    this.state = {
      protocol: PROTOCOL_VERSION,
      connected: false,
      error: null,
      host: { kind: deps.host.kind, version: null },
      agents: [],
      board: [],
      hooks: { installed: hooksInstalled(), lastEventAt: null, outdated: false },
      village: villageState([]),
      ...this.missionsField(),
      home: os.homedir(),
      account: currentAccount(),
      brand: brand(),
      ...langField(),
      updatedAt: null,
    };
  }

  private missionsField(): Pick<HameauState, "missions"> {
    const m = this.deps.missions?.();
    return m ? { missions: m } : {};
  }

  /** Remembers the hire token of an agent Hameau just started, so its hooks find their terminal. */
  hire(id: string, token: string, now = Date.now()) {
    this.hired.set(id, token);
    this.hiredAt.set(id, now);
  }

  private set(next:Omit<HameauState, "updatedAt">) {
    const key = JSON.stringify(next);
    if (key === this.key) return;
    this.key = key;
    this.state = { ...next, updatedAt: Date.now() };
    this.deps.changed(this.state);
  }

  refresh = async (): Promise<void> => {
    if (this.refreshing) {
      this.queued = true;
      return;
    }
    this.refreshing = true;
    this.deps.tick?.();
    const host = this.deps.host;
    let connected = true;
    let error: string | null = null;
    try {
      let fromHost: RawAgent[] = [];
      try {
        fromHost = await host.list();
        pruneHired(this.hired, this.hiredAt, new Set(fromHost.map((r) => r.id)), Date.now());
      } catch (e) {
        // Host unreachable: say nothing about who is gone, keep every hire token.
        connected = false;
        error = (e as Error).message;
      }
      const { agents: merged, doing } = mergeHooks(fromHost, this.hired);
      this.rawAgents = merged;
      const { agents: raws, names } = applyRoster(merged);
      const [metaList, boards] = await Promise.all([Promise.all(raws.map((r) => conversationMeta(r.sessionId))), loadBoards()]);
      const metas = new Map<string, ConversationMeta>();
      raws.forEach((r, i) => {
        const m = metaList[i]!;
        // The hooks see a tool call the moment it starts; the transcript only once it is written.
        const live = doing.get(r.id);
        metas.set(r.id, live !== undefined && r.status === "working" ? { ...m, doing: live ?? m.doing } : m);
      });
      const subagents = new Map<string, Subagent[]>();
      for (const r of raws) {
        const list = listSubagents(r.sessionId);
        if (list.length) subagents.set(r.id, list);
      }
      nameSubagents([...subagents.values()].flat(), Object.values(names));
      // Acting is free for everyone (HAM-18): only a session started outside a host Hameau drives is read-only.
      const agents = buildAgents({ raws, names, boards, metas, subagents, withTickets: readLinks().some((l) => l.direct) }).map((a) =>
        a.caps.prompt
          ? a
          : {
              ...a,
              readOnly: a.host ? `Session en lecture seule : on lui répond dans ${a.host}.` : "Session en lecture seule : lancée hors d'un hôte que Hameau pilote.",
              readOnlyCode: "host" as const,
            },
      );
      this.set({
        protocol: PROTOCOL_VERSION,
        connected,
        error,
        host: { kind: host.kind, version: host.version() },
        agents,
        board: buildBoard(boards, agents),
        // Read from the user's own files (installed scripts that don't use the socket), never from a
        // request any local account could send.
        hooks: { installed: hooksInstalled(), lastEventAt: hooksLastEventAt(), outdated: outdatedHookScripts().length > 0 },
        village: villageState(agents),
        ...this.missionsField(),
        home: os.homedir(),
        uploadsDir: paths.uploads(),
        account: currentAccount(),
        brand: brand(),
        brandDefault: brandIsDefault(),
        ...langField(),
      });
    } catch (e) {
      this.set({ ...this.state, connected: false, error: (e as Error).message });
    } finally {
      this.refreshing = false;
      if (this.queued) {
        this.queued = false;
        void this.refresh();
      }
    }
  };

  /** A refresh soon, merging the requests that come in the meantime. */
  schedule = (ms = 120) => {
    clearTimeout(this.debounce);
    this.debounce = setTimeout(this.refresh, ms);
  };
}
