# Publication to a team server, version 1.1

How a daemon sends a thin snapshot of its sessions to a team server, so a team can see who is working, who waits
for a human, and, if each developer agrees, how much each ticket consumed. Hameau is the sending side. Any server
that implements the routes below is a team server; Plica is one.

Schemas: [`PublicBuilding`](schema/PublicBuilding.schema.json), [`PublicCosts`](schema/PublicCosts.schema.json),
[`DeviceStartResponse`](schema/DeviceStartResponse.schema.json), [`DeviceTokenRequest`](schema/DeviceTokenRequest.schema.json),
[`DeviceTokenResponse`](schema/DeviceTokenResponse.schema.json), [`MeResponse`](schema/MeResponse.schema.json).

## Principles

- **No default server.** The daemon knows no address. Nothing leaves the machine until the person links it to a
  server whose address they give (`hameau link <url>`, or the Bureau's settings).
- **The person chooses the folders.** Each link has a scope: only the sessions working in those folders are
  published there. A machine may be linked to several servers, each with its own scope. A git worktree counts as
  the same place in its repository's main checkout, wherever it was created, when that repository knows it
  (`.git/worktrees/<name>/gitdir` points back at it); an exclude covering where the worktree really is still wins.
- **Thin by design.** A building carries first names, statuses, coarse activities and context fill. Never a
  mission title, a path, a repository, a branch, a message, a prompt or terminal output. Identifiers are HMACs
  with a secret that never leaves the machine.
- **One way, by default.** The server never sends instructions back. It answers with a status, and `/v1/me` says
  what it accepts. The only exception is [missions](#missions): off on every link until the person turns them on,
  on the machine, for chosen folders. Even then the daemon pulls closed requests (a ticket key, a tool, an id), and
  nothing starts without a person confirming it on the machine.

## Transport

- `https://` only. `http://` is accepted only for a server on the same machine, under the literal names
  `localhost`, `127.0.0.1` or `[::1]`, for development.
- The daemon **follows no redirect** (a redirect could carry the token elsewhere, or to `http://`).
- After linking, every request carries `Authorization: Bearer <device token>`.
- All bodies are JSON (`content-type: application/json`).

| Method and path | Auth | Body | Answer |
|---|---|---|---|
| `POST /v1/device/start` | none | none | `DeviceStartResponse` |
| `POST /v1/device/token` | none | `DeviceTokenRequest` | `DeviceTokenResponse` |
| `GET /v1/me` | Bearer | | `MeResponse` |
| `POST /v1/building` | Bearer | `PublicBuilding` | any `2xx` |
| `POST /v1/costs` | Bearer | `PublicCosts` | any `2xx` |
| `GET /v1/missions`, `POST /v1/missions/{id}/status`, `POST /v1/capabilities` | Bearer | see [missions](missions.md#server-routes) | only when [missions](#missions) are on |

## Linking a machine

The device authorization flow of [RFC 8628](https://www.rfc-editor.org/rfc/rfc8628):

1. The daemon calls `POST /v1/device/start`. The server answers `device_code`, `user_code`, `verification_uri`
   (and optionally `verification_uri_complete`), `interval` and `expires_in` (seconds).
2. The daemon shows the `user_code` and the page, in the Bureau or in the terminal (`hameau link`). The page must
   be `https://`, or on the server's own origin when it runs on loopback. Anything else (`javascript:`, another
   host) is refused and the link fails with `badVerificationUri`.
3. The person signs in on the server's page and enters the code. The server decides who may approve.
4. Meanwhile the daemon calls `POST /v1/device/token` with `{ "device_code": "…" }` every `interval` seconds
   (at least 2). Until approval the server answers `{ "error": "authorization_pending" }`, or `slow_down` (the
   daemon then waits 5 more seconds each time). `expired_token`, `access_denied` or any other error ends the
   attempt. Approved: `{ "token": "…" }`.
5. The daemon keeps the token (mode 0600, never logged, never sent anywhere but this server) and asks `/v1/me`.

```bash
hameau link https://team.example --include ~/dev/client-x --exclude ~/dev/client-x/hr --name "Lou's desk"
```

To unlink, the daemon forgets the token. Before that it sends zeros for the consumption figures it sent (see
below), so the server can drop them.

## `GET /v1/me`

What the server says about the account, and what it accepts. Asked after linking, then every 10 minutes.

```json
{
  "login": "lou",
  "account": { "label": "Team plan", "url": "https://team.example/account" },
  "ticketPrefixes": ["DEMO", "HAM"],
  "costs": 1,
  "validUntil": 1767225600000
}
```

| Field | Meaning |
|---|---|
| `login` | The account's name, shown in the Bureau |
| `account.label` | A short label of the server's choice, shown as is (one line, cut to 60 characters) |
| `account.url` | The account's page on the server, shown as a link (`https://` only) |
| `ticketPrefixes` | The ticket prefixes (Jira project keys) the server knows. A ticket key is sent only when its prefix is here. Absent or empty: no ticket is ever sent |
| `costs` | `1`: the server takes `POST /v1/costs` version 1. Absent: no consumption is sent |
| `validUntil` | Until when (ms) this answer may be used while the server can't be reached. The daemon caps it at 7 days |
| `missions` | Since 1.1. `1`: the server serves [missions](missions.md) version 1. Absent: the daemon never asks for missions |
| `owner` | Since 1.1. An opaque, stable id of the account (`^[A-Za-z0-9_-]{16,64}$`), never an e-mail or a login. Used by missions only |

The daemon **never interprets a plan, a trial or a limit**: Hameau locks nothing. A `401` means the token was
revoked, and the daemon forgets what it knew. Other errors keep the last good answer.

## `POST /v1/building`

One building is one daemon, as published to one link. The daemon sends it when something changes (at most every
3 seconds) and at least every 30 seconds as a heartbeat. The server replaces the previous snapshot of that device.

```json
{
  "v": 1,
  "name": "Lou's desk",
  "at": 1767225600000,
  "agents": [
    {
      "id": "Zk3v1sQ0bq2c9XyA",
      "first": "Paulette",
      "status": "working",
      "pinned": false,
      "control": "piloted",
      "activity": "test",
      "context": 0.42,
      "interns": [{ "id": "m4Hq0e7ZbVb2Kk1s", "first": "Lucien", "finished": false }],
      "team": "p9QeL3x0aV7n2c8T",
      "manager": "Qw8e7r6t5y4u3i2o"
    }
  ]
}
```

| Field | Meaning |
|---|---|
| `v` | `1`. The server refuses unknown fields; a new field means a new `v` |
| `name` | The building's name in that server, chosen by the person. By default a neutral one ("Atelier K7QM"), never the machine's or the account's name |
| `at` | The daemon's clock when the snapshot was taken (ms) |
| `agents[].id` | `HMAC(link secret, agent id)`, 16 characters: stable while the agent lives, never a session or pane id, and different for each link |
| `first` | The first name Hameau gave it |
| `status` | `idle`, `working`, `blocked`, `done`, `unknown` |
| `pinned`, `control` | An orchestrator; `piloted`, `observed` or `free` |
| `activity` | A coarse word for what it does: `read`, `search`, `write`, `test`, `git`, `build`, `web`, `mcp`, `ask`, or `null` |
| `context` | Context fill from 0 to 1, or `null` |
| `interns` | Its subagents: an HMAC id, a first name, finished or not |
| `team` | `HMAC(team name)`, never the name: the server labels teams itself |
| `manager` | The published id of the orchestrator that pilots or watches it, when that one is published too |

### The "direct" option

Off by default, per link, turned on by the person in the Bureau. When it is on, an agent whose git branch holds
a ticket key with an accepted prefix also carries:

| Field | Meaning |
|---|---|
| `ticket` | The key ("DEMO-137"), never the branch name |
| `wait` | Why it waits for a human (`permission`, `decision`, `review`) and since when (ms), or `null` |
| `activeAt` | Its last activity, rounded down to 5 minutes |

### Ticket keys

A ticket key is found in a branch name with this pattern, which a server should use to check keys too:

```
(?<![A-Z0-9])([A-Z][A-Z0-9_]{1,19}-\d{1,7})(?!\d)
```

The branch name is upper-cased first, and every match counts, in order. Because a prefix may hold underscores, a
match also stands for what follows each underscore when that is still a valid prefix: `feat_demo-12` gives
`FEAT_DEMO-12`, then `DEMO-12`. The first candidate whose prefix the server accepts is sent. A prefix is a letter
then letters, digits or underscores, 2 to 20 characters in all; the number has 1 to 7 digits.

### Limits

The daemon respects them; a server should enforce them.

| Limit | Value |
|---|---|
| Agents per building | 64 |
| Interns per agent | 16 |
| `name` | 40 characters |
| `first` | 24 characters |
| Interval between two sends | 3 seconds at least |
| Body | 32 KiB |

### Answers

| Status | What the daemon does |
|---|---|
| `2xx` | Done |
| `401` | Stops for 10 minutes and tells the person to link the machine again |
| `429` | Waits `Retry-After` seconds (10 by default) |
| other | Shows the status in the settings (never the payload) and waits 30 seconds |

## `POST /v1/costs`

Consumption per ticket and per day, sent only when all of these hold: the "direct" option is on (confirmed under
its current wording), `/v1/me` says `costs: 1` and gives some prefix, and the ticket's prefix is accepted. Read
locally from the Claude Code transcripts in the link's folders.

```json
{ "v": 1, "days": [{ "ticket": "DEMO-137", "day": "2027-01-08", "cents": 412, "unpriced": 0, "tokens": 1830000, "minutes": 95 }] }
```

| Field | Meaning |
|---|---|
| `ticket` | Ticket key with an accepted prefix |
| `day` | UTC day, `YYYY-MM-DD` |
| `cents` | API-equivalent amount in US cents (public token prices), for the models whose price is known |
| `unpriced` | Tokens of models without a known price (not in `cents`) |
| `tokens` | Every token: input, output, cache writes and reads |
| `minutes` | Active minutes: time at least one agent worked on that ticket on this machine, at most 5 minutes counted per silence, never time waiting for a person, at most 1440 |

- **Running totals**: the daemon sends the whole figure of a day each time; the server **replaces** its figure
  for that machine, ticket and day, and never adds.
- Today and the days before, up to 7 days in all. At most 100 entries per body, 16 KiB.
- **Withdrawal by zeros**: when a figure must no longer be kept (folders or prefixes narrowed, option turned off,
  link removed), the daemon sends that key with every number at 0. The server deletes it.
- At most one send per minute, and at least every 30 minutes while there is something to say.
- Never per session, never a model name, a path, a branch or anything from the conversation.

| Status | What the daemon does |
|---|---|
| `2xx` | Done |
| `429` | Waits `Retry-After` seconds (60 by default) |
| `404`, `405` | Waits an hour (a server that does not take them after all) |
| other | Waits 10 minutes |

## Missions

Since 1.1, and **off by default**. Specified, not implemented yet: a daemon reports publication `1.0` until it
serves missions, and a 1.0 daemon never asks for them. A server that says `missions: 1` in `/v1/me` may ask a person's own machine to
start an agent session on a Jira ticket. The machine takes such requests only on a link where the person turned
missions on, on the machine, for folders they picked. The full contract is [the missions spec](missions.md); what it
changes here:

- **Still outbound only.** The daemon pulls requests with `GET /v1/missions`, over `https://` only (no loopback
  exception). Nothing listens.
- **Closed requests.** A request holds an id, a workspace id the machine issued, a ticket key, a tool among
  `claude`, `codex`, `grok`, a Francois yes/no, a date and the requester's opaque id. Never a prompt, a path, a
  branch, a mode or an argument.
- **A person confirms on the machine**, on a card built from local data. Refused, ignored or expired: nothing starts.
- **New data leaves the machine, with consent**: for each folder allowed for missions, a label the person chose, the
  accepted ticket prefixes, the available tools and whether Francois is allowed (`POST /v1/capabilities`). Never the
  folder's path or name. And the status of each request, as a code (`received`, `refused` + `declined`…), never
  output, a path or a branch.
- **What remains possible** is written in the spec's [residual risks](missions.md#residual-risks): the ticket's text
  and the repository's instruction files can steer the agent, and a compromised server can propose a plausible
  launch that a person accepts.

## What a server must not expect

- **No push from the server.** Viewers of a village are the server's business: the daemon never serves them.
  Missions don't change this: the daemon pulls them, and only once the person turned them on.
- **No identity of the machine.** The device is known by its token. The server may ask the person to name it
  when they approve the code.
- **No retry storm.** Every failure backs off; nothing is queued while offline (the next snapshot replaces it).

## Checking a server

`conformance/fake-server.ts` implements this spec in a few dozen lines and validates every request it gets;
`conformance/publication.test.ts` links a real daemon to it. A server implementation can run the same daemon
against itself:

```bash
node conformance/fake-server.ts 8787           # or your own server
hameau link http://127.0.0.1:8787 --include ~/dev
```
