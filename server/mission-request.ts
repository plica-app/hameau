// Missions, what the server sends (docs/spec/missions.md, "GET /v1/missions", "The mission request").
// MI-5 (PLIC-25). Everything here is pure: no file, no network, no clock.
//
// - The body is read up to 4 KiB and no further, whatever the server announces.
// - It is parsed by a strict JSON reader: a duplicate key is a refusal (JSON.parse keeps the last one,
//   so two readers could disagree on what was sent). `__proto__` is an own key like any other.
// - The top level must be exactly `{ "v": 1, "missions": [ …at most 4… ] }`, otherwise the response is
//   ignored whole. Each item is then checked alone against the seven closed fields.

import { MISSION_LIMITS, MISSION_PROVIDERS, type MissionRequest } from "../shared/protocol.ts";

export const MISSION_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
export const MISSION_TICKET_RE = /^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,6}$/;
const WORKSPACE_RE = /^[A-Za-z0-9_-]{22}$/;
const OWNER_RE = /^[A-Za-z0-9_-]{16,64}$/;
const FIELDS = ["id", "workspace", "ticket", "provider", "francois", "createdAt", "requester"] as const;

/** "DEMO-137" → "DEMO". */
export const ticketPrefix = (ticket: string) => ticket.slice(0, ticket.lastIndexOf("-"));

// --- Strict JSON ------------------------------------------------------------------------------------

type Parsed = { ok: true; value: unknown } | { ok: false };
const MAX_DEPTH = 32;

/** JSON as RFC 8259 says, refusing duplicate keys. Objects come out with a null prototype. */
export function parseStrictJson(text: string): Parsed {
  let i = 0;
  const fail = (): never => {
    throw new SyntaxError("json");
  };
  const ws = () => {
    while (i < text.length && (text[i] === " " || text[i] === "\t" || text[i] === "\n" || text[i] === "\r")) i++;
  };
  const string = (): string => {
    if (text[i] !== '"') fail();
    i++;
    let out = "";
    for (;;) {
      if (i >= text.length) fail();
      const c = text.charCodeAt(i);
      if (c === 0x22) {
        i++;
        return out;
      }
      if (c < 0x20) fail();
      if (c === 0x5c) {
        const e = text[i + 1];
        i += 2;
        if (e === '"' || e === "\\" || e === "/") out += e;
        else if (e === "b") out += "\b";
        else if (e === "f") out += "\f";
        else if (e === "n") out += "\n";
        else if (e === "r") out += "\r";
        else if (e === "t") out += "\t";
        else if (e === "u") {
          const hex = text.slice(i, i + 4);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail();
          out += String.fromCharCode(parseInt(hex, 16));
          i += 4;
        } else fail();
      } else {
        out += text[i];
        i++;
      }
    }
  };
  const NUMBER = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
  const value = (depth: number): unknown => {
    if (depth > MAX_DEPTH) fail();
    ws();
    const c = text[i];
    if (c === "{") {
      i++;
      const obj = Object.create(null) as Record<string, unknown>;
      ws();
      if (text[i] === "}") {
        i++;
        return obj;
      }
      for (;;) {
        ws();
        const key = string();
        if (Object.hasOwn(obj, key)) fail();
        ws();
        if (text[i] !== ":") fail();
        i++;
        obj[key] = value(depth + 1);
        ws();
        if (text[i] === ",") {
          i++;
          continue;
        }
        if (text[i] === "}") {
          i++;
          return obj;
        }
        fail();
      }
    }
    if (c === "[") {
      i++;
      const arr: unknown[] = [];
      ws();
      if (text[i] === "]") {
        i++;
        return arr;
      }
      for (;;) {
        arr.push(value(depth + 1));
        ws();
        if (text[i] === ",") {
          i++;
          continue;
        }
        if (text[i] === "]") {
          i++;
          return arr;
        }
        fail();
      }
    }
    if (c === '"') return string();
    if (text.startsWith("true", i)) return (i += 4), true;
    if (text.startsWith("false", i)) return (i += 5), false;
    if (text.startsWith("null", i)) return (i += 4), null;
    NUMBER.lastIndex = i;
    const m = NUMBER.exec(text);
    if (!m) fail();
    i += m![0].length;
    return Number(m![0]);
  };
  try {
    const v = value(0);
    ws();
    if (i !== text.length) fail();
    return { ok: true, value: v };
  } catch {
    return { ok: false };
  }
}

// --- Reading ----------------------------------------------------------------------------------------

/** Reads at most `max` bytes of a body, as UTF-8. More, or not UTF-8: refused (the rest is never read). */
export async function readCapped(res: Response, max: number): Promise<{ ok: true; text: string } | { ok: false }> {
  const reader = res.body?.getReader();
  if (!reader) return { ok: true, text: "" };
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        void reader.cancel().catch(() => {});
        return { ok: false };
      }
      chunks.push(value);
    }
    return { ok: true, text: new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)) };
  } catch {
    void reader.cancel().catch(() => {});
    return { ok: false };
  }
}

// --- Checking -----------------------------------------------------------------------------------------

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The top level of GET /v1/missions; `ok: false` means the whole response is ignored. */
export function parseMissionsResponse(text: string): { ok: true; items: unknown[] } | { ok: false } {
  if (Buffer.byteLength(text) > MISSION_LIMITS.maxResponseBytes) return { ok: false };
  const p = parseStrictJson(text);
  if (!p.ok || !isObject(p.value)) return { ok: false };
  const keys = Object.keys(p.value);
  if (keys.length !== 2 || !keys.includes("v") || !keys.includes("missions")) return { ok: false };
  if (p.value.v !== 1) return { ok: false };
  const list = p.value.missions;
  if (!Array.isArray(list) || list.length > MISSION_LIMITS.maxPerResponse) return { ok: false };
  // The response schema says `items: { type: "object" }`: anything else is a top level that doesn't
  // match, ignored whole (spec, GET /v1/missions). An object with wrong fields is refused on its own.
  if (!list.every(isObject)) return { ok: false };
  return { ok: true, items: list };
}

/** The item's id when it is a string of the id pattern (safe in a path), else null. */
export function idOf(item: unknown): string | null {
  return isObject(item) && typeof item.id === "string" && MISSION_ID_RE.test(item.id) ? item.id : null;
}

/** One item against the seven closed fields: no other field, every type, pattern and bound. */
export function validateMission(item: unknown): { ok: true; value: MissionRequest } | { ok: false } {
  if (!isObject(item)) return { ok: false };
  const keys = Object.keys(item);
  if (keys.length !== FIELDS.length || !FIELDS.every((k) => Object.hasOwn(item, k))) return { ok: false };
  const { id, workspace, ticket, provider, francois, createdAt, requester } = item;
  if (typeof id !== "string" || !MISSION_ID_RE.test(id)) return { ok: false };
  if (typeof workspace !== "string" || !WORKSPACE_RE.test(workspace)) return { ok: false };
  if (typeof ticket !== "string" || !MISSION_TICKET_RE.test(ticket)) return { ok: false };
  if (typeof provider !== "string" || !(MISSION_PROVIDERS as readonly string[]).includes(provider)) return { ok: false };
  if (typeof francois !== "boolean") return { ok: false };
  if (typeof createdAt !== "number" || !Number.isSafeInteger(createdAt) || createdAt < 1) return { ok: false };
  if (typeof requester !== "string" || !OWNER_RE.test(requester)) return { ok: false };
  return { ok: true, value: { id, workspace, ticket, provider: provider as MissionRequest["provider"], francois, createdAt, requester } };
}
