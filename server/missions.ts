// Missions boards: markdown tables an orchestrator keeps up to date (one row per mission), read as
// a fallback for workflows that don't declare their sessions (server/declare.ts wins over them).
//
// Configured in ~/.config/hameau/config.json (HAMEAU_CONFIG), each board with its own vocabulary:
//
//   { "boards": [{
//       "path": "~/runs/index.md",          // the markdown file
//       "team": "my-team",                  // its missions and orchestrator form this team (optional)
//       "columns": { "title": 0, "status": "Statut", "agent": "Agent" },   // name or index
//       "control": { "piloted": "^\\s*pilot", "observed": "^\\s*observ" }, // regexes on the status
//       "done": "termin|fermée|abandon",    // finished missions leave the whiteboard
//       "orchestrator": { "agent": "orchestrator", "space": "^My - Orchestrator$" }
//   }] }
//
// Without a config file, HAMEAU_MISSIONS (path) and HAMEAU_PIN_SPACE (space regex) describe one
// board with the default vocabulary, as before.
// Rows are matched to sessions by a session id found anywhere in the row, else by the agent's name.

import fs from "node:fs";
import type { Control, Mission } from "../shared/protocol.ts";
import { expandHome, paths } from "./paths.ts";

export const CONFIG_FILE = paths.config();
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

export interface BoardConfig {
  path: string;
  team: string | null;
  columns: { title: string | number; status: string | number; agent: string | number };
  control: { piloted: RegExp; observed: RegExp };
  done: RegExp;
  orchestrator: { agent: string | null; space: RegExp | null };
}

/** A board row, with what the board's vocabulary says about it. */
export interface BoardEntry {
  mission: Mission;
  status: string;
  control: Control;
  done: boolean;
  team: string | null;
}

export interface Boards {
  /** key: lowercase session id, or `agent:<agent name>` */
  entries: Record<string, BoardEntry>;
  /** Orchestrator rules of every board (agent name, space label), with their team. */
  orchestrators: { agent: string | null; space: RegExp | null; team: string | null }[];
}

function regex(src: unknown, fallback: string, what: string): RegExp {
  const s = typeof src === "string" && src ? src : fallback;
  try {
    return new RegExp(s, "i");
  } catch {
    console.error(`config : ${what} ignoré, regex invalide (${s})`);
    return new RegExp(fallback, "i");
  }
}

function column(v: unknown, fallback: string | number): string | number {
  return typeof v === "number" || (typeof v === "string" && v) ? v : fallback;
}

function normalize(raw: Record<string, unknown>): BoardConfig | null {
  if (typeof raw.path !== "string" || !raw.path) return null;
  const cols = (raw.columns ?? {}) as Record<string, unknown>;
  const ctl = (raw.control ?? {}) as Record<string, unknown>;
  const orch = (raw.orchestrator ?? {}) as Record<string, unknown>;
  return {
    path: expandHome(raw.path),
    team: typeof raw.team === "string" && raw.team.trim() ? raw.team.trim() : null,
    columns: { title: column(cols.title, 0), status: column(cols.status, "Statut"), agent: column(cols.agent, "Agent") },
    control: { piloted: regex(ctl.piloted, "^\\s*pilot", "control.piloted"), observed: regex(ctl.observed, "^\\s*observ", "control.observed") },
    done: regex(raw.done, "termin|fermée|abandon|done|merged", "done"),
    orchestrator: {
      agent: typeof orch.agent === "string" && orch.agent ? orch.agent : "orchestrator",
      space: typeof orch.space === "string" && orch.space ? regex(orch.space, "$^", "orchestrator.space") : null,
    },
  };
}

let configCache: { mtimeMs: number; boards: BoardConfig[] } | null = null;
/** The version of the file already reported as unreadable: said once, not at every refresh (2 s). */
let reportedUnreadable: number | null = null;

