// Missions, machine side: the local opt-in (docs/spec/missions.md, "Turning missions on, on the
// machine"). MI-4 (PLIC-24). Nothing here talks to a server: server/capabilities.ts announces what this
// allows, MI-5 will read requests against it.
//
// - Off on every link, existing or new, until the person turns missions on, on the machine (the Bureau
//   or `hameau missions enable`). No server route changes any of this.
// - Never on an http:// link, loopback included (invariant 1).
// - Turning on is agreeing to the current wording (MISSIONS_CONSENT_VERSION): a new wording turns the
//   option off until the person confirms again, as for the "direct" option. It pins the owner the
//   server gave in /v1/me; another owner later turns missions off (checkOwner).
// - Workspaces: folders the person picked inside the link's folders, each with a local label, the ticket
//   prefixes and the tools it accepts. The server only ever gets an opaque id, an HMAC of the folder
//   with the link's secret, looked up in that link's table only (resolveWorkspace).
// - The machine's emergency switch and the local limits live in their own private file
//   (missions.json): unreadable means halted, never open.
//
// Per-link settings live on the link itself (cloud.json, CloudLink.missions): they go with the link.

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CAPABILITY_LIMITS, MISSION_PROVIDERS, type MissionLimits, type MissionProvider, type MissionsState, type MissionTool } from "../shared/protocol.ts";
import { inScope, pathKey, tildePath } from "../shared/scope.ts";
import { MISSIONS_CONSENT_VERSION } from "../shared/missions-consent.ts";
import { CodedError } from "./errors.ts";
import { isRecord, readJsonCached, forgetCached, writeFileAtomic } from "./files.ts";
import { expandHome, paths } from "./paths.ts";
import { readLinks, updateLink, type CloudLink } from "./publish.ts";

// --- Choices kept in one place (open questions of the spec, see the report of MI-4) -------------

/** Version of the consent wording (shared/missions-consent.ts): a new one asks every link again. */
export { MISSIONS_CONSENT_VERSION } from "../shared/missions-consent.ts";

/** Defaults of the local limits. N and K are the spec's (open question 2); `sessions` is not in the spec. */
export const MISSION_LIMIT_DEFAULTS: MissionLimits = { sessions: 1, cardsPerHour: 6, refusals: 3 };
/** Settable range of each limit: N and K can only be lowered (spec, "Local caps and lockout"). */
export const MISSION_LIMIT_BOUNDS: Record<keyof MissionLimits, readonly [number, number]> = { sessions: [1, 4], cardsPerHour: [1, 6], refusals: [1, 3] };

/** A workspace must be inside the link's publication folders (open question 7: proposed yes). */
export function workspaceInLinkScope(folder: string, link: Pick<CloudLink, "scope">, home = os.homedir()): boolean {
  return inScope(folder, link.scope, home);
}

// --- Formats ----------------------------------------------------------------------------------------

/** A ticket prefix a mission may use: stricter than publication's (no `_`, 2 to 10 characters). */
export const MISSION_PREFIX_RE = /^[A-Z][A-Z0-9]{1,9}$/;
/** The owner id of /v1/me, and the requester of a mission. */
export const OWNER_RE = /^[A-Za-z0-9_-]{16,64}$/;
export const WORKSPACE_ID_RE = /^[A-Za-z0-9_-]{22}$/;
/** Separates workspace ids from the public agent ids made with the same secret (server/publish.ts). */
const WORKSPACE_ID_CONTEXT = "hameau-missions/1 workspace\n";
const CONTROL = /[\u0000-\u001f\u007f]/;

/** base64url(HMAC-SHA256(link secret, "hameau-missions/1 workspace\n" + pathKey(folder)))[0..22]. */
export function workspaceId(secret: string, folder: string): string {
  return crypto.createHmac("sha256", secret).update(WORKSPACE_ID_CONTEXT + pathKey(folder)).digest("base64url").slice(0, 22);
}

/** A link where missions may ever be turned on: https://, no exception. */
export function missionsUrlOk(url: string): boolean {
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}

