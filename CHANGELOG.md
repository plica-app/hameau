# Changelog

All notable changes to Hameau. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and
versions follow [Semantic Versioning](https://semver.org/). The protocol has its own versions:
see [docs/spec/README.md](docs/spec/README.md).

## [Unreleased]

### Security

- Local API: each action takes its own proofs ([local API](docs/spec/local-api.md#proofs-of-actions)). The local
  token over TCP reads, and does a few harmless actions only (focus, names, language): it no longer starts or steers
  a session, changes the hooks, a link or what is published, touches any missions setting, nor opens the Bureau (`POST /api/open` takes the socket
  only). Start on a mission card, and the missions folders and limits, take a Bureau session only.
- Bureau sessions are signed with a key the service draws at each start and keeps in memory: the token file alone
  no longer makes one, and a session ends when the service restarts (`hameau open` or the app opens a new one).
- Missions: Start works once the card has been in view for 2 seconds without interruption, counted by the service
  from the Bureau's signal (`missions_card_seen`); an open card is checked again when a setting changes; requests are
  asked for only while the link's last `/v1/me` serves missions for the pinned owner; a mission session's environment
  no longer holds Hameau's data folder nor its full transport (`HAMEAU_SOCKET` points at a transport that takes hook
  events only); Codex without Francois is
  refused `unsupported` (Windows, Claude Code only); the card warns to refuse Codex's folder trust question; paths
  with any control character are refused in Codex's override. New traps: the local API from a mission session's
  environment, and programs at a repository's root named like the tools (none runs; evidence committed).
- Missions: git, run during a session by the tool or your hooks, starts no program its configuration names. Every
  mission session gets a git environment (`git-session-v1`) that switches off, on git's command scope, each setting
  that starts a program (hooks, fsmonitor, pager, editors, ssh and proxy commands, credential helpers, signing
  programs, aliases…) and reads no attributes (no filter, text conversion, diff or merge driver), yours included;
  reads (`status`, `diff`, `log`, `show`, `blame`, `grep`) still work. Transports are limited to http, https, ssh and
  file (no remote helper), and a bare repository committed in the tree is not discovered. A repository whose own
  configuration names a program that can't be switched off this way (`diff.external`, `includeIf`,
  `remote.<name>.uploadpack`, `remote.<name>.vcs`, …), or whose `.git/info/attributes` holds a line, is refused
  `unsupported`. New trap, setting by setting; evidence committed.
- Missions: the session's git environment is now `git-session-v2`. Also refused `unsupported`: a repository whose own
  configuration sets the diff driver used without attributes (`diff.default.*`, but for its hunk header regex), any
  merge driver or `merge.default`, hooks defined in the configuration (`hook.*`), or an `include.path` into one of
  its working trees; a tree that holds a folder shaped like a git directory (opened by name, git would read its own
  configuration); a sha256 repository. `merge.default` is no longer set in the session, and the file transport
  follows git's default (`user`). The core program of Git for Windows is pinned in the plan beside its launcher.
  V1 scope: Windows, Claude Code only; Codex and Grok are excluded, with or without Francois.
- Missions: only a request the terminal was seen to show in full asks you; the rest is refused without asking (`claude-code-v8`): stacked
  combining marks (three are kept on a letter of a script that writes them: Hindi, Arabic, Hebrew…), control, invisible and private use
  characters; a command, a search or an address taller than the window; a text of more than 400 lines, or with a line of more than 1,900
  characters; a change to a file already there that would not be shown whole (its text is read, within the worktree only), or made in several places
  at once. Claude Code cuts these or replaces them by a notice while "Yes" still runs them. The agent is told why and splits its work. A file may
  still be taller than the window: scroll up to read it. A hook given on the command line
  does it, for every tool that asks, subagents included; ordinary accents, emoji and other scripts still ask. Node, which
  runs it, is in the plan and the fingerprint. The card and `SECURITY.md` say to scroll up when the request is taller than the window, and to answer No when the
  terminal says that something isn't shown. Nothing starts while your Claude Code settings turn every hook off (`disableAllHooks`): the card says so
  (new value `hooks` of a card's `blocked`). New traps with the real CLI, one read back from the terminal's screen; evidence committed again on this profile.
- Missions: what your Claude Code plugins store (`plugins/data`, `plugins/store`), `plugins/marketplaces` and the `.json` files
  at the root of `plugins` are
  refused to the reading tools (`claude-code-v6`); your plugins' skills still work, with the files that come with them. The card and `SECURITY.md`
  now name what stays readable without a question in your configuration folder (`CLAUDE.md`, `skills`, `rules`,
  `commands`, `agents`, the rest of `plugins`), and say that a subagent you approve may get a worktree and a branch of its
  own in your main repository, which the request in the terminal doesn't show. A `claude.exe` that Windows can't run gives
  the card that asks for an update, instead of a silent refusal. The traps with the real CLI no longer depend on any remote service;
  evidence committed again on this profile.
- Missions: the memory Claude Code keeps for a repository no longer reaches a session started without Francois, and its
  files are refused to the reading tools (`claude-code-v5`). ScheduleWakeup is refused, no longer asked. Claude Code older
  than 2.1.357 starts no mission. Nor does a repository you haven't trusted yet in Claude Code: answering its question from
  a mission would have trusted the whole repository for good, so the card asks you to decide in a session of your own
  first; Hameau only reads that record. In both cases the card says what to do and updates once done. The card also says
  that the repository's `CLAUDE.md` isn't loaded by itself, what the request in the terminal doesn't show, what "don't ask
  again" leaves behind, and to keep the session out of the background. New traps with the real CLI; evidence committed.
- Missions: only a short list of tools runs without asking in a session started without Francois (`claude-code-v4`).
  The launcher now gives Claude Code the list of tools the session has (`--tools`): a tool nobody classified is not
  there. WebFetch, WebSearch and ScheduleWakeup ask you, a subagent's too; Read, Grep and Glob are refused outside the
  mission's worktree, whatever the spelling of the path; SendMessage and ListAgents (your other sessions), scheduled
  prompts, notifications, published pages and MCP tools are refused. Without SendMessage a finished subagent can't be
  continued: the agent starts a new one. The card says so, and that a session resumed by hand is an ordinary one, without
  these rules. At Start, a link of the worktree that leads out of it refuses the launch, and the tree is read without
  blocking the service. New traps with the real CLI; evidence committed.
- Missions: every file edit of a session started without Francois asks you too, and switching to another worktree
  is refused (`claude-code-v3`). The launcher's "ask" rule now also covers Edit, Write and NotebookEdit (without it,
  in plan mode, Claude Code may let its permission classifier approve a write to a file it holds sensitive, the
  worktree's own `.git` among them), and the tools that start more work (Skill, Agent/Task, Workflow, SendMessage);
  EnterWorktree and ExitWorktree get a "deny" rule. Proved in plan, default, acceptEdits and auto, for the agent and a
  subagent; Read, Grep and Glob still run without asking, your hooks still fire. The card says so. New trap with the
  real CLI; evidence committed.
- Missions: every command of a session started without Francois asks you first (`claude-code-v2`). The launcher gives
  Claude Code, on the command line (`--settings`, in the card's argv and the fingerprint), an "ask" rule for each of
  its tools that runs a command (Bash, PowerShell, Monitor, EnterWorktree, ExitWorktree); it wins over your own allow
  rules, a hook that allows and the permission classifier, and holds for subagents. The card says so. Read, Grep and
  Glob still run without asking; your hooks still fire. A command you approve runs with your rights. New trap with the
  real CLI; evidence committed.
- Missions: the session's git environment is now `git-session-v3`, the second barrier. The worktree's folders are
  checked again on the disk once extracted, in the names the file system keeps (short 8.3 names, case): a folder
  shaped like a git directory there and the session is not started, the worktree removed. Also refused
  `unsupported`: a file or link of the tree that starts with `gitdir:`, and `core.unsetEnvVars` in the repository's
  configuration. Every filter any configuration defines is emptied in the session (`git archive` reads the archived
  tree's attributes), and the file transport is off (`protocol.file.allow=never`). An include target that doesn't
  exist yet is placed through the real path of its parent.

### Added

- Missions, the machine's side of the opt-in ([spec](docs/spec/missions.md)): off on every link, existing or
  new, until you turn them on, on the machine (Bureau, Settings, My villages, or `hameau missions enable`), after
  reading what it means; never on an `http://` link, loopback included. A new wording asks again. You pick the
  allowed folders, each with a local label, its ticket prefixes and its tools; the server only ever gets an opaque id
  valid on that link. Once on, `POST /v1/capabilities` announces labels, prefixes and installed tools, never a path,
  a version or an account; it is withdrawn when you turn missions off, remove the link or pull the emergency switch
  (`hameau missions off`, or the Bureau). Tools are found by their known install paths, nothing is run. Local
  limits: remote sessions at once, cards per hour, refusals before lockout. No mission is fetched or launched yet.
- Missions requests ([spec](docs/spec/missions.md)): once you turned missions on for a link, the daemon asks
  `GET /v1/missions` every 20 seconds over `https://` (no redirect followed, 4 KiB read at most). Each request is
  checked on the machine in the spec's order (exact schema, your own account, clock, folder, prefix, tool,
  Francois), and a refused one never shows a card. Ids already seen are kept in a private file
  (`missions-seen.json`, 24 hours, 2,000 per link) and survive a restart. One card at a time, 6 per hour; 3 refusals
  in a row or 3 invalid requests in a day lock the link out. Statuses are codes only, forward only. A card in the
  Bureau (Refuse only for now), or an offer to Francois after checking that its pipe or socket is served by your own
  account; Hameau never starts Francois. A private journal (`missions.log`) and a fixed-text notification.
- Missions without Francois, Windows ([spec](docs/spec/missions.md), [matrix](docs/spec/missions-launch-matrix.md)):
  the Bureau's card shows the plan resolved on the machine (commit, branch `mission/<KEY>`, worktree in
  `~/hameau-missions`, program, account, read-only mode, exact command, fixed first message, your allow rules and git
  filters, Codex's open network) and Start (a click, after 2 seconds) sends its fingerprint; the plan is resolved again
  just before the launch, and any difference is `failed changed`. git runs with the `git-v1` profile, the tools with
  `claude-code-v1` or `codex-v1`, from a closed list (Claude Code and Codex; Grok, macOS and Linux refused
  `unsupported`). The session opens in a new visible console through a small helper compiled on the machine by
  Windows' own C# compiler (no binary in the repository), argv as a vector, explicit environment, and shows in the
  hamlet with the origin `mission`. Proofs: `node conformance/traps/prove.ts visible-launch`, and the trap
  repository against the shipped launcher in `npm run conformance`.

- Protocol 1.1 (declarations and local API): sessions with a host application (`HAMEAU_HOST`), and the Windows
  transport, a named pipe with a mutual proof.
- Sessions with a host application: an application that starts Claude Code sessions and answers them sets
  `HAMEAU_HOST`. Such a session stays visible between two turns, with its review, even though each turn is its own
  process. The Bureau says where to answer it ("in francois") and shows no notification for it. Nothing changes
  without the variable. The installed hook script is updated when the daemon starts.
- The daemon starts on Windows: it listens on a named pipe, keeps its data folder closed to other accounts with
  access lists, and serves the Bureau. Nothing changes on macOS and Linux.
- The hook and the `hameau` command run on Windows, without `sh` nor `curl`: `npm run hooks:install` writes an entry
  Claude Code (2.1.139 or later) starts without a shell, and installs `hameau.cmd`, found in the `PATH` through
  `~\.local\bin` when that folder is in it; otherwise the install says which folder to add. `npm run open`,
  `npm run status` and `npm run uninstall` work there too. A `settings.json` you closed to other accounts stays
  closed, and so does its backup.
- The background service on Windows: `npm run service:install` registers a scheduled task that starts the daemon when
  you log on, without administrator rights nor a window, and starts it again after a crash. `HAMEAU_PORT`,
  `HAMEAU_HOME`, `HAMEAU_HTTP` and the other settings set at install time are kept, as on macOS. The log is in
  `%LOCALAPPDATA%\hameau\logs`. `npm run uninstall` removes it all. `npm run dev` works on Windows too. Driving
  sessions through herdr isn't supported there. The launchd agents don't change.
- Several Claude accounts (`CLAUDE_CONFIG_DIR`): a session of another account shows its conversation, its context and
  its subagents, and counts in the consumption per ticket, from the `transcript_path` its hooks give, once checked.
  `npm run hooks:install -- <folder>` installs the hooks in the account folders you name, and only there;
  `hooks:status` and `hooks:uninstall` cover them all, and so does `npm run uninstall`. Credentials are never read nor
  changed.
- Docs: a "With Francois" page.
- The CI runs the tests and the conformance suite on Windows too. `HAMEAU_CONFORMANCE_SOCKET` takes the daemon's
  address file there.
- Windows folders: they can be published (`E:\projects`, `~\dev`, whatever the case), sessions are grouped by folder,
  and the Bureau shows `~\dev\project`. A network folder or a path with `..` is refused with the new code
  `scopeFolder`, and never published.
- Missions, adversarial tests: the conformance suite replays a corpus of requests a compromised team
  server can make up (unknown fields such as `prompt` or `cwd`, wrong types, extreme sizes, duplicate keys and
  `__proto__`, invalid or confusable ticket keys, tools and folders not allowed, another link's folder, a skewed clock,
  replays after a restart, another account, bursts of 100, giant or endless responses, `http://` links and redirects)
  over local HTTPS: each one is refused, journaled, and never shows a card. One repository holding every known trap
  (git hooks and filters, `.claude/` hooks, rules, output styles and workflows, `.mcp.json`, `.lsp.json`, `.codex/`,
  `.grok/`) is launched through Hameau alone: no trap runs (once the tool runs git itself, the clean filters of your
  own git configuration still can: residual risk, see the matrix). These tests run in CI on Linux, macOS and Windows; the
  real Claude Code and Codex arms need `HAMEAU_TRAPS_REAL_CLI=1` and the CLIs installed.
- A village's folders cover the git worktrees of their repositories, wherever they were created: the agents of
  `git worktree add ../acme-feat` are published with `~/dev/acme`, and so is their consumption per ticket. Only a
  worktree its repository knows counts; an exclude still applies inside it, and one on where it really is keeps it
  out. A mission's worktree counts too: exclude `~/hameau-missions` to keep these sessions out.

### Fixed

- Removing Hameau's hooks from `settings.json` leaves the other tools' empty entries as they were, and a file that
  starts with a byte order mark is read.
- A checkout on Windows has the line endings the `sh` scripts and `npm run spec:check` need, whatever
  `core.autocrlf` says.
- Spec: only the publication payloads (`PublicBuilding`, `PublicCosts`) refuse unknown fields. The other JSON
  Schemas now accept fields they don't list, as the versioning rules say. A team server that sends more in
  `GET /v1/me` than `MeResponse` lists, for example, now validates.

## [0.6.0] - 2026-12-07

First public release, under the Apache-2.0 license.

### Added

- The daemon: sees every Claude Code session of the machine through its hooks, and drives the ones running in
  [herdr](https://herdr.dev) (reply, interrupt, read the screen, hire a new session). herdr is optional.
- The Bureau, a web interface in 3D served by the daemon on `127.0.0.1:7420`: who works, who waits for you,
  full conversations, subagents, missions.
- The protocol, versioned and specified in `docs/spec/` (declarations 1.0, local API 1.0, publication 1.0), with
  JSON Schemas generated from `shared/protocol.ts` and a conformance suite (`npm run conformance`).
- `hameau` command: `mission`, `forget`, `whoami`, `open`, `status`, `link`.
- Socket-only mode (`HAMEAU_HTTP=off`): no TCP port, no Bureau.
- A release archive (`hameau-<version>.tar.gz`) that installs with Node 24 alone: the Bureau built, the
  notices of what it bundles in `THIRD_PARTY_NOTICES.txt`.
- macOS and Linux only (`"os"` in package.json); Windows is not supported.
- Optional publication to a team server the person chooses (`hameau link <url>`). No server by default: nothing
  leaves the machine until then.
