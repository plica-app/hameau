// `npm run dev`: the daemon (restarted when a file changes) and Vite, in a data folder of their own.
// The variables are set here, not on the command line: cmd has no `NAME=value command`.

import os from "node:os";
import path from "node:path";

process.env.HAMEAU_PORT = "7421";
process.env.HAMEAU_HOME ||= path.join(os.homedir(), ".config", "hameau-dev");
process.argv.splice(2, Infinity, "-k", "-n", "server,web", "-c", "yellow,cyan", "node --watch server/index.ts", "vite");
// Run in this process: Ctrl+C reaches it as if it had been started by npm.
const concurrently: string = new URL("../node_modules/concurrently/dist/bin/index.js", import.meta.url).href;
await import(concurrently);