/** One workspace, as kept on the machine. `path` never leaves it. */
export interface LocalWorkspace {
  id: string;
  path: string;
  label: string;
  prefixes: string[];
  providers: MissionProvider[];
  francois: boolean;
}

export interface LinkMissions {
  on: boolean;
  /** The wording version the person agreed to. */
  consent: number;
  /** The owner pinned when missions were turned on. */
  owner: string | null;
  workspaces: LocalWorkspace[];
  /** Why missions went off without the person. */
  alert: "ownerChanged" | "locked" | null;
  /** A non-empty list may be on the server: an empty one must reach it before this is false. */
  announced: boolean;
}

const OFF: LinkMissions = { on: false, consent: 0, owner: null, workspaces: [], alert: null, announced: false };

const isProvider = (x: unknown): x is MissionProvider => typeof x === "string" && (MISSION_PROVIDERS as readonly string[]).includes(x);

function parseWorkspace(w: unknown): LocalWorkspace | null {
  if (!isRecord(w)) return null;
  const { id, path: p, label, prefixes, providers, francois } = w;
  if (typeof id !== "string" || !WORKSPACE_ID_RE.test(id)) return null;
  if (typeof p !== "string" || !p || typeof label !== "string" || !cleanLabel(label)) return null;
  if (!Array.isArray(prefixes) || !prefixes.length || !prefixes.every((x) => typeof x === "string" && MISSION_PREFIX_RE.test(x))) return null;
  if (!Array.isArray(providers) || !providers.length || !providers.every(isProvider)) return null;
  return { id, path: p, label: cleanLabel(label)!, prefixes: [...new Set(prefixes as string[])], providers: [...new Set(providers)], francois: francois === true };
}

/** A link's missions as stored, strictly: anything malformed is off and holds nothing. */
export function missionsOf(link: Pick<CloudLink, "missions">): LinkMissions {
  const m = link.missions;
  if (!isRecord(m)) return { ...OFF, workspaces: [] };
  const workspaces = Array.isArray(m.workspaces) ? m.workspaces.map(parseWorkspace).filter((w): w is LocalWorkspace => w !== null).slice(0, CAPABILITY_LIMITS.maxWorkspaces) : [];
  const owner = typeof m.owner === "string" && OWNER_RE.test(m.owner) ? m.owner : null;
  const consent = typeof m.consent === "number" && Number.isInteger(m.consent) ? m.consent : 0;
  return {
    on: m.on === true && owner !== null,
    consent,
    owner,
    workspaces,
    alert: m.alert === "ownerChanged" || m.alert === "locked" ? m.alert : null,
    // Unknown: assume something may be there, so a withdrawal is sent.
    announced: m.announced !== false && (m.announced === true || m.on === true),
  };
}

/** Missions are on for this link: turned on under the current wording, https://, machine not halted. */
export function missionsOn(link: Pick<CloudLink, "missions" | "url">, machine = readMachine()): boolean {
  const m = missionsOf(link);
  return m.on && m.consent === MISSIONS_CONSENT_VERSION && missionsUrlOk(link.url) && !machine.halted;
}

function save(linkId: string, change: (m: LinkMissions, link: CloudLink) => void): LinkMissions {
  let out = OFF;
  updateLink(linkId, (link) => {
    const m = missionsOf(link);
    change(m, link);
    link.missions = m;
    out = m;
  });
  return out;
}

/** What /v1/me says about missions for a link: the server serves them, and its owner id. */
export interface MissionsMe {
  missions: boolean;
  owner: string | null;
}

/**
 * Turns missions on for one link, on the machine. `consent` is the wording version the person was
 * shown; `me` what the link's /v1/me says right now (null: no fresh answer, refused). Pins its owner.
 */
