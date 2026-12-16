// Files attached from the browser. They are written to a local folder and the agent
// receives their absolute path in the prompt (Claude Code reads images, PDFs and text).

import fs from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { ATTACHMENT_EXT, IMAGE_EXT } from "../shared/attachments.ts";
import { CodedError } from "./errors.ts";
import { writeFileAtomic } from "./files.ts";
import { paths } from "./paths.ts";
import { mkdirPrivate } from "./private.ts";

export const UPLOAD_DIR = paths.uploads();
export const UPLOAD_LIMIT = 25 * 1024 * 1024;

const MIME_EXT: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "application/pdf": ".pdf",
  "text/plain": ".txt",
  "text/markdown": ".md",
  "text/csv": ".csv",
  "application/json": ".json",
};

const EXT_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".pdf": "application/pdf",
};

export class UploadError extends CodedError {}

/** Saves the bytes and returns the absolute path to give the agent. */
export async function saveUpload(data: Buffer, originalName: string, mime: string): Promise<{ path: string; name: string }> {
  if (!data.length) throw new UploadError("fichier vide", "emptyFile");
  const fromName = path.extname(originalName).toLowerCase();
  const ext = ATTACHMENT_EXT.has(fromName) ? fromName : MIME_EXT[mime.split(";")[0]!.trim()];
  if (!ext || !ATTACHMENT_EXT.has(ext)) throw new UploadError(`type de fichier non accepté : ${fromName || mime || "inconnu"}`, "fileType", { name: fromName || mime || "?" });
  const base = path.basename(originalName, path.extname(originalName)).replace(/[^\w-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  const name = `${stamp}-${randomBytes(3).toString("hex")}${base ? `-${base}` : ""}${ext}`;
  mkdirPrivate(UPLOAD_DIR);
  const file = path.join(UPLOAD_DIR, name);
  // Atomic and private: an interrupted upload never leaves half a file for the agent to read.
  writeFileAtomic(file, data, { mode: 0o600, force: true });
  return { path: file, name };
}

/** Reads back an upload for the thread preview; only plain names inside UPLOAD_DIR. */
export async function readUpload(name: string): Promise<{ data: Buffer; mime: string; inline: boolean } | null> {
  if (!/^[\w-]+(\.[\w]+)$/.test(name)) return null;
  const ext = path.extname(name).toLowerCase();
  const data = await fs.readFile(path.join(UPLOAD_DIR, name)).catch(() => null);
  if (!data) return null;
  const inline = IMAGE_EXT.has(ext);
  return { data, mime: EXT_MIME[ext] ?? "application/octet-stream", inline };
}

// ---------------------------------------------------------------------------
// Clean-up (review A3): the folder would otherwise grow forever (25 MB per file at most)
// ---------------------------------------------------------------------------

/** What saveUpload names a file: only those are ever deleted, nothing else put in the folder. */
const UPLOAD_NAME_RE = /^\d{8}-\d{6}-[0-9a-f]{6}(?:-[\w-]+)?\.[\w]+$/;
/** The same names inside a transcript (the prompt carries the file's absolute path). */
const UPLOAD_REF_RE = /\d{8}-\d{6}-[0-9a-f]{6}(?:-[\w-]+)?\.[A-Za-z0-9]+/g;

export const UPLOAD_MAX_AGE_MS = 30 * 24 * 3600_000;
export const UPLOAD_MAX_BYTES = 500 * 1024 * 1024;
/** Never deleted however old the folder is: just attached, the prompt may not be sent yet. */
export const UPLOAD_GRACE_MS = 3600_000;

/**
 * The uploads named in these transcripts (the conversations the interface shows right now), read
 * in slices so a long transcript never sits whole in memory.
 */
export async function referencedUploads(transcripts: string[]): Promise<Set<string>> {
  const names = new Set<string>();
  for (const file of transcripts) {
    let fh: fs.FileHandle | undefined;
    try {
      fh = await fs.open(file, "r");
      const buf = Buffer.alloc(4 * 1024 * 1024);
      let pos = 0;
      let tail = "";
      for (;;) {
        const { bytesRead } = await fh.read(buf, 0, buf.length, pos);
        if (!bytesRead) break;
        pos += bytesRead;
        // Names are ASCII: a character cut at the slice's edge can't hide one. Keep the last bytes
        // in case a name straddles two slices.
        const text = tail + buf.subarray(0, bytesRead).toString("latin1");
        for (const m of text.matchAll(UPLOAD_REF_RE)) names.add(m[0]);
        tail = text.slice(-128);
      }
    } catch {
      /* gone or unreadable: it shows nothing */
    } finally {
      await fh?.close();
    }
  }
  return names;
}

/**
 * Deletes uploads older than `maxAgeMs`, then the oldest ones while the folder holds more than
 * `maxBytes`. Never a file a visible conversation still names (`referenced`), never one younger than
 * `graceMs`, never a file saveUpload did not name. Returns the names removed.
 */
export async function cleanUploads(opts: { referenced: Set<string>; now?: number; dir?: string; maxAgeMs?: number; maxBytes?: number; graceMs?: number }): Promise<{ removed: string[]; bytes: number }> {
  const { referenced, now = Date.now(), dir = UPLOAD_DIR, maxAgeMs = UPLOAD_MAX_AGE_MS, maxBytes = UPLOAD_MAX_BYTES, graceMs = UPLOAD_GRACE_MS } = opts;
  let entries: string[];
  try {
    entries = await fs.readdir(dir);
  } catch {
    return { removed: [], bytes: 0 };
  }
  const files: { name: string; size: number; mtime: number }[] = [];
  for (const name of entries) {
    if (!UPLOAD_NAME_RE.test(name)) continue;
    try {
      const st = await fs.lstat(path.join(dir, name));
      if (st.isFile()) files.push({ name, size: st.size, mtime: st.mtimeMs });
    } catch {
      /* removed meanwhile */
    }
  }
  files.sort((a, b) => a.mtime - b.mtime);
  let total = files.reduce((n, f) => n + f.size, 0);
  const removed: string[] = [];
  let bytes = 0;
  for (const f of files) {
    const age = now - f.mtime;
    if (referenced.has(f.name) || age < graceMs) continue;
    if (age <= maxAgeMs && total <= maxBytes) continue;
    try {
      await fs.rm(path.join(dir, f.name));
      removed.push(f.name);
      bytes += f.size;
      total -= f.size;
    } catch {
      /* already gone */
    }
  }
  return { removed, bytes };
}
