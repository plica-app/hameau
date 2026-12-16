#!/usr/bin/env node
// Hameau command line: install the Claude Code hooks, link this machine to a village.
//
//   node server/cli.ts hooks install|uninstall|status [config dir…]   other accounts: their CLAUDE_CONFIG_DIR
//   node server/cli.ts village login [url] [building name] --include <dir> [--exclude <dir>]
//   node server/cli.ts village logout [link id]|status
//   node server/cli.ts open [--print]        open the interface in the browser (one-time code)
//   node server/cli.ts status [--json]       what `hameau status` prints, from the repository's copy
//   node server/cli.ts token rotate|path     new local token (ends every browser session)
//   node server/cli.ts uninstall [--dry-run] [--yes]   remove everything Hameau put on the machine

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openPage } from "../hooks/open-page.mjs";
import { daemonTransport } from "../hooks/pipe-client.mjs";
import { COMMAND, HOOK_SCRIPT, SETTINGS_FILE, copiedHooks, followsDefault, hooksInstalled, installHooks, installHooksIn, outdatedHookScripts, refusedDir, settingsOf, uninstallAllHooks, uninstallHooksFrom } from "./sources/install.ts";
import { inPath, windowsCommandNote } from "./sources/windows-install.ts";
import { WINDOWS } from "./private.ts";
import { login, logout, readLinks, serverUrlMissing } from "./publish.ts";
import { describeScope, unreadableFolders } from "../shared/scope.ts";
import { TOKEN_FILE, writeToken } from "./auth.ts";
import { SOCKET_FILE, socketAnswers } from "./socket.ts";
import { cleanBuildingName, defaultBuildingName } from "./building.ts";
import { namedDirs, typedConfigDir } from "./claude-dirs.ts";
import { checkVillageUrl } from "./village-url.ts";
import { describe, runUninstall, uninstallPlan } from "./uninstall.ts";

/** What /api/open may hand us to open: the daemon's loopback address, a one-time code, maybe an agent. */
const OPEN_URL = /^http:\/\/127\.0\.0\.1:\d{1,5}\/#open=[A-Za-z0-9_-]{16,128}(&agent=[A-Za-z0-9%._~-]*)?$/;

/**
 * The page the browser opens: a private file (0600, in a fresh 0700 folder) that redirects to the
 * interface with the one-time code. Like Jupyter: the code never appears on a command line, where
 * `ps` would show it to every account of the machine while the browser starts.
 */
function writeOpenPage(target: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-open-"));
  const file = path.join(dir, "ouvrir-hameau.html");
  const href = JSON.stringify(target).replace(/</g, "\\u003c");
  fs.writeFileSync(
    file,
    `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>Hameau</title>` +
      `<script>location.replace(${href})</script><p>Ouverture de Hameau…</p>\n`,
    { mode: 0o600 },
  );
  return file;
}

/**
 * Asks the daemon for a one-time code over its Unix socket, or its pipe under Windows (only this user
 * can connect: no token travels, and nothing is sent to whatever might listen on the TCP port), and
 * returns the address to open.
 */
async function openAddress(socketPath = SOCKET_FILE): Promise<string> {
  if (!WINDOWS && !fs.lstatSync(socketPath, { throwIfNoEntry: false })?.isSocket()) {
    throw new Error(`Hameau ne répond pas (socket ${socketPath}) : lancez-le ou mettez-le à jour`);
  }
  const { status, body } = await new Promise<{ status: number; body: { code?: string; url?: string; error?: string } }>((resolve, reject) => {
    const req = http.request({ ...daemonTransport(socketPath), path: "/api/open", method: "POST", headers: { host: "localhost" }, timeout: 3_000 }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (text += c));
      res.on("end", () => {
        let body = {};
        try {
          body = JSON.parse(text);
        } catch {
          /* not JSON */
        }
        resolve({ status: res.statusCode ?? 0, body });
      });
    });
    req.on("timeout", () => req.destroy(new Error("délai dépassé")));
    req.on("error", () => reject(new Error(`Hameau ne répond pas (socket ${socketPath}) : lancez-le ou mettez-le à jour`)));
    req.end();
  });
  // Exactly the address the daemon built (its own port, not this shell's HAMEAU_PORT), and only a
  // loopback address with a one-time code in its fragment.
  if (status !== 200 || typeof body.url !== "string" || !OPEN_URL.test(body.url)) throw new Error(body.error ?? `le démon refuse (${status})`);
  return body.url;
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = path.join(ROOT, "hooks", "hameau-hook.sh");

const [group, cmd, ...args] = process.argv.slice(2);

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}

const forDir = (action: string, dir: string) => `npm run hooks:${action} -- "${dir}"`;

/** Folders another application copied the hooks to: only the user may have them changed. */
function sayCopied() {
  for (const d of copiedHooks()) console.log(`Hooks Hameau présents aussi dans ${settingsOf(d)}, copiés par une autre application. Pour les retirer : ${forDir("uninstall", d)}`);
}