export function enableMissions(linkId: string, consent: number, me: MissionsMe | null): LinkMissions {
  const link = readLinks().find((l) => l.id === linkId);
  if (!link) throw new CodedError("liaison inconnue", "unknownLink");
  if (!missionsUrlOk(link.url)) throw new CodedError("missions refusées sur une liaison http:// (même locale) : relie la machine en https://", "missionsInsecure");
  if (readMachine().halted) throw new CodedError("l'interrupteur d'urgence des missions est enclenché : relâche-le d'abord", "missionsHalted");
  if (consent !== MISSIONS_CONSENT_VERSION) throw new CodedError("le texte de consentement a changé : relis-le et confirme à nouveau", "missionsConsent");
  if (!me) throw new CodedError("le serveur n'a pas répondu à l'instant : réessaie une fois la machine en ligne", "missionsUnreachable");
  if (!me.missions || !me.owner || !OWNER_RE.test(me.owner)) throw new CodedError("ce serveur ne sert pas les missions (ou ne donne pas son propriétaire)", "missionsUnsupported");
  const owner = me.owner;
  return save(linkId, (m) => {
    m.on = true;
    m.consent = MISSIONS_CONSENT_VERSION;
    m.owner = owner;
    m.alert = null;
  });
}

/** Turns missions off for one link. Its workspaces stay, its capabilities are withdrawn. */
export function disableMissions(linkId: string): LinkMissions {
  return save(linkId, (m) => {
    m.on = false;
    m.alert = null;
  });
}

/** Lockout (MI-5): off as if the person had done it, and the Bureau says why. */
export function lockLink(linkId: string): LinkMissions {
  return save(linkId, (m) => {
    m.on = false;
    m.alert = "locked";
  });
}

/**
 * Compares a /v1/me owner with the pinned one. Another owner turns missions off for the link: it now
 * belongs to someone else. Returns whether it did.
 */
export function checkOwner(linkId: string, owner: string | null): boolean {
  const link = readLinks().find((l) => l.id === linkId);
  if (!link || !owner) return false;
  const m = missionsOf(link);
  if (!m.on || m.owner === owner) return false;
  save(linkId, (x) => {
    x.on = false;
    x.alert = "ownerChanged";
  });
  return true;
}

/** Records whether a non-empty list may be on the server (server/capabilities.ts). */
export function setAnnounced(linkId: string, announced: boolean): void {
  const link = readLinks().find((l) => l.id === linkId);
  if (!link || missionsOf(link).announced === announced) return;
  save(linkId, (m) => {
    m.announced = announced;
  });
}

/** A link named by its local id or its address (as `hameau status` shows it); null when none is. */
export function findLink(ref: string): CloudLink | null {
  const links = readLinks();
  const bare = (u: string) => u.trim().replace(/\/+$/, "");
  return links.find((l) => l.id === ref) ?? links.find((l) => bare(l.url) === bare(ref)) ?? null;
}

/** A workspace of this link, by id: the only way from an id to a folder. Another link's id: null. */
export function resolveWorkspace(linkId: string, id: string): LocalWorkspace | null {
  if (typeof id !== "string" || !WORKSPACE_ID_RE.test(id)) return null;
  const link = readLinks().find((l) => l.id === linkId);
  if (!link) return null;
  return missionsOf(link).workspaces.find((w) => w.id === id) ?? null;
}

/** One line, 1 to 40 characters, no control character; null when it can't be. */
function cleanLabel(raw: string): string | null {
  if (CONTROL.test(raw)) return null;
  const s = raw.trim().replace(/\s+/g, " ");
  return s && [...s].length <= CAPABILITY_LIMITS.maxLabelLength ? s : null;
}

/** A neutral label: "Workspace n", the first free number. Never the folder's name. */
function defaultLabel(taken: LocalWorkspace[]): string {
  for (let n = 1; ; n++) if (!taken.some((w) => w.label === `Workspace ${n}`)) return `Workspace ${n}`;
}

export interface WorkspaceInput {
  /** Change this workspace (its folder stays); absent: add `path`. */
  workspace?: string;
  path?: string;
  label?: string;
  prefixes: unknown;
  providers: unknown;
  francois: unknown;
}

function prefixesFrom(raw: unknown): string[] {
  const list = Array.isArray(raw) ? [...new Set(raw.map((x) => (typeof x === "string" ? x.trim().toUpperCase() : "")))] : [];
  if (!list.length || list.length > CAPABILITY_LIMITS.maxPrefixes || !list.every((x) => MISSION_PREFIX_RE.test(x))) {
    throw new CodedError("préfixes de tickets : 1 à 16, une lettre puis 1 à 9 lettres ou chiffres (DEMO, OPS2…)", "workspacePrefixes");
  }
  return list;
}

