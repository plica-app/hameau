// Tries a release archive the way a person would, with nothing but Node: extract it into an empty
// folder (no node_modules, no build tools), install the hooks into a temporary Claude Code settings
// file, start the daemon from the archive, check the Bureau and the API, send one hook event and see
// the session appear. A temporary home: nothing of the real ~/.config or ~/.claude is touched.
//   node scripts/smoke-release.ts release/hameau-<version>.tar.gz

import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const archive = path.resolve(process.argv[2] ?? "");
if (!fs.existsSync(archive)) {
  console.error("usage : node scripts/smoke-release.ts release/hameau-<version>.tar.gz");
  process.exit(2);
}
const home = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-smoke-"));
const fail = (msg: string): never => {
  console.error(`ÉCHEC : ${msg}`);
  process.exit(1);
};
const ok = (msg: string) => console.log(`ok  ${msg}`);

execFileSync("tar", ["-xzf", archive, "-C", home]);
const dir = fs.readdirSync(home).find((d) => d.startsWith("hameau-"));
if (!dir) fail("pas de dossier hameau-<version> dans l'archive");
const app = path.join(home, dir!);
for (const f of ["LICENSE", "NOTICE", "THIRD_PARTY_NOTICES.txt", "dist/index.html", "server/index.ts", "hooks/hameau", "hooks/hameau-hook.sh"]) {
  if (!fs.existsSync(path.join(app, f))) fail(`${f} manque dans l'archive`);
}
if (fs.existsSync(path.join(app, "node_modules"))) fail("node_modules ne doit pas être dans l'archive");
ok(`archive extraite : ${dir}, avec dist/, LICENSE, NOTICE et THIRD_PARTY_NOTICES.txt`);

const port = await new Promise<number>((resolve) => {
  const s = net.createServer().listen(0, "127.0.0.1", () => {
    const p = (s.address() as net.AddressInfo).port;
    s.close(() => resolve(p));
  });
});
const env = {
  PATH: process.env.PATH!,
  HOME: home,
  USERPROFILE: home, // what Node reads under Windows instead of HOME
  HAMEAU_PORT: String(port),
  HERDR_SOCKET: path.join(home, "no-herdr.sock"),
  CLAUDE_SETTINGS: path.join(home, ".claude", "settings.json"),
  CLAUDE_PROJECTS_DIR: path.join(home, ".claude", "projects"),
};

// The hooks, as `npm run hooks:install` does (the script is plain node: no npm install needed).
execFileSync(process.execPath, [path.join(app, "server", "cli.ts"), "hooks", "install"], { cwd: app, env, stdio: "pipe" });
const settings = fs.readFileSync(env.CLAUDE_SETTINGS, "utf8");
if (!settings.includes("hameau-hook.sh")) fail("hooks non installés dans settings.json");
ok("hooks installés (settings.json temporaire)");

const daemon = spawn(process.execPath, [path.join(app, "server", "index.ts")], { cwd: app, env, stdio: ["ignore", "pipe", "pipe"] });
let log = "";
daemon.stdout!.on("data", (c) => (log += c));
daemon.stderr!.on("data", (c) => (log += c));
const sock = path.join(home, ".config", "hameau", "hameau.sock");
try {
  for (let i = 0; !log.includes("socket local :"); i++) {
    if (i > 200 || daemon.exitCode !== null) fail(`le démon ne démarre pas :\n${log}`);
    await new Promise((r) => setTimeout(r, 50));
  }
  const viaSocket = (method: string, p: string, body?: unknown) =>
    new Promise<{ status: number; text: string }>((resolve, reject) => {
      const req = http.request({ socketPath: sock, method, path: p, headers: body ? { "content-type": "application/json" } : {} }, (res) => {
        let text = "";
        res.on("data", (c) => (text += c));
        res.on("end", () => resolve({ status: res.statusCode!, text }));
      });
      req.on("error", reject);
      req.end(body ? JSON.stringify(body) : undefined);
    });
  const health = JSON.parse((await viaSocket("GET", "/api/health")).text) as { protocol: string; version: string };
  ok(`démon ${health.version}, protocole ${health.protocol}, sur le socket`);
  const page = await fetch(`http://127.0.0.1:${port}/`);
  if (page.status !== 200 || !(await page.text()).includes("<div id=\"root\">")) fail("le Bureau n'est pas servi");
  ok(`Bureau servi sur 127.0.0.1:${port}`);
  // One event through the real installed hook script, as Claude Code would run it.
  const hook = path.join(home, ".config", "hameau", "hooks", "hameau-hook.sh");
  const session = "5e55e55e-0000-4000-8000-000000000001";
  execFileSync("/bin/sh", [hook], { env, input: JSON.stringify({ session_id: session, hook_event_name: "UserPromptSubmit", cwd: home }) });
  let seen = false;
  for (let i = 0; i < 60 && !seen; i++) {
    await new Promise((r) => setTimeout(r, 100));
    seen = (await viaSocket("GET", "/api/state")).text.includes(session);
  }
  if (!seen) fail("la session envoyée par le hook n'apparaît pas");
  ok("une session vue par son hook apparaît (sans herdr, en lecture seule)");
  const status = execFileSync("/bin/sh", [path.join(app, "hooks", "hameau"), "status"], { env }).toString();
  if (!/en marche/.test(status)) fail(`hameau status :\n${status}`);
  ok("hameau status répond");
  console.log("archive installable : tout est bon");
} finally {
  daemon.kill();
  fs.rmSync(home, { recursive: true, force: true });
}
