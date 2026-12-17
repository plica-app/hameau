// A fake team server for the publication spec (docs/spec/publication.md): the device flow, /v1/me,
// and the two things a daemon sends, each checked against its JSON Schema and its limits. Every
// request it gets is kept, with what was wrong with it, for the tests to read.
//
// Also runs on its own, to try a daemon by hand (approves every code at once):
//   node conformance/fake-server.ts [port]     then: hameau link http://127.0.0.1:<port> --include ~/dev

import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { CAPABILITY_LIMITS, COST_LIMITS, MISSION_FAILURE_CODES, MISSION_LIMITS, MISSION_REFUSAL_CODES, PUBLISH_LIMITS, type MeResponse } from "../shared/protocol.ts";
import { assertSchema } from "./lib.ts";

export interface Received {
  method: string;
  path: string;
  auth: string | null;
  body: string;
  /** Why it does not conform, or null. */
  problem: string | null;
}

export interface FakeServer {
  url: string;
  received: Received[];
  /** The device tokens it gave. */
  tokens: Set<string>;
  /**
   * What GET /v1/missions answers: a list (sent as `{ v: 1, missions }`) or a raw body. A hostile server
   * keeps listing what it likes; an honest one would stop once a status arrived.
   */
  missions: unknown[] | string;
  /**
   * MI-10: answers GET /v1/missions itself (a redirect, a body that never ends, a lying length…) once the
   * token is checked. Null: `missions` is served.
   */
  missionsRaw: ((res: http.ServerResponse) => void) | null;
  /** Statuses received, per mission id, in order (`refused:declined`…). */
  statuses: Map<string, string[]>;
  close: () => Promise<void>;
}

/** The test-only certificate (conformance/fixtures/tls): give it to the daemon as NODE_EXTRA_CA_CERTS. */
export const TEST_CA = path.join(import.meta.dirname, "fixtures", "tls", "cert.pem");

/**
 * `tls`: serve https://127.0.0.1 with the test-only certificate (missions never use http://, loopback
 * included). `me`: fields added to /v1/me (`missions`, `owner`…).
 */