function providersFrom(raw: unknown): MissionProvider[] {
  const list = Array.isArray(raw) ? [...new Set(raw)] : [];
  if (!list.length || !list.every(isProvider)) throw new CodedError("outils : au moins un parmi claude, codex, grok", "workspaceProviders");
  return MISSION_PROVIDERS.filter((p) => list.includes(p));
}

/** A UNC or network path (\\server\share, //server/share): never a workspace. */
const networkPath = (p: string) => /^[\\/]{2}/.test(p.trim());

/** Adds or changes a workspace. Every field is checked; nothing is written when one is refused. */
export function setWorkspace(linkId: string, input: WorkspaceInput, home = os.homedir()): LocalWorkspace {
  const prefixes = prefixesFrom(input.prefixes);
  const providers = providersFrom(input.providers);
  const francois = input.francois === true;
  let label: string | null = null;
  if (typeof input.label === "string" && input.label.trim()) {
    label = cleanLabel(input.label);
    if (!label) throw new CodedError("libellé : 1 à 40 caractères, sur une ligne", "workspaceLabel");
  } else if (input.label !== undefined && typeof input.label !== "string") throw new CodedError("libellé : 1 à 40 caractères, sur une ligne", "workspaceLabel");

  const link = readLinks().find((l) => l.id === linkId);
  if (!link) throw new CodedError("liaison inconnue", "unknownLink");
  const current = missionsOf(link);

  if (input.workspace !== undefined) {
    const found = current.workspaces.find((w) => w.id === input.workspace);
    if (!found) throw new CodedError("workspace inconnu sur cette liaison", "unknownWorkspace");
    const next: LocalWorkspace = { ...found, label: label ?? found.label, prefixes, providers, francois };
    save(linkId, (m) => {
      m.workspaces = m.workspaces.map((w) => (w.id === found.id ? next : w));
    });
    return next;
  }

  const raw = typeof input.path === "string" ? input.path : "";
  if (!raw.trim() || CONTROL.test(raw)) throw new CodedError("choisis un dossier", "workspaceFolder", { path: raw });
  if (networkPath(raw)) throw new CodedError(`dossier réseau refusé : ${raw}`, "workspaceNetwork", { path: raw });
  const folder = path.resolve(expandHome(raw.trim(), home));
  if (networkPath(folder)) throw new CodedError(`dossier réseau refusé : ${raw}`, "workspaceNetwork", { path: raw });
  let isDir = false;
  try {
    isDir = fs.statSync(folder).isDirectory();
  } catch {
    /* below */
  }
  if (!isDir) throw new CodedError(`dossier introuvable : ${raw}`, "workspaceFolder", { path: raw });
  if (!workspaceInLinkScope(folder, link, home)) throw new CodedError(`ce dossier n'est pas dans les dossiers publiés sur cette liaison : ${raw}`, "workspaceScope", { path: raw });
  if (current.workspaces.some((w) => pathKey(w.path) === pathKey(folder))) throw new CodedError("ce dossier est déjà un workspace de cette liaison", "workspaceDuplicate", { path: raw });
  if (current.workspaces.length >= CAPABILITY_LIMITS.maxWorkspaces) throw new CodedError("16 workspaces au plus par liaison", "workspaceMax");
  const ws: LocalWorkspace = { id: workspaceId(link.secret, folder), path: folder, label: label ?? defaultLabel(current.workspaces), prefixes, providers, francois };
  save(linkId, (m) => {
    m.workspaces.push(ws);
  });
  return ws;
}

export function removeWorkspace(linkId: string, id: string): void {
  const link = readLinks().find((l) => l.id === linkId);
  if (!link) throw new CodedError("liaison inconnue", "unknownLink");
  if (!missionsOf(link).workspaces.some((w) => w.id === id)) throw new CodedError("workspace inconnu sur cette liaison", "unknownWorkspace");
  save(linkId, (m) => {
    m.workspaces = m.workspaces.filter((w) => w.id !== id);
  });
}

