// hameau: tell the local Hameau daemon what this Claude Code session is doing. This is the Windows
// version of the `hameau` shell script next to it: same subcommands, options, messages and exit
// codes. hameau.cmd (and hameau-gitbash, in Git Bash) run it.
//
// It only talks to the daemon over its named pipe, once the daemon has proved itself
// (pipe-client.mjs). It never reads the token, and nothing ever goes to the TCP port.

import http from "node:http";
import readline from "node:readline";
import os from "node:os";
import path from "node:path";
import { openPage } from "./open-page.mjs";
import { daemonTransport } from "./pipe-client.mjs";

const USAGE = `hameau: tell the local Hameau daemon what this Claude Code session is doing.
Run it from inside a session (Claude's own shell has CLAUDE_CODE_SESSION_ID), or pass --session.

  hameau mission --title "Recette 1.1" --status "en recette" --link https://… --field "Branche=feat/x"
  hameau mission --team acme --control piloted --manager <session id of the orchestrator>
  hameau mission --role orchestrator --team acme
  hameau mission clear          forget the mission
  hameau forget                 forget everything this session declared
  hameau whoami                 print this session id
  hameau open                   open the Hameau interface in the browser
  hameau status [--json]        is the daemon running: versions, herdr, hooks, agents, linked servers
  hameau link <https://server> --include <dir> [--include <dir>] [--exclude <dir>] [--name <building>]
                                link this machine to a team server (Hameau knows none by default)
  hameau missions [status]      missions per linked server, and the emergency switch
  hameau missions enable <server>   accept missions from one server (shows what it means, asks to confirm)
  hameau missions disable <server>  stop accepting them (what was announced is withdrawn)
  hameau missions off | resume  emergency switch: missions off on every server | released (turns none back on)
                                <server>: its address, as \`hameau status\` shows it. Folders and limits: the Bureau.

Same keys at launch, by environment: HAMEAU_ROLE, HAMEAU_TEAM, HAMEAU_CONTROL, HAMEAU_MANAGER,
HAMEAU_MISSION (title). Values go to the local daemon only, over its named pipe.`;

// hameau.cmd set it for its own search of node: the programs started from here don't need it.
delete process.env.NoDefaultCurrentDirectoryInExePath;

// Same rule as server/paths.ts: HAMEAU_SOCKET, else the data folder (HAMEAU_HOME, else ~/.config/hameau).
const env = process.env;
const sock = env.HAMEAU_SOCKET || path.join(env.HAMEAU_HOME || path.join(os.homedir(), ".config", "hameau"), "hameau.sock");

/** Ends the command with this exit code, and a message for the person. */
class Exit extends Error {
  constructor(code, message = "", usage = false) {
    super(message);
    this.code = code;
    this.usage = usage;
  }
}
const unreachable = () => new Exit(1, `Hameau ne répond pas (socket ${sock}) : lancez-le ou mettez-le à jour`);

/** One request to the daemon: its answer's text. Throws an Exit when it doesn't answer, or refuses. */
async function call(method, pathname, { type, body, timeoutMs = 3000 } = {}) {
  const { status, text } = await new Promise((resolve, reject) => {
    const fail = () => {
      clearTimeout(timer);
      req.destroy();
      reject(unreachable());
    };
    const req = http.request(
      { ...daemonTransport(sock), method, path: pathname, headers: { host: "localhost", ...(type ? { "content-type": type, "content-length": Buffer.byteLength(body) } : {}) } },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("error", fail);
        res.on("end", () => {
          clearTimeout(timer);
          resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString("utf8") });
        });
      },
    );
    // In all, like curl's -m: not only while nothing moves.
    const timer = setTimeout(fail, timeoutMs);
    req.on("error", fail);
    req.end(body);
  });
  if (status < 200 || status > 299) throw new Exit(1, `le démon refuse (${status}) : ${text}`);
  return text;
}
const JSON_TYPE = "application/json";

function parse(text) {
  try {
    const v = JSON.parse(text);
    if (v && typeof v === "object") return v;
  } catch {
    /* below */
  }
  throw new Exit(1, `réponse inattendue du démon : ${text}`);
}