async function main() {
  if (group === "hooks" && ["install", "uninstall", "status"].includes(cmd ?? "")) {
    const option = args.find((a) => a.startsWith("-"));
    if (option) fail(`option inconnue : ${option}`);
    // The folders typed, each once; without any, the default one (uninstall, status: all of them).
    const dirs = [...new Map(args.map(typedConfigDir).map((d) => [settingsOf(d), d])).values()];
    if (cmd === "install") {
      if (!fs.existsSync(SCRIPT)) fail(`script introuvable : ${SCRIPT}`);
      if (!WINDOWS) fs.chmodSync(SCRIPT, 0o755);
      // Every folder is checked before the first one is changed.
      for (const d of dirs) {
        const refused = refusedDir(d);
        if (refused) fail(`${refused}. Rien n'a été modifié.`);
      }
      const done = (file: string, backup: string) => {
        console.log(`Hooks Hameau ajoutés à ${file} (les autres hooks sont conservés), script : ${HOOK_SCRIPT}`);
        console.log(`Sauvegarde : ${backup}`);
      };
      if (!dirs.length) done(SETTINGS_FILE, installHooks(SCRIPT));
      for (const d of dirs) {
        const file = settingsOf(d);
        if (followsDefault(file)) console.log(`${file} est le même fichier que ${SETTINGS_FILE} : non modifié. Pour y mettre les hooks, lance la commande sans dossier.`);
        else done(file, installHooksIn(SCRIPT, d));
      }
      if (WINDOWS) console.log(windowsCommandNote(COMMAND));
      console.log("Les sessions Claude Code déjà ouvertes les prendront au prochain démarrage.");
      // The hook only talks to the daemon's socket: an older daemon (or none) gets nothing.
      if (!(await socketAnswers(SOCKET_FILE))) {
        console.log(`Attention : rien ne répond sur ${SOCKET_FILE}. Le hook ne parle qu'au socket du service : les événements sont perdus tant que Hameau n'est pas lancé à jour (${WINDOWS ? "npm run service:install, ou npm start" : "npm run service:restart, qui installe aussi les hooks lui-même"}).`);
      }
      return;
    }
    if (cmd === "uninstall") {
      const results = dirs.length ? uninstallHooksFrom(dirs) : uninstallAllHooks();
      for (const r of results) {
        if (r.error) console.error(`échec : ${r.file} (${r.error.message})`);
        else if (r.removed) console.log(`Hooks Hameau retirés de ${r.file}.`);
        else if (followsDefault(r.file)) console.log(`${r.file} est le même fichier que ${SETTINGS_FILE} : non modifié.`);
      }
      if (results.some((r) => r.error)) process.exitCode = 1;
      else if (!results.some((r) => r.removed)) console.log("Aucun hook Hameau installé.");
      if (!dirs.length) sayCopied();
      return;
    }
    if (cmd === "status") {
      if (!dirs.length) console.log(hooksInstalled() ? `installés (${SETTINGS_FILE})` : "non installés");
      for (const d of dirs.length ? dirs : namedDirs()) {
        const file = settingsOf(d);
        const old = outdatedHookScripts(file).length > 0;
        console.log(hooksInstalled(file) ? `installés (${file})${old ? `, script ancien : relance ${forDir("install", d)}` : ""}` : `non installés (${file})`);
      }
      if (!dirs.length) sayCopied();
      return;
    }
  }
  if (group === "village") {
    if (cmd === "login") {
      // village login <url> [name…] --include <dir> [--include <dir>] [--exclude <dir>]
      const include: string[] = [];
      const exclude: string[] = [];
      const rest: string[] = [];
      for (let i = 0; i < args.length; i++) {
        if (args[i] === "--include" && args[i + 1]) include.push(args[++i]!);
        else if (args[i] === "--exclude" && args[i + 1]) exclude.push(args[++i]!);
        else rest.push(args[i]!);
      }
      if (!include.length) fail("choisis les dossiers à publier : --include ~/dev/mon-projet (plusieurs possibles), --exclude pour en retirer");
      const [bad] = unreadableFolders({ include, exclude }, os.homedir());
      if (bad !== undefined) fail(`dossier non accepté : ${bad}`);
      const url = rest[0]?.includes("://") ? rest.shift()! : null;
      if (!url) fail(serverUrlMissing(url)!);
      const insecure = await checkVillageUrl(url);
      if (insecure) fail(insecure);
      // Never the host or account name by default: it is published.
      await login(url, cleanBuildingName(rest.join(" ")) || defaultBuildingName(), { include, exclude }, (s) => console.log(s));
      return;
    }
    if (cmd === "logout") {
      logout(args[0]);
      console.log(args[0] ? `Liaison ${args[0]} retirée.` : "Machine déliée de tous ses villages : le démon ne publie plus rien.");
      return;
    }
    if (cmd === "status") {
      const links = readLinks();
      if (!links.length) console.log("non reliée (rien n'est publié)");
      for (const l of links) console.log(`${l.id}  ${l.url}  « ${l.name} »  ${describeScope(l.scope)}`);
      return;
    }
  }
  if (group === "open") {
    const address = await openAddress();
    if (WINDOWS && cmd !== "--print") {
      // The folder of the address file: closed to other accounts by the daemon that just answered.
      const { page, opened } = openPage(address, path.dirname(path.resolve(SOCKET_FILE)));
      console.log(opened ? "Hameau s'ouvre dans le navigateur." : `ouvre ce fichier dans ton navigateur (dans la minute) : ${page}`);
      return;
    }
    if (cmd === "--print" || !(process.platform === "darwin" || process.platform === "linux")) {
      // Asked for, or no known opener: the code is single-use and dies in 60 s.
      console.log(address);
      return;
    }
    const page = writeOpenPage(address);
    const opener = spawn(process.platform === "darwin" ? "open" : "xdg-open", [page], { stdio: "ignore" });
    await new Promise<void>((resolve, reject) => {
      opener.on("error", reject);
      opener.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`impossible d'ouvrir le navigateur (code ${code}) : npm run open -- --print`))));
    });
    // The page holds a code that is dead in 60 s anyway: removed a bit after, without keeping this process.
    spawn("/bin/sh", ["-c", 'sleep 60; rm -rf "$0"', path.dirname(page)], { detached: true, stdio: "ignore" }).unref();
    console.log("Hameau s'ouvre dans le navigateur.");
    return;
  }
  if (group === "status") {
    const rest = process.argv.slice(3);
    const hooks = path.join(ROOT, "hooks");
    const r = WINDOWS
      ? spawnSync(process.execPath, [path.join(hooks, "hameau.mjs"), "status", ...rest], { stdio: "inherit" })
      : spawnSync("sh", [path.join(hooks, "hameau"), "status", ...rest], { stdio: "inherit" });
    process.exitCode = r.status ?? 1;
    return;
  }
  if (group === "token") {
    if (cmd === "rotate") {
      writeToken();
      console.log(`Nouveau jeton local écrit dans ${TOKEN_FILE} (0600).`);
      console.log("Les sessions ouvertes dans le navigateur sont fermées : rouvre Hameau avec `npm run open` (ou l'app).");
      console.log("Les hooks et la commande `hameau` relisent le fichier à chaque appel : rien à faire de leur côté.");
      return;
    }
    if (cmd === "path") {
      console.log(TOKEN_FILE);
      return;
    }
  }
  if (group === "uninstall") {
    const flags = new Set([cmd, ...args].filter(Boolean));
    const steps = uninstallPlan(ROOT);
    sayCopied(); // known from the data folder, which is about to go
    console.log(steps.length ? "Ce qui sera retiré :" : "");
    console.log(describe(steps));
    if (!steps.length) return;
    console.log("Le dépôt lui-même, herdr et tes transcripts Claude Code (~/.claude/projects) ne sont pas touchés.");
    console.log("Une machine reliée à un serveur d'équipe y reste listée : retire-la aussi depuis ce serveur.");
    if (flags.has("--dry-run")) {
      console.log("(--dry-run : rien n'a été retiré)");
      return;
    }
    if (!flags.has("--yes")) {
      // Never on a guess: without a terminal to ask, only an explicit --yes goes ahead.
      if (!(process.stdin.isTTY && process.stdout.isTTY)) fail("pas de terminal pour confirmer : relance avec --yes pour tout retirer, ou --dry-run pour seulement voir la liste");
      const rl = (await import("node:readline/promises")).createInterface({ input: process.stdin, output: process.stdout });
      const answer = (await rl.question("Tout retirer ? [o/N] ")).trim().toLowerCase();
      rl.close();
      if (!["o", "oui", "y", "yes"].includes(answer)) {
        console.log("Rien n'a été retiré.");
        return;
      }
    }
    // The Windows service goes first. A daemon started by hand, or a service that could not be stopped,
    // would write its files again behind us: the rest waits.
    const service = steps.filter((s) => s.kind === "task");
    let failed = runUninstall(service);
    if (WINDOWS && (await socketAnswers(SOCKET_FILE))) fail(`Hameau tourne encore : arrête-le (Ctrl+C dans son terminal), puis relance la désinstallation. ${service.length ? "Rien d'autre" : "Rien"} n'a été retiré.`);
    const addedToPath = WINDOWS && inPath(COMMAND);
    failed += runUninstall(steps.filter((s) => s.kind !== "task"));
    if (addedToPath) console.log(`À retirer toi-même de ton PATH : ${path.dirname(COMMAND)}`);
    if (failed) fail(`${failed} élément(s) n'ont pas pu être retirés (voir ci-dessus).`);
    console.log("Hameau est désinstallé. Tu peux supprimer le dépôt.");
    return;
  }
  fail("usage : cli.ts hooks install|uninstall|status [dossier de configuration…] — cli.ts village login <url> [nom]|logout|status — cli.ts open [--print] — cli.ts status [--json] — cli.ts token rotate|path — cli.ts uninstall [--dry-run] [--yes]");
}

main().catch((e: Error) => fail(e.message));
