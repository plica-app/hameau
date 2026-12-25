#!/usr/bin/env node
// Hameau daemon: sources (herdr, Claude Code hooks) -> neutral agents -> HTTP + Server-Sent Events,
// plus the optional one-way publication to the village.
// Runs directly with Node >= 24 (native TypeScript type stripping).

import path from "node:path";
import { SOCKET } from "./herdr.ts";
import { costsAcceptedBy, missionsMeFor, refreshAccount, startAccountWatch, ticketPrefixesFor } from "./account.ts";
import { startCapabilityPublisher } from "./capabilities.ts";
import { FrancoisClient, francoisAddress, transportFor } from "./francois.ts";
import { MissionInbox } from "./mission-inbox.ts";
import { nodeLaunchDeps, WindowsMissionLauncher } from "./mission-launch.ts";
import { MissionSessions } from "./mission-sessions.ts";
import { setMissionOrigin } from "./sources/hooks.ts";
import { ensureLauncher, openConsole } from "./windows-launch.ts";
import { storedLang } from "./lang.ts";
import { MissionJournal } from "./mission-journal.ts";
import { missionsOf, missionsOn, missionsState, readMachine } from "./mission-links.ts";
import { SeenStore } from "./mission-seen.ts";
import { onForgetLinks, readLinks } from "./publish.ts";
import { cachedTools } from "./mission-tools.ts";
import { startCostPublisher } from "./costs.ts";
import { ensurePrivateDir, tightenPrivateFiles } from "./files.ts";
import { herdrHost } from "./sources/herdr.ts";
import { startPublisher } from "./publish.ts";
import { LocalAuth, TOKEN_FILE, UPDATE_HOOKS } from "./auth.ts";
import { refreshInstalledCopies } from "./sources/install.ts";
import { SOCKET_FILE, openLocal } from "./socket.ts";
import { EventStreams } from "./sse.ts";
import { Live } from "./live.ts";
import { runAction } from "./actions.ts";
import { HOST, type App } from "./routes.ts";
import { makeServer } from "./router.ts";
import { HOOK_ROUTES } from "./routes.ts";
import { ROOT } from "./static.ts";
import { hameauHome, paths, privateFiles } from "./paths.ts";
import { WINDOWS, lookAhead } from "./private.ts";
import { cleanUploads, referencedUploads } from "./uploads.ts";
import { httpEnabled } from "./mode.ts";
import { locate } from "./transcripts.ts";

const HOOK_SOURCE = path.join(ROOT, "hooks", "hameau-hook.sh");

const PORT = Number(process.env.HAMEAU_PORT || 7420);
const POLL_MS = Number(process.env.HAMEAU_POLL_MS || 2000);
/** HAMEAU_HTTP=off: the socket only, no TCP port, no Bureau (server/mode.ts). */
const HTTP = httpEnabled();

// Created at the first start (0600), re-read when it changes: see server/auth.ts.
// The token's folder: private. One left open by an older version or a umask of 002 (0775, common on
// Linux) is tightened rather than refused (refusing would loop under launchd while hooks drop
// everything); if others could write to it, the token is replaced, it may have been read or swapped.
// Windows: the same with access lists (server/private.ts), read in one go since each read takes time.
let configDir: ReturnType<typeof ensurePrivateDir>;
try {
  if (WINDOWS) lookAhead([hameauHome(), path.dirname(TOKEN_FILE), path.dirname(SOCKET_FILE), ...privateFiles()]);
  configDir = ensurePrivateDir(path.dirname(TOKEN_FILE));
  if (WINDOWS) ensurePrivateDir(hameauHome()); // the other files' folder, when the token is elsewhere
} catch (e) {
  console.error(`dossier de configuration refusé : ${(e as Error).message}`);
  process.exit(1);
}
const auth = new LocalAuth(TOKEN_FILE);
if (configDir === "wasWritable" || configDir === "wasOpen") {
  auth.rotate();
  console.error(
    configDir === "wasOpen"
      ? `${path.dirname(TOKEN_FILE)} était ouvert à d'autres comptes : fermé, jeton local remplacé`
      : `${path.dirname(TOKEN_FILE)} était modifiable par d'autres comptes : resserré en 0700, jeton local remplacé`,
  );
}
// Files with device tokens, names and missions: 0600, whatever older versions or the umask left.
try {
  for (const f of tightenPrivateFiles(privateFiles())) console.log(WINDOWS ? `fichier fermé aux autres comptes : ${f}` : `fichier resserré en 0600 : ${f}`);
} catch (e) {
  console.error(`fichier refusé : ${(e as Error).message}`);
  process.exit(1);
}

