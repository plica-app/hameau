# Local API, version 1.1

The daemon's API on the machine: how a client reads the live state of every Claude Code session and acts on
them. The Bureau (Hameau's web interface) is one client; a native app, a developer cockpit, an orchestrator or a
shell script use the same API.

Schemas: [`HealthResponse`](schema/HealthResponse.schema.json), [`StatusResponse`](schema/StatusResponse.schema.json), [`HameauState`](schema/HameauState.schema.json),
[`Action`](schema/Action.schema.json), [`ActionResponse`](schema/ActionResponse.schema.json),
[`ErrorResponse`](schema/ErrorResponse.schema.json), [`ConversationResponse`](schema/ConversationResponse.schema.json),
[`ChoicesResponse`](schema/ChoicesResponse.schema.json), [`ReadResponse`](schema/ReadResponse.schema.json).

## Where the daemon listens

| Transport | Address | Used by |
|---|---|---|
| **Unix socket** (macOS, Linux) | `$HAMEAU_SOCKET`, else `$HAMEAU_HOME/hameau.sock`, else `~/.config/hameau/hameau.sock` | Hooks, the `hameau` command, native clients, scripts. **Preferred** |
| **Named pipe** (Windows) | Written in the file at that same path, see [The Windows transport](#the-windows-transport) | The same |
| TCP | `127.0.0.1:$HAMEAU_PORT` (default `7420`), and `[::1]` on the same port when available | The Bureau in a browser; scripts holding the token |

**Socket-only mode.** With `HAMEAU_HTTP=off`, the daemon opens no TCP port at all: no Bureau, nothing a browser
can reach. Everything else works over the socket. `GET /api/health` then says `"http": false`, and the Bureau's
files and `POST /api/open` answer `404 httpOff`.

The socket's folder is `0700` and the socket is `0600`: only this user can connect, and **that is the proof**.
Over the socket, no token is needed. The HTTP requests on it use any host name, for example `http://localhost/…`.

In the rest of this document, "the socket" also means the Windows pipe, once its [mutual proof](#the-mutual-proof)
is done.

## Proofs

Every route requires one of these proofs, except the open ones:

| Proof | How | For |
|---|---|---|
| `socket` | The connection came through the Unix socket, or through the Windows pipe after its [mutual proof](#the-mutual-proof) | Our own tools, any client of this user |
| `token` | Header `x-hameau-token: <the content of $HAMEAU_HOME/token>` over TCP | A user's own scripts: reading, and the harmless actions only ([which](#proofs-of-actions)) |
| `session` | Header `x-hameau-session: <session>`, obtained by `POST /api/session` with a one-time code | The browser only |

Whatever can read the token file holds the token, so it is the weakest proof: it never opens the Bureau
(`POST /api/open` takes the socket only) and never signs a session. A session is signed with the token **and a key
the daemon draws at each start and keeps in memory only**: it lasts 7 days at most, ends with a rotation of the
token, and ends when the daemon restarts (`hameau open` or the app opens a new one).

Over TCP the daemon also checks, before anything else:

- `Host` must be `127.0.0.1:<port>` (or `localhost:<port>` and `[::1]:<port>` when it holds `[::1]` too). Anything
  else gets `403 forbiddenHost`, against DNS rebinding.
- `Origin`, when present, must be one of those same origins, and `Sec-Fetch-Site`, when present, must be
  `same-origin` or `none`. Anything else gets `403 forbiddenOrigin`.
- **There is no CORS.** `OPTIONS` gets `405`, so a page elsewhere can never send the headers above.

Our own tools never send the token over TCP: while the daemon is down, another account could listen on the port.
A client that can use the socket should always use it.

## The Windows transport

Node can't listen on a Unix socket under Windows, so the daemon listens on a **named pipe** there. The guarantee
is the same as on macOS and Linux: only this user talks to the daemon, and a hook never sends a prompt or code to
another process. The means differ. A `0700` folder keeps others away from a socket's path, but pipe names live in
one space shared by every account: anyone can list them, and anyone can take a name nobody holds. So on Windows
**each side proves to the other that it can read a private file before any HTTP is sent**.

This section is normative for a daemon and for every client (hook, `hameau` command, native app). It changes
nothing on macOS and Linux, where the connection starts with HTTP at once.

### The address file

Clients find the daemon with the same rule as everywhere: `$HAMEAU_SOCKET`, else `$HAMEAU_HOME\hameau.sock`, else
`%USERPROFILE%\.config\hameau\hameau.sock`. Under Windows that path is not a socket but a small regular file, the
**address file**, in UTF-8 JSON without a byte order mark:

```json
{ "v": 1, "pipe": "\\\\.\\pipe\\hameau-00112233445566778899aabbccddeeff", "key": "<43 characters>", "pid": 4242 }
```

| Field | Value |
|---|---|
| `v` | `1`, the version of this file and of the proof below |
| `pipe` | `\\.\pipe\hameau-` then 32 lowercase hexadecimal digits: 16 random bytes, **new at each start** |
| `key` | 32 random bytes in base64url without padding (43 characters), **new at each start**. Used for nothing else, never logged, never sent |
| `pid` | The daemon's process id, an integer greater than 0 |

- `HAMEAU_SOCKET` is the path of this file, never a pipe's own address. A daemon given a value that starts with
  `\\.\pipe\` or `\\?\pipe\` refuses to start and says so, and a client treats it as "the daemon doesn't answer".
  A fixed name would have no place for its key, and another account could hold it to keep the daemon from starting.
- `GET /api/status` gives this path in `socket`.
- A client reads at most 4 KiB, ignores fields it doesn't know, and checks the format of the four fields above. A
  missing file, an invalid one or another `v` means the daemon doesn't answer. It **never connects to a name that
  doesn't match the format**: `\\server\pipe\…` would leave the machine.
- The key is not the [local token](#proofs): a person's scripts may send that one over TCP, and rotating the token
  must not cut the hooks.

### Starting and stopping

1. The daemon makes its folder and files [private](#private-files-under-windows), before it reads or writes any secret.
2. If a valid address file is there, the daemon connects as a client, proof included, with 1 s in all. If the proof
   succeeds, another instance is running: refuse to start and say so. Anything else is a file left behind.
3. It draws a name and a key and listens on that name, with the default access rights (never Node's `readableAll`
   or `writableAll`). If the name is taken (`EADDRINUSE`), it draws both again, five times at most, then exits with
   an error.
4. Only once it listens, it writes the address file: temporary file in the same folder, then rename. Windows
   refuses the rename (`EPERM`, `EACCES`, `EBUSY`) while a client has the file open: try again every 50 ms for up
   to 2 s, then exit with an error. A client therefore sees the old file or the new one, never half of one.
5. Every 2 s (its refresh), it reads the file again. Its own name: fine. Missing or invalid: it writes its own
   again. Another name: it connects there as in step 2. If the proof succeeds, the other instance has won and this
   one exits; else it writes its own again. Two daemons started at the same moment end up as one this way.
6. On a clean stop, it removes the file if the file still holds its name. After a crash the file stays, which is
   harmless: see the [edge cases](#edge-cases-of-the-transport).

### The mutual proof

Each connection starts with three lines, before any HTTP. They are ASCII and end with one `\n` (no `\r`). `<cn>`
and `<sn>` are nonces: 32 bytes from a cryptographic random generator, new for each connection, in base64url
without padding (43 characters).

| | From | Line |
|---|---|---|
| 1 | client | `HAMEAU/1 <cn>` |
| 2 | daemon | `HAMEAU/1 <sn> <server proof>` |
| 3 | client | `<client proof>`, followed by HTTP |

```
server proof = base64url(HMAC-SHA256(key, "hameau-pipe/1 server\n" + pipe + "\n" + cn + "\n" + sn + "\n"))
client proof = base64url(HMAC-SHA256(key, "hameau-pipe/1 client\n" + pipe + "\n" + cn + "\n" + sn + "\n"))
```

- `key` is the 32 decoded bytes, not their text. `cn` and `sn` are their 43 characters as sent. Proofs are
  base64url without padding too (43 characters). `\n` is the single byte `0x0A`.
- `pipe` is the exact string the client connected to, and for the daemon the exact string it listens on, as in the
  address file once the JSON is decoded (`\\.\pipe\hameau-…`). No change of case or prefix.
- **The client sends nothing but line 1 until it has checked line 2.** After that it may send line 3 and its HTTP
  request in one write, without waiting.
- The daemon sends nothing before line 1. It checks line 3 **before it parses a single byte of HTTP**. Bytes that
  came after line 3 in the same read belong to HTTP and must be handed to it.
- Both sides compare proofs in constant time. A line longer than 128 bytes, or one that doesn't have the exact
  format, is a failure.
- **On failure, close the connection at once**, with no answer and no reason. The client treats it as "the daemon
  doesn't answer". It never tries TCP, another pipe, or the same request without the proof.
- One proof covers the connection: keep-alive and `/api/events` work as usual after it. A new connection needs a
  new proof.
- A proven connection counts as the `socket` proof. The rest of this document applies to it unchanged.

| Delay or limit | Value |
|---|---|
| Client: from opening the connection to line 2 checked | 500 ms |
| Daemon: from accepting the connection to line 3 checked | 2 s, then it closes |
| Daemon: connections that have not proven themselves yet | 64 at most; the next ones are closed at once |
| Hook: everything, from its start to its exit | 2 s, as on the other systems, then it gives up |

The hook makes one attempt. Before it connects, it checks that `pid` is a live process, and gives up if it isn't or
if it can't tell. That check proves nothing (Windows reuses process ids): it only avoids knocking at a name a
crashed daemon left behind. In every failure the hook drops the event, prints nothing and exits 0.

Test vector, with the `pipe` of the example above. The key is the 32 bytes `0x00`, `0x01`, `0x02`… up to `0x1F`, `cn`
is 32 bytes `0x01` and `sn` 32 bytes `0x02`:

```
cn           = AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE
sn           = AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI
server proof = Esfk0MQabfDky7gHIBWQUYxYY5fUlb80FXpqxCxXxnc
client proof = DhY_hLxfDiUR1OC6JJONCHVmWp7rkjB-hzsFi1zdslY
```

Why this holds:

- **Name taken by another account** while the daemon is stopped: that account can't read the key, so it can't
  write line 2. All it ever gets is a random nonce.
- **Replay**: both nonces are in both proofs, so a recorded proof is worth nothing on another connection. The words
  `server` and `client` keep one side's proof from being sent back as the other's.
- **Relay**: an account holding name A could pass the lines on to the real daemon, on name B. The daemon signs B,
  the client expects A: refused. One name can't belong to both, because Node creates the first instance of a pipe
  in exclusive mode, and the default access rights keep other accounts from adding an instance to it.

### Private files under Windows

`mode & 0o077` means nothing there: Node makes up the mode from the read-only attribute. Being inside the user's
profile is no proof either, since a profile can grant another account access that every file in it inherits. A file
or folder is **private** when all of this is true:

- its owner is this user, `SYSTEM` (`S-1-5-18`) or `Administrators` (`S-1-5-32-544`);
- it has an access list (DACL), and each entry that allows anything, inherited or not, is for one of those three.
  `CREATOR OWNER` (`S-1-3-0`) and `OWNER RIGHTS` (`S-1-3-4`) are accepted too. Any other identifier makes it not
  private, whatever the right: `Everyone`, `Users`, another account, an app container;
- it is a real folder or file. The data folder is never a link or a junction.

How the daemon applies it, where the other systems use `0700` and `0600`:

| | Rule |
|---|---|
| Data folder | Inheritance off, and full control, passed on to its content, for the user, `SYSTEM` and `Administrators` only |
| Folder of the token or of the address file, when a variable puts it elsewhere | Only checked: the daemon refuses to start if it isn't private. Changing it would change the rights of everything below, perhaps a whole profile. Created by the daemon: same entries as the data folder |
| Files | The [private files](../en/security.md#the-socket-for-hameaus-own-tools): no entry of their own, they inherit from the folder. One moved out of it by its own variable gets the same three entries, set again after each replacement |
| When | At each start, before any secret is read or written. For the token, again whenever its change time (`ctimeMs`) changes |
| Data folder or file was not private | Tighten it and check again, only if this user owns it. If the token or its folder was open to others, for reading or writing, also replace the token, once |
| Can't be made private | Another owner, a FAT or exFAT disk, a share without access lists, a check that can't run: the daemon refuses to start and says which path |

- Files must be checked as well as the folder: Windows lets every account go through a closed folder to a file that
  is itself open.
- Check with identifiers (SIDs), never with names: `icacls` prints names in the system's language. For example, one
  call to `Get-Acl` in Windows PowerShell gives the owner and entries of every path as SDDL. The paths are handed
  over in the environment or on stdin, never built into the command. It takes about half a second, hence once per
  start and not once per event.
- Clients don't check access lists: a hook has no time for it. They rely on the daemon having closed the folder.

### Why not a native module

Node gives no way to choose a pipe's access list. Two ways to keep the guarantee were compared:

| | Random name, private file, mutual proof (**chosen**) | Small native module |
|---|---|---|
| Stops an account that takes the name | Yes, by the proof | Yes: the client asks Windows which account holds the pipe |
| Keeps other accounts from connecting | No: they can open a connection, but not get past the proof | Yes, by an access list of its own |
| Keeps the pipe's holder from borrowing the client's identity | Mostly, see the limits | Yes, by a flag when opening the pipe |
| Cost per event | About 1 ms measured, on top of starting the hook | Loading the module, on top of starting the hook |
| To build and ship | Nothing: Node's `net` and `crypto` | A binary per architecture, built, signed and kept in step with Node, for the daemon, the hook and every client |
| Other languages | Any that can open a file and compute an HMAC | Each needs its own version |

The proof was chosen because Hameau runs from its sources with Node alone. A binary to trust, run at every Claude
Code event, costs more than what it would add. A native client can set `SECURITY_SQOS_PRESENT |
SECURITY_IDENTIFICATION` when it opens the pipe, and should. A later version may add a native module without
changing the exchange.

Known limits:

- **Borrowed identity.** Node opens pipes without limiting what the server may do with the client's identity. A
  program that holds the name a crashed daemon left, and that has the "impersonate a client" privilege (services
  and administrators have it, ordinary accounts don't), could act as this user when a hook connects. The new name
  at each start, the file removed on a clean stop and the `pid` check make this window small; they don't close it.
- **Denial of service.** Another account can keep connections open, or hold a name a crash left behind. Events may
  be lost; nothing is disclosed. It can also tell that a connection happened, and when.
- **Remote access.** Windows may expose pipes to the network (SMB). The proof is required there too, so a remote
  machine gets no further than another account.
- **Same account, `SYSTEM`, administrators.** They can read the key. This is the same limit as on the other systems.
- **Elevation.** A daemon started as administrator may give the user's other programs read-only access to its pipe:
  the hooks then drop everything. Start the daemon without elevation.
- **Between two starts.** Access lists are checked when the daemon starts: if someone opens the folder afterwards,
  the next start notices, not this one.
- **Generic tools.** `curl --unix-socket` can't follow this exchange. Under Windows, a script uses the `hameau`
  command, implements the proof, or uses TCP with the token.

### Edge cases of the transport

| Case | What happens |
|---|---|
| Daemon stopped cleanly | No address file. The hook drops the event and exits 0, without opening anything. The command says Hameau doesn't answer |
| Daemon crashed or killed | The file stays. `pid` is dead: the hook gives up. If the number was reused, the pipe doesn't exist or its holder fails the proof: same result. The next start draws a new name and key and replaces the file: nothing to clean by hand |
| The old name is held by another process | That process receives line 1, a random nonce, and nothing else. The daemon doesn't need the name: it draws a new one |
| The holder says nothing, or drips bytes | The client closes after 500 ms |
| The new name is already taken | The daemon draws another, five times at most |
| Two instances, same folder | The second gets a valid proof from the first and refuses to start. Started at the same moment: the last to write the file stays, the other exits at its next check |
| Two instances, two folders (`HAMEAU_HOME`) | Two files, two names, two keys: they don't see each other. Their TCP ports must differ, or be off |
| Daemon restarted while a hook is running | The hook has the old name or key: it drops that event. The next one reads the new file |
| Token rotated | Nothing changes on the pipe: the key is separate |
| The POSIX hook script run under Windows (Git Bash) | It looks for a real socket, finds a regular file, and drops the event. The daemon reports it as an outdated hook |

Edge cases of sessions (interrupted turn, resumed session, session also in herdr) are in
[Declarations](declarations.md#edge-cases-of-a-session-with-a-host).

## Routes

| Method and path | Proof | Body | Answer |
|---|---|---|---|
| `GET`, `HEAD /api/health` | open | | `HealthResponse` |
| `POST /api/session` | open | JSON `{ "code": "<one-time code>" }`, at most 4 KiB | `{ "session": "…" }`, or `401 codeInvalid` |
| `POST /api/open` | socket | | `{ "code", "url" }`: a one-time code (60 s, single use) and the address that opens the Bureau with it |
| `GET /api/status` | any | | `StatusResponse`: a short summary, what `hameau status` prints |
| `GET /api/state` | any | | `HameauState` |
| `GET /api/events` | any | | Server-Sent Events: the state, pushed whole at each change |
| `GET /api/read?agent=&lines=&format=` | any | | `ReadResponse`: the agent's terminal screen |
| `GET /api/conversation?session=&limit=&rev=` | any | | `ConversationResponse`: the session's transcript, parsed |
| `GET /api/choices?agent=` | any | | `ChoicesResponse`: the numbered options on a blocked agent's screen |
| `POST /api/hook` | any | Claude Code hook JSON, at most 4 MiB | `{ "ok": true }` |
| `POST /api/declare` | any | JSON or form, at most 64 KiB | `DeclareResponse`, see [Declarations](declarations.md) |
| `POST /api/upload?name=` | any | the file's bytes, at most 25 MiB | `{ "path", "name" }`: where the file was kept, to mention it to an agent |
| `GET /api/upload/<path>` | any | | the file, with `content-security-policy: sandbox` |
| `POST /api/action` | any, then [each action's own](#proofs-of-actions) | JSON `Action`, at most 256 KiB | `ActionResponse` |
| `GET`, `HEAD` anything else not under `/api/` | open | | the Bureau's files |

`any` means socket, token or session. A body must be `application/json` where the table says JSON (else `415
needsJson`). A body over its limit gets `413`.

### `GET /api/health`

```bash
curl -s --unix-socket "$SOCK" http://localhost/api/health
# {"hameau":true,"protocol":"1.1","version":"0.7.0","http":true}
```

`protocol` is the version of this spec and of [Declarations](declarations.md). `http` says whether the Bureau
is served on the TCP port. It is open to anyone on the machine and says nothing private.

### `GET /api/status`

A summary for `hameau status` and for tools that check an install: versions, the Bureau's port (or `null` in
socket-only mode), the socket, herdr connected or not, the hooks, agents by status, linked team servers.

```bash
curl -s --unix-socket "$SOCK" http://localhost/api/status
# {"hameau":true,"protocol":"1.1","version":"0.7.0","http":true,"port":7420,"socket":"/Users/lou/.config/hameau/hameau.sock",
#  "herdr":{"connected":false,"version":null},"hooks":{"installed":true,"outdated":false,"lastEventAt":1767225600000},
#  "agents":{"total":3,"working":1,"blocked":1,"done":0,"idle":1,"readOnly":3},"servers":[]}
hameau status          # the same, for people
hameau status --json   # the same JSON; exit code 1 and {"hameau":false} when the daemon does not answer
```

### The state

`GET /api/state` returns the whole `HameauState`. `GET /api/events` streams it:

```
event: state
data: {"protocol":"1.1","connected":true,"agents":[…],…}

: ping
```

The first event is the current state, then a new `state` event comes with the whole state at each change.
Comment lines (`: ping`) keep the connection alive every 25 seconds. A client that stops reading (more than
4 MiB behind) is disconnected and should reconnect. When the local token is rotated, every stream is closed.

```bash
curl -sN --unix-socket "$SOCK" http://localhost/api/events
```

The main parts of the state:

| Field | Meaning |
|---|---|
| `protocol` | This spec's version |
| `connected`, `error`, `host` | The terminal host (herdr) is reachable, or why not. Without a host, sessions still show, read-only, from their hooks |
| `agents[]` | Every session the daemon sees. See below |
| `board[]` | Missions not finished yet (declared ones first), for an orchestrator's whiteboard |
| `hooks` | Claude Code hooks installed, last event received, an outdated script |
| `village` | Team servers this machine publishes to, a link in progress (`pending`: the code to enter) and its error |
| `account` | The account on the linked team server, as it describes it (all `null` when not linked) |
| `brand`, `lang`, `home`, `uploadsDir` | The name on the signs, the interface language, the home folder, where uploads go |

An agent (`HameauState.agents[]`):

| Field | Meaning |
|---|---|
| `id` | Stable while it lives: `herdr:<pane>` or `session:<session id>`. **Use it in actions** |
| `source` | `herdr` (a terminal Hameau drives) or `hooks` (seen by its hooks only, read-only) |
| `sessionId` | The Claude Code session id, when known |
| `first`, `name`, `subtitle` | The first name Hameau gave it, the mission title or its own name, its terminal title |
| `status` | `idle`, `working`, `blocked` (waits for a permission or a choice), `done` (finished its turn), `unknown` |
| `wait` | Why and since when it waits for a human: `permission`, `decision`, `review`; `null` otherwise. A piloted session never waits |
| `pinned`, `team`, `control`, `managerId`, `mission` | From the [declarations](declarations.md) or a missions board |
| `host` | *1.1, optional.* The application that starts the session and answers it (`HAMEAU_HOST`), at most 40 characters; absent when there is none. Not the terminal host. See [Sessions with a host application](declarations.md#sessions-with-a-host-application). **Don't notify for such an agent** |
| `caps` | What can be done with it: `prompt`, `keys`, `terminal`, `focus`. **Check before acting** |
| `readOnly`, `readOnlyCode` | Why it can't be driven (`host`: started outside a terminal host Hameau drives) |
| `meta` | Its last message, what it is doing (`doing`: "Bash · Run the tests"), its context fill |
| `interns[]` | Its subagents at work, and those just done |
| `cwd`, `group`, `place` | Its folder, its group (a herdr space, a project), where it is in its host |
| `ticket`, `tickets` | Ticket keys read from its git branch ("DEMO-137") |

### `POST /api/hook`

The body is the JSON Claude Code gives a hook command on stdin, unchanged. The daemon understands
`SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `PreCompact`,
`SubagentStop`, `PermissionRequest`, `Notification`, `Stop`, `StopFailure` and `SessionEnd`, and ignores the
others. `transcript_path` says where the session's conversation is. The daemon reads it only if it is an absolute
local path, without `..`, to a regular file `projects/<project>/<session_id>.jsonl` in a Claude Code configuration
folder, with no link from `projects` down. Anything else is ignored, and the event still counts. Optional headers:

| Header | Meaning |
|---|---|
| `x-hameau-agent` | The id Hameau gave when it hired the session (`HAMEAU_AGENT_ID`), to match it with its terminal |
| `x-hameau-pane` | The terminal host's pane (`HERDR_PANE_ID`) |
| `x-hameau-pid` | Claude Code's process id |
| `x-hameau-at` | When the event happened, in nanoseconds: events sent in parallel are put back in order |
| `x-hameau-role`, `-team`, `-control`, `-manager`, `-mission` | [Declarations](declarations.md#1-the-environment-at-launch) from the environment |
| `x-hameau-host` | *1.1.* The application that starts the session and answers it (`HAMEAU_HOST`), UTF-8 bytes with line breaks removed. It changes what `SessionEnd`, `SessionStart` and a dead process do: see [Declarations](declarations.md#sessions-with-a-host-application) |

`hooks/hameau-hook.sh` is the reference sender, and `hooks/hameau-hook.mjs` is the same one for Windows: they never
block Claude Code (2 s cap, in the background, always exit 0) and only ever use the socket. Claude Code gives its
process id to a hook in `CLAUDE_PID`, under Windows too. Header values are UTF-8 bytes; an empty one is not sent.

## Actions

`POST /api/action` takes one `Action` as JSON and answers `{ "ok": true, "result": … }`. After an action, the
new state comes on `/api/events`. An action on an agent needs the matching capability in `agent.caps`, else
`400 readOnly`. An unknown agent gets `400 unknownAgent`.

### Proofs of actions

Each action takes its own proofs (server/action-proofs.ts); any other gets `403 forbiddenProof`, before it runs:

| Actions | Proofs |
|---|---|
| `focus`, `set_name`, `mark_seen`, `set_brand` | socket, token, session |
| `set_lang`, `hire`, `prompt`, `keys`, `hooks`, `rotate_token`, `village_login`, `village_logout`, `village_rename`, `village_scope`, `village_direct`, `missions_consent`, `missions_journal`, `missions_enable`, `missions_disable`, `missions_halt`, `missions_workspace_remove`, `missions_card_refuse` | socket, session |
| `missions_card_seen`, `missions_card_start`, `missions_workspace`, `missions_limits` | session |
| an action added later, until this table says otherwise | socket, session |

The sessions the missions launcher starts get, in `HAMEAU_SOCKET`, a transport of their own that takes hook events
only (`GET /api/health`, `POST /api/hook`; anything else is `404`). There, the `x-hameau-role`, `-team`, `-control`,
`-manager` and `-mission` headers are ignored: the event is taken, no declaration, for any session. `missions_enable` takes the socket for
`hameau missions enable`, which asks a person in a terminal. The daemon can't
tell a person from another program of the same account on the socket; a session started under a sandbox can't open
it, and a session without one asks the person before each command (plan mode).

### Acting on an agent

These are the actions a cockpit needs.

| Action | Body | Needs | Result |
|---|---|---|---|
| **Reply** to an agent | `{ "action": "prompt", "agent": "<id>", "text": "…" }` | `caps.prompt` | |
| **Interrupt** it | `{ "action": "keys", "agent": "<id>", "keys": ["esc"] }` | `caps.keys` | |
| **Pick an option** it offers | `{ "action": "keys", "agent": "<id>", "keys": ["2"] }` (a `key` from `GET /api/choices`) | `caps.keys` | |
| **Open its terminal** (bring it to the front) | `{ "action": "focus", "agent": "<id>" }` | `caps.focus` | |
| **Hire**: start a new Claude Code session | `{ "action": "hire", "cwd": "~/dev/project", "name": "fixer", "prompt": "…" }` | a terminal host | `{ "id": "<agent id>" }` |
| Rename it (Hameau's first name) | `{ "action": "set_name", "key": "<agent.nameKey>", "name": "Lou" }` | | |
| Mark a finished agent as seen | `{ "action": "mark_seen", "agent": "<id>" }` | | `{ "ok": <bool> }` |

Key names are the terminal host's (`esc`, `enter`, a digit). For `hire`, `cwd` must be an existing folder (`~`
allowed), `name` keeps letters, digits, spaces, `_`, `.` and `-` (at most 32 characters), and `prompt` is the
first message, sent once Claude Code is up. Without a reachable terminal host, `hire` fails with `502`.

```bash
# Reply to the first agent that waits for a human
AGENT=$(curl -s --unix-socket "$SOCK" http://localhost/api/state | jq -r '[.agents[] | select(.wait != null and .caps.prompt)][0].id')
curl -s --unix-socket "$SOCK" -X POST http://localhost/api/action -H 'content-type: application/json' \
  -d "{\"action\":\"prompt\",\"agent\":\"$AGENT\",\"text\":\"Yes, go ahead.\"}"
```

### Settings

| Action | Body | Result |
|---|---|---|
| Install or remove the hooks | `{ "action": "hooks", "install": true }` | `{ "installed", "backup" }` or `{ "installed": false, "removed" }` |
| Link to a team server | `{ "action": "village_login", "url": "https://…", "name": "…", "scope": { "include": ["~/dev"], "exclude": [] } }` | `{ "code", "uri" }`, see [Publication](publication.md#linking-a-machine) |
| Unlink | `{ "action": "village_logout", "link": "<id>" }` | |
| Folders a server may see | `{ "action": "village_scope", "link": "<id>", "scope": {…} }` | `{ "scope" }` |
| Rename the building there | `{ "action": "village_rename", "link": "<id>", "name": "…" }` | `{ "name" }` |
| Ticket keys, waits and consumption to that server | `{ "action": "village_direct", "link": "<id>", "direct": true }` | `{ "direct" }` |
| Missions: the consent wording | `{ "action": "missions_consent" }` | `{ "version", "text": { "fr", "en" } }` |
| Missions: accept them from that server | `{ "action": "missions_enable", "link": "<id or address>", "consent": 1 }` | `{ "on" }`, see [Missions](missions.md#turning-missions-on-on-the-machine) |
| Missions: stop accepting them | `{ "action": "missions_disable", "link": "<id or address>" }` | `{ "on": false }` |
| Missions: add or change an allowed folder | `{ "action": "missions_workspace", "link": "<id>", "path": "~/dev/x", "label": "…", "prefixes": ["DEMO"], "providers": ["claude"], "francois": false }` (with `"workspace": "<id>"` to change one) | `{ "workspace", "label" }` |
| Missions: remove a folder | `{ "action": "missions_workspace_remove", "link": "<id>", "workspace": "<id>" }` | |
| Missions: emergency switch | `{ "action": "missions_halt", "halted": true }` | `{ "halted" }` |
| Missions: local limits | `{ "action": "missions_limits", "sessions": 1, "cardsPerHour": 6, "refusals": 3 }` | `{ "limits" }` |
| Missions: refuse the card shown | `{ "action": "missions_card_refuse", "card": "<card id>" }` | `{ "refused" }`, see [the card](missions.md#the-card) |
| Missions: the card shown is in view, or not anymore (the Bureau) | `{ "action": "missions_card_seen", "card": "<card id>", "view": "<id this view drew for the card>", "visible": true }` | `{ "seen" }`: whether it is that card. Each view counts on its own: Start from a view works once the card has been in view there 2 s without interruption, counted from this |
| Missions: start the card shown (Windows, without Francois) | `{ "action": "missions_card_start", "card": "<card id>", "fingerprint": "<64 hex: plan.fingerprint of that card>", "view": "<the same view's id>" }` | `{ "started" }`: whether the launcher took it; what happens next arrives as statuses, see [the fingerprint](missions.md#the-fingerprint) |
| Missions: the local journal, newest first | `{ "action": "missions_journal", "link": "<id or address>" }` (`link` optional) | `{ "entries": [ { "at", "link", "mission", "ticket", "provider", "francois", "outcome", "code" } ] }` |
| End every browser session (new token) | `{ "action": "rotate_token" }` | |
| Name on the signs | `{ "action": "set_brand", "name": "…" }` | `{ "brand" }` |
| Interface language, every window | `{ "action": "set_lang", "lang": "en" }` | `{ "lang" }` |

`village_login` requires `url`: the daemon knows no server by default (`400 serverUrlMissing`). Only `https://`
is accepted, or `http://` on `localhost`, `127.0.0.1` or `[::1]` (`400 insecureVillage`). At least one folder
is required in `scope.include` (`400 scopeEmpty`).

Scope folders are absolute, or start with `~`. Under Windows they are written `C:\…`, `C:/…`, `~\…` or `~/…`, and
compared without case. Any other form (a network path, `C:folder`, a `.` or `..` segment) is refused by
`village_login` and `village_scope`: `400 scopeFolder`, with the folder in `params.path`. A session whose own
folder has such a form is never published.

## Errors

Every error is JSON (`ErrorResponse`):

```json
{ "error": "Lou est en lecture seule (session lancée hors d'un hôte que Hameau pilote)", "code": "readOnly", "params": { "first": "Lou" } }
```

`error` is a message for people (in French in version 1.0). **Clients rely on `code`**, which is stable, and on
`params` to word their own message. The status codes:

| Status | When |
|---|---|
| `400` | Invalid request or action (`code` says which) |
| `401` | Missing or refused proof (`unauthorized`, `tokenInvalid`, `sessionInvalid`, `codeInvalid`) |
| `403` | Refused `Host` or `Origin` (`forbiddenHost`, `forbiddenOrigin`), or a proof too weak for that action (`forbiddenProof`) |
| `404` | Unknown route, no transcript (`noTranscript`), or the Bureau in socket-only mode (`httpOff`) |
| `405` | `OPTIONS` (no CORS) |
| `413` | Body over its limit |
| `415` | JSON expected (`needsJson`) |
| `502` | The terminal host failed |

## Contract for a native client

A desktop app that shows the Bureau in a web view, or a native cockpit, should:

1. talk to the daemon over the socket only, never with the token over TCP. Under Windows, that is the
   [named pipe with its mutual proof](#the-windows-transport): nothing is sent before the daemon has proven itself;
2. to open the Bureau, call `POST /api/open` over the socket and load the returned `url` (it carries a
   one-time code in its fragment, never in a log);
3. read `GET /api/health` first and check that `protocol` starts with the major version it was written for;
4. follow `/api/events` rather than polling `/api/state`;
5. show no notification and no toast about the status of an agent that has a `host`: the application that answers
   it does.
