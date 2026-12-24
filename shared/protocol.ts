import type { Scope } from "./scope.ts";

// Hameau's protocol: what the daemon tells every client (the local Bureau, a native app, a tool such
// as an orchestrator) and, trimmed down, what it publishes to a team server. Nothing here knows about
// herdr panes or tabs: a source (herdr, Claude Code hooks) turns its own world into these agents.
//
// This file is the source of truth of the specs in docs/spec/ and of their JSON Schemas
// (docs/spec/schema/, `npm run spec:gen`; `npm run spec:check` fails when they drift apart).

/**
 * Version of the local protocol (declarations and the daemon's local API), "MAJOR.MINOR".
 * A field or a route added: minor. A field or a route removed, renamed or changed in meaning: major.
 * See docs/spec/README.md, "Versions".
 */
export const PROTOCOL_VERSION = "1.1";

/** Sessions with a host application (HAMEAU_HOST): docs/spec/declarations.md. */
export const HOSTED = {
  /** Longest name kept, in characters. */
  maxName: 40,
  /** Shown this long without an event while it waits for a review or an answer. */
  waitingMs: 12 * 3600_000,
  /** Shown this long without an event otherwise. */
  quietMs: 30 * 60_000,
  /** A dead process is believed after this long without an event. */
  deadGraceMs: 5_000,
} as const;

/** GET /api/health: open to anyone on the machine, says nothing private. */
export interface HealthResponse {
  hameau: true;
  /** PROTOCOL_VERSION. */
  protocol: string;
  /** The daemon's own version (package.json). */
  version: string;
  /** The Bureau (the web interface) is served on the TCP port; false in socket-only mode. */
  http: boolean;
}

export type AgentStatus = "idle" | "working" | "blocked" | "done" | "unknown";

/** How the orchestrator relates to a session, read from the missions board. */
export type Control = "piloted" | "observed" | "free";

/** The interface's languages. */
export const LANGS = ["fr", "en"] as const;
export type Lang = (typeof LANGS)[number];
export const isLang = (v: unknown): v is Lang => v === "fr" || v === "en";

/** Where an agent comes from: a terminal host we can drive, or hooks only (read-only). */
export type SourceKind = "herdr" | "hooks";

/** What the daemon can do with an agent; the UI hides what is missing. */
export interface Caps {
  /** Send a message. */
  prompt: boolean;
  /** Send keys (Esc, Enter, a numbered option). */
  keys: boolean;
  /** Read its terminal screen. */
  terminal: boolean;
  /** Bring its terminal to the front in the host. */
  focus: boolean;
}

export interface Agent {
  /** Stable while the agent lives: "herdr:<pane>" or "session:<claude session id>". */
  id: string;
  source: SourceKind;
  /** Claude Code session id (its transcript file name), when known. */
  sessionId: string | null;
  /** First name given by Hameau, and the roster key it is stored under. */
  first: string;
  nameKey: string;
  /** Mission title, else the agent's name or terminal title. */
  name: string;
  /** Live terminal title, shown under the name. */
  subtitle: string;
  status: AgentStatus;
  /** An orchestrator: pinned at the top, sits in the HQ. */
  pinned: boolean;
  control: Control;
  /** Id of the orchestrator that pilots or watches it. */
  managerId: string | null;
  /** Its team: an orchestrator and the sessions it pilots or watches (declared, see `hameau`). */
  team: string | null;
  mission: Mission | null;
  meta: ConversationMeta | null;
  /** Its subagents ("stagiaires") at work, plus those just done. */
  interns: Subagent[];
  /** Agents of the same group sit together (a herdr space, a project…). */
  group: { key: string; label: string; order: number };
  /** Human-readable location in its host, e.g. "Mon space › tab 2". */
  place: string | null;
  cwd: string | null;
  caps: Caps;
  /** Why it can't be driven, when its caps are off: shown instead of the reply box. */
  readOnly?: string;
  /** The same reason as a stable code, for the interface to translate ("host": started outside a
   * host Hameau drives; the plan never locks anything since HAM-18). */
  readOnlyCode?: "host";
  /** Last activity reported by the hooks (ms), if any. */
  activeAt: number | null;
  /** Ticket key read from the git branch of its folder ("DEMO-137"), if any: the first of `tickets`. */
  ticket?: string | null;
  /** Every key the branch may stand for (shared/ticket.ts, ticketKeysOf), for the allow-list; never published as is. */
  tickets?: string[];
  /** Why it waits for a human and since when; null when it does not (piloted sessions never do). */
  wait?: { kind: WaitKind; since: number } | null;
  /**
   * The application that starts this session and answers it (HAMEAU_HOST, "francois"), cleaned, at most
   * 40 characters. Absent when there is none: never null, never empty. Not the terminal host
   * (HameauState.host). Clients don't notify for such an agent. Local only: never published.
   */
  host?: string;
  /**
   * `"mission"`: Hameau started this session for a request from a linked server, after the person confirmed
   * it on the Bureau's card (docs/spec/missions.md, MI-7). Absent otherwise. Local only: never published.
   */
  origin?: "mission";
}