/** The daemon also holds [::1]:PORT: only then are `localhost` and `[::1]` accepted as Host. */
let ipv6 = false;

const host = herdrHost();

const streams = new EventStreams();

// A rotated token ends every session, including the streams already open: they reconnect, get a
// 401, and the page shows how to open Hameau again.
auth.onChange(() => streams.closeAll());

let publisher: { changed: () => void };
// Missions (docs/spec/missions.md): tools found by known paths only, nothing run (server/mission-tools.ts).
const missionTools = cachedTools();
// Francois, for missions: reached only through its own pipe or socket, after checking who serves it
// (server/francois.ts). Never started by Hameau.
const francois = new FrancoisClient(transportFor(francoisAddress()));
let missionsInbox: MissionInbox | null = null;
const live = new Live({
  host,
  missions: () => {
    const inbox = missionsInbox?.state();
    return { ...missionsState({ me: missionsMeFor, tools: missionTools() }), card: inbox?.card ?? null, ...(inbox?.francoisUntrusted ? { francoisUntrusted: true as const } : {}) };
  },
  tick: () => {
    try {
      auth.current(); // notices a rotation even when no request comes in
    } catch (e) {
      console.error(`jeton local illisible : ${(e as Error).message}`);
    }
  },
  changed: (state) => {
    streams.broadcast("state", state);
    publisher.changed();
  },
});
publisher = startPublisher(() => live.state.agents, ticketPrefixesFor);
// Consumption numbers per ticket: only to links whose option covers them (server/costs.ts).
const costs = startCostPublisher({ prefixes: ticketPrefixesFor, accepted: costsAcceptedBy });
// Missions capabilities: only to links where the person turned missions on, here (server/capabilities.ts).
const capabilities = startCapabilityPublisher({ me: missionsMeFor, tools: () => missionTools(), francois: () => francois.answers() });
// Missions without Francois (server/mission-launch.ts): the sessions Hameau started (the cap, and the
// "mission" origin in the hamlet), and the launcher the Bureau's card starts, Windows only (the launch matrix).
const missionSessions = new MissionSessions(paths.missionsSessions());
setMissionOrigin(
  (id) => !!missionSessions.byAgentId(id),
  () => missionSessions.running().map((s) => ({ agentId: `mission:${s.token}`, cwd: s.cwd, provider: s.provider, startedAt: s.startedAt })),
);
/** The hooks' own transport, given to the sessions the missions launcher starts (HAMEAU_SOCKET). */
const HOOK_SOCKET_FILE = paths.hookSocket();
const missionLauncher =
  process.platform === "win32"
    ? new WindowsMissionLauncher(
        nodeLaunchDeps({
          dataDir: hameauHome(),
          socket: HOOK_SOCKET_FILE,
          lang: () => storedLang() ?? "fr",
          sessions: missionSessions,
          maxSessions: () => readMachine().limits.sessions,
          helper: () => ensureLauncher(path.join(hameauHome(), "missions", "bin")),
          open: openConsole,
        }),
      )
    : undefined;
