// The daemon's route table: every route in one ordered list, with its method, its path, the proof it
// asks for and the body it reads (type and size limit). server/router.ts applies it after the gate
// (server/auth.ts); server/routes.test.ts states it, so a new route can't slip in unnoticed.
//
// Proof, as decided by which server accepted the connection and by the gate, never by a header
// alone:
// - "open": anyone on the loopback (the interface's files, a health check that says nothing, the
//   code exchange). Must match the gate's isOpenRoute, or the gate would ask for a proof anyway.
// - "socket": the request came on the Unix socket (0600 in a 0700 folder: this user).
// - "token": `x-hameau-token` over TCP (a user's own scripts). Whatever reads the token file has it: what reads
//   only, and the harmless actions (server/action-proofs.ts says which action takes which proof).
// - "session": `x-hameau-session` over TCP (the browser, after `hameau open`).

import type http from "node:http";
import { loadConversation } from "./transcripts.ts";
import { parseChoices } from "./choices.ts";
import { UPLOAD_LIMIT, readUpload, saveUpload } from "./uploads.ts";
import { declare, forget } from "./declare.ts";
import { ingestHook } from "./sources/hooks.ts";
import { serveStatic } from "./static.ts";
import { agentWith } from "./actions.ts";
import { actionProofs } from "./action-proofs.ts";
import { BadRequest, bounded, decodePath, json, one, str } from "./http.ts";
import type { LocalAuth, Gate } from "./auth.ts";
import type { EventStreams } from "./sse.ts";
import type { Live } from "./live.ts";
import type { Host } from "./sources/types.ts";
import { PROTOCOL_VERSION, type ConversationResponse, type HealthResponse, type StatusResponse } from "../shared/protocol.ts";
import { HTTP_OFF } from "./mode.ts";
import { SOCKET_FILE } from "./socket.ts";
import { DAEMON_VERSION } from "./version.ts";

export type Proof = "open" | "socket" | "token" | "session";

/** What a route reads from the request body, and how much at most. */
export type Body =
  /** Exactly `application/json` (else 415), a JSON object. */
  | { type: "json"; limit: number }
  /** `application/json`, or a form (the `hameau` command sends one with curl). */
  | { type: "json-or-form"; limit: number }
  /** Raw bytes, any type (the route checks what it accepts). */
  | { type: "bytes"; limit: number };

/** What the routes need from the running daemon. */
export interface App {
  auth: LocalAuth;
  /** The TCP port the daemon really listens on (the address `hameau open` gets is built from it). */
  port: number;
  host: Host;
  live: Live;
  streams: EventStreams;
  act: (body: Record<string, unknown>) => Promise<unknown>;
  /** The Bureau is served on the TCP port (false: socket-only mode, HAMEAU_HTTP=off). */
  http?: boolean;
}

export interface RouteContext {
  app: App;
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  verdict: Extract<Gate, { ok: true }>;
  /** The path's capture groups, for a RegExp path. */
  m: RegExpExecArray | null;
  /** A JSON body (json, or json-or-form sent as JSON). */
  body?: Record<string, unknown>;
  /** A form body (json-or-form sent as a form). */
  form?: URLSearchParams;
  /** A raw body (bytes). */
  bytes?: Buffer;
}

export interface Route {
  method: string[];
  path: string | RegExp;
  proof: Proof[];
  body?: Body;
  handle: (c: RouteContext) => unknown;
}

const OPEN: Proof[] = ["open"];
const ANY: Proof[] = ["socket", "token", "session"];
/** Our own tools, over the socket: never a browser session, never the token (it would hand out a session). */
const TOOLS: Proof[] = ["socket"];

export const HOST = "127.0.0.1";

/**
 * Every route, in the order they are tried. What matches none is a 404 (no 405 here: the gate
 * answers OPTIONS, and an unknown method on a known path is simply not found).
 */