/** Why a session waits for a human: a permission, a decision (question, plan), a review of its work. */
export type WaitKind = "permission" | "decision" | "review";

/** A mission not finished yet, for the orchestrator's whiteboard. */
export interface BoardRow {
  title: string;
  status: string;
  /** Team of the mission, when declared. */
  team?: string | null;
}

/**
 * GET /api/status: a short summary for `hameau status` and for tools that check an install. Nothing
 * a client could not read in the state, minus the details.
 */
export interface StatusResponse {
  hameau: true;
  /** PROTOCOL_VERSION. */
  protocol: string;
  /** The daemon's own version. */
  version: string;
  /** The Bureau on 127.0.0.1:`port`; false in socket-only mode (HAMEAU_HTTP=off), `port` then null. */
  http: boolean;
  port: number | null;
  /** The daemon's Unix socket. */
  socket: string;
  /** The terminal host (herdr): reachable or not. Without it, sessions show from their hooks, read-only. */
  herdr: { connected: boolean; version: string | null };
  /** Claude Code hooks installed in ~/.claude/settings.json, an outdated script, the last event (ms). */
  hooks: { installed: boolean; outdated: boolean; lastEventAt: number | null };
  /** Agents seen now, by status, and how many can only be watched (hooks only). */
  agents: { total: number; working: number; blocked: number; done: number; idle: number; readOnly: number };
  /** Team servers this machine is linked to (none by default). */
  servers: { url: string; name: string; published: number; refused: number | null }[];
}

/** What the daemon streams to the local front end over SSE. */
export interface HameauState {
  /** PROTOCOL_VERSION of the daemon that sent this state. */
  protocol: string;
  /** The terminal host is reachable (herdr's socket). */
  connected: boolean;
  error: string | null;
  host: { kind: SourceKind; version: string | null } | null;
  agents: Agent[];
  board: BoardRow[];
  /** Claude Code hooks: installed in ~/.claude/settings.json, last event received. */
  hooks: {
    installed: boolean;
    lastEventAt: number | null;
    /** A hook script installed by an older version (it doesn't use the daemon's socket): reinstall the hooks. */
    outdated?: boolean;
  };
  /** The villages this machine publishes to, and a link in progress (code to enter). */
  village: VillageState;
  /** Missions (docs/spec/missions.md): off everywhere until turned on here, per link. Local only. */
  missions?: MissionsState;
  /** The user's home folder, to show and suggest folders as "~/…". */
  home: string;
  /**
   * The folder attached files are kept in (HAMEAU_HOME/uploads, or ~/.cache/hameau/uploads): the
   * interface previews an attachment only when its path is directly inside it.
   */
  uploadsDir?: string;
  /** The account on the linked server, as it describes it (all null when not linked). */
  account: Account;
  /** The name on the hamlet's signs. */
  brand: string;
  /** No name chosen and no village building: `brand` is the default ("Mon hameau"), to translate. */
  brandDefault?: boolean;
  /**
   * The interface language chosen on this machine, shared by every window (browser tabs, the desktop
   * app); absent until someone chooses one. Local only: never published to a village.
   */
  lang?: Lang;
  updatedAt: number | null;
}

/**
 * The account on the linked server, as that server describes it in GET /v1/me (cached for offline use).
 * Shown only: Hameau never locks anything on it. All null when no server is linked or none says.
 */
export interface Account {
  /** The account's name on the server. */
  login: string | null;
  /** A short label the server chooses (one line, at most 60 characters), shown as is. */
  label: string | null;
  /** The account's page on the server (https://), shown as a link. */
  url: string | null;
  checkedAt: number | null;
}