// Missions requests (server/mission-inbox.ts): asked for only on links where the person turned missions
// on, here; checked, then a card in the Bureau (Start: the launcher above) or an offer to Francois.
missionsInbox = new MissionInbox({
  launcher: missionLauncher,
  store: new SeenStore(paths.missionsSeen()),
  journal: new MissionJournal(paths.missionsLog()),
  links: readLinks,
  tools: () => missionTools(),
  francois,
  capabilitiesTick: () => void capabilities.tick(),
  changed: () => live.schedule(0),
  me: (id) => missionsMeFor(id),
});
missionsInbox.run();
onForgetLinks((gone) => {
  for (const l of gone) missionsInbox?.forgetLink(l.id);
});
// Whether Francois takes missions, for the capabilities (`francois: true` only when it does): asked
// through the checked pipe, only while a link with missions on allows Francois somewhere.
const probeFrancois = () => {
  if (readLinks().some((l) => missionsOn(l) && missionsOf(l).workspaces.some((w) => w.francois))) void francois.probe().catch(() => {});
};
setTimeout(probeFrancois, 5_000).unref();
setInterval(probeFrancois, 2 * 60_000).unref();

let refreshAccountNow: () => void = () => {};
const app: App = {
  auth,
  port: PORT,
  host,
  live,
  streams,
  http: HTTP,
  act: (body) =>
    runAction(
      {
        host,
        live,
        auth,
        hookSource: HOOK_SOURCE,
        costsTick: () => void costs.tick(),
        refreshAccount: () => refreshAccountNow(),
        capabilitiesTick: () => {
          missionTools.clear(); // a tool installed since is offered as soon as the person changes a setting
          probeFrancois();
          void capabilities.tick();
        },
        missionsInbox: {
          refuse: (card) => missionsInbox?.refuse(card) ?? false,
          start: (card, fp, view) => missionsInbox?.confirm(card, fp, view) ?? false,
          seen: (card, view, visible) => missionsInbox?.seen(card, view, visible) ?? false,
          journal: (link) => missionsInbox?.journal(link) ?? [],
          sync: () => missionsInbox?.sync(),
          reset: (link) => missionsInbox?.resetCounters(link),
        },
        // Only what the server answers now: offline, or an older cached answer, pins nothing.
        missionsMe: async (link) => {
          const since = Date.now();
          await refreshAccount();
          return missionsMeFor(link, Date.now(), since);
        },
      },
      body,
    ),
};

if (HTTP) listenTcp();
else console.log(`hameau → socket seul (HAMEAU_HTTP=off) : pas de port TCP, pas de Bureau  (herdr : ${SOCKET})`);

const serverSock = makeServer(app, { socket: true, ipv6: () => ipv6 });
let removeLocal = () => {};
try {
  removeLocal = await openLocal(serverSock, SOCKET_FILE, {
    checkMs: POLL_MS,
    onReplaced: () => {
      console.error(`une autre instance de Hameau répond déjà sur ${SOCKET_FILE} : celle-ci s'arrête`);
      process.exit(1);
    },
  });
  console.log(`socket local : ${SOCKET_FILE}`);
} catch (e) {
  console.error(`socket local impossible (${SOCKET_FILE}) : ${(e as Error).message}`);
  process.exit(1);
}
// The hooks' own transport, for the sessions the missions launcher starts (Windows): their HAMEAU_SOCKET points
// here, where hook events are taken and nothing else answers (no action, no state, no opening code).
let removeHookLocal = () => {};
let hookLocalFailed = false;
// Only the main transport decides which of two daemons stays: deciding here too, two daemons started at the same
// moment could each lose one and both leave. Taken by another one, this transport is tried again until that one is gone.
async function openHookLocal(): Promise<void> {
  const server = makeServer(app, { socket: true, ipv6: () => ipv6 }, HOOK_ROUTES);
  const again = () => void setTimeout(() => void openHookLocal(), POLL_MS).unref();
  try {
    removeHookLocal = await openLocal(server, HOOK_SOCKET_FILE, {
      checkMs: POLL_MS,
      onReplaced: () => {
        server.close();
        again();
      },
    });
    hookLocalFailed = false;
  } catch (e) {
    // Until then the sessions of missions go unseen by their hooks; nothing else changes.
    if (!hookLocalFailed) console.error(`transport des hooks des missions impossible (${HOOK_SOCKET_FILE}), nouvel essai régulier : ${(e as Error).message}`);
    hookLocalFailed = true;
    server.close();
    again();
  }
}
if (missionLauncher) await openHookLocal();
// Windows: Ctrl+C (SIGINT), Ctrl+Break (SIGBREAK) and a closed console (SIGHUP, which leaves a few
// seconds) come here. Another process can only end this one at once (SIGTERM never arrives): the
// address file then stays, and the next start replaces it.
for (const sig of WINDOWS ? (["SIGINT", "SIGBREAK", "SIGHUP"] as const) : (["SIGTERM", "SIGINT", "SIGHUP"] as const)) {
  process.on(sig, () => {
    removeLocal();
    removeHookLocal();
    process.exit(0);
  });
}
// Windows: an exit for any other reason (the port taken, say) doesn't leave the address behind either.
if (WINDOWS)
  process.on("exit", () => {
    removeLocal();
    removeHookLocal();
  });

