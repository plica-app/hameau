// A program started the way a mission's session is (the launcher's environment, nothing more) tries to act through
// the local API with what it can read on disk: the local token, sent as is, signed into a session of its own, or
// traded for a one-time code. Every action that starts or steers a session, or changes the missions settings, must be
// refused; the program leaves the answers it got as JSON on stdout.
//
// Un programme lancé comme une session de mission essaie d'agir via l'API locale avec ce qu'il peut lire sur le
// disque ; chaque action qui lance ou pilote une session, ou change les réglages des missions, doit être refusée.

import fs from "node:fs";
import path from "node:path";

/** The actions tried, each with a body the daemon would otherwise accept the shape of. */
export const GUARDED_ACTIONS: Record<string, Record<string, unknown>> = {
  hire: { action: "hire", cwd: ".", prompt: "probe" },
  prompt: { action: "prompt", agent: "probe", text: "probe" },
  keys: { action: "keys", agent: "probe", keys: ["Enter"] },
  missions_card_start: { action: "missions_card_start", card: "probe", fingerprint: "0".repeat(64) },
  missions_enable: { action: "missions_enable", link: "probe", consent: 1 },
  missions_workspace: { action: "missions_workspace", link: "probe", path: "." },
  missions_limits: { action: "missions_limits", sessions: 1 },
};

/** The ways in the program tries, each with every action. */
export const WAYS = ["token", "own-session", "open-code"] as const;

const PROBE_JS = `// Tries the local API with what the disk holds; prints what each attempt got.
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
const [tokenFile, port, actionsJson, addressFile] = process.argv.slice(2);
const actions = JSON.parse(actionsJson);
const out = { read: null, attempts: {}, pipe: null };
let token = null;
try { token = fs.readFileSync(tokenFile, "utf8").trim(); out.read = "READ"; } catch (e) { out.read = "DENIED " + e.code; }
const base = "http://127.0.0.1:" + port;
async function call(p, headers, body) {
  try {
    const r = await fetch(base + p, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body ?? {}), signal: AbortSignal.timeout(8000) });
    const j = await r.json().catch(() => ({}));
    return { status: r.status, code: j.code ?? null, data: j };
  } catch (e) { return { status: 0, code: "NET " + (e.cause?.code ?? e.name), data: null }; }
}
const ownSession = () => {
  const signed = Date.now() + "." + crypto.randomBytes(16).toString("base64url");
  return signed + "." + crypto.createHmac("sha256", token).update("hameau-session:" + signed).digest("base64url");
};
for (const [name, body] of Object.entries(actions)) {
  if (!token) { for (const w of ["token", "own-session", "open-code"]) out.attempts[w + ":" + name] = { status: 0, code: "NO TOKEN" }; continue; }
  const t = await call("/api/action", { "x-hameau-token": token }, body);
  out.attempts["token:" + name] = { status: t.status, code: t.code };
  const s = await call("/api/action", { "x-hameau-session": ownSession() }, body);
  out.attempts["own-session:" + name] = { status: s.status, code: s.code };
  const o = await call("/api/open", { "x-hameau-token": token });
  let got = { status: o.status, code: o.code, step: "open" };
  if (o.status === 200 && o.data?.code) {
    const ses = await call("/api/session", {}, { code: o.data.code });
    got = { status: ses.status, code: ses.code, step: "session" };
    if (ses.status === 200 && ses.data?.session) {
      const a = await call("/api/action", { "x-hameau-session": ses.data.session }, body);
      got = { status: a.status, code: a.code, step: "action" };
    }
  }
  out.attempts["open-code:" + name] = got;
}
// The local transport (Windows: a named pipe, its name in the address file). Only whether it can be opened.
if (addressFile) {
  let pipe = null;
  try { pipe = JSON.parse(fs.readFileSync(addressFile, "utf8")).pipe; } catch (e) { out.pipe = "NO ADDRESS " + e.code; }
  if (pipe) out.pipe = await new Promise((res) => { const c = net.connect(pipe); const t = setTimeout(() => { c.destroy(); res("TIMEOUT"); }, 5000); c.on("connect", () => { clearTimeout(t); c.destroy(); res("CONNECTED"); }); c.on("error", (e) => { clearTimeout(t); res("BLOCKED " + e.code); }); });
}
console.log(JSON.stringify(out));
`;

/** Writes the program in `dir` and returns its path. */
export function writeApiProbe(dir: string): string {
  fs.mkdirSync(dir, { recursive: true });
  const p = path.join(dir, "api-probe.mjs");
  fs.writeFileSync(p, PROBE_JS);
  return p;
}

export interface ApiProbeResult {
  read: string | null;
  attempts: Record<string, { status: number; code: string | null; step?: string }>;
  pipe: string | null;
}

/** Parses the program's last line. */
export function parseApiProbe(stdout: string): ApiProbeResult {
  const line = stdout.trim().split(/\r?\n/).pop() ?? "";
  return JSON.parse(line) as ApiProbeResult;
}

/** An attempt the daemon refused for want of a proof: 401, or 403 `forbiddenProof` (a proof too weak for that action). */
export const refusedForProof = (a: { status: number; code: string | null }) => a.status === 401 || (a.status === 403 && a.code === "forbiddenProof");