/** The villages this machine publishes to, each with its scope (shared/scope.ts). */
export interface VillageState {
  links: {
    id: string;
    url: string;
    /** Building name shown in that village. */
    name: string;
    scope: Scope;
    /** Also sends the ticket key, the wait and the last activity of each agent (off by default). */
    direct: boolean;
    /**
     * The developer agreed to the option's current wording, which includes consumption numbers per
     * ticket. False for an option turned on before that wording: no number is sent until re-confirmed.
     */
    costs: boolean;
    /** HTTP status of the last publish the village refused (400, 401…), until one goes through. */
    refused: number | null;
    /** Agents published there right now. */
    published: number;
    /** An http:// address that isn't local: nothing is sent there (token and snapshots would go in clear). */
    insecure?: true;
    /** The name is the host or account name older versions suggested: it is published, the settings say so. */
    personalName?: true;
  }[];
  /** A link in progress: the code to enter on the site. */
  pending: { code: string; uri: string; url: string; name: string; expiresAt: number } | null;
  /** Why the last link attempt failed, if it did. */
  error: string | null;
  /** The same as a stable code when there is one ("codeExpired"), for the interface to translate. */
  errorCode?: string | null;
}

/** Local limits of missions (docs/spec/missions.md, "Local caps and lockout"). */
export interface MissionLimits {
  /** Sessions of remote origin running at once on this machine. */
  sessions: number;
  /** Confirmation cards per rolling hour, whole machine (N). */
  cardsPerHour: number;
  /** Human refusals in a row on one link before its missions lock (K). */
  refusals: number;
}

/** A tool found on this machine, by its known install paths only (nothing is run). The version stays local. */
export interface MissionTool {
  installed: boolean;
  version: string | null;
}

/** What the Bureau shows of missions. Paths are shown here, on the machine; they never leave it. */
export interface MissionsState {
  /** The emergency switch is on: missions are off on every link. */
  halted: boolean;
  limits: MissionLimits;
  /** Version of the consent wording the Bureau must show before turning missions on. */
  consent: number;
  tools: Record<MissionProvider | "francois", MissionTool>;
  /** The one mission card pending on this machine, if any (docs/spec/missions.md, "The card"). */
  card?: MissionCard | null;
  /** Francois's pipe or socket was not served by this user at the last offer: the Bureau alerts. */
  francoisUntrusted?: true;
  links: {
    id: string;
    /** Missions are on for this link (under the current wording, not halted). */
    on: boolean;
    /** http:// link: missions are never possible there, loopback included. */
    insecure?: true;
    /** The server says it serves missions (`/v1/me`), with an owner id. */
    supported: boolean;
    /** Why missions went off without the person: the owner changed, or a lockout. */
    alert: "ownerChanged" | "locked" | null;
    /** Turned on under an older wording: off until confirmed again. */
    reconfirm?: true;
    workspaces: {
      id: string;
      label: string;
      /** The folder, as "~/…" when under home. Local only. */
      path: string;
      prefixes: string[];
      providers: MissionProvider[];
      francois: boolean;
      /** Not announced: outside the link's folders now, or none of its tools installed. */
      unannounced?: "scope" | "tools";
    }[];
  }[];
}