// --- The machine: emergency switch and limits (missions.json) -----------------------------------

export interface MachineMissions {
  halted: boolean;
  limits: MissionLimits;
}

const clamp = (k: keyof MissionLimits, v: unknown) => {
  const [lo, hi] = MISSION_LIMIT_BOUNDS[k];
  return typeof v === "number" && Number.isInteger(v) ? Math.min(hi, Math.max(lo, v)) : MISSION_LIMIT_DEFAULTS[k];
};

/** No file: defaults. A file that can't be read: halted (never open because of a damaged file). */
export function readMachine(): MachineMissions {
  const file = paths.missions();
  if (!fs.existsSync(file)) return { halted: false, limits: { ...MISSION_LIMIT_DEFAULTS } };
  const raw = readJsonCached(file);
  if (!isRecord(raw)) return { halted: true, limits: { ...MISSION_LIMIT_DEFAULTS } };
  const l = isRecord(raw.limits) ? raw.limits : {};
  return {
    halted: raw.halted !== false,
    limits: { sessions: clamp("sessions", l.sessions), cardsPerHour: clamp("cardsPerHour", l.cardsPerHour), refusals: clamp("refusals", l.refusals) },
  };
}

function writeMachine(m: MachineMissions) {
  const file = paths.missions();
  writeFileAtomic(file, JSON.stringify({ v: 1, ...m }, null, 2) + "\n", { mode: 0o600, force: true });
  forgetCached(file);
}

/** The emergency switch. On: missions are off on every link; releasing it turns none back on. */
export function setHalted(halted: boolean): MachineMissions {
  const m = readMachine();
  m.halted = halted;
  if (halted) {
    // Every link off for good: releasing the switch must not bring any back without the person.
    for (const l of readLinks()) if (missionsOf(l).on) disableMissions(l.id);
  }
  writeMachine(m);
  return m;
}

export function setLimits(change: Partial<Record<keyof MissionLimits, unknown>>): MissionLimits {
  const m = readMachine();
  for (const k of Object.keys(MISSION_LIMIT_BOUNDS) as (keyof MissionLimits)[]) {
    const v = change[k];
    if (v === undefined) continue;
    const [lo, hi] = MISSION_LIMIT_BOUNDS[k];
    if (typeof v !== "number" || !Number.isInteger(v) || v < lo || v > hi) throw new CodedError(`${k} : un entier de ${lo} à ${hi}`, "missionsLimit", { name: k, min: lo, max: hi });
    m.limits[k] = v;
  }
  writeMachine(m);
  return m.limits;
}

// --- For the Bureau --------------------------------------------------------------------------------

export interface StateDeps {
  me: (linkId: string) => MissionsMe | null;
  tools?: Record<MissionProvider | "francois", MissionTool>;
  home?: string;
}

const NO_TOOL: MissionTool = { installed: false, version: null };

export function missionsState(d: StateDeps): MissionsState {
  const machine = readMachine();
  const home = d.home ?? os.homedir();
  const tools = d.tools ?? { claude: NO_TOOL, codex: NO_TOOL, grok: NO_TOOL, francois: NO_TOOL };
  return {
    halted: machine.halted,
    limits: machine.limits,
    consent: MISSIONS_CONSENT_VERSION,
    tools,
    links: readLinks().map((l) => {
      const m = missionsOf(l);
      const me = d.me(l.id);
      return {
        id: l.id,
        on: missionsOn(l, machine),
        ...(missionsUrlOk(l.url) ? {} : { insecure: true as const }),
        supported: !!me?.missions && !!me.owner,
        alert: m.alert,
        ...(m.on && m.consent !== MISSIONS_CONSENT_VERSION ? { reconfirm: true as const } : {}),
        workspaces: m.workspaces.map((w) => {
          const unannounced = !workspaceInLinkScope(w.path, l, home) ? "scope" : !w.providers.some((p) => tools[p].installed) ? "tools" : null;
          return { id: w.id, label: w.label, path: tildePath(w.path, home), prefixes: w.prefixes, providers: w.providers, francois: w.francois, ...(unannounced ? { unannounced } : {}) };
        }),
      };
    }),
  };
}
