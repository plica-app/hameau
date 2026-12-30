// Claude Code hooks as a source: every session reports its own life to the daemon (start, prompt,
// tool calls, permission requests, end of turn, end of session). This is the source of truth for
// status and activity, whatever terminal the session runs in. Hooks can't type into a session:
// sessions no terminal host knows about are shown read-only.

import os from "node:os";
import path from "node:path";
import { HOSTED, type AgentStatus, type WaitKind } from "../../shared/protocol.ts";
import { pathKey, tildePath } from "../../shared/scope.ts";
import { reportTranscript } from "../claude-dirs.ts";
import { summarizeTool } from "../transcripts.ts";
import type { RawAgent } from "./types.ts";

export interface HookSession {
  sessionId: string;
  status: AgentStatus;
  cwd: string | null;
  /** Hameau agent id given at hire time (HAMEAU_AGENT_ID), if any. */
  agentId: string | null;
  /** herdr pane the session runs in (HERDR_PANE_ID), if any. */
  pane: string | null;
  pid: number | null;
  /** Last tool call, formatted like the transcript reader: "Bash · Run the tests". */
  doing: string | null;
  startedAt: number;
  lastEventAt: number;
  ended: boolean;
  /** Why it waits for a human and since when (ms), decided here; null when it does not. Derived. */
  wait: { kind: WaitKind; since: number } | null;
  /** Tools waiting for a human right now (a permission, a question), each with its own key. */
  pending: { key: string; kind: "permission" | "decision"; agent: string | null }[];
  /** When `pending` last became non-empty (ms). */
  pendingSince: number;
  /** The wait of a turn that ended (a question, work to review), until the session is used again. */
  turnWait: { kind: WaitKind; since: number } | null;
  /** It modified files since the last user prompt (editing tools only; no file name is kept). */
  edited: boolean;
  /** When the hook script saw the last turn boundary (ns since the epoch, 19 digits), if it says. */
  turnAt: string | null;
  /** When the last main Stop arrived here (ms), and whether a tool started since: see STALE_AFTER_STOP_MS. */
  stoppedAt: number;
  toolSinceStop: boolean;
  /** The main turn ended and the main session did nothing since: only subagents can still be at work. */
  turnOver: boolean;
  /** Subagents seen at work and not finished yet (their agent ids), across turns. */
  helpers: string[];
  /** The application that starts the session and answers it (HAMEAU_HOST), or null: see "Hosted sessions" below. */
  host: string | null;
  /** The main session's turn is open: a prompt or a tool came, and no Stop yet. */
  turnOpen: boolean;
  /** How the last turn ended; null when none did. */
  lastTurn: "finished" | "interrupted" | null;
  /** When the last turn opened, or finished (ns, like `turnAt`): an older Stop is not this turn's. */
  turnFloor: string | null;
  /** The process that sent the last SessionEnd of a hosted session: what it still sends is late. */
  endedPid: number | null;
}

/** A session silent for this long is forgotten (crash, killed terminal, no SessionEnd). */
const FORGET_MS = 12 * 3600_000;
/** Read-only sessions (no host) are shown only while this fresh, unless their process is alive. */
const SHOW_MS = 30 * 60_000;
/** Tools that wait for the user. */
const ASKS_USER = new Set(["AskUserQuestion", "ExitPlanMode"]);
/** Tools that modify files. */
const EDITS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);

/**
 * Each hook is sent by its own `curl` in the background, so events can arrive out of order. Without
 * the script's clock (an older script, a `date` without nanoseconds), a main PostToolUse that arrives
 * this soon after a Stop, with no tool started in between, is taken for the last tool's late event.
 */
const STALE_AFTER_STOP_MS = 2000;
/** The hook script's clock (x-hameau-at): `date +%s%N`, nanoseconds; anything less precise is ignored. */
const AT_RE = /^\d{19}$/;

/** Last chars looked at when a message may end on a question. */
const TAIL_CHARS = 600;

