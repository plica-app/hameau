// The local missions journal (docs/spec/missions.md, "Journals"). MI-5 (PLIC-25).
//
// missions.log in the daemon's folder, private, one JSON line per event: time, link id, mission id,
// ticket, tool, Francois or not, outcome, code. Only values that passed their pattern, and codes: never
// ticket text, never a path, never anything the server could phrase. Kept 30 days, 1 MiB at most (the
// oldest lines go first). The Bureau shows it in the link's Missions settings.

import fs from "node:fs";
import { MISSION_PROVIDERS, type MissionJournalEntry, type MissionProvider } from "../shared/protocol.ts";
import { isRecord, writeFileAtomic } from "./files.ts";

export const JOURNAL_LIMITS = { keepMs: 30 * 24 * 3600_000, maxBytes: 1024 * 1024, readMax: 500 } as const;

const ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
const LINK_RE = /^[A-Za-z0-9_-]{1,64}$/;
const TICKET_RE = /^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,6}$/;
const WORD_RE = /^[a-z][a-z_]{1,31}$/;

/** Keeps only the fields of a journal line, each to its pattern: a value that doesn't fit is left out. */
export function cleanEntry(e: unknown): MissionJournalEntry | null {
  if (!isRecord(e) || typeof e.at !== "number" || !Number.isSafeInteger(e.at)) return null;
  if (typeof e.link !== "string" || !LINK_RE.test(e.link) || typeof e.outcome !== "string" || !WORD_RE.test(e.outcome)) return null;
  const out: MissionJournalEntry = { at: e.at, link: e.link, outcome: e.outcome };
  if (typeof e.mission === "string" && ID_RE.test(e.mission)) out.mission = e.mission;
  if (typeof e.ticket === "string" && TICKET_RE.test(e.ticket)) out.ticket = e.ticket;
  if (typeof e.provider === "string" && (MISSION_PROVIDERS as readonly string[]).includes(e.provider)) out.provider = e.provider as MissionProvider;
  if (typeof e.francois === "boolean") out.francois = e.francois;
  if (typeof e.code === "string" && WORD_RE.test(e.code)) out.code = e.code;
  return out;
}

export class MissionJournal {
  private readonly file: string;
  private readonly now: () => number;

  constructor(file: string, now: () => number = Date.now) {
    this.file = file;
    this.now = now;
  }

  /** Adds one line. A journal that can't be written never stops a decision (it is said on stderr). */
  write(e: Omit<MissionJournalEntry, "at">): void {
    const line = cleanEntry({ ...e, at: this.now() });
    if (!line) return;
    try {
      const fresh = !fs.existsSync(this.file);
      fs.appendFileSync(this.file, JSON.stringify(line) + "\n", { mode: 0o600 });
      if (fresh && process.platform !== "win32") fs.chmodSync(this.file, 0o600);
      if (fs.statSync(this.file).size > JOURNAL_LIMITS.maxBytes) this.trim();
    } catch (err) {
      console.error(`journal des missions non écrit : ${(err as Error).message}`);
    }
  }

  private lines(): MissionJournalEntry[] {
    let text = "";
    try {
      text = fs.readFileSync(this.file, "utf8");
    } catch {
      return [];
    }
    const out: MissionJournalEntry[] = [];
    for (const l of text.split("\n")) {
      if (!l) continue;
      try {
        const e = cleanEntry(JSON.parse(l));
        if (e) out.push(e);
      } catch {
        /* a damaged line is skipped */
      }
    }
    return out;
  }

  /** Drops lines older than 30 days, then the oldest until it fits in 1 MiB. */
  trim(): void {
    const now = this.now();
    const kept = this.lines().filter((e) => now - e.at < JOURNAL_LIMITS.keepMs);
    let text = kept.map((e) => JSON.stringify(e) + "\n");
    let size = text.reduce((n, l) => n + Buffer.byteLength(l), 0);
    while (size > JOURNAL_LIMITS.maxBytes * 0.9 && text.length) size -= Buffer.byteLength(text.shift()!);
    try {
      writeFileAtomic(this.file, text.join(""), { mode: 0o600, force: true });
    } catch (err) {
      console.error(`journal des missions non réduit : ${(err as Error).message}`);
    }
  }

  /** Newest first, one link's lines when `link` is given, 500 at most. */
  read(link?: string): MissionJournalEntry[] {
    const now = this.now();
    return this.lines()
      .filter((e) => now - e.at < JOURNAL_LIMITS.keepMs && (!link || e.link === link))
      .reverse()
      .slice(0, JOURNAL_LIMITS.readMax);
  }

  /** A link removed: its lines go too. */
  removeLink(link: string): void {
    const all = this.lines();
    if (!all.some((e) => e.link === link)) return;
    try {
      writeFileAtomic(
        this.file,
        all
          .filter((e) => e.link !== link)
          .map((e) => JSON.stringify(e) + "\n")
          .join(""),
        { mode: 0o600, force: true },
      );
    } catch (err) {
      console.error(`journal des missions : ${(err as Error).message}`);
    }
  }
}
