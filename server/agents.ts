// Turns the sources' raw agents into Hameau agents: first names, missions board, orchestrators,
// who pilots whom, subagents and the conversation summary. The front end only renders these.

import type { Agent, BoardRow, Control, ConversationMeta, Mission, Subagent } from "../shared/protocol.ts";
import { isUnder } from "../shared/scope.ts";
import { ticketsOf } from "./git.ts";
import type { RawAgent } from "./sources/types.ts";
import { nameKey } from "./roster.ts";
import { getDeclaration, type Declaration } from "./declare.ts";
import type { BoardEntry, Boards } from "./missions.ts";

const statusField = (m: Mission | null | undefined) => m?.fields.find(([k]) => /statut|status|état/i.test(k))?.[1] ?? "";

export interface AgentInputs {
  raws: RawAgent[];
  names: Record<string, string>;
  boards: Boards;
  metas: Map<string, ConversationMeta>;
  subagents: Map<string, Subagent[]>;
  /** Read the git branch of each folder for its ticket key (only when a village link asks for it). */
  withTickets?: boolean;
}

export function buildAgents({ raws, names, boards, metas, subagents, withTickets = false }: AgentInputs): Agent[] {
  const declOf = (r: RawAgent) => getDeclaration(r.sessionId);
  // Orchestrators: declared ones first; otherwise the legacy rules (agent named `orchestrator`,
  // spaces matching HAMEAU_PIN_SPACE). A session declared "agent" is never one.
  /** The board rule that makes it an orchestrator (agent name, space label), if any. */
  const ruleOf = (r: RawAgent) => boards.orchestrators.find((o) => (o.agent && r.label === o.agent) || !!o.space?.test(r.group.label));
  const isPinned = (r: RawAgent) => {
    const role = declOf(r)?.role;
    if (role) return role === "orchestrator";
    return !!ruleOf(r);
  };
  /** Its team: declared, else its board's (orchestrator rule or mission row). */
  const teamOf = (r: RawAgent): string | null => declOf(r)?.team ?? (isPinned(r) ? (ruleOf(r)?.team ?? null) : (entryOf(r)?.team ?? null));
  const entryOf = (r: RawAgent): BoardEntry | null =>
    (r.sessionId ? boards.entries[r.sessionId.toLowerCase()] : undefined) ?? (r.label ? boards.entries[`agent:${r.label.toLowerCase()}`] : undefined) ?? null;
  const pinnedRaws = raws.filter(isPinned);
  const bySession = new Map(raws.filter((r) => r.sessionId).map((r) => [r.sessionId!.toLowerCase(), r]));
  // Orchestrators of each team (a team can have several: same project, several runs).
  const teamLeads = new Map<string, RawAgent[]>();
  for (const r of pinnedRaws) {
    const team = teamOf(r)?.toLowerCase();
    if (team) teamLeads.set(team, [...(teamLeads.get(team) ?? []), r]);
  }
  /** The team orchestrator a session most likely works for, when it did not name one. */
  const leadFor = (r: RawAgent, team: string): RawAgent | undefined => {
    const leads = teamLeads.get(team.toLowerCase()) ?? [];
    if (leads.length < 2) return leads[0];
    const under = (a: string | null, b: string | null) => !!a && !!b && isUnder(a, b);
    return leads.find((l) => l.group.key === r.group.key) ?? leads.find((l) => under(r.cwd, l.cwd)) ?? leads[0];
  };
  const fallbackManager = raws.find((r) => r.label === "orchestrator" && isPinned(r)) ?? pinnedRaws.find((r) => !teamOf(r));

  const agents = raws.map((r): Agent => {
    const d = declOf(r);
    const entry = entryOf(r);
    const board = entry?.mission ?? null;
    // The declared mission wins over the board, field by field.
    const declared = d?.mission;
    const mission: Mission | null =
      board || declared
        ? {
            title: declared?.title || board?.title || "",
            fields: mergeFields(board?.fields ?? [], declared),
          }
        : null;
    const pinned = isPinned(r);
    const team = teamOf(r);
    const key = nameKey(r);

    // Who pilots it: a declared manager, else its team's orchestrator, else the legacy manager
    // when the board says it is piloted or observed.
    let manager: RawAgent | undefined;
    if (!pinned) {
      if (d?.manager) manager = bySession.get(d.manager);
      if (!manager && team) manager = leadFor(r, team);
    }
    const control: Control = pinned
      ? "free"
      : (d?.control ?? (d?.manager ? "piloted" : (entry?.control ?? (team && manager ? "piloted" : "free"))));
    if (!pinned && !manager && control !== "free" && !team) manager = fallbackManager;
    if (manager?.id === r.id) manager = undefined;

    // Several orchestrators: tell them apart by team (and rank within it), else by where they live.
    const mates = team ? (teamLeads.get(team.toLowerCase()) ?? []) : [];
    const rank = mates.length > 1 ? ` ${mates.indexOf(r) + 1}` : "";
    const orchestratorName = team ? `Orchestrateur · ${team}${rank}` : pinnedRaws.length > 1 ? `Orchestrateur · ${r.place ?? r.id}` : "Orchestrateur";
    return {
      id: r.id,
      source: r.source,
      sessionId: r.sessionId,
      first: names[key] ?? "…",
      nameKey: key,
      name: pinned ? orchestratorName : mission?.title || r.label || r.title,
      subtitle: r.subtitle,
      // A piloted session's "done" means nothing to you: the orchestrator reads it. Show it idle.
      status: control === "piloted" && r.status === "done" ? "idle" : r.status,
      pinned,
      control,
      managerId: control !== "free" && manager ? manager.id : null,
      team: team ?? (manager ? teamOf(manager) : null),
      mission,
      meta: metas.get(r.id) ?? null,
      interns: subagents.get(r.id) ?? [],
      group: r.group,
      place: r.place,
      cwd: r.cwd,
      caps: r.caps,
      activeAt: r.activeAt,
      ...(() => {
        const tickets = withTickets ? ticketsOf(r.cwd) : [];
        return { ticket: tickets[0] ?? null, tickets };
      })(),
      // A piloted session waits for its orchestrator, not for a human.
      wait: control === "piloted" ? null : (r.wait ?? null),
      ...(r.host ? { host: r.host } : {}),
      ...(r.origin ? { origin: r.origin } : {}),
    };
  });

  const rank = (a: Agent) => (a.pinned ? 0 : a.status === "blocked" ? 1 : 2);
  return agents.sort((a, b) => rank(a) - rank(b) || (b.meta?.last?.ts ?? "").localeCompare(a.meta?.last?.ts ?? ""));
}

