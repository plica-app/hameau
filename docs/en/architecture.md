# Architecture

This page is for contributors: how the code is laid out, which technologies it uses, and how to run the tests, the type checks, the schema check and the conformance suite.

## Overview

- **TypeScript everywhere.** The server runs directly on Node.js 24 or later (types are stripped natively, no build step). The interface uses React 19 and Vite, three.js for the 3D, and xterm.js for ANSI output.
- **Sources** (`server/sources/`): herdr provides terminals Hameau can drive (write, read the screen, start Claude Code). The Claude Code hooks give live status and activity, including for sessions started outside herdr, which are then read-only.
- **A neutral protocol** (`shared/protocol.ts`): the interface only knows `Agent`s (first name, status, mission, interns, capabilities), never herdr's panes. It is the source of truth for [the spec](../spec/README.md) and its JSON Schemas.

## Code layout

```text
server/index.ts        daemon: start and stop (private folder, token, TCP and socket listeners, timers)
server/routes.ts       route table: method, path, required proof, body type and size
server/router.ts       each request: guard (auth.ts), route table, errors -> HTTP codes
server/http.ts         JSON answers, bounded bodies, parameters
server/auth.ts         local token, browser sessions, guard of each request
server/socket.ts       the service's Unix socket, or its pipe under Windows
server/pipe.ts         Windows: the named pipe, its address file, the proof before any HTTP
server/private.ts      Windows: private files and folders, with access lists instead of 0700 and 0600
server/mode.ts         HAMEAU_HTTP=off: socket only, no TCP port, no Bureau
server/version.ts      the daemon's version, read from package.json
server/paths.ts        every path, derived from HAMEAU_HOME
server/files.ts        atomic writes, private folder, cached reads of small files
server/live.ts         live state: sources -> agents, refresh
server/actions.ts      allow-list of actions (POST /api/action)
server/declare.ts      declarations (POST /api/declare and the hook's headers)
server/sse.ts          the /api/events stream
server/static.ts       the interface's files (dist/) and their CSP
server/uploads.ts      attachments: storage, reading back
server/herdr.ts        herdr socket client (request/response and subscription with reconnection)
server/sources/        herdr.ts (terminal host), hooks.ts (Claude Code hooks), merge.ts, types.ts
server/sources/install.ts  installing the hooks in ~/.claude/settings.json
server/agents.ts       neutral agents: first names, missions, orchestrators, interns
server/transcripts.ts  incremental reading of Claude transcripts -> conversation items
server/claude-dirs.ts  every Claude account's configuration folder: checking transcript_path, folders remembered
server/subagents.ts    each session's active subagents (interns)
server/missions.ts     optional mission boards (markdown)
server/choices.ts      detecting the options of a blocking dialog
server/roster.ts       agents' first names and done sessions already seen (roster.json)
server/config.ts       config.json: reading, and writing that never replaces an unreadable file
server/lang.ts         the interface language chosen on the machine (config.json), shared by every window
server/brand.ts        the name on the hamlet's signs
server/building.ts     the default building name ("Atelier" and four random characters)
server/git.ts          the git branch of a working folder, read from the files
server/publish.ts      publication to team servers and linking the machine
server/village-url.ts  which team server addresses are accepted (https://, local exceptions)
server/account.ts      the account as each linked server describes it (GET /v1/me)
server/costs.ts        consumption and active time per ticket and per day (from transcripts), sent to the server
server/prices.ts       Claude model prices (one file, dated and sourced)
server/errors.ts       errors with a stable code the interface translates
server/cli.ts          npm run hooks:*, village:*, open, token:rotate
server/uninstall.ts    npm run uninstall
server/sources/windows-install.ts  Windows: the hook entry, the installed copies, the command in the PATH
hooks/hameau-hook.sh   the hook Claude Code calls
server/windows-service.ts  Windows: the service (scheduled task, daemon restarts, log)
hooks/hameau-hook.mjs  Windows: the same hook
hooks/pipe-client.mjs  Windows: reaching the daemon from a tool (no dependency, types in pipe-client.d.mts)
hooks/hameau           the hameau command
hooks/hameau.mjs       Windows: the same command (started by hameau.cmd, or hameau-gitbash in Git Bash)
hooks/open-page.mjs    Windows: opens the Bureau through a private page
scripts/service.ts     npm run service:*: service.sh on macOS, windows-service.ts on Windows
scripts/windows-service-run.ts  what the Windows scheduled task runs
scripts/dev.ts         npm run dev
scripts/service.sh     launchd agents (herdr-server.sh, hameau.sh)
scripts/spec.ts        JSON Schemas generated from shared/protocol.ts (spec:gen, spec:check)
scripts/licenses.ts    production dependencies' licenses against an allow-list
shared/protocol.ts     the neutral protocol (agents, state, actions, publication)
shared/herdr.ts        herdr API types, for the herdr source only
shared/scope.ts        publication scope: which folders' agents may leave the machine
shared/ticket.ts       ticket key of a work branch ("feature/demo-137-x" -> "DEMO-137")
shared/attachments.ts  how attachments travel inside a prompt
web/src/theme.ts       Solarized Autumn palette (CSS and xterm)
web/src/contacts.ts    display helpers for agents (built by the server)
web/src/thread.ts      transcript items -> bubbles and each message's activity
web/src/replies.ts     suggested replies
web/src/i18n.ts        French and English texts, choosing the language
web/src/langSync.ts    keeps the Bureau's language in step with the one the service remembers
web/src/auth.ts        the browser's side of the local token (one-time code, session)
web/src/desktopApp.ts  what the page asks a native client wrapping it (notifications, location)
web/src/hooks/         useHameauState (SSE), useConversation, useUnread, useStatusNotifications, useLangSync
web/src/components/    ConversationList, ChatView, InfoPanel, TerminalModal, Markdown, Avatar, TopBar,
                       StatusDot, AnsiTerminal, FirstName, HirePanel, SetupPanel, HooksCard, LockScreen…
web/src/office3d/      the 3D Bureau: world.ts (plan, paths, sky), engine.ts (three.js scene),
                       hamlet.ts (buildings placed on one island), Office3D.tsx, Dialogue.tsx (RPG dialog),
                       Bubbles.tsx and chatter.ts (bubbles), Panels.tsx (search, register, screen zoom),
                       weather.ts, sound.ts, declutter.ts (readable labels), dispose.ts
web/public/office/     3D models (CC0)
conformance/           protocol conformance suite and a fake team server
docs/spec/             the protocol: declarations, local API, publication, JSON Schemas
docs/en/, docs/fr/     this documentation
```

