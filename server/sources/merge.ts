// Host agents joined with what the hooks know about the same sessions.

import type { RawAgent } from "./types.ts";
import { orphanAgents, sessionFor, settleHosted } from "./hooks.ts";

/** Host agents, with what the hooks know about the same sessions (fresher status, activity). */
export function mergeHooks(raws: RawAgent[], hired: Map<string, string>, now = Date.now()): { agents: RawAgent[]; doing: Map<string, string | null> } {
  settleHosted(now);
  const doing = new Map<string, string | null>();
  const claimed = new Set<string>();
  const merged = raws.map((r) => {
    const pane = r.id.startsWith("herdr:") ? r.id.slice(6) : null;
    const s = sessionFor(hired.get(r.id) ?? r.id, pane, r.sessionId);
    if (!s) {
      if (r.sessionId) claimed.add(r.sessionId.toLowerCase());
      return r;
    }
    claimed.add(s.sessionId);
    if (r.sessionId) claimed.add(r.sessionId.toLowerCase());
    doing.set(r.id, s.doing);
    return {
      ...r,
      sessionId: r.sessionId ?? s.sessionId,
      status: s.status,
      activeAt: s.lastEventAt,
      wait: s.wait,
      // Its application answers it, not Hameau: its terminal can still be read and shown.
      ...(s.host ? { host: s.host, caps: { ...r.caps, prompt: false, keys: false } } : {}),
    };
  });
  const orphans = orphanAgents(claimed, now);
  for (const o of orphans) {
    const s = sessionFor(o.id, null, o.sessionId);
    if (s) doing.set(o.id, s.doing);
  }
  return { agents: [...merged, ...orphans], doing };
}