/** Board columns, then the declared status, link and fields on top. */
function mergeFields(board: [string, string][], d: Declaration["mission"]): [string, string][] {
  const out = new Map<string, string>(board);
  if (d?.status) {
    const statusKey = [...out.keys()].find((k) => /statut|status|état/i.test(k)) ?? "Statut";
    out.set(statusKey, d.status);
  }
  for (const [k, v] of Object.entries(d?.fields ?? {})) out.set(k, v);
  if (d?.link) out.set("Lien", d.link);
  return [...out.entries()];
}

/** Missions not finished yet, for the orchestrators' whiteboards: declared ones, then the boards'. */
export function buildBoard(boards: Boards, agents: Agent[] = []): BoardRow[] {
  const seen = new Set<string>();
  const rows: BoardRow[] = [];
  const push = (title: string, status: string, done: boolean, team: string | null) => {
    if (!title || seen.has(title)) return;
    seen.add(title);
    if (done) return;
    rows.push({ title, status, team });
  };
  const DONE = /termin|fermée|abandon|done|merged/i;
  for (const a of agents) {
    if (a.pinned || !a.mission || !getDeclaration(a.sessionId)?.mission) continue;
    const status = statusField(a.mission);
    push(a.mission.title, status, DONE.test(status), a.team);
  }
  for (const e of Object.values(boards.entries)) push(e.mission.title, e.status, e.done, e.team);
  return rows;
}