export const ROUTES: Route[] = [
  // Says only "a Hameau daemon is here": for the desktop app's probe.
  { method: ["GET", "HEAD"], path: "/api/health", proof: OPEN, handle: health },
  // Browser: trade a one-time code for a session (7 days, dies with the token).
  { method: ["POST"], path: "/api/session", proof: OPEN, body: { type: "json", limit: 4 * 1024 }, handle: session },
  // `hameau open`, `npm run open` and the desktop app, over the socket: a one-time code for the address
  // the browser opens. Never with a browser session, nor with the token alone.
  { method: ["POST"], path: "/api/open", proof: TOOLS, handle: open },
  { method: ["GET"], path: "/api/events", proof: ANY, handle: ({ app, req, res }) => app.streams.open(req, res, app.live.state) },
  { method: ["GET"], path: "/api/status", proof: ANY, handle: status },
  { method: ["GET"], path: "/api/state", proof: ANY, handle: ({ app, res }) => json(res, 200, app.live.state) },
  { method: ["GET"], path: "/api/read", proof: ANY, handle: read },
  { method: ["GET"], path: "/api/conversation", proof: ANY, handle: conversation },
  { method: ["GET"], path: "/api/choices", proof: ANY, handle: choices },
  // A Write of a big file sends its whole content in tool_input: 4 MB rather than losing the event.
  { method: ["POST"], path: "/api/hook", proof: ANY, body: { type: "json", limit: 4 * 1024 * 1024 }, handle: hook },
  // The token header (or the socket) it needs already rules out a cross-site form.
  { method: ["POST"], path: "/api/declare", proof: ANY, body: { type: "json-or-form", limit: 64 * 1024 }, handle: declareRoute },
  { method: ["POST"], path: "/api/upload", proof: ANY, body: { type: "bytes", limit: UPLOAD_LIMIT }, handle: upload },
  { method: ["GET"], path: /^\/api\/upload\/([\s\S]*)$/, proof: ANY, handle: uploaded },
  { method: ["POST"], path: "/api/action", proof: ANY, body: { type: "json", limit: 256 * 1024 }, handle: action },
  // The interface's own files: everything outside /api/.
  { method: ["GET", "HEAD"], path: /^(?!\/api\/)/, proof: OPEN, handle: ({ app, res, url }) => (app.http === false ? json(res, 404, { error: HTTP_OFF, code: "httpOff" }) : serveStatic(res, url.pathname)) },
];

/**
 * The routes of the hooks' own local transport, the one a mission's session is given (HAMEAU_SOCKET): its hooks
 * report there, and nothing else answers. No action, no state, no opening code. The events only: the HAMEAU_*
 * declarations' headers are ignored there (a mission's session has none, and must not set another session's).
 */
export const HOOK_ROUTES: Route[] = ROUTES.filter((r) => r.path === "/api/health" || r.path === "/api/hook").map((r) =>
  r.path === "/api/hook" ? { ...r, handle: (c: RouteContext) => hook(c, false) } : r,
);

function health({ app, res }: RouteContext) {
  const body: HealthResponse = { hameau: true, protocol: PROTOCOL_VERSION, version: DAEMON_VERSION, http: app.http !== false };
  return json(res, 200, body);
}

function status({ app, res }: RouteContext) {
  const s = app.live.state;
  const count = (st: string) => s.agents.filter((a) => a.status === st).length;
  const body: StatusResponse = {
    hameau: true,
    protocol: PROTOCOL_VERSION,
    version: DAEMON_VERSION,
    http: app.http !== false,
    port: app.http === false ? null : app.port,
    socket: SOCKET_FILE,
    herdr: { connected: s.connected, version: s.host?.kind === "herdr" ? s.host.version : null },
    hooks: { installed: s.hooks.installed, outdated: s.hooks.outdated === true, lastEventAt: s.hooks.lastEventAt },
    agents: { total: s.agents.length, working: count("working"), blocked: count("blocked"), done: count("done"), idle: count("idle"), readOnly: s.agents.filter((a) => !a.caps.prompt).length },
    servers: s.village.links.map((l) => ({ url: l.url, name: l.name, published: l.published, refused: l.refused })),
  };
  return json(res, 200, body);
}

function session({ app, res, body }: RouteContext) {
  if (!(typeof body!.code === "string" && app.auth.redeemCode(body!.code))) return json(res, 401, { error: "code expiré ou déjà utilisé : relance `hameau open`", code: "codeInvalid" });
  return json(res, 200, { session: app.auth.issueSession() });
}

function open({ app, res, url }: RouteContext) {
  if (app.http === false) return json(res, 404, { error: HTTP_OFF, code: "httpOff" });
  // The daemon builds the address itself, from the address and port it really listens on: a
  // client's own idea of the port (a stale HAMEAU_PORT) could hand the code to another program.
  const code = app.auth.issueCode();
  const agent = url.searchParams.get("agent");
  const address = `http://${HOST}:${app.port}/#open=${code}${agent ? `&agent=${encodeURIComponent(agent)}` : ""}`;
  return json(res, 200, { code, url: address });
}

