// Which status changes are worth telling the person (useStatusNotifications): an agent that gets
// blocked, or finishes after working. Never for a session with a host application (Agent.host): that
// application already tells them.

import type { Agent, AgentStatus } from "../../shared/protocol.ts";

export type Statuses = Map<string, AgentStatus>;

/** The agents to announce since `prev` (null: first state, nothing is new), and the statuses to compare with next time. */
export function statusNews(prev: Statuses | null, agents: Agent[]): { news: Agent[]; next: Statuses } {
  const next: Statuses = new Map(agents.map((a) => [a.id, a.status]));
  const news = agents.filter((a) => {
    const before = prev?.get(a.id);
    if (a.host || !before || before === a.status) return false;
    return a.status === "blocked" || (a.status === "done" && before === "working");
  });
  return { news, next };
}
