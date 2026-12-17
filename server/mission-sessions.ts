// Missions: the sessions Hameau started for a remote request (MI-7, PLIC-27). Local only.
//
// - The cap: how many run now (spec, "Local caps": sessions of remote origin at once).
// - The origin: a session started here carries HAMEAU_AGENT_ID=mission:<token>; its hooks report that id,
//   and only a token listed here makes the hamlet show it as a mission (anyone may set the variable; only
//   the launcher writes this list).
//
// Kept in a private file (missions-sessions.json) so a restart of the daemon still knows them; a session
// whose process is gone is dropped.

import fs from "node:fs";
import type { MissionProvider } from "../shared/protocol.ts";
import { isRecord, writeFileAtomic } from "./files.ts";

export interface MissionSession {
  /** The token of HAMEAU_AGENT_ID (`mission:<token>`). */
  token: string;
  pid: number;
  ticket: string;
  provider: MissionProvider;
  startedAt: number;
  /** The session's worktree. */
  cwd: string;
}

export const MISSION_AGENT_PREFIX = "mission:";

const TOKEN_RE = /^[0-9a-f]{16,64}$/;

export class MissionSessions {
  private list: MissionSession[];
  private readonly file: string | null;
  private readonly alive: (pid: number) => boolean;

  constructor(file: string | null, alive: (pid: number) => boolean = pidAlive) {
    this.file = file;
    this.alive = alive;
    this.list = file ? load(file) : [];
  }

  add(s: MissionSession): void {
    this.list = [...this.list.filter((x) => x.token !== s.token), s];
    this.save();
  }

  remove(token: string): void {
    const before = this.list.length;
    this.list = this.list.filter((x) => x.token !== token);
    if (this.list.length !== before) this.save();
  }

  /** The sessions still running (their process is alive). */
  running(): MissionSession[] {
    const live = this.list.filter((s) => this.alive(s.pid));
    if (live.length !== this.list.length) {
      this.list = live;
      this.save();
    }
    return [...live];
  }

  /** The session behind a hook's HAMEAU_AGENT_ID, if Hameau started it. */
  byAgentId(agentId: string | null | undefined): MissionSession | null {
    if (!agentId?.startsWith(MISSION_AGENT_PREFIX)) return null;
    const token = agentId.slice(MISSION_AGENT_PREFIX.length);
    return this.list.find((s) => s.token === token) ?? null;
  }

  private save(): void {
    if (!this.file) return;
    try {
      writeFileAtomic(this.file, JSON.stringify(this.list));
    } catch {
      /* kept in memory; the cap still holds until the daemon restarts */
    }
  }
}

function load(file: string): MissionSession[] {
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (s): s is MissionSession =>
        isRecord(s) &&
        typeof s.token === "string" &&
        TOKEN_RE.test(s.token) &&
        Number.isSafeInteger(s.pid) &&
        (s.pid as number) > 0 &&
        typeof s.ticket === "string" &&
        (s.provider === "claude" || s.provider === "codex" || s.provider === "grok") &&
        typeof s.startedAt === "number" &&
        typeof s.cwd === "string",
    );
  } catch {
    return [];
  }
}

export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}