async function read({ app, res, url }: RouteContext) {
  const agent = agentWith(app.live, str(url.searchParams.get("agent"), "agent"), "terminal");
  const lines = bounded(url.searchParams.get("lines"), 300, 3000);
  return json(res, 200, await app.host.read(agent.id, url.searchParams.get("format") === "ansi" ? "ansi" : "text", lines));
}

async function conversation({ res, url }: RouteContext) {
  const session = str(url.searchParams.get("session"), "session");
  const limit = bounded(url.searchParams.get("limit"), 400, 3000);
  const cache = await loadConversation(session);
  if (!cache) return json(res, 404, { error: "transcript introuvable", code: "noTranscript" });
  const body: ConversationResponse =
    Number(url.searchParams.get("rev")) === cache.offset ? { rev: cache.offset, unchanged: true } : { rev: cache.offset, items: cache.items.slice(-limit) };
  return json(res, 200, body);
}

async function choices({ app, res, url }: RouteContext) {
  const agent = app.live.state.agents.find((a) => a.id === url.searchParams.get("agent"));
  // Read-only sessions: no screen to read, so no options.
  if (!agent?.caps.terminal) return json(res, 200, { question: null, options: [] });
  return json(res, 200, parseChoices(await app.host.screen(agent.id)));
}

/** `declarations`: false on the hooks' own transport (HOOK_ROUTES): the event only. */
function hook({ app, req, res, body }: RouteContext, declarations = true) {
  const h = req.headers;
  // Headers are latin1: decode UTF-8.
  const utf8 = (v: string | string[] | undefined) => (one(v) ? Buffer.from(one(v)!, "latin1").toString("utf8") : undefined);
  let changed = ingestHook(body!, { agent: one(h["x-hameau-agent"]), pane: one(h["x-hameau-pane"]), pid: one(h["x-hameau-pid"]), at: one(h["x-hameau-at"]), host: utf8(h["x-hameau-host"]) });
  // HAMEAU_* declarations set when the session was launched.
  const env = {
    role: utf8(h["x-hameau-role"]),
    team: utf8(h["x-hameau-team"]),
    control: utf8(h["x-hameau-control"]),
    manager: utf8(h["x-hameau-manager"]),
    title: utf8(h["x-hameau-mission"]),
  };
  const declared = Object.fromEntries(Object.entries(env).filter(([, v]) => v));
  if (declarations && typeof body!.session_id === "string" && Object.keys(declared).length) {
    try {
      if (declare(body!.session_id, declared)) changed = true;
    } catch {
      /* not a session id: ignore */
    }
  }
  if (changed) app.live.schedule(40);
  return json(res, 200, { ok: true });
}

function declareRoute({ app, res, body, form }: RouteContext) {
  let input: Record<string, unknown>;
  if (body) input = body;
  else {
    const q = form!;
    input = Object.fromEntries([...q.keys()].filter((k) => k !== "field").map((k) => [k, q.get(k)]));
    const fields = Object.fromEntries(q.getAll("field").map((f) => [f.slice(0, Math.max(0, f.indexOf("="))), f.slice(f.indexOf("=") + 1)]).filter(([k]) => k));
    if (Object.keys(fields).length) input.fields = fields;
  }
  const session = typeof input.session === "string" ? input.session : "";
  if (!session) throw new BadRequest("session manquante (CLAUDE_CODE_SESSION_ID ou --session)");
  try {
    const changed = input.forget ? forget(session) : declare(session, input);
    if (changed) app.live.schedule(0);
    return json(res, 200, { ok: true, changed });
  } catch (e) {
    throw new BadRequest((e as Error).message);
  }
}

async function upload({ req, res, url, bytes }: RouteContext) {
  const saved = await saveUpload(bytes!, url.searchParams.get("name") ?? "", String(req.headers["content-type"] ?? ""));
  return json(res, 200, saved);
}

async function uploaded({ res, m }: RouteContext) {
  const file = await readUpload(decodePath(m![1]!));
  if (!file) return json(res, 404, { error: "not found" });
  res.writeHead(200, {
    "content-type": file.mime,
    "content-disposition": file.inline ? "inline" : "attachment",
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; sandbox",
    "cache-control": "private, no-store",
  });
  return res.end(file.data);
}

async function action({ app, res, body, verdict }: RouteContext) {
  // Each action says which proofs it takes (server/action-proofs.ts): the token never starts or steers a session.
  if (!actionProofs(body!.action).includes(verdict.auth as Proof)) {
    return json(res, 403, { error: "action réservée au Bureau ou au socket du service : le jeton local ne suffit pas", code: "forbiddenProof" });
  }
  const result = await app.act(body!);
  app.live.schedule();
  return json(res, 200, { ok: true, result });
}
