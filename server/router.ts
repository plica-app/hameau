// Every request, in order: parse the address, the gate (Host, Origin, then the proof: server/auth.ts),
// the route table (server/routes.ts) with its proof and body checks, and the errors turned into
// status codes. Trust in the socket comes from which server accepted the connection (`socket` is
// fixed when the server is made), never from anything the request says.

import http from "node:http";
import type net from "node:net";
import { gate } from "./auth.ts";
import { codeOf } from "./errors.ts";
import { UploadError } from "./uploads.ts";
import { AuthFailure, BadRequest, TooLarge, isJson, json, parseJsonObject, readBody, readJson } from "./http.ts";
import { ROUTES, type App, type Route, type RouteContext } from "./routes.ts";

export interface ServerOptions {
  /** This server is the Unix socket's. */
  socket: boolean;
  /** The daemon also holds [::1]:PORT (read at each request: it is known only once listening). */
  ipv6: () => boolean;
}

/** The first route for this method and path, with the path's capture groups. */
export function findRoute(routes: Route[], method: string, pathname: string): { route: Route; m: RegExpExecArray | null } | null {
  for (const route of routes) {
    if (!route.method.includes(method)) continue;
    if (typeof route.path === "string") {
      if (route.path === pathname) return { route, m: null };
    } else {
      const m = route.path.exec(pathname);
      if (m) return { route, m };
    }
  }
  return null;
}

export function createHandler(app: App, { socket, ipv6 }: ServerOptions, routes: Route[] = ROUTES) {
  return async (req: http.IncomingMessage, res: http.ServerResponse) => {
    let url: URL;
    try {
      url = new URL(req.url ?? "/", "http://127.0.0.1");
    } catch {
      return json(res, 400, { error: "bad request" });
    }

    try {
      // Host (DNS rebinding), Origin, then the token or a session; over the socket, the file
      // permission: server/auth.ts.
      let verdict: ReturnType<typeof gate>;
      try {
        verdict = gate({ method: req.method ?? "GET", pathname: url.pathname, headers: req.headers }, { port: app.port, auth: app.auth, socket, ipv6: ipv6() });
      } catch (e) {
        console.error(`jeton local : ${(e as Error).message}`);
        throw new AuthFailure((e as Error).message);
      }
      if (!verdict.ok) {
        return json(res, verdict.status, { error: verdict.error, code: verdict.code }, verdict.status === 405 ? { allow: "GET, POST" } : {});
      }

      const found = findRoute(routes, req.method ?? "GET", url.pathname);
      if (!found) return json(res, 404, { error: "not found" });
      const { route, m } = found;

      // The gate already asked for a proof on every route that isn't open; a route may narrow it
      // (POST /api/open: never a browser session).
      if (!route.proof.includes("open") && !route.proof.includes(verdict.auth)) {
        return verdict.auth === "session"
          ? json(res, 401, { error: "réservé au socket du service ou au jeton local", code: "unauthorized" })
          : json(res, 401, { error: "preuve manquante", code: "unauthorized" });
      }

      const c: RouteContext = { app, req, res, url, verdict, m };
      if (route.body?.type === "json") {
        if (!isJson(req)) return json(res, 415, { error: "application/json attendu", code: "needsJson" });
        c.body = await readJson(req, route.body.limit);
      } else if (route.body?.type === "json-or-form") {
        const raw = (await readBody(req, route.body.limit)).toString("utf8");
        if (isJson(req)) c.body = parseJsonObject(raw);
        else c.form = new URLSearchParams(raw);
      } else if (route.body?.type === "bytes") {
        c.bytes = await readBody(req, route.body.limit);
      }
      await route.handle(c);
    } catch (e) {
      if (res.headersSent) return void res.end();
      if (e instanceof TooLarge) {
        const [errCode, params] = codeOf(e);
        return json(res, 413, { error: e.message, code: errCode, params });
      }
      if (e instanceof AuthFailure) return json(res, 500, { error: "erreur du jeton local, voir le journal du service", code: "authError" });
      const code = e instanceof BadRequest || e instanceof UploadError ? 400 : 502;
      const [errCode, params] = codeOf(e);
      json(res, code, {
        error: (e as Error).message,
        ...(errCode ? { code: errCode, ...(params ? { params } : {}) } : {}),
      });
    }
  };
}

/**
 * The daemon serves no WebSocket (the live state is the SSE stream /api/events). An upgrade still
 * goes through the same gate, so a refusal says why, and is never accepted.
 */
export function createUpgradeHandler(app: App, { socket, ipv6 }: ServerOptions) {
  return (req: http.IncomingMessage, conn: net.Socket) => {
    let pathname = "/";
    try {
      pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    } catch {
      /* keep "/" */
    }
    let status = 500;
    try {
      const verdict = gate({ method: req.method ?? "GET", pathname: pathname.startsWith("/api/") ? pathname : `/api${pathname}`, headers: req.headers }, { port: app.port, auth: app.auth, socket, ipv6: ipv6() });
      status = verdict.ok ? 404 : verdict.status === 403 ? 403 : 401;
    } catch {
      /* 500 */
    }
    const text = { 401: "Unauthorized", 403: "Forbidden", 404: "Not Found", 500: "Internal Server Error" }[status];
    conn.end(`HTTP/1.1 ${status} ${text}\r\ncontent-length: 0\r\nconnection: close\r\n\r\n`);
  };
}

/** One HTTP server: the TCP listeners get `socket: false`, the Unix socket's server `socket: true`. */
export function makeServer(app: App, opts: ServerOptions, routes: Route[] = ROUTES): http.Server {
  const s = http.createServer(createHandler(app, opts, routes));
  s.on("upgrade", createUpgradeHandler(app, opts));
  return s;
}