/** Boards from the config file, else from the environment. */
export function boardConfigs(): BoardConfig[] {
  let version = -1;
  try {
    const { mtimeMs } = fs.statSync(CONFIG_FILE);
    version = mtimeMs;
    if (configCache?.mtimeMs === mtimeMs) return configCache.boards;
    const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8")) as { boards?: unknown };
    const boards = (Array.isArray(raw.boards) ? raw.boards : []).map((b) => normalize((b ?? {}) as Record<string, unknown>)).filter((b): b is BoardConfig => !!b);
    configCache = { mtimeMs, boards };
    reportedUnreadable = null;
    return boards;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT" && reportedUnreadable !== version) {
      reportedUnreadable = version;
      console.error(`config : ${CONFIG_FILE} illisible (${(e as Error).message})`);
    }
  }
  // No config file: the environment, as before.
  const env = process.env.HAMEAU_MISSIONS;
  const pin = process.env.HAMEAU_PIN_SPACE;
  const legacy = normalize({ path: env ?? "", orchestrator: pin ? { space: pin } : {} });
  return legacy ? [legacy] : [];
}

function cells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replace(/\\\|/g, "|"));
}

function colIndex(header: string[], col: string | number): number {
  if (typeof col === "number") return col < header.length ? col : -1;
  return header.findIndex((h) => h.toLowerCase() === col.toLowerCase());
}

export function parseBoard(markdown: string, cfg: BoardConfig): Record<string, BoardEntry> {
  const out: Record<string, BoardEntry> = {};
  let header: string[] | null = null;
  for (const line of markdown.split("\n")) {
    if (!line.trim().startsWith("|")) {
      header = null; // a table ended
      continue;
    }
    const row = cells(line);
    if (!header) {
      header = row;
      continue;
    }
    if (row.every((c) => /^:?-{2,}:?$/.test(c))) continue; // separator
    const session = row.map((c) => UUID_RE.exec(c)?.[0]).find(Boolean);
    const agentCol = colIndex(header, cfg.columns.agent);
    const agent = agentCol >= 0 ? (row[agentCol] ?? "").replace(/`/g, "").trim() : "";
    if (!session && (!agent || agent === "—")) continue;
    const titleCol = colIndex(header, cfg.columns.title);
    const statusCol = colIndex(header, cfg.columns.status);
    const status = statusCol >= 0 ? (row[statusCol] ?? "") : "";
    const mission: Mission = {
      title: (titleCol >= 0 ? row[titleCol] : undefined) || session || agent,
      fields: header.map((h, i): [string, string] => [h, row[i] ?? ""]).filter(([, v]) => v && v !== "—"),
    };
    const entry: BoardEntry = {
      mission,
      status,
      control: cfg.control.piloted.test(status) ? "piloted" : cfg.control.observed.test(status) ? "observed" : "free",
      done: cfg.done.test(status),
      team: cfg.team,
    };
    if (session) out[session.toLowerCase()] = entry;
    // Later rows win: a board lists a mission's follow-ups below it.
    if (agent && agent !== "—") out[`agent:${agent.toLowerCase()}`] = entry;
  }
  return out;
}

const fileCache = new Map<string, { mtimeMs: number; entries: Record<string, BoardEntry> }>();

export async function loadBoards(): Promise<Boards> {
  const configs = boardConfigs();
  const entries: Record<string, BoardEntry> = {};
  for (const cfg of configs) {
    if (!cfg.path) continue;
    try {
      const { mtimeMs } = await fs.promises.stat(cfg.path);
      const key = `${cfg.path}|${cfg.team}`;
      let hit = fileCache.get(key);
      if (hit?.mtimeMs !== mtimeMs) {
        hit = { mtimeMs, entries: parseBoard(await fs.promises.readFile(cfg.path, "utf8"), cfg) };
        fileCache.set(key, hit);
      }
      Object.assign(entries, hit.entries);
    } catch {
      /* missing or unreadable board: skip it */
    }
  }
  const orchestrators = configs.map((c) => ({ ...c.orchestrator, team: c.team }));
  // Even without a board, an agent named `orchestrator` is one (and HAMEAU_PIN_SPACE still applies).
  if (!orchestrators.length) {
    const pin = process.env.HAMEAU_PIN_SPACE;
    orchestrators.push({ agent: "orchestrator", space: pin ? regex(pin, "$^", "HAMEAU_PIN_SPACE") : null, team: null });
  }
  return { entries, orchestrators };
}