/** Removes one trailing parenthetical group, "(...)" with balanced brackets; null when there is none. */
function dropTrailingParens(t: string): string | null {
  if (!t.endsWith(")")) return null;
  let depth = 0;
  for (let i = t.length - 1; i >= 0; i--) {
    if (t[i] === ")") depth++;
    else if (t[i] === "(" && --depth === 0) return t.slice(0, i).trimEnd();
  }
  return null;
}

/**
 * Whether a message ends on a question, looked at in memory only (never stored or logged).
 * A trailing fenced code block and a trailing parenthesis are ignored, a "?" inside a trailing URL
 * is not a question, and markdown or emoji after the question mark do not hide it.
 */
export function endsWithQuestion(message: unknown): boolean {
  if (typeof message !== "string") return false;
  let t = message.slice(-TAIL_CHARS).trimEnd();
  // A trailing fenced code block: look at what comes before it.
  while (t.endsWith("```")) {
    const open = t.lastIndexOf("```", t.length - 4);
    if (open < 0) break;
    t = t.slice(0, open).trimEnd();
  }
  for (let n = 0; n < 2; n++) {
    const without = dropTrailingParens(t);
    if (without === null) break;
    t = without;
  }
  if (/(?:^|\s)<?https?:\/\/\S*$/i.test(t)) return false;
  t = t.replace(/[\s*_`"'»”’\]>~.\p{Extended_Pictographic}\uFE0F]+$/gu, "");
  return /[?？]$/.test(t);
}

// --- Hosted sessions (docs/spec/declarations.md, "Sessions with a host application") ---------------
// An application such as Francois starts one process per turn, with the same session id: the end of a
// process is not the end of the session. These rules follow turns. Without HAMEAU_HOST, none applies.

/** The host's name as it is kept: one line, at most 40 characters; null when nothing is left. */
export function hostName(v: string | undefined): string | null {
  const s = (v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return [...s].slice(0, HOSTED.maxName).join("") || null;
}

/** Nothing runs any more: an open turn is interrupted, and the session shows what its last turn left. */
function toRest(s: HookSession) {
  if (s.turnOpen) {
    s.turnOpen = false;
    s.lastTurn = "interrupted";
    s.turnWait = null;
    // `edited` stays: the turn's own Stop may still be on its way.
  }
  s.pending = [];
  s.helpers = [];
  s.doing = null;
  s.status = s.lastTurn === "finished" ? "done" : "idle";
  s.wait = s.turnWait;
}

/** Hosted sessions whose process died without a SessionEnd go to rest, once their last events had time to come. */
export function settleHosted(now = Date.now()) {
  for (const s of sessions.values()) {
    if (!s.host || now - s.lastEventAt < HOSTED.deadGraceMs || alive(s.pid) !== false) continue;
    s.pid = null;
    toRest(s);
  }
}

/** How long a hosted session stays visible after its last event. */
function hostedFor(s: HookSession): number {
  if (s.wait) return HOSTED.waitingMs;
  const running = s.turnOpen || s.status === "working" || s.status === "blocked";
  return running && alive(s.pid) === true ? FORGET_MS : HOSTED.quietMs;
}

const sessions = new Map<string, HookSession>();
let lastEventAt: number | null = null;

export interface HookHeaders {
  agent?: string;
  pane?: string;
  pid?: string;
  /** When the hook script started (x-hameau-at), in nanoseconds: the event's real order. */
  at?: string;
  /** The application that starts the session and answers it (x-hameau-host), decoded. */
  host?: string;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v ? v : null;
}

/** Applies one hook event. Returns true when something visible changed. */
export function ingestHook(body: Record<string, unknown>, h: HookHeaders, now = Date.now()): boolean {
  const sessionId = str(body.session_id)?.toLowerCase();
  const event = str(body.hook_event_name);
  if (!sessionId || !event) return false;
  lastEventAt = now;
  // Subagent events (agent_id set) belong to the parent session: they only mean "still working".
  const fromSubagent = !!str(body.agent_id);
  const pidHeader = Number(h.pid);
  const pid = Number.isInteger(pidHeader) && pidHeader > 1 ? pidHeader : null;

  let s = sessions.get(sessionId);
  // Each event of the main session says its host again; a subagent's leaves it as it is.
  const host = fromSubagent && s ? s.host : hostName(h.host);
  if (!s) {
    s = {
      sessionId,
      status: "idle",
      cwd: null,
      agentId: null,
      pane: null,
      pid: null,
      doing: null,
      startedAt: now,
      lastEventAt: now,
      ended: false,
      wait: null,
      pending: [],
      pendingSince: 0,
      turnWait: null,
      edited: false,
      turnAt: null,
      stoppedAt: 0,
      toolSinceStop: false,
      turnOver: false,
      helpers: [],
      host: null,
      turnOpen: false,
      lastTurn: null,
      turnFloor: null,
      endedPid: null,
    };
    sessions.set(sessionId, s);
  }
  // Out of order (A2): a turn boundary (start, prompt, end of turn, end of session) resets the turn,
  // so an event that happened before the last boundary seen is stale: applying it would bring back
  // a status the session already left (working again after its Stop, for hours).
  const at = h.at && AT_RE.test(h.at) ? h.at : null;
  const boundary = !fromSubagent && (event === "UserPromptSubmit" || event === "Stop" || event === "StopFailure" || event === "SessionEnd" || (event === "SessionStart" && str(body.source) !== "compact"));
  const finishes = !fromSubagent && (event === "Stop" || event === "StopFailure");
  const starts = !fromSubagent && (event === "UserPromptSubmit" || (event === "SessionStart" && str(body.source) !== "compact"));
  /** Both processes are known, and they are not the same one. */
  const otherProcess = !!pid && !!s.pid && pid !== s.pid;
  // Same length, digits only: comparing the strings compares the times.
  const older = !!at && !!s.turnAt && at < s.turnAt;
  /** Hosted: a Stop overtaken by its own process's SessionEnd still finishes its turn. */
  const lateStop = !!host && finishes && (older || (!!pid && pid === s.endedPid));
  if (host) {
    // What ends a turn must come from the process that runs it.
    if ((finishes || (!fromSubagent && event === "SessionEnd")) && s.turnOpen && otherProcess) {
      if (event === "SessionEnd") s.endedPid = pid;
      return false;
    }
    if (finishes) {
      if (at && s.turnFloor && at < s.turnFloor) return false;
      // The session was reopened since, elsewhere or without a known process: that Stop isn't its turn's.
      if (lateStop && (!s.host || (!at && s.turnOpen))) return false;
    } else if (older || (!at && !starts && !!pid && pid === s.endedPid)) return false;
  } else if (older) return false;
  if (!at && !fromSubagent && (event === "PostToolUse" || event === "PostToolUseFailure") && s.status === "done" && !s.toolSinceStop && now - s.stoppedAt < STALE_AFTER_STOP_MS) return false;
  if (boundary && at && !older) s.turnAt = at;
  const before = JSON.stringify(s);
  s.lastEventAt = now;
  s.cwd = str(body.cwd) ?? s.cwd;
  reportTranscript(sessionId, body.transcript_path);
  s.agentId = h.agent || s.agentId;
  s.pane = h.pane || s.pane;
  if (!lateStop) {
    s.host = host;
    if (pid && !(host && finishes && s.pid)) s.pid = pid;
    else if (!pid && host && starts) s.pid = null; // a new process that doesn't say its id
    // The same process goes on with this session (resumed in place): its events count again.
    if (pid === s.endedPid && (starts || at)) s.endedPid = null;
  }
  s.ended = false;
  const usesTool = event === "PreToolUse" || event === "PostToolUse" || event === "PostToolUseFailure" || event === "PermissionRequest";
  if (!fromSubagent && (event === "UserPromptSubmit" || (usesTool && !s.turnOpen))) {
    s.turnOpen = true;
    s.turnFloor = at;
    if (host) s.turnOver = false;
  }
  // Waits are about the main session. Subagent events (they carry an agent id) never clear or
  // change what it waits for; a subagent's own permission request does count (a human must answer).
  const agentId = str(body.agent_id);
  const toolName = str(body.tool_name) ?? "";
  /** A tool call's key: its id when the hook carries it, else the agent that runs it. */
  const toolKey = str(body.tool_use_id) ?? `agent:${agentId ?? "main"}`;
  const addPending = (key: string, kind: "permission" | "decision") => {
    const hit = s.pending.find((p) => p.key === key);
    if (hit) {
      if (kind === "decision") hit.kind = kind;
      return;
    }
    if (!s.pending.length) s.pendingSince = now;
    s.pending.push({ key, kind, agent: agentId });
  };
  const endPending = (match: (p: HookSession["pending"][number]) => boolean) => {
    s.pending = s.pending.filter((p) => !match(p));
  };
  // A subagent that does something is at work until its own SubagentStop: a background one can
  // outlive the main turn, and the session is then still working.
  if (agentId && event !== "SubagentStop" && event !== "Stop" && event !== "StopFailure" && !s.helpers.includes(agentId)) s.helpers.push(agentId);
  // Anything the main session does starts its turn again.
  if (!fromSubagent && (event === "UserPromptSubmit" || event === "PreToolUse" || event === "PostToolUse" || event === "PostToolUseFailure" || event === "PreCompact")) s.turnOver = false;

  switch (event) {
    case "SessionStart":
      // A compaction restarts the session mid-work: keep its status.
      if (host) {
        // The next turn's process: the session keeps what its last turn left, until the prompt.
        if (starts && otherProcess) toRest(s);
      } else if (str(body.source) !== "compact") {
        s.turnOpen = false;
        s.lastTurn = null;
        s.turnFloor = at;
        s.status = "idle";
        s.doing = null;
        s.pending = [];
        s.turnWait = null;
        s.edited = false;
        s.turnOver = false;
        s.helpers = [];
      }
      break;
    case "UserPromptSubmit":
      s.status = "working";
      s.doing = null;
      s.pending = [];
      s.turnWait = null;
      s.edited = false;
      break;
    case "PreToolUse": {
      const input = (body.tool_input && typeof body.tool_input === "object" ? body.tool_input : {}) as Record<string, unknown>;
      if (!fromSubagent) {
        s.toolSinceStop = true;
        const sum = summarizeTool(toolName, input);
        s.doing = sum ? `${toolName} · ${sum}` : toolName || null;
        s.turnWait = null; // using a tool again: the turn is over
        if (ASKS_USER.has(toolName)) addPending(toolKey, "decision");
      }
      s.status = !fromSubagent && ASKS_USER.has(toolName) ? "blocked" : "working";
      break;
    }
    case "PostToolUse":
    case "PostToolUseFailure":
      s.status = "working";
      // The tool that asked is done; others waiting in parallel keep waiting.
      endPending((p) => p.key === toolKey);
      if (!fromSubagent) {
        endPending((p) => p.key === "notification");
        s.turnWait = null;
      }
      if (event === "PostToolUse" && EDITS.has(toolName)) s.edited = true;
      break;
    case "PreCompact":
      s.status = "working";
      break;
    case "SubagentStop":
      if (agentId) {
        endPending((p) => p.agent === agentId);
        s.helpers = s.helpers.filter((id) => id !== agentId);
      }
      // Claude Code also runs short subagents of its own right after a turn (they stop a second or
      // so after the main Stop). Once the main turn is over, the last subagent leaving means the
      // session is done, not working again: nothing else would ever bring it back from "working".
      s.status = s.turnOver && !s.helpers.length ? "done" : "working";
      // Hosted: after an interrupted turn, nothing is at work either.
      if (host && !s.turnOpen && s.lastTurn === "interrupted" && !s.helpers.length) s.status = "idle";
      break;
    case "PermissionRequest":
      s.status = "blocked";
      // Approving a plan is a decision; any other tool asks for an authorization.
      addPending(toolKey, ASKS_USER.has(toolName) ? "decision" : "permission");
      break;
    case "Notification": {
      const type = str(body.notification_type) ?? "";
      const msg = str(body.message) ?? "";
      if (/permission|elicitation/i.test(type) || /permission|needs your/i.test(msg)) {
        s.status = "blocked";
        if (!s.pending.length) addPending("notification", "permission");
      }
      break;
    }
    case "Stop":
    case "StopFailure":
      if (!fromSubagent) {
        s.stoppedAt = now;
        s.toolSinceStop = false;
        s.turnOver = true;
        s.turnOpen = false;
        s.lastTurn = "finished";
        s.turnFloor = at ?? s.turnFloor;
        s.status = "done";
        s.doing = null;
        s.pending = [];
        // The turn ended: it waits for a human to answer, or to review what it changed.
        // The last message (when the hook carries it) is only tested here, never kept.
        if (event === "Stop" && endsWithQuestion(body.last_assistant_message)) s.turnWait = { kind: "decision", since: s.turnWait?.kind === "decision" ? s.turnWait.since : now };
        else if (event === "Stop" && s.edited) s.turnWait = { kind: "review", since: s.turnWait?.kind === "review" ? s.turnWait.since : now };
        else s.turnWait = null;
      }
      break;
    case "SessionEnd":
      if (host) {
        // The end of a process, not of the session.
        s.endedPid = pid ?? s.pid;
        s.pid = null;
        toRest(s);
        break;
      }
      s.ended = true;
      s.turnOpen = false;
      s.lastTurn = null;
      s.turnFloor = at;
      s.endedPid = null;
      s.status = "idle";
      s.pending = [];
      s.turnWait = null;
      s.turnOver = false;
      s.helpers = [];
      break;
    default:
      break;
  }
  if (s.pending.length) {
    s.wait = { kind: s.pending.some((p) => p.kind === "decision") ? "decision" : "permission", since: s.pendingSince };
  } else s.wait = s.turnWait;
  return JSON.stringify(s) !== before;
}

function alive(pid: number | null): boolean | null {
  if (!pid) return null;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Drops ended and long-silent sessions. `claimed`: those a terminal host shows, for as long as it does. */
function prune(now: number, claimed?: Set<string>) {
  settleHosted(now);
  for (const [id, s] of sessions) {
    if (s.host) {
      if (!claimed?.has(id) && now - s.lastEventAt >= hostedFor(s)) sessions.delete(id);
      continue;
    }
    if (s.ended && now - s.lastEventAt > 60_000) sessions.delete(id);
    else if (now - s.lastEventAt > FORGET_MS) sessions.delete(id);
    else if (alive(s.pid) === false) sessions.delete(id);
  }
}

export function hookSessions(now = Date.now(), claimed?: Set<string>): HookSession[] {
  prune(now, claimed);
  return [...sessions.values()];
}

/**
 * The session reported for a host agent: by Hameau agent id, by pane, or by session id. A hosted session
 * may only have inherited the pane's id from its application: its pane counts only when the terminal host
 * doesn't say which session runs there.
 */
export function sessionFor(agentId: string, pane: string | null, sessionId: string | null): HookSession | null {
  let best: HookSession | null = null;
  for (const s of sessions.values()) {
    if (s.ended) continue;
    const match =
      (s.agentId && s.agentId === agentId) || (pane && s.pane === pane && !(s.host && sessionId)) || (sessionId && s.sessionId === sessionId.toLowerCase());
    if (match && (!best || s.lastEventAt > best.lastEventAt)) best = s;
  }
  return best;
}

/** The sessions Hameau started for missions (server/mission-sessions.ts), as the hamlet needs them. */
export interface MissionSessionView {
  /** HAMEAU_AGENT_ID of the session (`mission:<token>`). */
  agentId: string;
  cwd: string;
  provider: "claude" | "codex" | "grok";
  startedAt: number;
}
let missionOrigin: (agentId: string | null) => boolean = () => false;
let missionRunning: () => MissionSessionView[] = () => [];
/** Which hook agent ids are missions', and which mission sessions run now (their process is alive). */
export function setMissionOrigin(f: (agentId: string | null) => boolean, running: () => MissionSessionView[] = () => []): void {
  missionOrigin = f;
  missionRunning = running;
}

const TOOL_NAMES = { claude: "Claude Code", codex: "Codex", grok: "Grok" } as const;

/**
 * A mission session no hook reports (Codex, which Hameau doesn't observe by hooks; or Claude Code before its
 * first event, or without Hameau's hooks): shown all the same, read-only, its status unknown.
 */
function unreportedMissions(seen: Set<string>): RawAgent[] {
  return missionRunning()
    .filter((m) => !seen.has(m.agentId))
    .map((m): RawAgent => {
      const project = path.basename(m.cwd) || m.cwd;
      const where = tildePath(m.cwd, os.homedir());
      return {
        id: m.agentId,
        source: "hooks",
        sessionId: null,
        label: null,
        title: project,
        subtitle: where,
        status: "unknown",
        cwd: m.cwd,
        group: { key: `cwd:${pathKey(m.cwd)}`, label: project, order: 1000 },
        place: `${where} (${TOOL_NAMES[m.provider]})`,
        caps: { prompt: false, keys: false, terminal: false, focus: false },
        activeAt: m.startedAt,
        origin: "mission",
      };
    });
}

/** Sessions no host knows about, shown read-only. */
export function orphanAgents(claimed: Set<string>, now = Date.now()): RawAgent[] {
  const seen = new Set<string>();
  for (const s of sessions.values()) if (s.agentId && !s.ended) seen.add(s.agentId);
  return [...hookAgents(claimed, now), ...unreportedMissions(seen)];
}

function hookAgents(claimed: Set<string>, now: number): RawAgent[] {
  return hookSessions(now, claimed)
    .filter((s) => !s.ended && !claimed.has(s.sessionId))
    // A mission's session stays while Hameau knows its process runs, quiet or not (server/mission-sessions.ts).
    .filter((s) => s.host || alive(s.pid) === true || now - s.lastEventAt < SHOW_MS || missionOrigin(s.agentId))
    .map((s): RawAgent => {
      // A drive's root has no name of its own: show it whole ("E:\").
      const project = s.cwd ? path.basename(s.cwd) || path.parse(s.cwd).root.replace(/^\/$/, "") : "claude";
      const where = s.cwd ? tildePath(s.cwd, os.homedir()) : null;
      return {
        id: `session:${s.sessionId}`,
        source: "hooks",
        sessionId: s.sessionId,
        label: null,
        title: project,
        subtitle: where ?? "",
        status: s.status,
        cwd: s.cwd,
        group: { key: `cwd:${pathKey(s.cwd ?? "")}`, label: project, order: 1000 },
        place: where ? `${where} (${s.host ?? "hors hôte"})` : (s.host ?? "hors hôte"),
        caps: { prompt: false, keys: false, terminal: false, focus: false },
        activeAt: s.lastEventAt,
        wait: s.wait,
        ...(s.host ? { host: s.host } : {}),
        ...(missionOrigin(s.agentId) ? { origin: "mission" as const } : {}),
      };
    });
}

export function hooksLastEventAt(): number | null {
  return lastEventAt;
}

// The installation lives in install.ts; re-exported for the daemon's imports.
export { COMMAND, HOOK_EVENTS, HOOK_SCRIPT, SETTINGS_FILE, hooksInstalled, installHooks, uninstallAllHooks, uninstallHooks } from "./install.ts";
