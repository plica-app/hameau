# Running as a service

This page explains how Hameau keeps running without a terminal: the launchd agents on macOS, the scheduled task on [Windows](#windows), what happens after a restart, where the data lives, and what to do on Linux.

## launchd on macOS

`npm run service:install` (or `scripts/service.sh install`) builds the interface and installs launchd agents in `~/Library/LaunchAgents`. Running it again is safe: it rewrites and reloads the agents.

| Agent | Role | Restart |
| --- | --- | --- |
| `local.hameau` | Serves the build (`dist/`) and the daemon on `127.0.0.1:7420` | Always, 10 seconds after it stops |
| `local.herdr.server` | Only when herdr is installed. Starts `herdr server` at login, unless a server already runs (started by the herdr client, for example) | Only after a crash. A deliberate stop (`herdr server stop`) or a server already running restarts nothing |

herdr is optional. Without it, only `local.hameau` is written, and your Claude Code sessions show up through their hooks, read-only. The script looks for herdr in `HERDR_BIN`, then in your `PATH`, then in `~/.local/bin/herdr`. Install herdr, then run `npm run service:install` again to add the second agent.

- Both agents go through a login shell (`zsh -l`), so herdr's terminals inherit your environment (`PATH`, Homebrew) rather than launchd's minimal one.
- The `node` binary is pinned at install time (an nvm shim is resolved to the real binary). Run `npm run service:install` again after you change your Node.js version.
- With `HAMEAU_HTTP=off npm run service:install`, the build is skipped and the service runs socket-only: no TCP port, no Bureau.
- The settings you set at install time (`HAMEAU_PORT`, `HAMEAU_HOME`, `HAMEAU_HTTP` and a few others, see [Environment variables](cli.md#environment-variables)) are written into the agent.

| Command | What it does |
|---|---|
| `npm run service:restart` | Rebuilds the interface and restarts `local.hameau` after a change. Browser sessions stay valid: the token doesn't change |
| `npm run service:status` | Shows the state of both agents (state, pid, last exit code) |
| `npm run service:uninstall` | Unloads and removes both agents. A running herdr server keeps running |

Logs are in `~/Library/Logs/hameau/`: `hameau.log` for the daemon, `herdr-server.log` for herdr.

Dev mode uses port `7421` for the API, `5173` for Vite and the folder `~/.config/hameau-dev`, so it can run next to the service. See [Dev mode](cli.md#dev-mode).

## Windows

`npm run service:install` builds the interface, registers a scheduled task in your name, starts it and waits until the daemon answers. From then on it starts each time you log on to Windows, for you alone, with your ordinary rights: **no administrator prompt, no window**. Running it again is safe: it replaces the task.

- **Restarts**: a daemon that stops is started again, at most once every 10 seconds. If the whole service is killed, the task starts it again within 5 minutes.
- **The task's name** is `Hameau-` followed by your account's identifier: the Task Scheduler has one list for every account of the PC.
- **The settings** you set at install time are kept in the task, the same ones as on macOS (see [Environment variables](cli.md#environment-variables)). In PowerShell, for example: `$env:HAMEAU_PORT = "7500"; npm run service:install`. To change them, install again with the new values.
- **The `node` binary** is the one used at install time, by its path. Run `npm run service:install` again if that file moves.
- **Hameau's folder** must stay where it is. Spaces in its path are fine; only a name between two `%` and `$(` are refused. After a move, install again from the new folder.
- **A daemon started by hand** (`npm start`) blocks the install: stop it first.
- **herdr**: driving sessions through herdr isn't supported on Windows. The service only starts Hameau, and your sessions are read-only.

| Command | What it does |
|---|---|
| `npm run service:restart` | Rebuilds the interface and restarts the daemon after an update. Browser sessions stay valid |
| `npm run service:status` | Shows the service, the daemon, the settings kept and the log folder |
| `npm run service:uninstall` | Stops the service, removes the task and the logs. Your data and the hooks stay |

Logs are in `%LOCALAPPDATA%\hameau\logs\hameau.log`, in a folder only your account can open (with `SYSTEM` and the administrators). Past 5 MB, it becomes `hameau.1.log` and a new one starts.

After a restart, Claude Code sessions don't reopen by themselves: `claude --resume <session id>`.

## After a Mac restart

The daemon starts again at login. The herdr server starts again empty: Claude Code sessions don't reopen by themselves. Resume each one with:

```bash
claude --resume <session id>
```

A resumed session keeps its first name.

## The data folder

All of Hameau's data lives in **one folder**, `HAMEAU_HOME`, by default `~/.config/hameau`, where every version has written: nothing moves on an update. Each file derives from it and keeps its own variable to place it elsewhere (see [Environment variables](cli.md#environment-variables)).

| File | Contents |
|---|---|
| `token` | The local token (`0600`) |
| `hameau.sock` | The daemon's Unix socket (`0600`). On Windows, the [address of its pipe](security.md#under-windows-a-pipe-and-a-mutual-proof) |
| `config.json` | Your mission boards, the building name, the interface language |
| `cloud.json` | Links to team servers, with their device tokens |
| `roster.json` | First names and sessions already seen |
| `declarations.json` | What sessions declared |
| `account.json` | The account as last described by the linked servers |
| `costs-sent.json` | Ticket keys and days already sent to a team server |
| `hooks/` | The installed copy of the hook script |
| `bin/` | The installed copy of the `hameau` command |

The folder is `0700`. At start, the daemon tightens it if needed and makes the files holding secrets or personal data `0600`. See [Security and privacy](security.md#the-socket-for-hameaus-own-tools).

Attachments live in `~/.cache/hameau/uploads` unless you set `HAMEAU_HOME`, in which case they go to `$HAMEAU_HOME/uploads`.

## Linux

The daemon works on Linux. There is no service script yet: `npm run service:install` is for macOS and Windows only, and a systemd unit is planned. Meanwhile, build once and run `npm start` with the tool of your choice (a terminal, tmux, your own systemd user unit):

```bash
npm install
npm run build
npm start
```

Then install the hooks with `npm run hooks:install` and open the Bureau with `npm run open`.
