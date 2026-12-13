// What the Windows scheduled task runs, without a window, for as long as the person is logged on:
// the daemon, started again when it ends, and its log. See server/windows-service.ts.
//   node scripts/windows-service-run.ts <task name> <settings, encoded>

import path from "node:path";
import { decode, openLog, supervise } from "../server/windows-service.ts";

const payload = decode(process.argv[3] ?? "");
if (!payload) {
  console.error("lancé par la tâche planifiée seulement : npm run service:install");
  process.exit(2);
}
const root = path.resolve(import.meta.dirname, "..");
supervise({ root, args: [path.join("server", "index.ts")], env: { ...process.env, ...payload.env }, log: openLog(payload.logs) });