async function open() {
  const { url } = parse(await call("POST", "/api/open"));
  // Exactly the address the daemon built (its own port, not this shell's HAMEAU_PORT).
  if (typeof url !== "string" || !/^http:\/\/127\.0\.0\.1:[0-9]{1,5}\/#open=[A-Za-z0-9_-]{16,128}$/.test(url)) throw new Exit(1, "adresse d'ouverture invalide reçue du démon");
  const { page, opened } = openPage(url, path.dirname(path.resolve(sock)));
  if (!opened) console.log(`ouvre ce fichier dans ton navigateur (dans la minute) : ${page}`);
}

async function status(args) {
  const json = args[0] === "--json";
  let text;
  try {
    text = await call("GET", "/api/status");
  } catch (e) {
    if (!(e instanceof Exit)) throw e;
    // Not running: say so, in the asked format, and fail (scripts test the exit code).
    if (json) console.log(JSON.stringify({ hameau: false, socket: sock }));
    else console.log(`Hameau ne tourne pas (rien ne répond sur ${sock}).\nLance-le : npm start (ou npm run service:install pour qu'il tourne en permanence), dans le dossier de Hameau.`);
    throw new Exit(1);
  }
  if (json) return console.log(text);
  const s = parse(text);
  const lines = [
    `Hameau ${s.version} (protocole ${s.protocol}) : en marche`,
    `  socket   ${s.socket}`,
    s.http ? `  Bureau   http://127.0.0.1:${s.port}  (hameau open)` : "  Bureau   coupé (HAMEAU_HTTP=off)",
    s.herdr?.connected ? `  herdr    connecté (${s.herdr.version})` : "  herdr    absent : agents visibles par leurs hooks, en lecture seule (les piloter par herdr n'est pas pris en charge sous Windows)",
    !s.hooks?.installed ? "  hooks    non installés : npm run hooks:install" : s.hooks.outdated ? "  hooks    installés, script ancien : npm run hooks:install" : "  hooks    installés",
    `  agents   ${s.agents?.total} (au travail ${s.agents?.working}, en attente ${s.agents?.blocked}, en lecture seule ${s.agents?.readOnly})`,
    ...(s.servers?.length ? s.servers.map((v) => `  relié à  ${v.url}`) : ["  serveur  aucun (rien ne sort de la machine)"]),
  ];
  console.log(lines.join("\n"));
}

async function link(args) {
  const include = [];
  const exclude = [];
  let name = null;
  let url = "";
  /** Control characters are refused: a path with a line break is not one anybody means. */
  const plain = (v) => {
    if (/[\u0000-\u001f]/.test(v)) throw new Exit(2, `caractère de contrôle refusé dans : ${v}`);
    return v;
  };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--include" || a === "--exclude" || a === "--name") {
      if (i + 1 >= args.length) throw new Exit(2, `valeur manquante après ${a}`);
      const v = plain(args[++i]);
      if (a === "--include") include.push(v);
      else if (a === "--exclude") exclude.push(v);
      else name = v;
    } else if (a.includes("://")) {
      if (url) throw new Exit(2, "une seule adresse de serveur");
      url = a;
    } else throw new Exit(2, `option inconnue : ${a}`, true);
  }
  if (!url) throw new Exit(2, "donne l'adresse du serveur d'équipe : hameau link https://… --include ~/dev/mon-projet (Hameau n'en connaît aucune par défaut)");
  if (!include.length) throw new Exit(2, "choisis les dossiers à publier : --include ~/dev/mon-projet (plusieurs possibles), --exclude pour en retirer");
  plain(url);
  // The daemon checks the address (https:// only, http:// on this machine), asks the server for a code
  // and waits for it in the background; the device token never passes through this command.
  const text = await call("POST", "/api/action", { type: JSON_TYPE, body: JSON.stringify({ action: "village_login", url, name, scope: { include, exclude } }), timeoutMs: 20_000 });
  const answer = parse(text);
  // The daemon wraps an action's result; a bare one is read too.
  const { code, uri } = answer.result ?? answer;
  if (typeof code !== "string" || !code || typeof uri !== "string" || !/^https?:\/\/[^\s"<>]+$/.test(uri)) throw new Exit(1, `réponse inattendue du démon : ${text}`);
  console.log(`Code : ${code}\nSaisis-le sur : ${uri}\nEn attente de la confirmation… (Ctrl-C pour arrêter d'attendre, la liaison continue dans le Bureau)`);
  for (;;) {
    await new Promise((r) => setTimeout(r, Number(env.HAMEAU_LINK_POLL_S || 2) * 1000));
    const { village } = parse(await call("GET", "/api/state"));
    if (village?.pending !== null) continue;
    if (village.links?.some((l) => l.url === url)) return console.log(`Machine reliée à ${url}. Seuls les agents des dossiers choisis y sont publiés.`);
    throw new Exit(1, `liaison non faite${village.error ? ` : ${village.error}` : ""}`);
  }
}

/** Control characters are refused: a value with a line break is not one anybody means. */
function plainValue(v) {
  if (/[\u0000-\u001f]/.test(v)) throw new Exit(2, `caractère de contrôle refusé dans : ${v}`);
  return v;
}

/** One line typed by the person ("" when the input ends first). */
function ask(question, input = process.stdin, output = process.stdout) {
  const rl = readline.createInterface({ input, output });
  return new Promise((resolve) => {
    let answered = false;
    rl.on("close", () => answered || resolve(""));
    rl.question(question, (a) => {
      answered = true;
      resolve(a);
      rl.close();
    });
  });
}

// Missions (docs/spec/missions.md): turned on only here, on the machine. Each change is one action over
// the pipe; the daemon checks everything (https:// only, the server's owner, the wording).
async function missions(args) {
  const sub = args[0] ?? "status";
  const act = async (body) => parse(await call("POST", "/api/action", { type: JSON_TYPE, body: JSON.stringify(body) }));
  const server = () => {
    if (args.length !== 2 || !args[1]) throw new Exit(2, `donne le serveur : hameau missions ${sub} <https://serveur>`);
    return plainValue(args[1]);
  };
  if (sub === "status") {
    const st = parse(await call("GET", "/api/state"));
    const m = st.missions;
    if (!m || typeof m !== "object") throw new Exit(1, "ce démon ne connaît pas les missions : mets Hameau à jour");
    console.log(m.halted ? "Missions : interrupteur d'urgence enclenché, coupées partout (hameau missions resume pour le relâcher)" : "Missions : interrupteur d'urgence relâché");
    if (!m.links?.length) return console.log("  aucun serveur relié");
    for (const l of m.links) {
      const url = st.village?.links?.find((v) => v.id === l.id)?.url ?? l.id;
      console.log(`  ${url}  ${l.on ? "acceptées" : "refusées"}`);
    }
    return;
  }
  if (sub === "enable") {
    const ref = server();
    // A person types the answer here: this command won't do it from a pipe or a script (an agent's shell
    // included). It is not a proof: the daemon can't tell a person from another program of this account on
    // the socket. Its own guards: never with the token alone over TCP, and a sandboxed session can't open the
    // pipe (server/action-proofs.ts).
    if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Exit(1, "à confirmer dans un terminal, ou dans le Bureau : une autre application ne peut pas accepter les missions à ta place");
    const ans = await act({ action: "missions_consent" });
    const { version, text } = ans.result ?? {};
    const lang = /^fr/i.test(env.LC_ALL || env.LC_MESSAGES || env.LANG || Intl.DateTimeFormat().resolvedOptions().locale) ? "fr" : "en";
    if (typeof version !== "number" || typeof text?.[lang] !== "string") throw new Exit(1, `réponse inattendue du démon : ${JSON.stringify(ans)}`);
    console.log(text[lang] + "\n");
    const yes = (await ask(lang === "fr" ? `Accepter les missions de ${ref} ? Tape « oui » : ` : `Accept missions from ${ref}? Type "yes": `)).trim();
    if (yes !== "oui" && yes !== "yes") throw new Exit(1, "rien n'a changé");
    await act({ action: "missions_enable", link: ref, consent: version });
    return console.log(`Missions acceptées depuis ${ref}. Choisis leurs dossiers dans le Bureau (Réglages, Mes villages) : sans dossier, aucune ne peut arriver.`);
  }
  if (sub === "disable") {
    const ref = server();
    await act({ action: "missions_disable", link: ref });
    return console.log(`Missions refusées depuis ${ref} : ce qui avait été annoncé à ce serveur est retiré.`);
  }
  if (sub === "off") {
    await act({ action: "missions_halt", halted: true });
    return console.log("Interrupteur d'urgence enclenché : missions coupées sur tous les serveurs.");
  }
  if (sub === "resume") {
    await act({ action: "missions_halt", halted: false });
    return console.log("Interrupteur relâché. Aucun serveur n'est rallumé : hameau missions enable <serveur>, un par un.");
  }
  throw new Exit(2, `sous-commande inconnue : missions ${sub}`, true);
}

async function declare(cmd, args) {
  let session = env.CLAUDE_CODE_SESSION_ID || "";
  // The values never go on a command line of ours: one form, over the pipe.
  const form = new URLSearchParams();
  for (let i = 0; i < args.length; i++) {
    const opt = args[i];
    if (opt === "clear") {
      form.append("clear_mission", "1");
      continue;
    }
    if (!["--session", "--title", "--status", "--link", "--team", "--control", "--manager", "--role", "--field"].includes(opt)) throw new Exit(2, `option inconnue : ${opt}`, true);
    if (i + 1 >= args.length) throw new Exit(2, `valeur manquante après ${opt}`);
    const value = args[++i];
    if (opt === "--session") session = value;
    else form.append(opt.slice(2), value);
  }
  if (!session) throw new Exit(1, "pas de session : lance-le depuis Claude Code, ou passe --session <id>");
  if (cmd === "forget") form.append("forget", "1");
  form.append("session", session);
  console.log(await call("POST", "/api/declare", { type: "application/x-www-form-urlencoded", body: form.toString() }));
}

const [cmd = "help", ...args] = process.argv.slice(2);
try {
  if (cmd === "whoami") {
    if (!env.CLAUDE_CODE_SESSION_ID) throw new Exit(1, "pas dans une session Claude Code (CLAUDE_CODE_SESSION_ID absent)");
    console.log(env.CLAUDE_CODE_SESSION_ID);
  } else if (cmd === "open") await open();
  else if (cmd === "status") await status(args);
  else if (cmd === "link") await link(args);
  else if (cmd === "missions") await missions(args);
  else if (cmd === "mission" || cmd === "forget") await declare(cmd, args);
  else console.log(USAGE);
} catch (e) {
  if (e.message) console.error(e.message);
  if (e.usage) console.log(USAGE);
  // Not process.exit(): under Windows it can cut what was just printed to a pipe.
  process.exitCode = e instanceof Exit ? e.code : 1;
}