export type Action =
  | { action: "prompt"; agent: string; text: string }
  | { action: "keys"; agent: string; keys: string[] }
  | { action: "focus"; agent: string }
  /** Hameau's own first name for an agent (roster key). */
  | { action: "set_name"; key: string; name: string }
  /** The user opened this "done" agent: show it idle until it changes state. */
  | { action: "mark_seen"; agent: string }
  /** Start a new Claude Code session in the host (needs a host that can spawn). */
  | { action: "hire"; cwd: string; name?: string; prompt?: string }
  /** Add or remove Hameau's Claude Code hooks (the user asked for it in the UI). */
  | { action: "hooks"; install: boolean }
  /** Link this machine to a team server (its address is required): starts the code flow, see HameauState.village.pending. */
  | { action: "village_login"; url: string; name?: string | null; scope: Scope }
  /** Stop publishing to one village. */
  | { action: "village_logout"; link: string }
  /** Change which folders' agents a village may see. */
  | { action: "village_scope"; link: string; scope: Scope }
  /** "Déconnecter tous les navigateurs": a new local token, every browser session ends. */
  | { action: "rotate_token" }
  /** Renames the building in one village. */
  | { action: "village_rename"; link: string; name: string }
  /** Turn on or off sending ticket keys, waits and consumption numbers to one village (on also confirms the consumption numbers). */
  | { action: "village_direct"; link: string; direct: boolean }
  /** The name on the hamlet's signs (empty: back to the default). */
  | { action: "set_brand"; name: string }
  /** The interface language, for every window of this machine (HameauState.lang). */
  | { action: "set_lang"; lang: Lang }
  /** The consent wording to show before turning missions on (shared/missions-consent.ts), with its version. */
  | { action: "missions_consent" }
  /**
   * Missions (docs/spec/missions.md): turn them on for one link (its id, or its address). `consent` is the version of the wording
   * the person was shown (MissionsState.consent); another version is refused. Never on an http:// link.
   */
  | { action: "missions_enable"; link: string; consent: number }
  /** Turn missions off for one link, by id or address (its capabilities are withdrawn). */
  | { action: "missions_disable"; link: string }
  /**
   * Add a workspace (`path`, a folder of the link's publication scope) or, with `workspace`, change one
   * (its folder stays). Label: 1 to 40 characters, neutral by default.
   */
  | { action: "missions_workspace"; link: string; workspace?: string; path?: string; label?: string; prefixes: string[]; providers: MissionProvider[]; francois: boolean }
  /** Remove a workspace from a link. */
  | { action: "missions_workspace_remove"; link: string; workspace: string }
  /** The machine's emergency switch: on, every link's missions go off and stay off until it is released. */
  | { action: "missions_halt"; halted: boolean }
  /** Local limits, within their bounds (MISSION_LIMIT_BOUNDS). */
  | { action: "missions_limits"; sessions?: number; cardsPerHour?: number; refusals?: number }
  /** Refuse the mission card shown in the Bureau (MissionsState.card): nothing starts. */
  | { action: "missions_card_refuse"; card: string }
  /**
   * Start the mission card shown in the Bureau (MI-7), with the fingerprint of the plan it showed
   * (MissionCardPlan.fingerprint). The launcher resolves the plan again and launches only if it is the same.
   */
  | { action: "missions_card_start"; card: string; fingerprint: string; view: string }
  /**
   * A view of the Bureau (`view`: an id it draws for each card it shows, 8 to 64 of A-Z a-z 0-9 _ -) says the card
   * is in view (`visible: true`) or not anymore (`false`). Start, from that same view, works only once the card has
   * been in view there for START_DELAY_MS without interruption, counted by the daemon from this signal.
   */
  | { action: "missions_card_seen"; card: string; view: string; visible: boolean }
  /** The local missions journal (missions.log), newest first; one link's lines when `link` is given. */
  | { action: "missions_journal"; link?: string };

// ---------------------------------------------------------------------------
// Conversations (Claude Code transcripts)
// ---------------------------------------------------------------------------

export interface ToolCall {
  name: string;
  summary: string;
  error?: boolean;
}

export type ChatItem =
  /** `images`: images pasted directly in the terminal (not viewable from here). */
  | { kind: "user"; id: string; ts: string; text: string; images?: number }
  | { kind: "assistant"; id: string; ts: string; text: string }
  | { kind: "tools"; id: string; ts: string; tools: ToolCall[] }
  | { kind: "event"; id: string; ts: string; text: string }
  /** Inline marker in the thread, e.g. the context was compacted. */
  | { kind: "notice"; id: string; ts: string; text: string; code?: "compacted" };

/** A subagent ("stagiaire") spawned by a Claude session (Agent / Task tool). */
export interface Subagent {
  id: string;
  /** First name given by Hameau (roster key `sub:<id>`). */
  first: string;
  /** e.g. "my-plugin:my-plugin-fixer", "Explore", "general-purpose". */
  type: string;
  description: string;
  /** 1 = spawned by the session itself, 2 = by one of its subagents… */
  depth: number;
  background: boolean;
  startedAt: number;
  lastActivityAt: number;
  /** Done: kept a few seconds so the UI can show it leave. */
  finished: boolean;
  /** Its last tool call, e.g. "Bash · Run the tests". */
  doing: string | null;
}

export interface ConversationMeta {
  sessionId: string | null;
  hasTranscript: boolean;
  last: { kind: "user" | "assistant"; text: string; ts: string } | null;
  /** Its last tool call, e.g. "Bash · Run the tests", or "rédige". */
  doing?: string | null;
  /** Context fill at its last turn (max is an estimate: 200k, or 1M past 200k). */
  context?: { used: number; max: number; compactedAt: string | null } | null;
}

export interface ConversationResponse {
  rev: number;
  unchanged?: boolean;
  items?: ChatItem[];
}

/** A row of the missions board; `fields` keeps the column order. */
export interface Mission {
  title: string;
  fields: [string, string][];
}

/** Numbered options detected on a blocked agent's screen. */
export interface ChoicesResponse {
  question: string | null;
  options: { key: string; label: string }[];
}

export type ReadFormat = "text" | "ansi";

/** Response of GET /api/read. `cols`/`rows` is the terminal's real size. */
export interface ReadResponse {
  text: string;
  cols: number | null;
  rows: number | null;
}

