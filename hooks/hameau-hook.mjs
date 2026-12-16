// Hameau: forwards one Claude Code hook event to the local Hameau daemon, under Windows. The same
// contract as hameau-hook.sh, the one macOS and Linux use: it never blocks or fails Claude. Claude
// Code runs it in the background (`async`), it gives up after 2 s, prints nothing, always exits 0.
//
// What leaves this script: the hook's JSON (session id, cwd, transcript path, event, tool name
// and input), the host pane / Hameau agent id and the HAMEAU_* declarations (role, team, control,
// manager, mission) and HAMEAU_HOST (the application that starts the session and answers it), to the
// local daemon only.
//
// It goes ONLY over the daemon's named pipe, once the daemon has proved it can read the same private
// file (pipe-client.mjs, copied next to this one). No daemon, or no proof: the event is dropped,
// silently. Never TCP: whatever listens on the port while Hameau is down would get code and prompts.

import os from "node:os";
import path from "node:path";

const LIMIT_MS = 2000;
const quit = () => process.exit(0);
process.on("uncaughtException", quit);
// Counted from the start of the process, whatever happens below (an input that never ends, a daemon
// that accepts and says nothing).
setTimeout(quit, LIMIT_MS - performance.now());

// When this event happened: the start of this process, before Node loaded anything. Each event is
// sent by its own process, so they may reach the daemon out of order; this clock puts them back in
// order. Nanoseconds in 19 digits; timeOrigin is in milliseconds, precise to a quarter of a microsecond.
const origin = performance.timeOrigin;
const at = BigInt(Math.floor(origin)) * 1_000_000n + BigInt(Math.floor((origin % 1) * 1e6));

// Same rule as server/paths.ts: HAMEAU_SOCKET, else the data folder (HAMEAU_HOME, else ~/.config/hameau).
const env = process.env;
const file = env.HAMEAU_SOCKET || path.join(env.HAMEAU_HOME || path.join(os.homedir(), ".config", "hameau"), "hameau.sock");

const declared = {
  agent: env.HAMEAU_AGENT_ID,
  pane: env.HERDR_PANE_ID,
  pid: env.CLAUDE_PID,
  role: env.HAMEAU_ROLE,
  team: env.HAMEAU_TEAM,
  control: env.HAMEAU_CONTROL,
  manager: env.HAMEAU_MANAGER,
  mission: env.HAMEAU_MISSION,
  at: String(at),
  host: env.HAMEAU_HOST,
};

/** The request, written by hand: loading node:http would add some 20 ms to every event. */
function request(body) {
  let head = `POST /api/hook HTTP/1.1\r\nhost: localhost\r\nconnection: close\r\ncontent-type: application/json\r\ncontent-length: ${body.length}\r\n`;
  for (const [name, value] of Object.entries(declared)) {
    // No control character: a line break would add a header of its own, the others are refused by HTTP.
    const clean = (value ?? "").replace(/[\u0000-\u001f\u007f]/g, "");
    if (clean) head += `x-hameau-${name}: ${clean}\r\n`;
  }
  return Buffer.concat([Buffer.from(`${head}\r\n`, "utf8"), body]);
}

const chunks = [];
process.stdin.on("error", quit);
process.stdin.on("data", (c) => chunks.push(c));
process.stdin.on("end", async () => {
  // The bytes as they came, never decoded.
  const body = Buffer.concat(chunks);
  if (!body.length) quit();
  // Loaded here, not at the top: if the copy is missing, this fails in silence too.
  const { connectDaemon } = await import("./pipe-client.mjs").catch(quit);
  connectDaemon(file, { checkPid: true }, (error, sock) => {
    if (error) quit();
    sock.on("error", quit);
    sock.on("close", quit);
    // Any answer means the daemon read the event.
    sock.on("data", quit);
    sock.resume();
    sock.write(request(body));
  });
});
