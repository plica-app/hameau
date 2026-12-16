// Incremental reader for Claude Code transcripts (~/.claude/projects/*/<session>.jsonl, or the same in
// another account's configuration folder: server/claude-dirs.ts).
// Turns raw JSONL entries into chat items: user / assistant bubbles, grouped tool calls, events.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ChatItem, ConversationMeta, ToolCall } from "../shared/protocol.ts";
import { splitAttachments } from "../shared/attachments.ts";
import { tildePath } from "../shared/scope.ts";
import { PROJECTS, checkTranscript, otherProjects, reportedTranscript } from "./claude-dirs.ts";

const SESSION_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_ITEMS = 3000;
/** Read in slices of this size, so a first read of a huge transcript never holds it all at once. */
const CHUNK = 4 * 1024 * 1024;
/** A conversation nobody asked for since this long is dropped from memory (read again if asked). */
const IDLE_MS = 30 * 60_000;
/** A session whose transcript was not found is not searched for again before this. */
const MISS_MS = 5_000;

interface Cache {
  file: string;
  offset: number;
  /** Bytes of the last, unfinished line: kept as bytes, since a read may stop inside a character. */
  partial: Buffer;
  lastUsed: number;
  /** The read in progress: a second caller waits for it instead of reading the same bytes again. */
  reading: Promise<void> | null;
  items: ChatItem[];
  /** tool_use id -> call, to flag errors when the result arrives. */
  tools: Map<string, ToolCall>;
  /** Last tool call or "rédige", for the office screens. */
  doing: string | null;
  /** Tokens in the context at the last assistant turn, and the largest seen. */
  context: number;
  peak: number;
  compactedAt: string | null;
}

/** Context windows: 200k, or 1M once a session went past 200k (1M models). */
function contextWindow(peak: number): number {
  return peak > 200_000 ? 1_000_000 : 200_000;
}

const located = new Map<string, string>();
const misses = new Map<string, number>();
const caches = new Map<string, Cache>();

/** In the other accounts' folders, after the default one. */
function locateElsewhere(sessionId: string): string | null {
  for (const projects of otherProjects()) {
    try {
      for (const dir of fs.readdirSync(projects)) {
        const f = checkTranscript(path.join(projects, dir, `${sessionId}.jsonl`), sessionId);
        if (f) return f;
      }
    } catch {
      /* unreadable */
    }
  }
  return null;
}

export function locate(sessionId: string, now = Date.now()): string | null {
  if (!SESSION_RE.test(sessionId)) return null;
  // Where the session itself says it is: another account may hold an older copy of the same one.
  const reported = reportedTranscript(sessionId);
  if (reported) return reported;
  const known = located.get(sessionId);
  if (known && fs.existsSync(known)) return known;
  // Every miss scans the projects folder: called for each agent on every refresh, remember it a moment.
  const missed = misses.get(sessionId);
  if (missed !== undefined && now - missed < MISS_MS) return null;
  let found: string | null = null;
  try {
    for (const dir of fs.readdirSync(PROJECTS)) {
      const f = path.join(PROJECTS, dir, `${sessionId}.jsonl`);
      if (fs.existsSync(f)) {
        found = f;
        break;
      }
    }
  } catch {
    /* no projects dir */
  }
  if (!found) found = locateElsewhere(sessionId);
  if (found) {
    located.set(sessionId, found);
    misses.delete(sessionId);
  } else misses.set(sessionId, now); // a new session may not have written yet: retried soon
  return found;
}

// ---------------------------------------------------------------------------
// Entry -> items
// ---------------------------------------------------------------------------

type Part = { type?: string; text?: string; name?: string; id?: string; input?: Record<string, unknown>; tool_use_id?: string; is_error?: boolean };

function shortPath(p: unknown): string {
  if (typeof p !== "string") return "";
  return path.isAbsolute(p) ? tildePath(p, os.homedir()) : p;
}

function oneLine(s: unknown, max = 110): string {
  if (typeof s !== "string") return "";
  const line = s.replace(/\s+/g, " ").trim();
  return line.length > max ? line.slice(0, max - 1) + "…" : line;
}