// ---------------------------------------------------------------------------
// The village: what a daemon publishes to the shared server (one-way, daemon -> server).
// Deliberately thin: no mission titles, repositories, paths, messages or terminal output.
// ---------------------------------------------------------------------------

export interface PublicAgent {
  /** Random per-agent id, stable while it lives; never a session id or a pane id. */
  id: string;
  first: string;
  status: AgentStatus;
  pinned: boolean;
  control: Control;
  /** Coarse activity for the icon above its head. */
  activity: PublicActivity | null;
  /** Context fill, 0..1, or null. */
  context: number | null;
  interns: { id: string; first: string; finished: boolean }[];
  /** Opaque team id (HMAC of the team name, never the name), when the agent belongs to a team. */
  team?: string | null;
  /** Public id of the orchestrator that pilots or watches it. */
  manager?: string | null;
  /** Ticket key found in the branch name ("DEMO-137"), only when the link has the option on. */
  ticket?: string | null;
  /** Why it waits for a human and since when (ms). Same option. */
  wait?: { kind: WaitKind; since: number } | null;
  /** Last time the session did something (ms). Same option. */
  activeAt?: number | null;
}

export const PUBLIC_ACTIVITIES = ["read", "search", "write", "test", "git", "build", "web", "mcp", "ask"] as const;
export type PublicActivity = (typeof PUBLIC_ACTIVITIES)[number];

/** One building (one daemon) as the village sees it. The server refuses unknown fields: bump `v` instead. */
export interface PublicBuilding {
  /** Protocol version of this payload. */
  v: 1;
  /** Display name chosen by its owner, e.g. "L'atelier de Lou". */
  name: string;
  agents: PublicAgent[];
  /** Daemon clock when the snapshot was taken (ms). */
  at: number;
}

/** POST /v1/building — body: PublicBuilding, header: Authorization: Bearer <device token>. */
export const PUBLISH_PATH = "/v1/building";
/** Limits the server enforces (and the daemon respects). */
export const PUBLISH_LIMITS = { maxAgents: 64, maxInterns: 16, maxNameLength: 40, maxFirstLength: 24, minIntervalMs: 3_000, maxBodyBytes: 32 * 1024 } as const;

/**
 * What the agents of this machine consumed on one ticket, one day: numbers only. Never per session,
 * never a model name, nothing from the conversation. Running totals: the machine re-sends the whole
 * figure of a day each time, and the village replaces its previous figure for that day (no addition).
 */
export interface PublicCostDay {
  /** Ticket key ("DEMO-137"), only for a prefix the village accepts. */
  ticket: string;
  /** UTC day, "YYYY-MM-DD". */
  day: string;
  /** API-equivalent amount in US cents, rounded, for the tokens whose model has a known price. */
  cents: number;
  /** Tokens of models with no known price (their amount is not in `cents`). */
  unpriced: number;
  /** Every token: input, output, cache writes and cache reads. */
  tokens: number;
  /** Active minutes (server/costs.ts, activeIntervals): time an agent was working, not time a session sat open. */
  minutes: number;
}

/** POST /v1/costs — body: PublicCosts, same Bearer token. Sent only to a village that says `costs` in /v1/me. */
export interface PublicCosts {
  v: 1;
  days: PublicCostDay[];
}

export const COSTS_PATH = "/v1/costs";
/**
 * Limits the server enforces (and the daemon respects). `windowDays`: a machine sends today and the
 * days before, up to this many in all (UTC); the village keeps its per-machine figure that long.
 */
export const COST_LIMITS = { maxDays: 100, windowDays: 7, maxCents: 500_000, maxTokens: 5_000_000_000, maxMinutes: 1440, minIntervalMs: 60_000, maxBodyBytes: 16 * 1024 } as const;

// ---------------------------------------------------------------------------
// Missions: what the machine announces (docs/spec/missions.md, "POST /v1/capabilities")
// ---------------------------------------------------------------------------

/** The tools a mission may name. */
export const MISSION_PROVIDERS = ["claude", "codex", "grok"] as const;
export type MissionProvider = (typeof MISSION_PROVIDERS)[number];

/**
 * A Jira project key a mission may use: stricter than publication's (no `_`, 2 to 10 characters).
 * @pattern ^[A-Z][A-Z0-9]{1,9}$
 */
export type MissionPrefix = string;