## Checks

```bash
npm install
npm run typecheck      # tsc, no emit
npm test               # unit tests (node --test): shared/, server/, web/src/
npm run build          # the interface, into dist/
npm run spec:check     # the committed JSON Schemas match shared/protocol.ts
npm run conformance    # the protocol conformance suite, against this repository's daemon
npm run licenses       # production dependencies' licenses against the allow-list
```

The CI runs the type check, the tests, the build, the schema check and the conformance suite on Ubuntu, macOS and Windows, then the license check, plus a secret scan and a DCO check on pull requests.

A test that only means something on macOS and Linux says so with `posixOnly("reason")` (`server/testkit.ts`): the reason tells where the same guarantee is checked under Windows. To check that a file is private, use `assertPrivate`, which reads modes or access lists depending on the system.

The Windows service is tested without touching the Task Scheduler. `HAMEAU_TEST_SERVICE=1` adds a run that registers a real task, under a name of its own and in a temporary profile, then removes it: it needs a person logged on to Windows.

Line endings are set by `.gitattributes`. An older checkout under Windows keeps its own: `git rm -rq --cached .`, then `git reset --hard`, with no work in progress.

When you change a type in `shared/protocol.ts`, run `npm run spec:gen` to rewrite the schemas in `docs/spec/schema/`, and commit both. A change to the protocol also needs its spec document and, if it adds or changes something, its version: see [Versions](../spec/README.md#versions).

The conformance suite can test another daemon: `HAMEAU_CONFORMANCE_SOCKET=/path/to/hameau.sock npm run conformance`. Under Windows, give the address file the daemon writes (`…\hameau.sock`), not the pipe's name. The fake team server also runs on its own, to try a daemon by hand: `node conformance/fake-server.ts 8787`. See [Conformance](../spec/README.md#conformance).

To work on the interface, use [dev mode](cli.md#dev-mode): `npm run dev`, Vite on `5173` and the API on `7421`, next to the service.

Before you send a change, read [CONTRIBUTING.md](../../CONTRIBUTING.md).
