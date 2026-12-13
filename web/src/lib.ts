import { useEffect, useState } from "react";
import type {
  Action,
  AgentStatus,
  ChoicesResponse,
  ConversationResponse,
  ReadFormat,
  ReadResponse,
} from "../../shared/protocol.ts";
import { liveRecord, t, tCode } from "./i18n.ts";
import { authFetch } from "./auth.ts";
import { tildePath } from "../../shared/scope.ts";

const STATUS_KEYS: AgentStatus[] = ["blocked", "working", "done", "idle", "unknown"];
/** Labels follow the current language. */
export const STATUS_LABEL = liveRecord(STATUS_KEYS, (k) => t(`status.${k}`));
export const STATUSES: { key: AgentStatus; label: string }[] = STATUS_KEYS.map((key) => ({
  key,
  get label() {
    return STATUS_LABEL[key];
  },
}));

let home = "";
/** The service's home folder, from its state (HameauState.home): Windows paths are shown from it. */
export function setHome(dir: string | null | undefined) {
  home = dir ?? "";
}

export function shortPath(p?: string | null): string {
  if (p && /^[A-Za-z]:[\\/]/.test(p)) return tildePath(p, home);
  return p ? p.replace(/^\/Users\/[^/]+/, "~") : "";
}

/** The daemon's error, translated when it comes with a code (older daemons send only the text). */
function apiError(data: { error?: string; code?: string; params?: Record<string, string | number> }, res: Response): Error {
  const msg = (data.code && tCode(`err.${data.code}`, data.params)) || data.error || res.statusText;
  return Object.assign(new Error(msg), { code: data.code });
}

export async function postAction(body: Action): Promise<unknown> {
  const res = await authFetch("/api/action", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw apiError(data, res);
  return data;
}

/** Stores a file next to the bridge; the returned path goes into the prompt. */
export async function uploadFile(file: File): Promise<{ path: string; name: string }> {
  const res = await authFetch(`/api/upload?name=${encodeURIComponent(file.name)}`, {
    method: "POST",
    headers: { "content-type": file.type || "application/octet-stream" },
    body: file,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw apiError(data, res);
  return data as { path: string; name: string };
}

async function getJson<T>(url: string): Promise<T> {
  const res = await authFetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw apiError(data, res);
  return data as T;
}

export const fetchConversation = (session: string, rev: number, limit = 400) =>
  getJson<ConversationResponse>(`/api/conversation?session=${encodeURIComponent(session)}&rev=${rev}&limit=${limit}`);

export const fetchChoices = (agentId: string) => getJson<ChoicesResponse>(`/api/choices?agent=${encodeURIComponent(agentId)}`);

export const readAgent = (agentId: string, format: ReadFormat, lines = 400) =>
  getJson<ReadResponse>(`/api/read?agent=${encodeURIComponent(agentId)}&lines=${lines}&format=${format}`);

let uploadsDir: string | null = null;
/** The service's uploads folder, from its state (HameauState.uploadsDir): where previewable attachments live. */
export function setUploadsDir(dir: string | null | undefined) {
  uploadsDir = dir ?? null;
}
export const getUploadsDir = () => uploadsDir;

/**
 * An attachment as a blob: URL. `<img src>` and links can't send the session header, so the file is
 * fetched with it and shown from memory (released when the component goes away).
 */
export function useUploadUrl(name: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!name) return;
    let live = true;
    let made: string | null = null;
    authFetch(`/api/upload/${encodeURIComponent(name)}`)
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => {
        if (!b || !live) return;
        made = URL.createObjectURL(b);
        setUrl(made);
      })
      .catch(() => {});
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
      setUrl(null);
    };
  }, [name]);
  return url;
}