export async function startFakeServer(opts: { port?: number; me?: Partial<MeResponse>; tls?: boolean } = {}): Promise<FakeServer> {
  const received: Received[] = [];
  const tokens = new Set<string>();
  const codes = new Map<string, string>();
  let url = "";
  const fake = { missions: [] as unknown[] | string, missionsRaw: null as ((res: http.ServerResponse) => void) | null, statuses: new Map<string, string[]>() };
  const handler = (req: http.IncomingMessage, res: http.ServerResponse) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const auth = req.headers.authorization ?? null;
      const r: Received = { method: req.method ?? "", path: req.url ?? "", auth, body, problem: null };
      received.push(r);
      const send = (status: number, data: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(data));
      };
      const bearer = auth?.startsWith("Bearer ") ? auth.slice(7) : null;
      const authed = bearer !== null && tokens.has(bearer);
      try {
        if (req.method === "POST" && r.path === "/v1/device/start") {
          const device = crypto.randomBytes(16).toString("hex");
          const user = crypto.randomBytes(3).toString("hex").toUpperCase();
          codes.set(device, user);
          const answer = { device_code: device, user_code: user, verification_uri: `${url}/device`, verification_uri_complete: `${url}/device?code=${user}`, interval: 1, expires_in: 600 };
          assertSchema("DeviceStartResponse", answer);
          return send(200, answer);
        }
        if (req.method === "POST" && r.path === "/v1/device/token") {
          const parsed = JSON.parse(body) as unknown;
          assertSchema("DeviceTokenRequest", parsed);
          const device = (parsed as { device_code: string }).device_code;
          if (!codes.has(device)) return send(400, { error: "expired_token" });
          codes.delete(device);
          const token = crypto.randomBytes(24).toString("base64url");
          tokens.add(token);
          return send(200, { token });
        }
        if (req.method === "GET" && r.path === "/v1/me") {
          if (!authed) return send(401, { error: "unauthorized" });
          const me: MeResponse = { login: "conformance", account: { label: "Conformance server", url: `${url}/account` }, ticketPrefixes: ["DEMO"], costs: 1, validUntil: Date.now() + 3600_000, ...opts.me };
          assertSchema("MeResponse", me);
          return send(200, me);
        }
        if (req.method === "POST" && r.path === "/v1/building") {
          if (!authed) return send(401, { error: "unauthorized" });
          if (Buffer.byteLength(body) > PUBLISH_LIMITS.maxBodyBytes) throw new Error(`corps trop gros : ${Buffer.byteLength(body)} octets`);
          const b = JSON.parse(body) as { name: string; agents: { first: string; interns: unknown[] }[] };
          assertSchema("PublicBuilding", b);
          if (b.name.length > PUBLISH_LIMITS.maxNameLength) throw new Error("nom trop long");
          if (b.agents.length > PUBLISH_LIMITS.maxAgents) throw new Error("trop d'agents");
          for (const a of b.agents) {
            if (a.first.length > PUBLISH_LIMITS.maxFirstLength) throw new Error("prénom trop long");
            if (a.interns.length > PUBLISH_LIMITS.maxInterns) throw new Error("trop de stagiaires");
          }
          return send(200, { ok: true });
        }
        if (req.method === "POST" && r.path === "/v1/costs") {
          if (!authed) return send(401, { error: "unauthorized" });
          if (Buffer.byteLength(body) > COST_LIMITS.maxBodyBytes) throw new Error("corps trop gros");
          const c = JSON.parse(body) as { days: unknown[] };
          assertSchema("PublicCosts", c);
          if (c.days.length > COST_LIMITS.maxDays) throw new Error("trop de jours");
          return send(200, { ok: true });
        }
        if (req.method === "GET" && r.path === "/v1/missions") {
          if (!authed) return send(401, { error: "unauthorized" });
          if (!url.startsWith("https://")) throw new Error("missions demandées en http://");
          if (fake.missionsRaw) return fake.missionsRaw(res);
          res.writeHead(200, { "content-type": "application/json" });
          return res.end(typeof fake.missions === "string" ? fake.missions : JSON.stringify({ v: 1, missions: fake.missions }));
        }
        const status = /^\/v1\/missions\/([A-Za-z0-9_-]{16,64})\/status$/.exec(r.path);
        if (req.method === "POST" && status) {
          if (!authed) return send(401, { error: "unauthorized" });
          if (!url.startsWith("https://")) throw new Error("statut envoyé en http://");
          if (Buffer.byteLength(body) > MISSION_LIMITS.statusMaxBodyBytes) throw new Error("corps trop gros");
          const b = JSON.parse(body) as { status: string; code?: string };
          assertSchema("MissionStatusBody", b);
          if (b.status === "refused" && !(MISSION_REFUSAL_CODES as readonly string[]).includes(b.code ?? "")) throw new Error(`code de refus inconnu : ${b.code}`);
          if (b.status === "failed" && !(MISSION_FAILURE_CODES as readonly string[]).includes(b.code ?? "")) throw new Error(`code d'échec inconnu : ${b.code}`);
          const list = fake.statuses.get(status[1]!) ?? [];
          list.push(b.code ? `${b.status}:${b.code}` : b.status);
          fake.statuses.set(status[1]!, list);
          res.writeHead(204);
          return res.end();
        }
        if (req.method === "POST" && r.path === "/v1/capabilities") {
          if (!authed) return send(401, { error: "unauthorized" });
          if (!url.startsWith("https://")) throw new Error("capacités envoyées en http://");
          if (Buffer.byteLength(body) > CAPABILITY_LIMITS.maxBodyBytes) throw new Error("corps trop gros");
          const c = JSON.parse(body) as { workspaces: { id: string }[] };
          assertSchema("PublicCapabilities", c);
          if (new Set(c.workspaces.map((w) => w.id)).size !== c.workspaces.length) throw new Error("workspace en double");
          return send(200, { ok: true });
        }
        return send(404, { error: "not found" });
      } catch (e) {
        r.problem = (e as Error).message;
        return send(400, { error: r.problem });
      }
    });
  };
  const dir = path.join(import.meta.dirname, "fixtures", "tls");
  const server = opts.tls ? https.createServer({ key: fs.readFileSync(path.join(dir, "key.pem")), cert: fs.readFileSync(TEST_CA) }, handler) : http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(opts.port ?? 0, "127.0.0.1", resolve));
  url = `${opts.tls ? "https" : "http"}://127.0.0.1:${(server.address() as { port: number }).port}`;
  return {
    url,
    received,
    tokens,
    get missions() {
      return fake.missions;
    },
    set missions(m) {
      fake.missions = m;
    },
    get missionsRaw() {
      return fake.missionsRaw;
    },
    set missionsRaw(h) {
      fake.missionsRaw = h;
    },
    statuses: fake.statuses,
    close: () => new Promise((r) => server.close(() => r())),
  };
}

if (import.meta.main) {
  const s = await startFakeServer({ port: Number(process.argv[2]) || 8787 });
  console.log(`faux serveur d'équipe sur ${s.url} (approuve tout code) ; Ctrl-C pour arrêter`);
  let seen = 0;
  setInterval(() => {
    for (const r of s.received.slice(seen)) console.log(`${r.method} ${r.path} ${r.problem ? `NON CONFORME : ${r.problem}` : "ok"}`);
    seen = s.received.length;
  }, 500);
}