// Hook scripts and `hameau` commands copied by an older version send no token and would be refused
// from now on: replace those copies (only Hameau's own files, never ~/.claude/settings.json).
try {
  for (const f of refreshInstalledCopies(path.join(ROOT, "hooks"))) console.log(`copie mise à jour depuis le dépôt : ${f}`);
} catch (e) {
  console.error(`copies des hooks non mises à jour : ${(e as Error).message} — ${UPDATE_HOOKS}`);
}

function listenTcp() {
  // 127.0.0.1:PORT for the browser; [::1]:PORT too, so that nobody else can take it and catch what a
  // browser sends to `localhost`; the local transport for our own tools (server/socket.ts).
  const tcp = { socket: false, ipv6: () => ipv6 };
  const server4 = makeServer(app, tcp);
  server4.on("error", (e: NodeJS.ErrnoException) => {
    if (e.code === "EADDRINUSE") {
      console.error(`port ${PORT} déjà utilisé (une autre instance de Hameau ? 'npm run dev' utilise 7421)`);
      process.exit(1);
    }
    throw e;
  });
  server4.listen(PORT, HOST, () => {
    console.log(`hameau → http://${HOST}:${PORT}  (herdr : ${SOCKET})`);
  });

  const server6 = makeServer(app, tcp);
  server6.on("error", (e: NodeJS.ErrnoException) => {
    ipv6 = false;
    console.error(
      e.code === "EADDRINUSE"
        ? `[::1]:${PORT} est déjà pris par un autre programme : seul 127.0.0.1:${PORT} est accepté (pas localhost)`
        : `[::1]:${PORT} indisponible (${e.code ?? e.message}, IPv6 coupé ?) : seul 127.0.0.1:${PORT} est accepté (pas localhost)`,
    );
  });
  server6.listen({ port: PORT, host: "::1", ipv6Only: true }, () => {
    ipv6 = true;
  });
}

refreshAccountNow = startAccountWatch(() => live.schedule(0));
host.watch(() => live.schedule());
void live.refresh();
// herdr only emits pane.agent_status_changed per-pane, and hook-only sessions can go quiet:
// a light poll covers both.
setInterval(live.refresh, POLL_MS);

// Attached files: kept while a conversation the interface shows still names them, else deleted
// past 30 days or when the folder outgrows 500 MB (server/uploads.ts). First pass once the state
// is filled, then every 6 hours.
async function sweepUploads() {
  try {
    const transcripts = live.state.agents.map((a) => (a.sessionId ? locate(a.sessionId) : null)).filter((f): f is string => !!f);
    const { removed, bytes } = await cleanUploads({ referenced: await referencedUploads(transcripts) });
    if (removed.length) console.log(`pièces jointes effacées : ${removed.length} (${Math.round(bytes / 1024 / 1024)} Mo)`);
  } catch (e) {
    console.error(`nettoyage des pièces jointes : ${(e as Error).message}`);
  }
}
setTimeout(() => void sweepUploads(), 60_000).unref();
setInterval(() => void sweepUploads(), 6 * 3600_000).unref();