export function summarizeTool(name: string, input: Record<string, unknown> = {}): string {
  switch (name) {
    case "Bash":
      return oneLine(input.description) || oneLine(input.command);
    case "Read":
    case "Write":
    case "Edit":
    case "NotebookEdit":
      return shortPath(input.file_path ?? input.notebook_path);
    case "Grep":
    case "Glob":
      return oneLine(input.pattern);
    case "Agent":
    case "Task":
      return oneLine(input.description);
    case "Skill":
      return oneLine(input.skill);
    case "WebFetch":
      return oneLine(input.url);
    case "WebSearch":
      return oneLine(input.query);
    default: {
      const first = Object.values(input).find((v) => typeof v === "string");
      return oneLine(first);
    }
  }
}

function cleanUserText(raw: string): string | null {
  if (/^\s*<local-command-(stdout|stderr|caveat)>/.test(raw)) return null;
  const cmd = /<command-name>([^<]+)<\/command-name>/.exec(raw);
  if (cmd) {
    const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(raw)?.[1]?.trim();
    return `${cmd[1]!.trim()}${args ? ` ${args}` : ""}`;
  }
  const text = raw.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
  return text || null;
}

function taskNotification(raw: string): string {
  const summary = /<summary>([\s\S]*?)<\/summary>/.exec(raw)?.[1];
  const status = /<status>([\s\S]*?)<\/status>/.exec(raw)?.[1];
  return oneLine(summary || `Tâche de fond ${status ?? "terminée"}`, 160);
}

function ingestEntry(cache: Cache, entry: Record<string, any>) {
  if (entry.isSidechain || entry.isMeta) return;
  const id: string = entry.uuid ?? `${entry.timestamp}-${cache.items.length}`;
  const ts: string = entry.timestamp ?? new Date().toISOString();
  const content: unknown = entry.message?.content;
  const parts: Part[] = typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content : [];

  if (entry.type === "user") {
    // Tool results only update the matching call.
    for (const p of parts) {
      if (p.type === "tool_result" && p.tool_use_id && p.is_error) {
        const call = cache.tools.get(p.tool_use_id);
        if (call) call.error = true;
      }
    }
    const raw = parts.filter((p) => p.type === "text").map((p) => p.text ?? "").join("\n");
    // Images pasted straight into the terminal arrive as image parts.
    const images = parts.filter((p) => p.type === "image").length;
    if (!raw.trim() && !images) return;
    // Claude Code injects the compaction summary as a user message: show a marker instead.
    if (entry.isCompactSummary) {
      cache.compactedAt = ts;
      push(cache, { kind: "notice", id, ts, text: "Contexte résumé, la conversation continue", code: "compacted" });
      return;
    }
    const kind = entry.origin?.kind;
    if (kind === "task-notification" || raw.trimStart().startsWith("<task-notification>")) {
      push(cache, { kind: "event", id, ts, text: taskNotification(raw) });
      return;
    }
    if (kind && kind !== "human") return; // other automated injections
    const text = cleanUserText(raw) ?? "";
    if (text || images) push(cache, { kind: "user", id, ts, text, ...(images ? { images } : {}) });
    return;
  }

  if (entry.type === "assistant") {
    const u = entry.message?.usage;
    if (u) {
      const used = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
      if (used > 0) {
        cache.context = used;
        cache.peak = Math.max(cache.peak, used);
      }
    }
    const tool = parts.findLast((p) => p.type === "tool_use");
    if (tool) {
      const sum = summarizeTool(tool.name ?? "", tool.input);
      cache.doing = sum ? `${tool.name} · ${sum}` : (tool.name ?? null);
    } else if (parts.some((p) => p.type === "text" && p.text?.trim())) cache.doing = "rédige";
    parts.forEach((p, i) => {
      if (p.type === "text" && p.text?.trim()) {
        push(cache, { kind: "assistant", id: `${id}:${i}`, ts, text: p.text.trim() });
      } else if (p.type === "tool_use") {
        const call: ToolCall = { name: p.name ?? "tool", summary: summarizeTool(p.name ?? "", p.input) };
        if (p.id) cache.tools.set(p.id, call);
        const last = cache.items.at(-1);
        if (last?.kind === "tools") last.tools.push(call);
        else push(cache, { kind: "tools", id: `${id}:${i}`, ts, tools: [call] });
      }
    });
  }
}

