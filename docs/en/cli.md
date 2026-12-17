# Reference

This page lists the `hameau` command and its subcommands, the npm scripts, every environment variable, where the hook and the command are installed, and how dev mode differs from the service.

## The hameau command

`hameau` is a small shell script, installed with the hooks (see [Installed copies](#installed-copies)). It only talks to the daemon's Unix socket, never to the TCP port, and never reads the local token. When nothing answers on the socket it says so ("Hameau ne répond pas", Hameau doesn't answer) and exits with code `1`. Its messages are in French for now.

| Subcommand | What it does |
|---|---|
| `hameau mission [options]` | Declares what the current session is: mission, role, team, control |
| `hameau mission clear` | Forgets the session's mission |
| `hameau forget` | Forgets everything the session declared |
| `hameau whoami` | Prints the current session's id (`CLAUDE_CODE_SESSION_ID`) |
| `hameau open` | Opens the Bureau in your browser, with a one-time code |
| `hameau status [--json]` | Says whether the daemon runs, and how it is set up |
| `hameau link <url> --include <dir> [options]` | Links this machine to a team server |
| `hameau missions [status\|enable\|disable\|off\|resume]` | Whether each linked server's missions are accepted, and the emergency switch |

Any other word prints the usage.

### hameau mission and hameau forget

Run them from inside a Claude Code session: they read `CLAUDE_CODE_SESSION_ID`. Outside a session, pass `--session <id>`.

| Option | Declares |
|---|---|
| `--session <id>` | The session to declare for (default: the current one) |
| `--title <text>` | The mission's title |
| `--status <text>` | The mission's status |
| `--link <url>` | A link to the mission |
| `--field <Key=Value>` | An extra field. Repeat it for several |
| `--role orchestrator\|agent` | The session's role |
| `--team <name>` | Its team |
| `--control piloted\|observed\|free` | How its orchestrator relates to it |
| `--manager <session id>` | The orchestrator session that pilots it |

```bash
hameau mission --title "Release 1.1" --status "in review" --link https://tickets.example/DEMO-137 --field "Branch=feat/x"
hameau mission --team acme --control piloted --manager <orchestrator session id>
hameau mission --role orchestrator --team acme
```

The values are sent on stdin, never on a command line, so `ps` can't show them. See [Declare your workflow](declare.md).

### hameau open

Asks the daemon, over the socket, for a one-time code valid 60 seconds, and opens `http://127.0.0.1:7420/#open=<code>` in your browser through a small private page, so the code never shows in `ps`. It uses `open` on macOS and `xdg-open` on Linux. Without either, it prints the path of the page to open yourself. `npm run open` does the same; `npm run open -- --print` only prints the address.

### hameau status

```bash
hameau status          # human output (in French for now)
hameau status --json   # the daemon's GET /api/status answer
```

It shows the daemon and protocol versions, the socket, the Bureau's address (or "coupé", off, in socket-only mode), whether herdr is connected, whether the hooks are installed and up to date, the agents (total, working, waiting, read-only), and the team servers the machine is linked to ("aucun", none, by default). It exits with code `1` when the daemon does not answer; with `--json` it then prints `{"hameau":false,"socket":"…"}`. `npm run status` runs the same thing.

### hameau link

```bash
hameau link https://team.example --include ~/dev/my-project [--include <dir>] [--exclude ~/dev/my-project/hr] [--name "The workshop"]
```

| Option | Meaning |
|---|---|
| `<url>` | The team server's `https://` address. Required: Hameau knows no server |
| `--include <dir>` | A folder whose sessions are published. Required, repeatable |
| `--exclude <dir>` | A subfolder to leave out. Repeatable |
| `--name <name>` | The building's name on that server. Default: "Atelier" and four random characters |

The command prints a code and the page where you enter it, then waits for the confirmation. Ctrl-C stops waiting; the linking goes on in the Bureau. See [Team server](team-server.md).

### hameau missions

[Missions](../spec/missions.md) are off on every linked server, old or new, until you accept them on this machine. This version fetches and launches no mission yet: only the local setting and the announcement of the folders exist.

| Command | What it does |
|---|---|
| `hameau missions` or `hameau missions status` | The emergency switch, and for each linked server: missions accepted or refused |
| `hameau missions enable <server>` | Shows what accepting means (what leaves the machine, what a request can do, risks R1 to R4) and waits for you to type "yes". Only in a terminal: without one, the command refuses. Never on an `http://` server, even a local one |
| `hameau missions disable <server>` | Stop accepting that server's missions: what was announced to it is withdrawn |
| `hameau missions off` | Emergency switch: missions off on every server at once |
| `hameau missions resume` | Releases the switch. No server is turned back on: `enable`, one by one |

`<server>` is the address `hameau status` shows. The allowed folders (label, ticket prefixes, tools) and the local limits are set in the Bureau: Settings, My villages.

## npm scripts

Run them from the repository's folder.

| Script | What it does |
|---|---|
| `npm start` | Runs the daemon in the foreground (`node server/index.ts`). Serves the built interface from `dist/` |
| `npm run build` | Builds the interface into `dist/` |
| `npm run open` | Opens the Bureau in your browser. `-- --print` prints the address instead |
| `npm run status` | `hameau status`, from the repository's copy |
| `npm run service:install` | Builds the interface, then installs and starts the service: launchd agents on macOS, a scheduled task on Windows. See [Running as a service](service.md) |
| `npm run service:restart` | Rebuilds and restarts the daemon |
| `npm run service:status` | Shows the state of the service |
| `npm run service:uninstall` | Removes the service. A running herdr server keeps running |
| `npm run hooks:install` | Adds Hameau's hook to `~/.claude/settings.json` (backup first, other hooks kept) and installs the `hameau` command |
| `npm run hooks:uninstall` | Removes Hameau's hooks everywhere this command installed them, leaving the others |
| `npm run hooks:status` | Says whether the hooks are installed, folder by folder |
| `npm run hooks:install -- <folder> …` | The same for other Claude accounts; `hooks:uninstall` and `hooks:status` take folders too. See [Several Claude accounts](#several-claude-accounts) |
| `npm run village:login -- <url> "name" --include <dir>` | Links this machine to a team server (same as `hameau link`) |
| `npm run village:status` | Lists the links: id, address, building name, folders |
| `npm run village:logout -- [id]` | Removes one link, or all of them |
| `npm run token:rotate` | Writes a new local token: every browser is signed out |
| `npm run uninstall` | Removes everything Hameau put on the machine. See [Uninstall](uninstall.md) |
| `npm run dev` | Dev mode. See [Dev mode](#dev-mode) |
| `npm run typecheck` | Type checks the code |
| `npm test` | Runs the unit tests |
| `npm run spec:gen` | Writes the protocol's JSON Schemas from the types |
| `npm run spec:check` | Fails when a committed schema no longer matches the types |
| `npm run conformance` | Runs the protocol conformance suite |
| `npm run licenses` | Checks the dependencies' licenses |

## Environment variables

All of Hameau's data lives in one folder, `HAMEAU_HOME`. Every file below derives from it and keeps its own variable to place it elsewhere. The paths are decided in [`server/paths.ts`](../../server/paths.ts) (and, for the socket, the same way in `hooks/hameau-hook.sh` and `hooks/hameau`).

| Variable | Default |
|---|---|
| `HAMEAU_HOME` | `~/.config/hameau` (data folder, `0700`) |
| `HAMEAU_PORT` | `7420` |
| `HAMEAU_HTTP` | `on`. `off` (or `0`, `false`, `no`): socket only, no TCP port, no Bureau |
| `HERDR_SOCKET` | `~/.config/herdr/herdr.sock` |
| `HAMEAU_POLL_MS` | `2000` (how often the daemon refreshes its state, in ms) |
| `CLAUDE_PROJECTS_DIR` | `~/.claude/projects` (Claude Code transcripts) |
| `CLAUDE_SETTINGS` | `~/.claude/settings.json` (where the hooks are installed) |
| `HAMEAU_CONFIG` | `$HAMEAU_HOME/config.json` (mission boards, building name, language) |
| `HAMEAU_MISSIONS` | none (a markdown mission board, without a config file) |
| `HAMEAU_PIN_SPACE` | none (regular expression on the herdr spaces whose agents are pinned) |
| `HAMEAU_HIRE_SPACE` | `Hameau` (herdr space of hired agents) |
| `HAMEAU_CLOUD_FILE` | `$HAMEAU_HOME/cloud.json` (links to team servers, with their device tokens) |
| `HAMEAU_STATE` | `$HAMEAU_HOME/roster.json` (first names) |
| `HAMEAU_TOKEN_FILE` | `$HAMEAU_HOME/token` (local token, `0600`) |
| `HAMEAU_SOCKET` | `$HAMEAU_HOME/hameau.sock` (the service's Unix socket, `0600`, folder `0700`) |
| `HAMEAU_DECLARATIONS` | `$HAMEAU_HOME/declarations.json` |
| `HAMEAU_ACCOUNT_FILE` | `$HAMEAU_HOME/account.json` (the account as described by the linked server) |
| `HAMEAU_COSTS_SENT_FILE` | `$HAMEAU_HOME/costs-sent.json` |
| `HAMEAU_UPLOADS` | `~/.cache/hameau/uploads` (attachments); `$HAMEAU_HOME/uploads` when `HAMEAU_HOME` is set |

Declarations at launch use their own variables: `HAMEAU_ROLE`, `HAMEAU_TEAM`, `HAMEAU_CONTROL`, `HAMEAU_MANAGER`, `HAMEAU_MISSION`. See [Declare your workflow](declare.md#at-launch-environment-variables). An application that starts sessions and answers them sets [`HAMEAU_HOST`](declare.md#your-application-starts-the-sessions-and-answers-them).

The service, the hook script and the `hameau` command all read `HAMEAU_SOCKET` (or `HAMEAU_HOME`). If you change it for the service, set it in your Claude Code sessions' environment too.

`npm run service:install` passes these variables on to the service when they are set at install time: `HAMEAU_PORT`, `HAMEAU_HOME`, `HAMEAU_HTTP`, `HAMEAU_MISSIONS`, `HAMEAU_PIN_SPACE`, `HAMEAU_HIRE_SPACE`, `HAMEAU_CONFIG`, `HAMEAU_TOKEN_FILE`, `HAMEAU_SOCKET`. On Windows, `CLAUDE_SETTINGS` and `CLAUDE_PROJECTS_DIR` too.

## Installed copies

`npm run hooks:install` copies the hook script and the `hameau` command into the data folder, a stable place even if the repository moves:

| File | Copied to |
|---|---|
| The hook script (`hooks/hameau-hook.sh`) | `$HAMEAU_HOME/hooks/hameau-hook.sh` |
| The `hameau` command (`hooks/hameau`) | `$HAMEAU_HOME/bin/hameau`, linked from `~/.local/bin/hameau` when that is free and writable |

Windows gets its own files, see [On Windows](#on-windows).

Reinstalling is safe: Hameau's entries in `settings.json` are replaced, not added a second time. The daemon rewrites both copies from the repository's version each time it starts.

## Several Claude accounts

Claude Code keeps a whole account in one configuration folder: `~/.claude`, or the one `CLAUDE_CONFIG_DIR` gives. Each folder has its own `settings.json`, so its own hooks. Give the full path of one or more folders:

```bash
npm run hooks:install -- "/path/to/the/account" "/path/to/another"
npm run hooks:status                                # ~/.claude and each folder they were installed in
npm run hooks:uninstall -- "/path/to/the/account"   # that folder only
npm run hooks:uninstall                             # everywhere
```

- **Only the folders you name are changed.** With a folder, `~/.claude` isn't; without one, the install only concerns `~/.claude`. A folder that is missing, or that isn't a Claude Code configuration, stops the command before anything is changed.
- **Only `settings.json` is changed**, with a backup next to it. Hameau neither reads nor changes the account's credentials.
- **Conversations, subagents and consumption**: each session says in its hooks where its conversation is. Hameau checks that path, then remembers the account's `projects` folder (`$HAMEAU_HOME/claude-projects.json`) and reads it like `~/.claude/projects`, without following links there. The folders named at install are remembered in `$HAMEAU_HOME/claude-dirs.json`.
- **Copied hooks**: an application may have copied `settings.json`, hooks included, to a new account. They work. Uninstalling doesn't change that folder, which you didn't name: it gives you the command to run.

## On Windows

The same subcommands, options and exit codes, through the [pipe](security.md#under-windows-a-pipe-and-a-mutual-proof) instead of the socket. What differs:

- **Claude Code 2.1.139 or later** is needed: Hameau's entry in `settings.json` gives the full path of Node and of the script in `args`, so Claude Code starts it without a shell, with or without Git Bash, whatever is in the path. If you move or remove that Node, the Bureau and `hameau status` say the hook is outdated: run `npm run hooks:install` again.
- **Copies**: `$HAMEAU_HOME\hooks\hameau-hook.mjs`, and in `$HAMEAU_HOME\bin`, `hameau.cmd` (cmd, PowerShell, other programs) and `hameau` (Git Bash, the shell Claude uses), which both run `hameau.mjs` with the `node` of your `PATH`.
- **The `PATH`**: when `~\.local\bin` is in it (Claude Code's own installer puts itself there) and holds no other `hameau`, two small files there run the command. Otherwise the install prints the folder to add to your `PATH`: Windows settings, "Edit environment variables for your account", `Path`. Hameau never changes your `PATH` itself. `where hameau` tells whether it is found.
- **Through `hameau.cmd`**, cmd reads the line first: it replaces `%NAME%` by the variable and stops at a line break. A program that passes free text should run `node %USERPROFILE%\.config\hameau\bin\hameau.mjs mission --title …` without a shell.
- **`hameau open`** writes its page next to `hameau.sock`, a folder closed to other accounts, and not in the temporary folder.
- **`npm run uninstall`** stops and removes the [service](service.md#windows) itself, but refuses to go on while a daemon started by hand runs: stop it first.

## Dev mode

```bash
npm run dev
```

Vite with hot reload on `http://127.0.0.1:5173`, the API on port `7421`, and the data in `~/.config/hameau-dev` (unless you set another `HAMEAU_HOME`). Dev mode has its own first names, declarations, token and socket, and no link to any team server. It doesn't fight the service for files or for the socket (two daemons on the same socket: the second refuses to start).

To send a session's hooks to the dev daemon, start that session with the same folder:

```bash
HAMEAU_HOME=~/.config/hameau-dev claude
```
