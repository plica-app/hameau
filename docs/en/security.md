# Security and privacy

This page explains how the local service is protected, what it protects you against and what it doesn't, what leaves your machine, and how to report a vulnerability.

## What is at stake

The service listens on `127.0.0.1:7420` (and `[::1]:7420`) for the browser, and on a Unix socket for Hameau's own tools. What it allows is not trivial: reading your conversations and your terminals, typing into your Claude Code sessions (so running code as you), starting new ones in the folder of your choice, linking the machine to a team server. All of this requires proof that the request comes from you.

## The socket, for Hameau's own tools

`~/.config/hameau/hameau.sock` (`HAMEAU_SOCKET`), mode `0600`, in a `0700` folder you own: only your account can connect to it. That is the proof, and no secret travels on it. The hook script, the `hameau` command, `npm run open` and the desktop app go through it. At start, the service:

- creates `~/.config/hameau` with mode `0700`. A folder of yours left open (`0755`, or `0775` with a `002` umask, common on Linux) is tightened, and if it was writable by others, the token is replaced. It refuses to start only if the folder belongs to another account or can't be tightened;
- sets back to `0600` the files that hold secrets or personal data (`token`, `cloud.json` with the device tokens, `roster.json`, `config.json`, `declarations.json`, `account.json`, `costs-sent.json`);
- rewrites its copies of the hook script and the `hameau` command from the repository's version;
- only removes an old socket after checking that nothing answers on it any more (otherwise: "another instance of Hameau already answers"), and refuses a path too long for a socket (104 bytes on macOS, 108 on Linux), suggesting `HAMEAU_SOCKET`.

**Why never the TCP port.** When the service is stopped (a restart, a Mac that just booted, a crash, Hameau stopped with its hooks still installed), any account on the machine can listen on `127.0.0.1:7420` and would receive what the hooks send: a token, or failing that the events themselves (the session, and for a tool what it receives: code, prompts). So Hameau's tools **only talk to the socket**. No socket, or nobody answering: the hook drops the event silently and at once, without sending anything anywhere; the `hameau` command and `npm run open` say Hameau doesn't answer and that you should start or update it.

## Under Windows: a pipe and a mutual proof

*The service, the hook and the `hameau` command follow these rules since the version after 0.6.0, which doesn't run on Windows.*

Node can't open a Unix socket under Windows, so the service listens on a named pipe there. No folder protects a pipe's name: any account can see it, and can take it while the service is stopped. So the service and each tool **prove to each other that they can read the same private file** before anything else is sent:

- At each start, the service draws a new pipe name and a new 32-byte key, and writes both to `hameau.sock` in its data folder (an ordinary file under Windows). `HAMEAU_HOME` and `HAMEAU_SOCKET` move it, as elsewhere.
- The hook sends a random number. The service must answer with a signature made with the key, and only then does the hook prove itself and send its event. A program that took the name can't sign: it gets a random number, never a prompt or code. Recording the exchange, or passing it on to the real service, doesn't help it either.
- No file, nobody answering, a wrong signature or too long a wait: the hook drops the event silently, and never falls back to TCP.

**What "private" means there.** Windows has no `0700` or `0600`. The data folder stops inheriting the rights of your profile and only lets in your account, `SYSTEM` and the administrators; its files follow it. The service checks this at each start, tightens what is open, replaces the token if others could read it, and refuses to start if it can't (a FAT disk, for example). Being inside your profile isn't enough: a profile can be open to another account.

**What it doesn't cover**, beyond [the general limits](#what-this-doesnt-protect-against):

