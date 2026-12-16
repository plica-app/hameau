// Display helpers for agents ("contacts" in the messaging UI). The server builds the agents.

import type { Agent, AgentStatus, Control } from "../../shared/protocol.ts";
import { liveRecord, locale, t, tCode } from "./i18n.ts";
import { HERDR_COMMAND, isHostDown } from "./host.ts";

export type Contact = Agent;
export type { Control };

/** "my-plugin:my-plugin-fixer" -> "fixer", "general-purpose" -> "general-purpose". */
export function internRole(type: string): string {
  return type.replace(/^([\w-]+):\1-/, "").replace(/^[\w-]+:/, "");
}

/** Labels follow the current language. */
export const CONTROL_LABEL: Record<Control, string> = liveRecord(["piloted", "observed", "free"], (k) => t(`control.${k}`));

export const STATUS_PHRASE: Record<AgentStatus, string> = liveRecord(
  ["working", "blocked", "done", "idle", "unknown"],
  (k) => t(`phrase.${k}`),
);

/** How full the context window is, 0 to 100, or null when unknown (or nonsensical: no size). */
export function contextPct(ctx: { used: number; max: number } | null | undefined): number | null {
  if (!ctx || !(ctx.max > 0)) return null;
  return Math.max(0, Math.min(100, Math.round((ctx.used / ctx.max) * 100)));
}

/** The gauge's colour band: fine, getting full, about to compact. */
export const contextLevel = (pct: number): "low" | "mid" | "high" => (pct >= 85 ? "high" : pct >= 60 ? "mid" : "low");

/** Why an agent can't be driven: the daemon's code when it sends one, else its text. */
export function readOnlyReason(c: Agent): string {
  // Its application answers it: herdr, running or not, has nothing to do with it.
  if (c.host) return t("hosted.reply", { host: c.host });
  // Outside a host Hameau drives *because herdr isn't running*: say that, and how to start it.
  if (c.readOnlyCode === "host" && isHostDown()) return t("readonly.hostDown", { cmd: HERDR_COMMAND });
  // tCode: a code this build doesn't know yet (newer daemon) falls back to the text, not a crash
  return (c.readOnlyCode && tCode(`readonly.${c.readOnlyCode}`)) || c.readOnly || t("chat.readonly");
}

export function formatTime(ts: string | undefined, withDay = false): string {
  if (!ts) return "";
  const d = new Date(ts);
  const now = new Date();
  const time = d.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === now.toDateString()) return time;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return withDay ? `${t("time.yesterday")} ${time}` : t("time.yesterday");
  const day = d.toLocaleDateString(locale(), { day: "numeric", month: "short" });
  return withDay ? `${day} ${time}` : day;
}

export function dayLabel(ts: string): string {
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return t("day.today");
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return t("day.yesterday");
  return d.toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "long" });
}
