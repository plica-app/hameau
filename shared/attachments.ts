// Shared between the bridge and the web app: how attachments travel inside a prompt.

import { pathKey } from "./scope.ts";

export const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp"]);

export const ATTACHMENT_EXT = new Set([
  ...IMAGE_EXT,
  ".pdf", ".txt", ".md", ".csv", ".json", ".log", ".yaml", ".yml", ".xml", ".sql", ".html", ".css",
  ".ts", ".tsx", ".js", ".jsx", ".py", ".sh", ".diff", ".patch",
]);

/**
 * Attachments travel as text: the message keeps references like "[Image #1]" where the
 * user put them, and ends with one "[Image #1] : /abs/path" line per file, which the
 * agent reads. "Pièce jointe : /path" is the older format, still parsed. A Windows path may hold
 * spaces: the profile folder often does.
 */
const LINE_RE = /^(?:\[(Image|Fichier) #(\d+)\] : |Pièce jointe : )(\S+|[A-Za-z]:[\\/].*\S)\s*$/;
const DRIVE = /^[A-Za-z]:[\\/]/;
export const REF_RE = /\[(?:Image|Fichier) #\d+\]/g;

export interface Attachment {
  path: string;
  /** "[Image #1]", or null for the older format. */
  ref: string | null;
  /** File name in the uploads folder when it came from hameau (servable), else null. */
  upload: string | null;
  label: string;
  image: boolean;
}

export function attachmentRef(image: boolean, n: number): string {
  return `[${image ? "Image" : "Fichier"} #${n}]`;
}

export function attachmentLine(ref: string, path: string): string {
  return `${ref} : ${path}`;
}

/**
 * Splits a user message into its text and the attachments hameau added. `uploadsDir` is the folder
 * the service keeps uploads in (it says so in its state): a file directly inside it can be previewed.
 * Without it, the older guess on the default location's path.
 */
export function splitAttachments(text: string, uploadsDir?: string | null): { text: string; attachments: Attachment[] } {
  const dir = uploadsDir ? uploadsDir.replace(/\/+$/, "") + "/" : null;
  const attachments: Attachment[] = [];
  const kept: string[] = [];
  for (const line of text.split("\n")) {
    const m = LINE_RE.exec(line);
    if (!m) {
      kept.push(line);
      continue;
    }
    const p = m[3]!;
    const windows = DRIVE.test(p);
    const cut = windows ? Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\")) : p.lastIndexOf("/");
    const file = p.slice(cut + 1);
    const ext = file.includes(".") ? file.slice(file.lastIndexOf(".")).toLowerCase() : "";
    const inUploads = windows
      ? uploadsDir
        ? pathKey(p.slice(0, cut)) === pathKey(uploadsDir)
        : p.replace(/\\/g, "/").includes("/hameau/uploads/")
      : dir
        ? p.startsWith(dir) && !p.slice(dir.length).includes("/")
        : p.includes("/hameau/uploads/");
    const upload = inUploads ? file : null;
    // Uploaded names are "<stamp>-<rand>-<original>.<ext>": show the original part.
    const label = upload ? file.replace(/^\d{8}-\d{6}-[0-9a-f]{6}-?/, "") || file : file;
    attachments.push({ path: p, ref: m[1] ? `[${m[1]} #${m[2]}]` : null, upload, label, image: IMAGE_EXT.has(ext) });
  }
  return { text: kept.join("\n").trim(), attachments };
}
