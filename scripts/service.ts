// `npm run service:*`: launchd agents on macOS (scripts/service.sh, which does everything there), a
// scheduled task of this user under Windows (server/windows-service.ts).
//   node scripts/service.ts install|uninstall|restart|status

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { control, decode, logFolder, removeService, socketOf, startService, stopService, type Payload } from "../server/windows-service.ts";
import { httpEnabled } from "../server/mode.ts";
import { paths } from "../server/paths.ts";
import { socketAnswers } from "../server/socket.ts";

const ROOT = path.resolve(import.meta.dirname, "..");

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}

/** The Bureau: built from the source with the dev tools, shipped built in a release archive. */
function buildBureau(http: boolean) {
  if (!http) return;
  const vite = path.join(ROOT, "node_modules", "vite", "bin", "vite.js");
  if (fs.existsSync(vite)) {
    if (spawnSync(process.execPath, [vite, "build"], { cwd: ROOT, stdio: "inherit" }).status !== 0) fail("le Bureau n'a pas pu être construit (voir ci-dessus) : rien n'a été changé");
  } else if (!fs.existsSync(path.join(ROOT, "dist", "index.html"))) {
    fail("dist/ absent et outils de build non installés : lance 'npm install' (ou prends l'archive de la release)");
  }
}

/** Until the daemon answers: the hooks and the Bureau are the next things a person tries. */
async function waitFor(p: Payload) {
  for (const until = Date.now() + 30_000; Date.now() < until; await new Promise((r) => setTimeout(r, 200))) {
    if (await socketAnswers(socketOf(p))) return;
  }
  const log = path.join(p.logs, "hameau.log");
  const tail = fs.existsSync(log) ? fs.readFileSync(log, "utf8").trimEnd().split("\n").slice(-8).join("\n") : "(vide)";
  fail(`Le service est installé, mais le démon ne répond pas. Fin du journal (${log}) :\n${tail}`);
}

async function windows(cmd: string) {
  if (cmd === "install") {
    const http = httpEnabled();
    buildBureau(http);
    const was = stopService();
    // Started by hand, it would keep the service from running: the person's to stop.
    if (await socketAnswers(paths.socket())) fail(`Hameau tourne déjà, sans le service : arrête-le (Ctrl+C dans son terminal), puis relance l'installation.${was.installed ? " Le service est arrêté en attendant." : ""}`);
    const payload = startService(ROOT, process.env);
    await waitFor(payload);
    console.log(http ? `Installé. hameau écoute sur 127.0.0.1:${payload.env.HAMEAU_PORT} — logs : ${payload.logs}` : `Installé, socket seul (HAMEAU_HTTP=off) : pas de port TCP ni de Bureau — logs : ${payload.logs}`);
    console.log("Il démarre à l'ouverture de ta session Windows, sans fenêtre. Tes sessions Claude Code apparaissent par leurs hooks, en lecture seule (les piloter par herdr n'est pas pris en charge sous Windows).");
    console.log("Étape suivante : npm run hooks:install (une fois), puis npm run status");
    if (http) console.log("Ouvre l'interface : npm run open (ou hameau open, une fois les hooks installés)");
    console.log(`node : ${process.execPath} (relancer 'install' si ce fichier change de place)`);
    return;
  }
  if (cmd === "uninstall") {
    console.log(removeService() ? "Désinstallé : tâche planifiée et journaux retirés." : "Le service n'était pas installé.");
    return;
  }
  if (cmd === "restart") {
    const payload = decode(control([]).arguments);
    if (!payload) fail("le service n'est pas installé : npm run service:install");
    buildBureau(httpEnabled(payload.env));
    stopService();
    control(["start"]);
    await waitFor(payload);
    console.log("hameau relancé. Les sessions du navigateur restent valables (le jeton ne change pas).");
    return;
  }
  const s = control([]);
  console.log(`== ${s.name}`);
  if (!s.installed) return console.log("   non installé");
  const payload = decode(s.arguments);
  const answers = !!payload && (await socketAnswers(socketOf(payload)));
  console.log(`   service : ${s.supervisors.length ? `en marche (processus ${s.supervisors.join(", ")})` : "arrêté"}`);
  console.log(`   démon   : ${answers ? "répond" : "ne répond pas"}${s.daemons.length ? ` (processus ${s.daemons.join(", ")})` : ""}`);
  for (const [k, v] of Object.entries(payload?.env ?? {})) console.log(`   ${k}=${v}`);
  console.log(`   logs    : ${payload?.logs ?? logFolder()}`);
}

const cmd = process.argv[2] ?? "";
if (process.platform !== "win32") {
  const r = spawnSync(path.join(ROOT, "scripts", "service.sh"), process.argv.slice(2), { stdio: "inherit" });
  if (r.error) console.error(`scripts/service.sh : ${r.error.message}`);
  process.exitCode = r.status ?? 1;
} else if (["install", "uninstall", "restart", "status"].includes(cmd)) {
  await windows(cmd).catch((e: Error) => fail(e.message));
} else {
  console.error("usage : node scripts/service.ts install|uninstall|restart|status");
  process.exitCode = 2;
}
