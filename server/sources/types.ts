// What a source hands to the daemon: its agents in neutral form, and, for a terminal host, the
// ways to drive them. server/agents.ts adds everything that is Hameau's own (names, missions,
// orchestrators, subagents, conversation).

import type { AgentStatus, WaitKind, Caps, ReadFormat, ReadResponse, SourceKind } from "../../shared/protocol.ts";

export interface RawAgent {
  id: string;
  source: SourceKind;
  sessionId: string | null;
  /** The agent's own name in its host (e.g. `herdr agent rename`), if any. */
  label: string | null;
  /** Best title when there is neither mission nor label. */
  title: string;
  subtitle: string;
  status: AgentStatus;
  cwd: string | null;
  group: { key: string; label: string; order: number };
  place: string | null;
  caps: Caps;
  activeAt: number | null;
  /** Why it waits for a human, as the hooks saw it (before control is considered). */
  wait?: { kind: WaitKind; since: number } | null;
  /** The application that starts the session and answers it (HAMEAU_HOST); absent when there is none. */
  host?: string;
  /** Started by Hameau for a remote request (missions, MI-7); absent otherwise. */
  origin?: "mission";
}

export interface HireOptions {
  cwd: string;
  /** Agent name in the host, e.g. used to match a missions board row. */
  name?: string;
  /** First message, sent once Claude Code is up. */
  prompt?: string;
  /** Extra environment for the session (Hameau's own agent id, read back by the hooks). */
  env: Record<string, string>;
}

/** A terminal host: it runs the agents' terminals, so it can type into them and read them. */
export interface Host {
  kind: SourceKind;
  version(): string | null;
  /** Current agents; throws when the host is unreachable. */
  list(): Promise<RawAgent[]>;
  prompt(id: string, text: string): Promise<unknown>;
  keys(id: string, keys: string[]): Promise<unknown>;
  focus(id: string): Promise<unknown>;
  read(id: string, format: ReadFormat, lines: number): Promise<ReadResponse>;
  /** The visible screen as plain text (to detect a blocked dialogue's options). */
  screen(id: string): Promise<string>;
  /** Starts Claude Code in a new terminal; resolves with the new agent's id. */
  hire(opts: HireOptions): Promise<string>;
  /** Calls back whenever something changed in the host. */
  watch(onChange: () => void): void;
}