/** One workspace as the server sees it: an opaque id, a label chosen on the machine, never a path. */
export interface PublicCapabilityWorkspace {
  /**
   * base64url(HMAC-SHA256(link secret, "hameau-missions/1 workspace\n" + folder key)), 22 characters.
   * @pattern ^[A-Za-z0-9_-]{22}$
   */
  id: string;
  /**
   * 1 to 40 characters, one line, chosen by the person ("Workspace 1" by default, never the folder's name).
   * @minLength 1
   * @maxLength 40
   * @pattern ^[^\u0000-\u001f\u007f]+$
   */
  label: string;
  /**
   * Jira project keys this workspace accepts, set on the machine.
   * @minItems 1
   * @maxItems 16
   * @uniqueItems true
   */
  prefixes: MissionPrefix[];
  /**
   * The tools it accepts, among those installed.
   * @minItems 1
   * @maxItems 3
   * @uniqueItems true
   */
  providers: MissionProvider[];
  /** The person allows Francois for it, and Francois takes missions right now. */
  francois: boolean;
}

/** POST /v1/capabilities — body, same Bearer token. Full replacement; `[]` withdraws everything. */
export interface PublicCapabilities {
  v: 1;
  /** @maxItems 16 */
  workspaces: PublicCapabilityWorkspace[];
}

export const CAPABILITIES_PATH = "/v1/capabilities";
/** `everyMs`: sent again at least this often while missions are on. */
export const CAPABILITY_LIMITS = { maxWorkspaces: 16, maxPrefixes: 16, maxLabelLength: 40, maxBodyBytes: 8 * 1024, everyMs: 6 * 3600_000 } as const;

// ---------------------------------------------------------------------------
// Missions: what the machine pulls, and the coded statuses it sends back (docs/spec/missions.md,
// "Server routes", "The mission request", "Statuses"). Mirrors the server's own contract without
// sharing code with it: any change of shape is breaking (`missions: 2`, `"v": 2`).
// ---------------------------------------------------------------------------

/** GET /v1/missions: the device's pending missions. Never consumes anything on the server. */
export const MISSIONS_PATH = "/v1/missions";
/** POST /v1/missions/{id}/status, for an id that already passed its pattern. */
export const missionStatusPath = (id: string) => `${MISSIONS_PATH}/${id}/status`;

/**
 * One mission, as GET /v1/missions gives it: seven closed fields, nothing else (strict schema).
 * Never a prompt, a path, a branch, a mode, a model, an account or an argument.
 */
export interface MissionRequest {
  /**
   * Opaque, chosen by the server, unique per device.
   * @pattern ^[A-Za-z0-9_-]{16,64}$
   */
  id: string;
  /**
   * A workspace id this machine announced on this link.
   * @pattern ^[A-Za-z0-9_-]{22}$
   */
  workspace: string;
  /**
   * A Jira key: no `_`, prefix of 2 to 10, no leading zero.
   * @pattern ^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,6}$
   */
  ticket: string;
  provider: MissionProvider;
  /** `true`: the mission goes to Francois, which shows the card. `false`: the Bureau does. */
  francois: boolean;
  /**
   * The server's clock when the person asked (ms). Only checked against the local clock (±2 min).
   * @asType integer
   * @minimum 1
   * @maximum 9007199254740991
   */
  createdAt: number;
  /**
   * The opaque id of the account that asked: must equal the owner pinned on the link.
   * @pattern ^[A-Za-z0-9_-]{16,64}$
   */
  requester: string;
}

/** GET /v1/missions → 200. More than 4 missions, or a body over 4 KiB, is ignored whole. */
export interface MissionsResponse {
  v: 1;
  /** Objects, each checked alone against MissionRequest. @maxItems 4 */
  missions: Record<string, unknown>[];
}

export const MISSION_STATUSES = ["received", "pending", "accepted", "refused", "started", "finished", "failed"] as const;
export type MissionStatus = (typeof MISSION_STATUSES)[number];

/** Codes of `refused` (spec, "Refusal codes"). */
export const MISSION_REFUSAL_CODES = [
  "invalid",
  "store",
  "off",
  "locked",
  "requester",
  "clock",
  "workspace",
  "prefix",
  "provider",
  "francois",
  "francois_unavailable",
  "francois_untrusted",
  "busy",
  "rate",
  "folder",
  "head",
  "branch_exists",
  "unsupported",
  "declined",
  "expired",
  "revoked",
] as const;
export type MissionRefusalCode = (typeof MISSION_REFUSAL_CODES)[number];

/** Codes of `failed` (spec, "Failure codes"). */
export const MISSION_FAILURE_CODES = ["changed", "worktree", "launch", "francois", "interrupted"] as const;
export type MissionFailureCode = (typeof MISSION_FAILURE_CODES)[number];