- Another account can make events get lost by keeping connections busy, and can see that a hook connected, but not what it carries.
- After a crash, a program that has the Windows privilege to impersonate its clients (services and administrators, not ordinary accounts) could take the old name and act as you when a hook connects. A new name at each start and a check that the service is alive make this window small, without closing it. A native module would close it, at the price of a binary to ship and trust.
- Your hooks may not reach a daemon started as administrator: start it normally. The [background service](service.md#windows) always runs with your ordinary rights.

**The background service** is a scheduled task in your name: no stored password, no administrator rights. Its settings are in the task itself, which ordinary accounts other than yours can't change, and its log folder is closed like the data folder.

The exact exchange, the delays and the edge cases are in [the local API spec](../spec/local-api.md#the-windows-transport).

## The local token

A random secret (32 bytes) in `~/.config/hameau/token`, mode `0600`, created at first start. It signs browser sessions and opening codes. It never appears in a log, an address or a command line, and it never goes to a team server. A file readable by other accounts, damaged or deleted is replaced. A full or read-only disk doesn't bring the service down: the token stays in memory and the service retries.

The token is still accepted over TCP in the `x-hameau-token` header, for your own scripts, to read and for a few harmless actions (names, focus). That is less safe than the socket (the same risk as above while the service is stopped): prefer `curl --unix-socket`. Whatever can read the file holds the token, so over TCP it can't start or steer a session, change the hooks, a link, what is published or any missions setting, nor open the Bureau ([which action takes which proof](../spec/local-api.md#proofs-of-actions)).

## The browser

The browser never sees the token. `hameau open` (or `npm run open`, or the desktop app) asks the service, over the socket, for a one-time code valid 60 seconds, and opens `http://127.0.0.1:7420/#open=<code>` through a small private page, so the code doesn't show in `ps`. The page removes the code from the address at once and trades it for a session, kept in this browser's `localStorage` and sent in a header with every call.

A session lasts **7 days at most** (the date is part of what is signed), and ends when the service restarts: it is signed with a key the service keeps in memory only, so the token file alone can't make one. `hameau open` or the app opens a new one. In **Settings → Security**, "Sign out" forgets this browser's session, and "Sign out every browser" changes the token.

Typing `http://127.0.0.1:7420` by hand then works in that browser; otherwise the page explains `hameau open`. It never asks you to paste the token: a fake page on another port of `127.0.0.1` could imitate it to steal it.

## No cookie

Cookies are not separated by port: a cookie for `127.0.0.1` would also go to any other local server the browser visits, including another account's. `localStorage` is specific to `http://127.0.0.1:7420`.

## Rotate the token

Run `npm run token:rotate`, click "Sign out every browser", or delete the file. The service notices within a few seconds, without a restart. Every session, open stream and pending code dies with the old token. The hooks and the `hameau` command don't depend on it.

## What stays open without proof

- The interface's files (`dist/`, nothing personal in them).
- `GET` and `HEAD /api/health`, which only answers the protocol and daemon versions and whether the Bureau is on: `{"hameau":true,"protocol":"1.0","version":"0.6.0","http":true}`. Nothing private.
- Trading a one-time code for a session.

## Protections on every TCP request

- `Host` must be `127.0.0.1:PORT`, or `localhost:PORT` and `[::1]:PORT` if the service also holds `[::1]:PORT` (without IPv6, or if someone else holds it, only `127.0.0.1` is accepted). This blocks DNS rebinding, and keeps another account from listening on `[::1]` for what the browser sends to `localhost`.
- An `Origin`, when present, must be the service's own (`null` is refused), and a request marked `Sec-Fetch-Site` `cross-site` or `same-site` (another port of `127.0.0.1`) doesn't reach the API. On the socket, any request carrying an `Origin` is refused: no browser can reach it.
- No CORS header anywhere: `OPTIONS` is refused, so a third-party page can never send the token or session header. Routes that read JSON require exactly `application/json`.
- The service serves no WebSocket (the live state goes through `/api/events`): an upgrade request is refused.
- The interface is served with a strict content security policy: `default-src 'self'`, `script-src 'self' 'wasm-unsafe-eval'` (the 3D models are decoded in WebAssembly), `connect-src 'self'` plus the weather (`api.open-meteo.com`), `object-src 'none'`, `base-uri 'none'`, `form-action 'self'`, `frame-ancestors 'none'`.
- The bridge is **not** a generic proxy: only the actions on an allow-list reach herdr.
- React escapes all text coming from herdr; markdown is rendered without raw HTML; xterm.js only interprets terminal sequences; transcripts are only read for identifiers in UUID format. The path a session gives (`transcript_path`) is only followed to a `.jsonl` file named after it, in the `projects` folder of a Claude Code configuration, without `..` or links; on Windows, never to a network share.

## What this protects against

- A web page you visit: requests to `127.0.0.1`, DNS rebinding, hidden forms, frames, injected scripts.
- **Another account on the machine** (a shared Mac, a service account), including when the service is stopped and that account listens on the port in its place.
- A sandboxed program that has the local network but not your files.

## What this doesn't protect against

- A malicious program running **under your account**: it can connect to the socket or read the token, as it could read your SSH keys or your `~/.claude`.
- root.
- Someone sitting in front of your open session.
- A browser extension that reads the pages of `127.0.0.1`.

Mission titles and other values no longer go on `curl`'s command line: `ps` doesn't show them.

## Native clients

A desktop app or a native cockpit talks to the daemon over the socket only, never with the token over TCP. The rules are in [the local API spec](../spec/local-api.md#contract-for-a-native-client).

## What leaves your machine

- **Nothing, unless you link the machine to a team server.** Then only the thin snapshot described in [Team server](team-server.md#what-is-published), for the folders you chose. Hameau knows no server by default.
- **If you turn missions on** (specified, not released yet, off by default): for each folder you allowed, a label you choose, ticket prefixes and tools, and a status code for each request. See [Missions](#missions).
- **Real weather, if you turn it on.** Your coordinates, rounded to about 1 km, go to [Open-Meteo](https://open-meteo.com) every 15 minutes. It is off by default and only asks for your position when you click "📍 weather".
- **No telemetry.** Hameau sends no usage data, no crash report, no analytics, anywhere.

The interface language, your declarations, your mission boards and your first names stay on the machine.

## Missions

Specified in [the missions spec](../spec/missions.md), not released yet, and off by default. With missions on, a team server may ask your own machine to start an agent session on a Jira ticket. Hameau pulls those requests over HTTPS; nothing new listens. A request carries no text, path, mode or argument, and nothing starts until you confirm, on the machine, a card built from local data; what starts is exactly what the card showed, read-only, with the repository's hooks, settings and MCP servers disabled.

- **V1: Windows, Claude Code only**, in plan mode. **Codex and Grok are excluded, with or without Francois.** Linux and macOS are refused until there is proof. (Under Windows Codex's read-only sandbox doesn't block the network, nor reading your files.)
- **Start is the Bureau's.** It works once the card has been in view for 2 seconds, counted by the service. Start, the missions folders and the limits take a Bureau session only; the token over TCP changes nothing about missions. `hameau missions enable` asks you in a terminal, but the service can't tell you from another program of your account on its socket.
- **A Bureau session protects against forging, not against theft.** The token file can't make one (its key lives in the service's memory only), but a program of your account can get one: through the socket (an opening code), or by reading the live session from your browser's storage. A Claude Code mission session has no system sandbox: it runs such a program only through a command you approve (every command, file edit and web access asks you, whatever your own allow rules say), and that command could already do anything you can. Turning on again a tool whose sandbox reads your profile and reaches the loopback would need a capability for Start that is never stored (kept in the page's memory only, given when the opening code is traded), and the socket closed to it.

Starting an agent runs code on your machine, and this doesn't remove every risk:

- a ticket's text and the repository's `CLAUDE.md` or `AGENTS.md` can still steer the agent;
- a compromised server can propose a plausible launch that you accept;
- every command of the session (Bash, PowerShell, a background task, a subagent's command), every file edit, every web access (WebFetch, WebSearch), every subagent and every skill asks you first, in the session's own window, even when your own allow rules or hooks would allow it: none of them runs without your answer (the tools of the version proved). Claude Code's reading tools (Read, Grep, Glob) stay in the mission's worktree, except for what Claude Code loads from your `~/.claude`: your `CLAUDE.md` and the `skills`, `rules`, `commands`, `agents` and `plugins` folders (in `plugins`, all but `data`, `store`, `marketplaces` and the `.json` files at its root) stay readable without a question, so keep no secret there. A subagent you approve may get a worktree and a branch of its own in your main repository, which the request doesn't show. Reaching your other sessions, moving the session to another worktree, scheduling, notifying, publishing and MCP tools are refused. What the session reads in the worktree goes to the model's provider, as in any session. Once you approve a command or an edit, it runs with your rights and can do anything you can: read it before you approve. A tool a later version of Claude Code adds, or a managed policy that keeps only its own permission rules, is not covered until proved;
- in the session, git starts no program the repository's configuration names, and your filters, credential helpers, pager and signing programs are off too (other settings of your own git configuration still apply); a repository whose configuration names a program that can't be switched off, whose tree holds a folder shaped like a git directory (checked again on the disk once extracted) or a file pointing to one (`gitdir:`), is refused. This is the second barrier, behind your approval. The repository is read when the card is built and again at Start, not after: what the session brings in later (a pull, a checkout) is not read again, and a command that gives git another configuration (an option, a variable) runs what it names once you approve it;
- resumed by hand, with the `claude --resume` Claude Code prints when it closes or a `claude` started in the worktree, it is an ordinary session, outside the mission's frame: your allow rules apply, and the repository's settings and hooks load;
- a session you widen to writing does what you allow.

See the spec's [residual risks](../spec/missions.md#residual-risks).

## Report a vulnerability

Don't open a public issue. Follow [SECURITY.md](../../SECURITY.md): a private GitHub security advisory, or an e-mail to bonjour@hameau.io.
