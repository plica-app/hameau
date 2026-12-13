// Subagents ("stagiaires") of each Claude session: Claude Code writes them next to the session's
// transcript, in <session>/subagents/agent-<id>.meta.json (type, description, `finished` once
// done) and agent-<id>.jsonl (their own transcript).
// Active = not finished and written to recently. Just-finished ones are kept for a short while so
// the UI can show them leave.

import fs from "node:fs";
import path from "node:path";
import type { Subagent } from "../shared/protocol.ts";
import { inDefaultAccount, linkFree } from "./claude-dirs.ts";
import { locate, summarizeTool } from "./transcripts.ts";

/** Silent longer than this without `finished`: considered dead (killed session, crash). */
const STALE_MS = 20 * 60_000;
/** Finished ones stay visible this long, walking out. */
const LINGER_MS = 45_000;
const TAIL_BYTES = 32 * 1024;

const doingCache = new Map<string, { mtimeMs: number; doing: string | null }>();

function readMeta(file: string): Record<string, unknown> | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** What the subagent is doing now: its last tool call, read from the end of its transcript. */
function lastActivity(file: string, mtimeMs: number): string | null {
  const hit = doingCache.get(file);
  if (hit?.mtimeMs === mtimeMs) return hit.doing;
  let doing: string | null = null;
  try {
    const fd = fs.openSync(file, "r");
    const size = fs.fstatSync(fd).size;
    const buf = Buffer.alloc(Math.min(TAIL_BYTES, size));
    fs.readSync(fd, buf, 0, buf.length, size - buf.length);
    fs.closeSync(fd);
    // Read from the middle of the file, the first line is cut: skip it. From the start it is whole.
    const lines = buf.toString("utf8").split("\n").slice(buf.length < size ? 1 : 0).reverse();
    for (const line of lines) {
      let entry: { type?: string; message?: { content?: unknown } };
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      if (entry.type !== "assistant" || !Array.isArray(entry.message?.content)) continue;
      const parts = entry.message.content as { type?: string; name?: string; input?: Record<string, unknown> }[];
      const tool = parts.findLast((p) => p.type === "tool_use" && p.name);
      if (tool) {
        const s = summarizeTool(tool.name!, tool.input);
        doing = s ? `${tool.name} · ${s}` : tool.name!;
      } else if (parts.some((p) => p.type === "text")) doing = "rédige";
      break;
    }
  } catch {
    /* unreadable: no activity */
  }
  doingCache.set(file, { mtimeMs, doing });
  return doing;
}

/** Entries for transcripts silent longer than STALE_MS are never read again: forget them. */
function forgetStale(now: number) {
  for (const [file, v] of doingCache) if (now - v.mtimeMs > STALE_MS) doingCache.delete(file);
}

/** Subagent transcripts whose last activity is remembered (for the tests). */
export function activityCacheSize(): number {
  return doingCache.size;
}

export function listSubagents(sessionId: string | null, now = Date.now()): Subagent[] {
  forgetStale(now);
  if (!sessionId) return [];
  const transcript = locate(sessionId);
  if (!transcript) return [];
  const dir = path.join(transcript.replace(/\.jsonl$/, ""), "subagents");
  if (!inDefaultAccount(transcript) && !linkFree(dir)) return [];
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const out: Subagent[] = [];
  for (const name of names) {
    const m = /^agent-([\w-]+)\.meta\.json$/.exec(name);
    if (!m) continue;
    const id = m[1]!;
    const log = path.join(dir, `agent-${id}.jsonl`);
    let st: fs.Stats;
    try {
      st = fs.statSync(log);
    } catch {
      continue;
    }
    const age = now - st.mtimeMs;
    // Cheap filter before reading the meta: old files are neither active nor just finished.
    if (age > STALE_MS) continue;
    const meta = readMeta(path.join(dir, name));
    if (!meta) continue;
    const finished = meta.finished === true;
    if (finished && age > LINGER_MS) continue;
    out.push({
      id,
      first: "",
      type: String(meta.agentType ?? "agent"),
      description: String(meta.description ?? ""),
      depth: Number.isInteger(meta.spawnDepth) && (meta.spawnDepth as number) > 0 ? (meta.spawnDepth as number) : 1,
      background: meta.requestShape === "background",
      startedAt: st.birthtimeMs || st.ctimeMs,
      lastActivityAt: st.mtimeMs,
      finished,
      doing: finished ? null : lastActivity(log, st.mtimeMs),
    });
  }
  return out.sort((a, b) => a.startedAt - b.startedAt || a.id.localeCompare(b.id));
}