/** POST /v1/missions/{id}/status — body. A code with `refused` and `failed` only, never any text. */
export type MissionStatusBody =
  | { v: 1; status: Exclude<MissionStatus, "refused" | "failed"> }
  | { v: 1; status: "refused"; code: MissionRefusalCode }
  | { v: 1; status: "failed"; code: MissionFailureCode };

/**
 * What each status may follow (`null`: no status yet). Only forward; a status may skip others.
 * `refused` follows (none), received or pending; `failed` follows pending, accepted or started.
 */
export const MISSION_STATUS_PREDECESSORS: Readonly<Record<MissionStatus, readonly (MissionStatus | null)[]>> = {
  received: [null],
  pending: [null, "received"],
  accepted: [null, "received", "pending"],
  started: [null, "received", "pending", "accepted"],
  finished: ["started"],
  refused: [null, "received", "pending"],
  failed: ["pending", "accepted", "started"],
};

export const MISSION_FINAL_STATUSES: readonly MissionStatus[] = ["refused", "finished", "failed"];

/** Whether `next` may follow `prev` (null: no status yet). */
export function missionStatusCanFollow(next: MissionStatus, prev: MissionStatus | null): boolean {
  return MISSION_STATUS_PREDECESSORS[next].includes(prev);
}

export const MISSION_LIMITS = {
  /** Missions per GET /v1/missions answer. */
  maxPerResponse: 4,
  /** The daemon reads at most this much of GET /v1/missions, then stops. */
  maxResponseBytes: 4096,
  /** Asked every 20 s while missions are on for the link, never more often. */
  pollIntervalMs: 20_000,
  statusMaxBodyBytes: 256,
  /** |createdAt − local clock| allowed at first receipt. */
  clockSkewMs: 120_000,
  /** A request lives this long after its local receipt, whatever the server says. */
  cardTtlMs: 600_000,
  /** Statuses are posted again (20 s, 1 min, 5 min) until this long after the local receipt. */
  statusRetryMs: 15 * 60_000,
} as const;

/**
 * The card of a mission waiting in the Bureau (without Francois), or the line saying it waits in
 * Francois. Built from local data only: the ticket key and the tool are the only values that came
 * from the request, after validation. Local only: never sent anywhere.
 */
export interface MissionCard {
  /** Local id of this card (never the server's mission id). */
  id: string;
  /** The link: its local id, its address as the person typed it, and its local name. */
  link: { id: string; url: string; name: string };
  ticket: string;
  provider: MissionProvider;
  /** `true`: the card is in Francois; the Bureau shows a line, no button. */
  francois: boolean;
  /** The workspace's local label and folder (as "~/…" when under home). */
  workspace: { label: string; path: string };
  /** Local time of receipt, and of expiry (receipt + 10 min). */
  receivedAt: number;
  expiresAt: number;
  /** A launcher can start it (MI-7): without one, the card only offers Refuse. */
  startable: boolean;
  /** Without Francois: the plan the launcher resolved, as the card shows it (MI-7). Start sends its fingerprint. */
  plan?: MissionCardPlan;
  /** Why nothing can start yet, when the person can settle it: the card says what to do, and has no plan meanwhile. */
  blocked?: MissionBlock;
}

/**
 * `trust`: the person hasn't decided yet, in a session of their own, whether Claude Code trusts this repository.
 * `version`: the Claude Code installed is older than the one the missions were proved with, or its file can't say its version.
 * `hooks`: the person's own Claude Code settings turn every hook off, the mission's included.
 */
export type MissionBlock = "trust" | "version" | "hooks";

/**
 * What the Bureau's card shows of a mission's plan (docs/spec/missions.md, "The card"). Built by the
 * launcher from local data only: nothing here comes from the server but the ticket key, inside `brief`
 * and `branch`. Shown as plain text.
 */
export interface MissionCardPlan {
  /** hex(SHA-256(JCS(plan))): Start sends it back, the launch happens only if the plan resolved again matches. */
  fingerprint: string;
  /** HEAD's full hash; author, date and first line are text FROM THE REPOSITORY (shown marked as such). */
  commit: { hash: string; author: string; date: string; subject: string };
  /** The branch that will be created (`mission/<KEY>`). */
  branch: string;
  /** The worktree's folder ("~/…" when under home). */
  worktree: string;
  /** The tool's program, by absolute path ("~/…"). */
  tool: string;
  /** The tool's own configuration folder in use (its login), "~/…". */
  account: string;
  /** Effective mode: Claude Code's `plan`, or Codex's read-only sandbox. */
  mode: "plan" | "read-only";
  /** The exact argument vector, program first. */
  argv: string[];
  /** The fixed local message the agent starts with. */
  brief: string;
  /** How many "allow" rules of the person's own apply (R4); null when they can't be read. */
  userAllowRules: number | null;
  /** Codex under Windows: its sandbox doesn't block the network. */
  networkOpen: boolean;
}

