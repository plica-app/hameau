# Missions, version 1.0

> **Status: specified, not implemented.** No version of Hameau, Francois or Plica serves missions yet. This document
> is the contract the three projects implement (epic PLIC-19, ticket MI-0). Until a release says otherwise, the
> publication protocol stays one way, as [publication.md](publication.md) describes it.
>
> **V1 scope (Antoine's decision): Windows only, Claude Code only. Codex and Grok are excluded, with or without
> Francois.** What this document says of Codex and Grok applies to a later version. / **Périmètre V1 (décision
> d'Antoine) : Windows seulement, Claude Code seul ; Codex et Grok sont exclus, avec ou sans Francois.** Ce que ce
> document dit de Codex et Grok vaut pour une version ultérieure.

## Résumé en français

Une **mission** est une demande, faite depuis un serveur d'équipe (Plica), de démarrer une session d'agent
(Claude Code, Codex ou Grok) sur un ticket Jira, **sur la machine du demandeur**, avec ou sans Francois.

Démarrer un agent sur un ticket, c'est exécuter du code sur ce poste. Cette spec ne promet donc pas « aucune
exécution ». Elle promet trois choses :

- **qui** peut provoquer un lancement : le propriétaire de la machine, depuis son propre compte, sur une machine où
  il a activé l'option en local ;
- **ce qu'il peut choisir** : presque rien. Une demande ne porte que six champs fermés et un identifiant opaque :
  un dossier désigné par un identifiant émis par la machine, une clé de ticket, un outil parmi trois, avec ou sans
  Francois, une date. Jamais de prompt, de chemin, de branche, de mode, de modèle, de compte ni d'argument ;
- **qu'aucun lancement n'a lieu**, et qu'aucun code du dépôt ne tourne au lancement, **sans qu'un humain devant la
  machine ait vu exactement ce qui va se passer**, sur une carte affichée par le composant qui lance. On lance ce
  qui a été affiché (empreinte), sinon rien.

Le sens unique de la publication reste vrai par défaut : rien ne change tant que la personne n'a pas activé les
missions, en local, pour une liaison et des dossiers précis. La machine **tire** les demandes en HTTPS ; rien de
nouveau n'écoute. Elle ne renvoie que des statuts codés, jamais une sortie, un chemin ou une conversation.

Ce qui reste possible, et qu'on assume (détail en [Risques résiduels](#residual-risks)) : le texte d'un ticket et les
fichiers `CLAUDE.md` / `AGENTS.md` du dépôt peuvent orienter l'agent (R1) ; un serveur compromis peut proposer des
lancements plausibles qu'un humain accepte (R2) ; en mode écriture, Codex et Grok exécutent ce que leur sandbox
autorise (R3) ; sans François, chaque commande, chaque modification de fichier et chaque accès au web de Claude Code te demande
ton accord, même si une de tes règles « autoriser » de `~/.claude` l'autoriserait, ses outils de lecture restent dans le
worktree, et ce que tu approuves s'exécute avec tes droits (R4) ; reprise à la main, la session est une session ordinaire,
sans ces règles (R5).

Le reste du document est en anglais, comme les autres specs du protocole : modèle de menace, invariants, protocole
HTTP, contrat Hameau ↔ Francois, carte de confirmation et empreinte, questions ouvertes.

## Contents

- [Terms](#terms)
- [Threat model](#threat-model)
- [Invariants](#invariants)
- [Residual risks](#residual-risks)
- [Versions and negotiation](#versions-and-negotiation)
- [Turning missions on, on the machine](#turning-missions-on-on-the-machine)
- [Server routes](#server-routes)
- [The mission request](#the-mission-request)
- [Time, replay and local limits](#time-replay-and-local-limits)
- [Statuses](#statuses)
- [The confirmation card and the fingerprint](#the-confirmation-card-and-the-fingerprint)
- [Launching](#launching)
- [Hameau and Francois: `mission.offer`](#hameau-and-francois-missionoffer)
- [Revocation and kill switches](#revocation-and-kill-switches)
- [Journals](#journals)
- [Open questions](#open-questions)

## Terms

| Term | Meaning |
|---|---|
| **Server** | A team server the machine is linked to ([publication](publication.md)). Plica is one |
| **Link** | One machine ↔ server pairing: a device token (`hmu_…` in Plica), a local secret, a scope |
| **Owner** | The server account that approved the link. The server gives an opaque id for it in `GET /v1/me` |
| **Workspace** | A local folder the person allowed for missions on one link. The server only knows its opaque id |
| **Mission** | One request: start a session on this ticket, in this workspace, with this tool |
| **Launcher** | The component that shows the card and starts the session: Hameau (without Francois) or Francois (with it) |
| **Card** | The confirmation the launcher shows before anything starts |
| **Plan** | Every parameter of a launch, resolved on the machine. Its hash is the **fingerprint** |

## Threat model

### Who we defend against

| | Threat |
|---|---|
| **M1** | The server is compromised, its database is stolen, or one of its employees is malicious |
| **M2** | A web session on the server is stolen, or the server's web application has an XSS |
| **M3** | A malicious member of an organisation the person belongs to on the server |
| **M4** | A device token (`hmu_…`) is stolen |
| **M5** | Anyone who can write or comment a Jira ticket (prompt injection) |
| **M6** | Anyone who can push to the repository: git hooks, `.claude/settings.json`, `.mcp.json`, Codex or Grok configuration, `CLAUDE.md`, `AGENTS.md` |
| **M7** | Replay, old requests, bursts, and card harassment meant to win a click out of weariness |
| **M8** | Another account of the machine impersonating Francois's pipe or socket |

**Out of scope**, as for the rest of Hameau ([security](../en/security.md#what-this-doesnt-protect-against)): a
malicious program running under the person's own account (it can already start any agent it likes), root and
administrators, the supply chain of the agent CLIs and of npm, and claude.ai's Remote Control.

### What stops each threat

Tickets: MI-1 (PLIC-21) server data, permissions, machine API, expiry, limits · MI-2 (PLIC-22) server audit and
CSP · MI-3 (PLIC-23) server "New mission" screen · MI-4 (PLIC-24) Hameau opt-in, workspaces, capabilities · MI-5
(PLIC-25) Hameau fetch, validate, route · MI-6 (PLIC-26) spike: repository neutralisation and sandbox per tool and
OS · MI-7 (PLIC-27) Hameau launch without Francois · MI-8 (PLIC-28) Francois receives `mission.offer` · MI-9
(PLIC-29) Francois policy for remote origins · MI-10 (PLIC-30) adversarial tests · MI-11 (PLIC-31) security review
· MI-12 (PLIC-32) end-to-end trial and activation.

MI-10 tests every line of this table and MI-11 reviews it; they are not repeated in each row.

| Threat | What stops it | Implemented by | What is left |
|---|---|---|---|
| **M1** server compromised | It can only send the closed request of [invariant 2](#invariants): no text, path, mode, argument. Everything else is resolved on the machine (3). Nothing happens on a link or folder the person did not turn on locally (4). Every launch needs a human in front of the machine, on a card the launcher builds from local data only, launched by fingerprint (5). Read-only ceiling (7). The machine decides expiry, replay, caps and lockout (9). Requests for another account are refused (8) | MI-4, MI-5, MI-7, MI-8, MI-9; MI-6 for (6) and (7) | **R2**: it can still propose a plausible launch that a person accepts |
| **M2** stolen web session, XSS | Same barriers as M1: the server has no more power than the request it can send. On the server: CSP, audit, durable limit of 20 requests per hour and per user, the screen sends only ids | MI-2, MI-3, MI-1 (limiter on PLIC-16); machine side as M1 | **R2** |
| **M3** malicious org member | The server only lets a user target their own machines (8) and shows capabilities to the owner only (13). The machine compares the request's `requester` with the owner it pinned when missions were turned on, and refuses otherwise | MI-1, MI-4 (pins the owner), MI-5 (compares) | Nothing beyond M1 |
| **M4** stolen device token | The device token can read the device's pending missions (ids and ticket keys) and post statuses, which only move forward. It **cannot create a mission**: creation needs the owner's web session (MI-1). It cannot change what the machine allowed: capabilities it posts don't widen anything on the machine, where the workspace table lives. Revocation stops it (10) | MI-1, MI-4, MI-5 | A thief can make the server display wrong statuses or capabilities |
| **M5** Jira author | The server never relays ticket text (2). Without Francois there is no brief: a fixed local template holds the key only (3). With Francois, Francois reads the ticket with its own credentials and wraps it as untrusted data, with its author and last-modified date (5). Read-only ceiling (7). No Jira writes (14) | MI-7, MI-8, MI-9 | **R1**: the text can still steer the agent inside what read-only allows. **Not stopped, limited** |
| **M6** repository pusher | At launch, git runs with hooks off, no filters, no LFS smudge, no submodules, no fetch; an existing branch is refused (6). The repository's settings, hooks and MCP servers are disabled per tool (list from MI-6). The card shows the commit that will be used | MI-6, MI-7, MI-8, MI-9 | **R1** (`CLAUDE.md`, `AGENTS.md` are read as text) and **R3** (write mode). **Not stopped, limited** |
| **M7** replay, bursts, fatigue | Ids already seen are refused, kept on disk 24 h. Expiry counted from local receipt, clock skew bounded. One card at a time, N cards per hour, lockout after K refusals. Refuse is the default button, Start needs a deliberate click after a delay. Durable server limiter | MI-5, MI-7, MI-8, MI-1 | A determined server can still show up to N cards an hour until lockout |
| **M8** Francois impersonated | Before sending anything, Hameau checks that the process serving the pipe (Windows) or the socket and its folder (macOS, Linux) belong to the current user (15). Francois ignores any mode, prompt or folder the caller sends; the folder only selects a project Francois already knows | MI-5, MI-8, MI-9 | Nothing beyond the same-account limit, which is out of scope |

## Invariants

Every ticket respects them. They are numbered as in the epic.

1. **Outbound only.** The daemon pulls requests over HTTPS. Nothing new listens: no port, listener, WebSocket or
   inbound path. A link whose address is `http://` never gets missions, **loopback included** (the publication
   protocol's development exception does not apply).
2. **No free text from the server.** A request holds exactly the fields of [the mission request](#the-mission-request).
   The schema is strict: an unknown field, a wrong type or a size out of bounds is a refusal. A request never
   carries a prompt, brief, path, branch, argv, environment, model, account, profile or permission mode.
3. **Everything is resolved on the machine**: the folder (workspace id → path, from the local table), the account,
   model and mode, the branch (derived from the ticket key), the ticket's text (Francois reads it with its own
   Jira credentials; without Francois there is no brief, only a fixed local template holding the key).
4. **Local opt-in, off by default**, per link and per folder, turned on only on the machine. Existing links gain
   nothing without a local action. The server can neither turn it on nor widen the list. A workspace id is an HMAC
   of the folder with the link's secret and is only valid on that link.
5. **One human confirmation, in the component that launches**: Francois's card with Francois, the Bureau's card
   without. The launcher resolves every parameter once, shows them, and launches exactly what it showed
   ([fingerprint](#the-fingerprint)); any difference is a refusal. Refusal, absence or expiry: nothing starts.
6. **The repository runs nothing at launch.** For every session of remote origin: git with hooks neutralised
   (`core.hooksPath` pointing to an empty folder), no filters, no LFS smudge, no submodules; no fetch, the local
   commit shown on the card is used; an existing branch is refused; the repository's settings, hooks and MCP
   servers are disabled for each tool (exact list per tool: MI-6). `CLAUDE.md` and `AGENTS.md` can still be read as
   text (R1; without Francois, Claude Code doesn't load them by itself). This is about **launch**: once the session runs, the agent works under the ceiling of invariant 7.
7. **Permission ceiling, read-only by default**, whatever the project's setting: Claude `plan`, Codex and Grok in a
   read-only sandbox. The person widens it afterwards, locally, inside the session. Never `auto`, `acceptEdits`,
   `bypassPermissions`, `DangerFullAccess`, sandbox `off` or `--always-approve`. Profile `extraArgs` are ignored.
   Claude Code's plan mode alone is not what keeps a file from being written without the person (it may hand a write
   to its permission classifier): without Francois, every file edit asks the person, in plan and in the modes they
   widen to, `acceptEdits` included; so does every web access, and Claude Code's reading tools stay in the worktree (exceptions: R4)
   ([matrix](missions-launch-matrix.md#only-the-listed-tools-run-without-asking-claude-code-v8)).
8. **Only one's own machines (V1).** The server refuses to target a machine that is not the requester's. The daemon
   compares the request's `requester` with the owner it pinned. This only protects against an honest but buggy
   server; the real barrier is the local confirmation.
9. **Time and caps are decided by the machine**: [expiry and clock skew](#expiry-and-clock-skew),
   [ids already seen](#ids-already-seen), [local caps and lockout](#local-caps-and-lockout). The server also
   limits each user to 20 requests per hour, with a durable limiter (PLIC-16).
10. **Revocation and kill switches.** Revoking the machine, turning the option off or removing a folder cancels the
    pending requests. The server has a switch per organisation, the machine has its own
    ([details](#revocation-and-kill-switches)).
11. **Traceability.** The server keeps an audit log (who, what, when, machine, IP). The daemon keeps a local journal
    (every request, its outcome and why). A `GET` never consumes a mission. Statuses only move forward.
12. **Coded returns only**: [statuses](#statuses) and codes. Never output, path, branch or conversation.
13. **Capabilities are announced only after the opt-in**: per workspace, a label chosen locally, the accepted ticket
    prefixes and the available tools. This is new data leaving the machine: explicit consent, described in the
    [publication spec](publication.md#missions). Only the owner of the machine sees it, never shared organisations.
14. **No Jira writes** when a session of remote origin starts (no transition, no worklog), unless a local setting
    explicitly allows it.
15. **Francois's pipe is checked.** Before sending an offer, Hameau checks that the pipe's server (or the socket)
    belongs to the current user. Francois ignores any mode, prompt or folder the caller provides.

## Residual risks

Assumed, and written in the public documentation (SECURITY.md, the security and team server pages).

- **R1, the agent can be steered.** Ticket content (M5) and the repository's instruction files (`CLAUDE.md`,
  `AGENTS.md`) reach the model. Mitigation: read-only by default, widened only locally by the person, brief tagged
  as untrusted data. The risk is not eliminated.
- **R2, a compromised server can propose plausible launches**, and a person may accept one. Mitigation: explicit
  card built from local data, local caps, lockout after refusals, audit. Any future automatic acceptance will
  require requests signed by the person (passkey): not in V1.
- **R3, write mode.** Once the person widens a Codex or Grok session to writing, the tool runs without asking the
  commands its sandbox allows. MI-6 must prove, OS by OS, that the sandbox is really enforced; otherwise write mode
  stays forbidden for remote sessions on that OS.
- **R4, the person's own rules, and the commands they approve.** Without Francois, a session has only the Claude Code
  tools the launcher lists. Those that run a command, edit a file, reach the web or start more work (a subagent, a
  workflow, a skill) ask the person each time, whatever their own allow rules or hooks say; the worktree tools and
  those that reach another session or a service, or run something later, are refused; Read, Grep and Glob are held to the
  worktree, the session's own files and what Claude Code loads from the person's configuration folder (their `CLAUDE.md`,
  `skills`, `rules`, `commands`, `agents`, and `plugins` without what plugins store), and Claude Code's memory of the repository is off (rules the
  launcher gives on the command line: [matrix](missions-launch-matrix.md#only-the-listed-tools-run-without-asking-claude-code-v8)). What the
  session reads in the worktree still goes to the model's provider, as in any session. A command or an edit the person approves runs with their rights and can do anything they
  can, a command that gives git another configuration or an edit of a file under `.git` included: the session's git environment is a second barrier, not a promise
  about approved commands. A tool a later version of the CLI adds, or a managed policy that keeps only its own
  permission rules, is not covered until proved. With Francois, and for the other tools, the person's own rules
  apply. Only a request the terminal was seen to show in full asks; the rest is refused without asking
  ([matrix](missions-launch-matrix.md#a-request-the-terminal-cant-show), with what it can't cover). A file may be taller than the window: the person scrolls up to read it.
  If the terminal still says that something isn't shown, they scroll up to read it or answer No: "Yes" would run it. The card says so.
- **R5, a session resumed by hand.** The launcher's rules are arguments and an environment of the process it starts;
  Claude Code doesn't keep them with the conversation. `claude --resume` typed by the person (the command Claude Code
  itself prints when it exits), or a new `claude` in the worktree, is an ordinary session, outside the mission's frame:
  their allow rules apply (one saved with "don't ask again" during the mission included), and the repository's settings and
  hooks load without a question, since the person trusts this repository: a mission starts only where they already do
  ([matrix](missions-launch-matrix.md#resumed-by-hand)). Not prevented, stated on the card.

## Versions and negotiation

Missions are a fourth part of the protocol, with their own version, **1.0**. They extend the publication protocol,
which moves to **1.1** (minor: one route group and two optional `/v1/me` fields added; nothing a 1.0 server or
daemon relies on changes).

`GET /v1/me` (see [publication](publication.md#get-v1me)) gains two optional fields:

| Field | Meaning |
|---|---|
| `missions` | `1`: the server serves the routes below, version 1. Absent or another value: the daemon never asks for missions and sends no capabilities |
| `owner` | The owner's opaque id, `^[A-Za-z0-9_-]{16,64}$`. Stable for the account, never an e-mail or a login |

- The daemon only asks for missions when **all** hold: the link is `https://`, the person turned missions on for
  this link locally, the last good `/v1/me` says `missions: 1`, and its `owner` equals the pinned one.
- Every body of this spec carries `"v": 1`. A response with another `v` is ignored whole, and the Bureau says the
  server speaks a newer missions protocol. The daemon never downgrades.
- A breaking change means `missions: 2` in `/v1/me` and `"v": 2` in bodies. A daemon that only knows 1 asks for
  nothing. Adding a status, a refusal code or a field to a body is breaking too: bodies are strict.
- Between Hameau and Francois, the CLI protocol version stays the same: [adding a method is not breaking](#detecting-support).

## Turning missions on, on the machine

Implemented by MI-4. Missions are off on every link, existing or new, until the person turns them on in the Bureau
(**Settings → My villages → Missions**) or with the `hameau` command, on the machine. No route of the publication
protocol changes them.

Per link:

- **On / off.** Turning it on **pins the owner**: the `owner` of the current `/v1/me`. A later `/v1/me` with another
  owner turns missions off for the link and alerts the person (the link now belongs to someone else). Links made
  before this version are pinned at this moment, not at pairing.
- **Workspaces.** Each one is a folder the person picks, inside the link's publication scope, never a network
  folder (same rules as [`shared/scope.ts`](../../shared/scope.ts)). For each: a **label** (1 to 40 characters,
  one line, chosen by the person; the default is neutral, "Workspace 1", never the folder's name), the **ticket
  prefixes** it accepts (at least one), the **tools** it accepts (`claude`, `codex`, `grok`, among those installed),
  and whether **Francois** may receive its missions.
- **Consent.** Turning missions on shows what will leave the machine (labels, prefixes, tools, Francois yes/no) and
  what a request can and cannot do, including R1 to R4. The consent is tied to that wording: a new wording asks
  again, as for the "direct" option.

### Workspace ids

```
workspace = base64url( HMAC-SHA256( link secret, "hameau-missions/1 workspace\n" + pathKey(folder) ) )[0..22]
```

- `link secret` is the link's existing local secret (the one of the public agent ids). The prefix separates the two
  uses: no workspace id can equal an agent id.
- `pathKey(folder)` is the comparison key of [`shared/scope.ts`](../../shared/scope.ts), so `E:\Dev` and `e:/dev/`
  give the same id.
- The first 22 characters of the base64url form, without padding (132 bits).
- The daemon keeps the table `workspace → folder` per link and **only looks ids up in it**. A request never names
  a folder; an id not in the table, or in another link's table, is refused (`workspace`).

## Server routes

Same transport as the publication protocol: `https://` only (no loopback exception), no redirect followed, the
device token as `Authorization: Bearer`, JSON bodies.

| Method and path | Body | Answer |
|---|---|---|
| `GET /v1/missions` | | `{ "v": 1, "missions": [ … ] }` |
| `POST /v1/missions/{id}/status` | `{ "v": 1, "status": "…", "code": "…" }` | any `2xx` |
| `POST /v1/capabilities` | `{ "v": 1, "workspaces": [ … ] }` | any `2xx` |

### `GET /v1/missions`

The missions addressed to this device that the daemon has not acknowledged yet (no status received for them),
oldest first. **A `GET` changes nothing on the server**: a mission stays listed until the daemon posts a status for
it, or until the server expires it.

```json
{
  "v": 1,
  "missions": [
    {
      "id": "Yq0f7Xb2LmN4pR8sT1uV",
      "workspace": "k3Jx9QwErTyUiOpAsDfGhJ",
      "ticket": "DEMO-137",
      "provider": "claude",
      "francois": false,
      "createdAt": 1767225600000,
      "requester": "u_8Hq2Lm4Np6Rt"
    }
  ]
}
```

| Limit | Value |
|---|---|
| Missions per response | 4 at most |
| Body | 4 KiB at most |
| Asking | every 20 seconds while missions are on for the link, never more often |

- The daemon reads at most 4 KiB and stops. A body over 4 KiB, more than 4 missions, or a top level that doesn't
  match the schema below is **ignored whole**: no mission of it is looked at, the daemon journals `response` and
  waits 5 minutes. An honest server never sends one.
- A mission that fails [validation](#validation) is refused on its own; the others in the response go on.
- `401`: as in publication (the token was revoked: [revocation](#revocation-and-kill-switches)). `404` or `405`: the
  server doesn't serve missions after all, wait an hour. `429`: wait `Retry-After` (60 s by default, 20 s at
  least). Other errors: wait 60 s. Nothing is queued while offline.

Response schema (draft-07):

```json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["v", "missions"],
  "properties": {
    "v": { "const": 1 },
    "missions": { "type": "array", "maxItems": 4, "items": { "type": "object" } }
  }
}
```

Each item is then checked alone against [the mission request](#the-mission-request) schema.

### `POST /v1/missions/{id}/status`

`{id}` is the mission's id, already validated (so safe in a path). Body:

```json
{ "v": 1, "status": "refused", "code": "declined" }
```

```json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["v", "status"],
  "properties": {
    "v": { "const": 1 },
    "status": { "enum": ["received", "pending", "accepted", "refused", "started", "finished", "failed"] },
    "code": { "type": "string", "pattern": "^[a-z][a-z_]{1,31}$" }
  }
}
```

`code` is required with `refused` and `failed`, and forbidden otherwise. The values are in [Statuses](#statuses).
The server must refuse a status that doesn't move forward with `409`. Body 256 bytes at most.

| Answer | What the daemon does |
|---|---|
| `2xx` | Done |
| `409` | Journals it, never retries: the server already has a later status |
| `404` | Journals it (the server forgot the mission) |
| `401` | As for `GET` |
| `429`, other | Retries with backoff (20 s, 1 min, 5 min) until 15 minutes after local receipt, then gives up. Nothing on the machine waits on a status |

### `POST /v1/capabilities`

What the person allowed on this link, so the server's screen can only offer launches the machine would take. Sent
only when `/v1/me` says `missions: 1`. **Full replacement**: the server forgets what it had for this device.

```json
{
  "v": 1,
  "workspaces": [
    { "id": "k3Jx9QwErTyUiOpAsDfGhJ", "label": "Client X API", "prefixes": ["DEMO"], "providers": ["claude", "codex"], "francois": true }
  ]
}
```

```json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["v", "workspaces"],
  "properties": {
    "v": { "const": 1 },
    "workspaces": {
      "type": "array",
      "maxItems": 16,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["id", "label", "prefixes", "providers", "francois"],
        "properties": {
          "id": { "type": "string", "pattern": "^[A-Za-z0-9_-]{22}$" },
          "label": { "type": "string", "minLength": 1, "maxLength": 40, "pattern": "^[^\\u0000-\\u001f\\u007f]+$" },
          "prefixes": { "type": "array", "minItems": 1, "maxItems": 16, "uniqueItems": true, "items": { "type": "string", "pattern": "^[A-Z][A-Z0-9]{1,9}$" } },
          "providers": { "type": "array", "minItems": 1, "maxItems": 3, "uniqueItems": true, "items": { "enum": ["claude", "codex", "grok"] } },
          "francois": { "type": "boolean" }
        }
      }
    }
  }
}
```

- Body 8 KiB at most. Sent when it changes, when missions are turned on, and at least every 6 hours while on.
- **Withdrawal**: turning missions off, or removing the link's last workspace, sends `"workspaces": []`. The server
  deletes what it had. A lockout ([below](#local-caps-and-lockout)) sends it too.
- Only the owner of the device sees these on the server, never the organisations the device is shared with (MI-1).
- `francois: true` means the person allows it **and** Francois answers with mission support at that moment.
- `providers` lists only the tools a request would really launch: installed, and launched by Hameau on this platform
  (V1: Claude Code under Windows), or by Francois for a workspace announced with it (today: Claude Code). A
  workspace left with none is not sent.
- Answers: as `POST /v1/costs` in publication (`2xx` done, `429` `Retry-After`, `404`/`405` wait an hour, other wait
  10 minutes).

## The mission request

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "MissionRequest",
  "type": "object",
  "additionalProperties": false,
  "required": ["id", "workspace", "ticket", "provider", "francois", "createdAt", "requester"],
  "properties": {
    "id": { "type": "string", "pattern": "^[A-Za-z0-9_-]{16,64}$" },
    "workspace": { "type": "string", "pattern": "^[A-Za-z0-9_-]{22}$" },
    "ticket": { "type": "string", "pattern": "^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,6}$" },
    "provider": { "enum": ["claude", "codex", "grok"] },
    "francois": { "type": "boolean" },
    "createdAt": { "type": "integer", "minimum": 1, "maximum": 9007199254740991 },
    "requester": { "type": "string", "pattern": "^[A-Za-z0-9_-]{16,64}$" }
  }
}
```

| Field | Meaning |
|---|---|
| `id` | Opaque, chosen by the server, unique per device. Used in the status path |
| `workspace` | An id the machine announced on this link |
| `ticket` | A Jira key. Stricter than the [publication pattern](publication.md#ticket-keys): no `_`, prefix of 2 to 10, no leading zero. Prefixes with `_` can't be used for missions in V1 |
| `provider` | The tool |
| `francois` | `true`: the mission goes to Francois, which shows the card and launches. `false`: the Bureau does |
| `createdAt` | The server's clock when the person asked (ms, integer) |
| `requester` | The opaque id of the account that asked. It must equal the owner pinned on this link |

**`requester` is a seventh field** next to the six of the epic's invariant 2: it is how invariant 8 is checked on
the machine. It is an opaque id, not free text ([open question 1](#open-questions)).

### Validation

In this order; the first failure decides. The daemon never shows a card for a refused request.

| Check | Refusal code | Status sent |
|---|---|---|
| `id` already seen on this link | — | see [redelivery and replay](#redelivery-and-replay) |
| The item is an object, holds no other field, every field has its type, pattern and bound; JSON parsed with duplicate keys refused | `invalid` | `refused` if `id` itself is valid, else nothing (journal only) |
| The id store can be written ([below](#ids-already-seen)) | `store` | `refused` |
| Missions on for this link, not locked, machine switch on | `off` / `locked` | `refused` |
| `requester` equals the pinned owner | `requester` | `refused` |
| `|createdAt − local clock| ≤ 2 minutes` | `clock` | `refused` |
| `workspace` is in this link's table | `workspace` | `refused` |
| The ticket's prefix is one of this workspace's prefixes | `prefix` | `refused` |
| The tool is allowed for this workspace and installed | `provider` | `refused` |
| `francois` is allowed for this workspace; with `true`, Francois answers, passes [the owner check](#checking-who-serves-the-pipe) and supports missions | `francois` / `francois_unavailable` / `francois_untrusted` | `refused` |
| No other card pending on the machine | `busy` | `refused` |
| Fewer than N cards in the last hour | `rate` | `refused` |
| The plan resolves (folder exists, `HEAD` readable, branch free, tool's neutralisation available on this OS) | `folder` / `head` / `branch_exists` / `unsupported` | `refused` |

The id is written to the store **before** any status is sent and any card shown, valid or not, with the status
decided for it. The daemon posts `received`, then `pending` when the card is up (or when Francois acknowledged the
offer).

Without Francois, three things the person can settle don't refuse the request: they haven't decided yet whether Claude
Code trusts this repository, the Claude Code installed is older than the version proved, or their own Claude Code settings
turn every hook off (`disableAllHooks`). The card says what to do and offers no Start; the plan is resolved again while
the card is open, and Start comes with it. None of these reasons is sent.

### Redelivery and replay

A `GET` doesn't consume a mission: the server lists it again until a status for it reaches the server. So an id the
daemon has seen comes back, legitimately, whenever a status post was lost. The "already seen" check runs first,
before the schema, so that the answer for a known id never depends on what the server sends this time:

- **Redelivery**: the id is in the store and its latest status has not been acknowledged by the server (no `2xx`
  yet). The daemon posts its stored latest status again, and does nothing else: no new card, no new check, no new
  timer. It doesn't count toward any lockout.
- **Replay**: the id is in the store and the server already acknowledged a status for it, yet lists it again. The
  daemon does nothing for it but journal `replay`, and posts no status (it would go backward). A replay counts
  toward the [invalid requests lockout](#local-caps-and-lockout): an honest server never relists an acknowledged
  mission.

## Time, replay and local limits

### Expiry and clock skew

- A request is valid **10 minutes after its local receipt**: the daemon's clock when it first read the id, stored
  with it. The server's `createdAt` is never used to extend that.
- `createdAt` more than **2 minutes** away from the local clock, either way: refused `clock`. This is journaled and
  shown in the Bureau (the machine's clock may be wrong) but does not count toward the lockout.
- When the 10 minutes pass with the card still open, the card closes, nothing starts, the status is `refused`
  `expired`. A daemon restart doesn't reset the 10 minutes: the receipt time comes from the store.
- A confirmation that arrives after expiry is refused, even by a millisecond.

### Ids already seen

- File `missions-seen.json` in the daemon's folder (`HAMEAU_HOME`), private like its other files (`0600`, access
  list under Windows), written atomically.
- One entry per link and id: `{ id, receivedAt, latest status and code, whether the server acknowledged it }`. Kept **24 hours** after `receivedAt`, which is more
  than any accepted lifetime (10 minutes + 2 minutes of skew). Older entries are removed.
- At most 2,000 entries per link. Past that, new requests are refused `store` rather than evicting a young entry.
- If the file can't be read (damaged, wrong owner) or written: every request is refused `store` until it can. The
  daemon never accepts a request it could not remember.
- Removing a link removes its entries.

### Local caps and lockout

| Rule | Default | Settable locally |
|---|---|---|
| Cards pending at once, whole machine | 1 | no |
| Cards per rolling hour, whole machine | N = 6 | lower only |
| Human refusals in a row on one link (Refuse clicked, or the card expired unanswered) before lockout | K = 3 | lower only |
| Invalid requests on one link in 24 hours before lockout (`invalid`, `requester`, replays) | 3 | no |

- **Lockout** turns missions off for that link, as if the person had done it: pending cards close, empty
  capabilities are sent, a notification and the Bureau say why. Turning missions back on is a local action that
  shows the journal of the refused requests first.
- A started session resets the refusal count. Requests refused `busy` or `rate` don't count: they never reached a
  person.
- `workspace`, `prefix` and `provider` refusals don't count: they can come from an honest server that still shows
  capabilities the person just changed on the machine. They are journaled, and the daemon sends its capabilities
  again at once.
- With Francois, its card's answers count the same way (Hameau learns them from [`mission.wait`](#missionwait)).
- On the server: 20 requests per hour and per user, with the durable limiter of PLIC-16 (MI-1).

## Statuses

The machine sends only these, never anything else.

| Status | Meaning |
|---|---|
| `received` | The request passed validation and is stored |
| `pending` | A card is up (Bureau or Francois) |
| `accepted` | The person clicked Start |
| `refused` + code | Nothing will start |
| `started` | The session started with the confirmed plan |
| `finished` | The session ended (whatever it did) |
| `failed` + code | It was accepted but could not start, or stopped abnormally |

Transitions: only forward. A status may skip intermediate ones (a request refused on validation goes straight to
`refused`).

```
(none) → received → pending → accepted → started → finished
   │         │          │          │          └──→ failed
   └─────────┴──────────┴──→ refused          └──→ failed
```

`refused` may follow (none), `received` or `pending`. `failed` may follow `pending`, `accepted` or `started`.
`refused`, `finished` and `failed` are final.

Refusal codes (`refused`):

| Code | Why |
|---|---|
| `invalid` | Schema |
| `store` | The id store can't be used, or is full |
| `off` | Missions off for the link, or the machine switch is off |
| `locked` | Missions locked on this link after refusals |
| `requester` | Not the pinned owner |
| `clock` | `createdAt` more than 2 minutes away |
| `workspace` | Unknown workspace for this link |
| `prefix` | Ticket prefix not accepted by this workspace |
| `provider` | Tool not allowed or not installed |
| `francois` | Francois not allowed for this workspace |
| `francois_unavailable` | Francois doesn't answer, or doesn't support missions, or has them off |
| `francois_untrusted` | The pipe or socket is not served by the current user |
| `busy` | A card is already pending |
| `rate` | N cards in the last hour |
| `folder` | The workspace's folder is gone or not a git repository |
| `head` | `HEAD` can't be read |
| `branch_exists` | The derived branch already exists |
| `unsupported` | The tool's neutralisation or read-only sandbox isn't available on this OS (MI-6) |
| `declined` | The person clicked Refuse |
| `expired` | 10 minutes passed |
| `revoked` | The option was turned off, the folder removed, or the link locked while it waited |

Failure codes (`failed`):

| Code | Why |
|---|---|
| `changed` | The plan resolved again just before launch differs from the confirmed one |
| `worktree` | The worktree could not be created |
| `launch` | The tool could not be started |
| `francois` | Francois reported a failure, or stopped answering for an accepted offer |
| `interrupted` | The daemon restarted while the mission was between `accepted` and `started` |

## The confirmation card and the fingerprint

### The card

Shown by the launcher only: in the Bureau without Francois (MI-7), in Francois with it (MI-8). With Francois,
**Hameau shows no card and no button**, only a line "waiting for your answer in Francois".

It shows, from local data only:

| Line | Source |
|---|---|
| Who asks | The link's address as the person typed it when linking, and its local name. **Not** the server's `account.label` |
| Ticket | The key, after validation. It is the only value on the card that comes from the request, with the tool |
| Folder | The workspace's local path and its local label |
| Commit | `HEAD`'s full hash; its author, date and first line are marked "from the repository" |
| Branch and worktree | Derived locally ([launching](#launching)) |
| Tool, account, model | Resolved locally |
| Effective mode | Read-only (`plan`, or the tool's read-only sandbox) |
| What is disabled | Repository hooks, settings, MCP servers; `CLAUDE.md` / `AGENTS.md` are not loaded by themselves, the agent can read them (R1) |
| Your own rules | Without Francois: every command, file edit, web access, subagent and skill will ask in the session, even if one of the person's rules allows it; the reading tools stay in the working folder; reaching other sessions, switching worktree, scheduling, notifying, publishing and MCP tools are refused; the person's "allow" rules lift none of these questions (R4); what the request in the terminal doesn't show; sent to the background, the git protection may be lost; resumed by hand, it is an ordinary session (R5). With the tool's equivalent otherwise |
| Ticket text | Without Francois: none, the template holds the key only. With Francois: the text Francois read, in a block titled "Untrusted data from Jira", with its author and last-modified date |
| Time | Local time of receipt, and the time left before expiry |

- **Refuse** is the default button (Enter and Escape refuse). **Start** works only with a pointer click or an
  explicit key, after the card has been in view for 2 seconds without interruption. The daemon counts it, from the
  Bureau's own signal that the card is in view (`missions_card_seen`), and takes Start from a Bureau session only:
  never from the local token alone, nor from the socket.
- No "always allow", no "remember", no batch acceptance.
- Every text on the card is shown as plain text, never rendered as markdown or HTML.

### The fingerprint

The plan is a JSON object holding every parameter that the launch uses:

| Field | |
|---|---|
| `v` | `1` |
| `link`, `mission` | Local link id, the mission's id |
| `ticket`, `provider`, `francois` | From the request, validated |
| `folder` | Absolute path of the workspace |
| `head` | Full commit hash |
| `branch`, `worktree` | Derived names |
| `account`, `model` | Resolved account (its local id) and model |
| `mode`, `sandbox` | Effective permission mode and sandbox |
| `neutralisation` | The id and version of the per-tool neutralisation profile (MI-6) |
| `argv` | The full argument vector of the tool, program included |
| `env` | The environment variables the launcher sets or removes, names and values (the inherited environment is not included) |
| `brief` | With Francois: SHA-256 of the exact text given to the agent. Without: SHA-256 of the template filled with the key |

```
fingerprint = hex( SHA-256( JCS(plan) ) )        // JCS: RFC 8785 canonical JSON
```

1. The launcher resolves the plan **once**, from local data, and keeps it.
2. It builds the card from that plan, and from nothing else.
3. Start sends the fingerprint of the plan the card was built from.
4. Just before launching, the launcher **resolves the plan again from scratch** (re-reads `HEAD`, the branch, the
   settings, the account) and computes its fingerprint.
5. Equal to the confirmed one: it launches with that plan, exactly. Different in any field: nothing starts, status
   `failed` `changed`.

The fingerprint never leaves the machine.

## Launching

Without Francois: Hameau, MI-7. With Francois: Francois, MI-8 and MI-9. Both follow the same rules.

- **Branch**: `mission/<KEY>` (`mission/DEMO-137`). If it exists, the request is refused before the card
  (`branch_exists`); never reused.
- **Worktree**: created from the `head` on the card, in a folder of the launcher's choice outside the repository,
  never in a path the request could influence.
- **git**: every call with `-c core.hooksPath=<empty folder>`, no filter driver, `GIT_LFS_SKIP_SMUDGE=1`, no
  submodule update, no fetch, no checkout of the main working tree.
- **Tool settings**: the repository's settings, hooks and MCP servers are disabled per tool. The exact files and
  flags come from MI-6. A tool for which MI-6 found no reliable way on this OS is refused (`unsupported`).
- **Mode**: read-only ceiling (invariant 7). Profile `extraArgs` are ignored. Grok never gets `--always-approve`.
- **Brief**: without Francois, a fixed local template that holds the ticket key and nothing else. With Francois, the
  ticket as Francois read it, wrapped as untrusted data.
- **Jira**: no transition, no worklog, no comment, unless the person set it explicitly on the machine.
- The launch path is its own: never the local API's `hire` action, never a path that takes a prompt or a folder from
  a caller.

## Hameau and Francois: `mission.offer`

Hameau (Apache-2.0) and Francois (AGPL-3.0) **share no code**. This section is the only common artifact: each
project implements its side from it, in its own words and its own language. Francois mirrors these shapes in its
own contract files; Hameau in its own types.

### Transport

Francois's existing CLI server, unchanged:

- **Address**: under Windows the named pipe `\\.\pipe\<app id>-<user name>`; elsewhere a Unix socket
  `<app id>.sock` in `$XDG_RUNTIME_DIR` when it exists and belongs to the user, else in `~/.francois`. The app id
  of a release build is `com.francois.desktop`.
- **Framing**: one JSON object per line (`\n`), 1 MiB at most per line. First line: a hello `{ "protocol": 1 }`
  (no caller: Hameau is an anonymous caller). Second line: one request `{ "id": 1, "method": "…", "params": { … } }`.
  One response line `{ "id": 1, "result": … }` or `{ "id": 1, "error": { "code": "…", "message": "…" } }`, then the
  connection closes. A connection idle for 2 seconds is dropped.
- Hameau reads at most 64 KiB of a response.

### Checking who serves the pipe

Before it sends a single byte, on the **same connection** that will carry the request:

- **Windows**: open the pipe with `SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION` (the server can't act as
  Hameau's user). Get the server's process id from the connection (`GetNamedPipeServerProcessId`), open that
  process with limited query rights, read its token's user SID, and compare it with the current user's SID. Also
  check that the server runs in the same Windows session.
- **macOS and Linux**: `lstat` the socket and its folder without following links. Both must belong to the current
  user; the folder must not be writable by group or others. Where the OS gives the peer's credentials on a
  connected socket, their uid must be the current user's.
- Any failure: nothing is sent, the request is refused `francois_untrusted`, the Bureau shows an alert.

Hameau runs on Node alone ([why](local-api.md#why-not-a-native-module)), and Node can't ask Windows who serves a
pipe. MI-5 chooses how to do it without shipping a binary, for example a helper run with Windows' own PowerShell
that opens the pipe, checks its server, and relays the single exchange on that handle. The check and the exchange
must use the same handle ([open question 4](#open-questions)).

### Detecting support

Adding a method doesn't change Francois's CLI protocol version, and an unknown method answers `INVALID_INPUT`. So
Hameau first calls `version` on a connection of its own: a Francois that takes missions adds `"missions": 1` to its
result. Absent: Francois doesn't support missions (`francois_unavailable`). Both connections pass the owner check.

### `mission.offer`

```json
{ "id": 1, "method": "mission.offer", "params": {
  "offerId": "8f14e45f-ceea-467a-a866-051f0dd1c2a9",
  "ticket": "DEMO-137",
  "provider": "claude",
  "cwd": "E:\\dev\\client-x",
  "ttlMs": 598000
} }
```

| Param | Meaning |
|---|---|
| `offerId` | A UUID v4 Hameau generates for this offer. **Not** the server's mission id: Francois never learns it |
| `ticket` | The validated key, same pattern as the request |
| `provider` | `claude`, `codex` or `grok` |
| `cwd` | The workspace's absolute path, resolved by Hameau from its local table |
| `ttlMs` | Time left before the request expires, 1,000 to 600,000. Francois closes the card when it runs out |

No other param exists: an unknown param is `INVALID_INPUT`. In particular no mode, model, account, profile, prompt,
branch or base.

**What Francois does with `cwd`**: it is a **selector**, not an instruction. Francois compares it with the root of
the projects it already knows (same normalisation on both sides, no link followed). No match:
`MISSION_UNKNOWN_PROJECT`. Francois never creates a project, opens a folder or changes a working directory because
a caller named it. Everything else (account, model, mode capped read-only, branch, worktree, brief) Francois
resolves itself, with its own rules for remote origins (MI-9), and shows on its card.

Result, at once (the card waits up to 10 minutes; the connection doesn't):

```json
{ "id": 1, "result": { "offerId": "8f14e45f-ceea-467a-a866-051f0dd1c2a9", "state": "awaitingApproval" } }
```

### `mission.wait`

```json
{ "id": 1, "method": "mission.wait", "params": { "offerId": "8f14e45f-…", "timeoutMs": 110000 } }
```

Waits until the offer's state changes, or `timeoutMs` (default 110,000, clamped to 1,000…540,000). Hameau calls it
again until a final state.

```json
{ "id": 1, "result": { "timedOut": false, "offerId": "8f14e45f-…", "state": "started", "sessionId": "…" } }
```

| `state` | Final | Hameau sends |
|---|---|---|
| `awaitingApproval` | no | `pending` |
| `declined` | yes | `refused` `declined` |
| `expired` | yes | `refused` `expired` |
| `cancelled` | yes | (whatever caused it) |
| `accepted` | no | `accepted` |
| `started` | no | `started`. `sessionId` stays on the machine, to match the session in the Bureau |
| `finished` | yes | `finished` |
| `failed` | yes | `failed` with the `code` Francois gives: `changed`, `worktree`, `launch`, `unsupported`, or `francois` for anything else |

Francois keeps an offer's state at least 24 hours after it is final. Hameau stops waiting at expiry for an offer
still `awaitingApproval` and cancels it.

### `mission.cancel`

`{ "offerId": "…" }` → `{ "offerId": "…", "state": "cancelled" }` if it was not started yet, else its current
state. Hameau calls it on revocation, lockout, machine switch off, and expiry.

### Error codes

The error object is Francois's usual one (`code`, `message`, optional `detail`); `message` is never shown as is by
Hameau.

| Code | When | Hameau sends |
|---|---|---|
| `INVALID_INPUT` | Malformed request, unknown param, unknown method | `refused` `francois_unavailable` |
| `MISSION_DISABLED` | The person has not turned missions on in Francois (off by default) | `refused` `francois_unavailable` |
| `MISSION_UNKNOWN_PROJECT` | `cwd` is no known project | `refused` `folder` |
| `MISSION_PROVIDER_UNAVAILABLE` | The tool isn't set up in Francois | `refused` `provider` |
| `MISSION_BUSY` | Francois already shows a mission card | `refused` `busy` |
| `MISSION_NOT_FOUND` | Unknown `offerId` (wait, cancel) | `failed` `francois` |
| `CLI_BUSY` | Too many connections | retried once after 1 s, then `refused` `francois_unavailable` |

### What Francois must do with an offer (MI-8, MI-9)

- Have missions off by default, turned on in its own settings only.
- Show its card (as [above](#the-card)), and apply the fingerprint rule with its own plan. Francois doesn't know
  the link or the server's mission id: its card says "requested through Hameau" and its plan holds `offerId` in
  place of `link` and `mission`. Hameau's journal ties the offer to the link and the mission.
- Read the ticket with its own Jira credentials; tag the text as untrusted, with author and last-modified date.
- Apply [launching](#launching): no fetch, hooks off, existing branch refused, repository settings off, read-only
  ceiling, `extraArgs` ignored, no `--always-approve`, no Jira write.
- Ignore any mode, prompt or folder a caller provides, beyond `cwd` as a selector.

## Revocation and kill switches

- **Link revoked** (`401` from the server) or **link removed** locally: pending cards close, Francois offers are
  cancelled; no status is sent (the token is no longer valid).
- **Missions turned off for a link, a workspace removed, a lockout**: the pending cards concerned close, Francois
  offers are cancelled, status `refused` `revoked`, capabilities sent again.
- **Machine switch**: one setting in the Bureau, and `hameau missions off`, turns missions off for every link at
  once. Same effects.
- **Server switch per organisation** (MI-1): the server stops listing missions for that organisation's users, and
  refuses to create new ones. The machine needs nothing for it.
- A started session is never stopped by any of these: it runs under the person's control, in their terminal or in
  Francois.

## Journals

- **Server** (MI-2): an audit log of every creation, status, capability change and switch: who, what, when, which
  machine, from which IP.
- **Daemon**: `missions.log` in its folder, private, one JSON line per event: time, link id, mission id, ticket,
  provider, francois, outcome, code. Never ticket text, never a path the server could have chosen. Kept 30 days,
  1 MiB at most (oldest lines dropped). The Bureau shows it in the link's Missions settings.

## Open questions

For Antoine to decide before MI-1, MI-4 and MI-5 start.

1. **`requester`, a seventh field.** Invariant 8 needs the requester's id on the machine; the epic's invariant 2
   lists six fields. Proposal: add `requester` (opaque, pinned from `/v1/me.owner` when missions are turned on,
   since existing links were paired before `owner` existed). Alternative: drop it and rely on the server alone, at
   the cost of invariant 8's machine-side check.
2. **N, K and retention.** Proposed N = 6 cards per hour, K = 3 human refusals in a row, 3 invalid requests per 24 h,
   ids kept 24 h, 2,000 ids per link.
3. **No `http://` even on loopback.** As written, MI-10 can't run missions against `conformance/fake-server.ts` over
   plain HTTP. Proposal: the conformance suite serves HTTPS on loopback with a test certificate trusted for the test
   process only (`NODE_EXTRA_CA_CERTS`), and the daemon has no exception.
4. **Checking Francois's pipe from Node.** Node can't call `GetNamedPipeServerProcessId`. A PowerShell helper adds
   about half a second per offer and depends on PowerShell being allowed. Alternative: a mutual proof like
   [Hameau's own pipe](local-api.md#the-mutual-proof), with a key in a file only the user can read, which needs
   Francois to write that file (MI-9).
5. **Ticket pattern.** Missions accept `^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,6}$`, stricter than publication (no `_`,
   prefix up to 10). Jira projects with `_` in their key can't be used for missions in V1.
6. **Branch name.** `mission/<KEY>`, refused when it exists: a second mission on the same ticket needs the person
   to delete or rename the branch first.
7. **Workspaces inside the publication scope.** Proposed: a mission folder must be inside the link's scope, so a
   server never gets missions on folders it can't see.
8. **How fine the refusal codes are.** `branch_exists`, `head`, `folder`, `provider` or `francois_unavailable` tell
   a compromised server something about the machine's state (a branch exists, Francois is closed). Alternative:
   coarse codes on the wire (`refused` `local`), the detail in the local journal only.
9. **Francois's presence.** `francois: true` in the capabilities tells the server whether Francois is running and
   takes missions, which it learns about no other way (the publication never names the host application).
   Alternative: send what the person allowed only, and refuse `francois_unavailable` when Francois isn't there.