function push(cache: Cache, item: ChatItem) {
  cache.items.push(item);
  if (cache.items.length > MAX_ITEMS) cache.items.splice(0, cache.items.length - MAX_ITEMS);
  if (cache.tools.size > 5000) cache.tools.clear();
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

const fresh = (file: string, now: number): Cache => ({
  file,
  offset: 0,
  partial: Buffer.alloc(0),
  lastUsed: now,
  reading: null,
  items: [],
  tools: new Map(),
  doing: null,
  context: 0,
  peak: 0,
  compactedAt: null,
});

/** Drops the conversations nobody asked for lately (sessions that ended, agents gone). */
function forgetIdle(now: number) {
  for (const [id, c] of caches) {
    if (now - c.lastUsed > IDLE_MS) {
      caches.delete(id);
      located.delete(id);
    }
  }
  for (const [id, at] of misses) if (now - at > MISS_MS) misses.delete(id);
}

/** Splits complete lines off `bytes` (decoded only once whole) and ingests them. */
function ingestBytes(cache: Cache, bytes: Buffer) {
  let start = 0;
  for (let nl = bytes.indexOf(10); nl !== -1; nl = bytes.indexOf(10, start)) {
    const line = bytes.toString("utf8", start, nl);
    start = nl + 1;
    if (!line.trim()) continue;
    try {
      ingestEntry(cache, JSON.parse(line));
    } catch {
      /* skip malformed line */
    }
  }
  cache.partial = Buffer.from(bytes.subarray(start));
}

/** Reads whatever was appended since last time. Returns null when there is no transcript. */
export async function loadConversation(sessionId: string, now = Date.now()): Promise<Cache | null> {
  forgetIdle(now);
  const file = locate(sessionId, now);
  if (!file) return null;
  let cache = caches.get(sessionId);
  if (!cache || cache.file !== file) {
    cache = fresh(file, now);
    caches.set(sessionId, cache);
  }
  cache.lastUsed = now;
  // The refresh and a browser may ask at the same time: one read at a time, or lines come twice.
  while (cache.reading) await cache.reading;
  const c = cache;
  c.reading = readAppended(c, now).finally(() => (c.reading = null));
  await c.reading;
  return c;
}

async function readAppended(cache: Cache, now: number): Promise<void> {
  const file = cache.file;
  const { size } = await fs.promises.stat(file);
  if (size < cache.offset) Object.assign(cache, { ...fresh(file, now), reading: cache.reading }); // truncated or rewritten: start over
  if (size === cache.offset) return;

  const fh = await fs.promises.open(file, "r");
  try {
    while (cache.offset < size) {
      const buf = Buffer.alloc(Math.min(CHUNK, size - cache.offset));
      const { bytesRead } = await fh.read(buf, 0, buf.length, cache.offset);
      if (!bytesRead) break;
      cache.offset += bytesRead;
      ingestBytes(cache, cache.partial.length ? Buffer.concat([cache.partial, buf.subarray(0, bytesRead)]) : buf.subarray(0, bytesRead));
    }
  } finally {
    await fh.close();
  }
}

/** Sessions whose conversation is held in memory (for the tests). */
export function cachedSessions(): string[] {
  return [...caches.keys()];
}

export async function conversationMeta(sessionId: string | null): Promise<ConversationMeta> {
  if (!sessionId) return { sessionId, hasTranscript: false, last: null };
  const cache = await loadConversation(sessionId).catch(() => null);
  if (!cache) return { sessionId, hasTranscript: false, last: null };
  let last: ConversationMeta["last"] = null;
  for (let i = cache.items.length - 1; i >= 0; i--) {
    const it = cache.items[i]!;
    if (it.kind === "user" || it.kind === "assistant") {
      let text = it.text;
      if (it.kind === "user") {
        const s = splitAttachments(text);
        const n = s.attachments.length + (it.images ?? 0);
        text = [n ? `📎 ${n > 1 ? `${n} pièces jointes` : (s.attachments[0]?.label ?? "image")}` : "", s.text].filter(Boolean).join(" ");
      }
      last = { kind: it.kind, text: oneLine(text.replace(/[#*`|>_]/g, ""), 140), ts: it.ts };
      break;
    }
  }
  return {
    sessionId,
    hasTranscript: true,
    last,
    doing: cache.doing,
    context: cache.context ? { used: cache.context, max: contextWindow(cache.peak), compactedAt: cache.compactedAt } : null,
  };
}