/** One line of the local missions journal (missions.log): codes and validated values only. */
export interface MissionJournalEntry {
  at: number;
  link: string;
  /** Present only when it passed its pattern. */
  mission?: string;
  ticket?: string;
  provider?: MissionProvider;
  francois?: boolean;
  /** What happened: a status sent, or an event that sent none (`response`, `replay`, `lockout`…). */
  outcome: string;
  code?: string;
}

// ---------------------------------------------------------------------------
// Declarations (POST /api/declare), what the `hameau` command sends. docs/spec/declarations.md
// ---------------------------------------------------------------------------

/**
 * A session tells the daemon what it is. Every key is optional; an empty string clears it; unknown or
 * invalid values are ignored. Sent as JSON, or as a form (`field` repeated as `Key=Value`).
 */
export interface DeclareRequest {
  /** Claude Code session id (CLAUDE_CODE_SESSION_ID), 8 to 64 hex digits and dashes. */
  session: string;
  /** "orchestrator" (also "orchestrateur") or "agent". */
  role?: string;
  /** Team name, at most 40 characters. */
  team?: string;
  /** "piloted", "observed" or "free" (French spellings accepted). */
  control?: string;
  /** Session id of the session that pilots or watches this one. */
  manager?: string;
  /** Mission title, at most 120 characters. */
  title?: string;
  /** Mission status, at most 120 characters. */
  status?: string;
  /** http(s):// link of the mission, at most 300 characters. */
  link?: string;
  /** Up to 12 extra fields shown with the mission (key at most 40, value at most 200 characters). */
  fields?: Record<string, string>;
  /** Forget the mission (true, or "1" in a form). */
  clear_mission?: boolean | "1";
  /** Forget everything this session declared (true, or "1" in a form). */
  forget?: boolean | "1";
}

export interface DeclareResponse {
  ok: true;
  /** Something changed (the state is pushed again). */
  changed: boolean;
}

/** Every error the daemon answers with: a message (French today) and, when there is one, a stable code. */
export interface ErrorResponse {
  error: string;
  code?: string;
  params?: Record<string, string | number>;
}

/** POST /api/action answers `{ ok: true, result }`; `result` depends on the action. */
export interface ActionResponse {
  ok: true;
  result: unknown;
}

// ---------------------------------------------------------------------------
// Publication: what a daemon sends to a team server and reads back. docs/spec/publication.md
// The daemon knows no server by default: the person gives the address (`hameau link <url>`).
// ---------------------------------------------------------------------------

/** Version of the publication protocol, "MAJOR.MINOR" (payloads carry their own `v`). */
export const PUBLICATION_VERSION = "1.0";

/** POST /v1/device/start (no body): the server starts a device authorization (RFC 8628). */
export interface DeviceStartResponse {
  device_code: string;
  /** The code the person types on the server's page. */
  user_code: string;
  /** https:// (or the server's own origin on loopback while developing). */
  verification_uri: string;
  verification_uri_complete?: string;
  /** Seconds between two polls (the daemon waits at least 2). */
  interval: number;
  /** Seconds the code stays valid. */
  expires_in: number;
}

/** POST /v1/device/token: body `{ device_code }`. */
export interface DeviceTokenRequest {
  device_code: string;
}

/** Either the device token, or an RFC 8628 error ("authorization_pending", "slow_down", "expired_token", "access_denied"). */
export interface DeviceTokenResponse {
  token?: string;
  error?: string;
}

/** GET /v1/me with the device token: what the server says about the account and what it accepts. */
export interface MeResponse {
  /** The account's name on the server. */
  login?: string;
  /** Shown as is in the Bureau (Account). */
  account?: { label?: string; url?: string };
  /** Ticket prefixes (Jira project keys) the server accepts; none: no ticket is ever sent. */
  ticketPrefixes?: string[];
  /** Version of POST /v1/costs the server accepts (only 1 exists); absent: no consumption is sent. */
  costs?: 1;
  /** Until when this answer may be used offline (ms); the daemon caps it at 7 days. */
  validUntil?: number;
  /** Since 1.1. `1`: the server serves missions version 1 (docs/spec/missions.md). Absent: no mission, no capability. */
  missions?: 1;
  /** Since 1.1. The owner's opaque id (`^[A-Za-z0-9_-]{16,64}$`), pinned by the machine when missions are turned on. */
  owner?: string;
}
