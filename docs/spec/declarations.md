# Declarations, version 1.1

A declaration is how a session, or the tool that launched it, tells the daemon what the session is, instead of
letting Hameau guess. An orchestrator says "I am the orchestrator of team `acme`". A session it starts says "I am
piloted by that orchestrator, my mission is `Recette 1.1`". This is the part of the protocol most useful to
third-party orchestrators, and the smallest one.

Schemas: [`DeclareRequest`](schema/DeclareRequest.schema.json), [`DeclareResponse`](schema/DeclareResponse.schema.json).

## What can be declared

| Key | Values | Meaning |
|---|---|---|
| `role` | `orchestrator` or `agent` | An orchestrator is pinned at the top and sits in the HQ |
| `team` | text, at most 40 characters | A team is one orchestrator and the sessions it pilots or watches |
| `control` | `piloted`, `observed` or `free` | How the orchestrator relates to this session. A piloted session never "waits for a human": its orchestrator answers |
| `manager` | a session id | The session that pilots or watches this one |
| `title` | text, at most 120 characters | The mission's title, shown instead of the session's own name |
| `status` | text, at most 120 characters | The mission's status, as the orchestrator words it ("en recette", "blocked on review") |
| `link` | `http://` or `https://` URL, at most 300 characters | A link to the mission (ticket, pull request) |
| `fields` | up to 12 `key: value` pairs (key at most 40, value at most 200 characters) | Extra facts shown with the mission, in order |

Rules the daemon applies, which a client can rely on:

- Every key is optional. **An empty string clears** that key; a missing key leaves it as it was.
- **Unknown keys and invalid values are ignored**, never an error (a newer orchestrator never breaks an older
  daemon). Values are cleaned: control characters become spaces, runs of spaces become one, then they are cut to
  their limit.
- French spellings are accepted for `role` (`orchestrateur`) and `control` (`pilotée`, `observée`, `autonome`).
- A session can't be its own manager.
- **Declarations win** over anything Hameau would infer (a missions board, a guess from the terminal).
- They are kept on the machine (`declarations.json`, mode 0600) for 7 days after the last change. They never
  leave the machine as they are: the publication carries no title, status, link or field, and the team only as
  an opaque id (see [Publication](publication.md)).

## Three ways in

### 1. The environment, at launch

When the tool that starts a Claude Code session sets these variables, the hook script sends them with every
event of that session:

| Variable | Key |
|---|---|
| `HAMEAU_ROLE` | `role` |
| `HAMEAU_TEAM` | `team` |
| `HAMEAU_CONTROL` | `control` |
| `HAMEAU_MANAGER` | `manager` |
| `HAMEAU_MISSION` | `title` |

One more variable, `HAMEAU_HOST`, isn't a declaration but goes the same way: it names the application that starts
the session and answers it. See [Sessions with a host application](#sessions-with-a-host-application).

```bash
HAMEAU_ROLE=orchestrator HAMEAU_TEAM=acme claude
HAMEAU_TEAM=acme HAMEAU_CONTROL=piloted HAMEAU_MANAGER="$ORCHESTRATOR_SESSION_ID" HAMEAU_MISSION="Recette 1.1" claude
```

On the wire, the hook adds them as headers of `POST /api/hook` (see [Local API](local-api.md#post-apihook)):
`x-hameau-role`, `x-hameau-team`, `x-hameau-control`, `x-hameau-manager`, `x-hameau-mission`, UTF-8 bytes with
line breaks removed.

### 2. The `hameau` command, from inside a session

Claude Code gives every session `CLAUDE_CODE_SESSION_ID`, so a session (or a tool it runs) can declare itself:

```bash
hameau mission --title "Recette 1.1" --status "en recette" --link https://tickets.example/DEMO-137 --field "Branche=feat/x"
hameau mission --team acme --control piloted --manager <orchestrator session id>
hameau mission --role orchestrator --team acme
hameau mission clear          # forget the mission
hameau forget                 # forget everything this session declared
hameau whoami                 # print this session's id
```

`--session <id>` declares for another session (an orchestrator declaring for the sessions it starts). Values
never appear on a command line: the command sends them on stdin.

### 3. `POST /api/declare`, for any program

The same thing over the daemon's socket, as JSON or as a form. In a form, `field` repeats as `Key=Value`, and
`clear_mission` or `forget` are `1`.

```bash
SOCK="${HAMEAU_SOCKET:-${HAMEAU_HOME:-$HOME/.config/hameau}/hameau.sock}"
curl -s --unix-socket "$SOCK" -X POST http://localhost/api/declare \
  -H 'content-type: application/json' \
  -d '{"session":"'"$CLAUDE_CODE_SESSION_ID"'","title":"Recette 1.1","team":"acme","control":"piloted","fields":{"Branche":"feat/x"}}'
# {"ok":true,"changed":true}
```

| Field | Notes |
|---|---|
| `session` | **Required.** The Claude Code session id, 8 to 64 hexadecimal digits and dashes. Missing or invalid: `400` |
| `role`, `team`, `control`, `manager`, `title`, `status`, `link`, `fields` | As above |
| `clear_mission` | `true` (or `"1"`): forget the mission (title, status, link, fields) |
| `forget` | `true` (or `"1"`): forget everything this session declared |

The answer is `{"ok": true, "changed": <bool>}`. When something changed, every client gets the new state on
`/api/events`.

## Sessions with a host application

*Added in 1.1.* Some applications start Claude Code sessions and answer them in their own window: they show the
permission, the question, the result. Hameau only watches. Such an application says so with one more variable:

| Variable | Header of `POST /api/hook` | In the state |
|---|---|---|
| `HAMEAU_HOST` | `x-hameau-host` | `HameauState.agents[].host` |

```bash
HAMEAU_HOST=francois claude -p "Fix the login test"
```

This host is **the application that starts the session and answers it**. It is not the *terminal host* (herdr),
which is `HameauState.host`, and `readOnlyCode: "host"` is still about the terminal host.

The value:

- It is a short name, lowercase by convention, for example `francois`. It is shown to people as it is. No value has
  a special meaning: the rules below are the same for every name.
- The hook sends it as UTF-8 bytes with line breaks removed. The daemon cleans it like the other values (control
  characters become spaces, runs of spaces become one, spaces at both ends go), then cuts it to **40 characters**.
  Nothing left: no host.
- **Each event says it again.** An accepted event of the main session sets the host from its header, and one
  without the header removes it. A session started by the application, then resumed in a plain terminal, goes back
  to the ordinary rules with its first event there. Subagent events and [late events](#late-events) leave it as it
  is (a subagent event sets it only for a session never seen).
- It can't be declared otherwise: `DeclareRequest` doesn't change, and `host` in `POST /api/declare` is an unknown
  key, ignored. Only the process itself knows who started it. It isn't kept in `declarations.json`, and
  `hameau forget` doesn't clear it.
- It never leaves the machine: the [publication](publication.md) doesn't carry it and stays at 1.0.

**Without `HAMEAU_HOST`, nothing changes**: same states, same durations, same notifications, and no `host` field.

### The turn, not the process

Such an application may run one process per turn (`claude -p`), with the same session id from one turn to the next:
`SessionStart`, `UserPromptSubmit`, …, `Stop`, `SessionEnd`. For a session with a host, the end of a process is
thus not the end of the session. The daemon follows turns:

- A turn is **open** from `UserPromptSubmit`, or from a tool event or a permission request of the main session when
  none was open.
- It is **finished** at the main session's `Stop` or `StopFailure`.
- It is **interrupted** when its process ends before that: `SessionEnd` during the turn, a dead process, or a
  `SessionStart` from another process (`compact` excepted).

When nothing runs, the session is in its **resting state**:

| Last turn | `status` | `wait` |
|---|---|---|
| Finished | `done` | What the turn left: `decision` (it ended on a question), `review` (it changed files), or `null` |
| Interrupted, or no turn yet | `idle` | `null` |

| Event | Without a host (as in 1.0) | With a host |
|---|---|---|
| `SessionEnd` | The session is hidden, its wait is lost | It goes to its resting state and stays visible. Its process is over: whether it is alive no longer matters |
| Process dead (`x-hameau-pid` no longer exists) | The session is removed | Once no event has come for **5 s** (the last ones may still be on their way): resting state, and it stays visible |
| `SessionStart`, except `compact` | `idle`, the wait is cleared | `status` and `wait` stay as they are, unless it interrupts a turn. A session never seen starts `idle` |
| `UserPromptSubmit` | `working`, the wait is cleared | Same |
| `PreCompact` outside a turn (`/compact`) | `working` | `working`, then the resting state at `SessionEnd`: a review is still a review after a compaction |

An interrupted turn drops its pending permissions and questions (nobody can answer them any more), its subagents and
`doing`. All other events act as in 1.0.

### Late events

Hooks are sent in parallel, and a process that ends right after its turn sends `Stop` and `SessionEnd` almost
together. For a session with a host:

- A `Stop` or `StopFailure` that arrives after the `SessionEnd` of its own turn **still finishes that turn**, even
  when `x-hameau-at` says it is older than the `SessionEnd`. It is dropped only if it is older than the turn's
  opening, or comes from another process than the open turn's (it isn't that turn's).
- After a `SessionEnd`, any other event is late if `x-hameau-at` says it is older, or, without that clock, if it has
  the `x-hameau-pid` of the process that ended. It is dropped. `SessionStart` and `UserPromptSubmit` without a clock
  are always accepted.
- A `SessionEnd` from another process than the open turn's is late, and dropped.

### How long it stays visible

Counted from the last event accepted for that session:

| The session | Visible for |
|---|---|
| has a turn open, or is compacting, in a process known to be alive | 12 h (as in 1.0) |
| has a `wait`: a review or a question left by its turn, or a permission or a question still pending, even in a process whose id isn't known | **12 h** |
| anything else: rests without a `wait`, or works in a process whose id isn't known | **30 min** |

- The `wait` that counts is the one the hooks saw, before `control: piloted` hides it.
- `mark_seen` shows a `done` session as `idle`, as in 1.0. It changes neither `wait` nor these durations.
- Afterwards the session is forgotten. If it comes back, it keeps its agent id (`session:<session id>`) and its
  first name.
- Sessions live in the daemon's memory, with or without a host: after the daemon restarts, one comes back at its
  next event.

### Who notifies, who answers

- **Hameau doesn't notify.** No client shows a system notification or a toast about the status of an agent that has
  a `host`: not when it is blocked, not when it finishes. The application does it. This holds for the Bureau, the
  desktop app and any other client.
- **Hameau shows.** `status`, `wait` and `doing` are the true ones, in the scene and in the API. A client should say
  where to answer ("in francois").
- **Hameau doesn't answer.** `caps.prompt` and `caps.keys` are `false` whatever the source, and the agent is
  `readOnly` (`readOnlyCode: "host"`, the only code there is). A client looks at `agents[].host` first: when it is
  there, the reason to show is the application, not the terminal host.

### Also in herdr

A session with a host can run in a herdr pane, or only inherit `HERDR_PANE_ID` because the application was started
from one.

- It belongs to the pane when the hire id (`x-hameau-agent`) matches, or when herdr gives the same session id for
  that pane. `x-hameau-pane` alone counts only if herdr gives **no** session id for the pane: otherwise every
  session of an application started from herdr would claim that pane.
- If it belongs to it, there is **one** agent: id `herdr:<pane>`, `source: "herdr"`, herdr's place and group,
  `status` and `wait` from the rules above, and `host`. `caps.terminal` and `caps.focus` stay; `prompt` and `keys`
  are `false`. It is visible as long as herdr lists the pane. Once herdr no longer does, the durations above apply
  and its id becomes `session:<session id>`.
- If not, it is an agent of its own, `session:<session id>`, and the pane keeps its own.
- No notification in either case.

### Edge cases of a session with a host

| Case | What happens |
|---|---|
| Daemon stopped during a turn | Its events are dropped. Started again, the daemon shows the session at its next event; a tool event is enough to show it `working` |
| Daemon stopped between two turns | The session, and its review, are gone from the scene until the next turn |
| Turn interrupted, with `SessionEnd` | `idle`, no wait, hidden after 30 min |
| Turn killed (no `SessionEnd`) | `working` until the dead process is noticed (5 s without an event, then the daemon's next refresh), then `idle`, no wait |
| Killed while a permission was waiting | Same: the permission goes away with the process |
| Killed, and its process id unknown or reused | Unknown: hidden after 30 min, or 12 h if it was waiting for an answer. Reused by another program: `working` for 12 h at most, or until the next turn |
| Turn ended on an error (`StopFailure`) | `done`, no wait, hidden after 30 min |
| `SessionEnd` arrives before `Stop` | `idle` for a moment, then `done` with its wait |
| Session resumed by its application | Same agent, same first name. It keeps `done` and its wait until `UserPromptSubmit`, then `working` |
| Session resumed elsewhere, without `HAMEAU_HOST` | Ordinary session again: no `host`, notifications back, hidden at its `SessionEnd` |
| Session resumed by another application | Same agent, `host` takes the new name |
| Session with a host, also in a herdr pane | One agent, herdr's, with `host`: not answered from Hameau, no notification |
| `control: piloted` and a host | The wait is hidden and `done` shows as `idle`, as for any piloted session. The durations don't change |
| Hook script older than 1.1 | It doesn't send the header: ordinary session |
| Daemon older than 1.1 | It ignores the header: ordinary session |

Cases of the transport (daemon stopped, pipe name taken, two instances) are in
[Local API](local-api.md#edge-cases-of-the-transport).

### Forms to copy

Variable: `HAMEAU_HOST`. Header: `x-hameau-host`. In [`shared/protocol.ts`](../../shared/protocol.ts):

```ts
export const PROTOCOL_VERSION = "1.1";

/** Sessions with a host application (HAMEAU_HOST): docs/spec/declarations.md. */
export const HOSTED = {
  /** Longest name kept, in characters. */
  maxName: 40,
  /** Shown this long without an event while it waits for a review or an answer. */
  waitingMs: 12 * 3600_000,
  /** Shown this long without an event otherwise. */
  quietMs: 30 * 60_000,
  /** A dead process is believed after this long without an event. */
  deadGraceMs: 5_000,
} as const;

export interface Agent {
  // … the fields of 1.0, unchanged, then:
  /**
   * The application that starts this session and answers it (HAMEAU_HOST, "francois"), cleaned, at most
   * 40 characters. Absent when there is none: never null, never empty. Not the terminal host
   * (HameauState.host). Clients don't notify for such an agent. Local only: never published.
   */
  host?: string;
}
```

`DeclareRequest`, `StatusResponse` and the publication types don't change.

## How a declaration shows

In the state (`HameauState.agents[]`, see [Local API](local-api.md#the-state)), a declared session has:

- `pinned: true` when its role is `orchestrator`;
- `team` and `control` as declared;
- `managerId`, the agent id of its manager when the daemon sees that session. A session with a team but no
  manager is given the team's orchestrator;
- `mission`: `title`, then `fields` as `[key, value]` pairs in order. The declared status comes as `Statut`
  (or the board's own status column), the declared fields follow, and the link comes last as `Lien`.

## Compatibility notes

- The keys follow the vocabulary of Claude Code's own hooks (session id, cwd). An OpenTelemetry GenAI mapping
  (`gen_ai.agent.*`) is planned as a minor version.
- Version 1.1 adds `HAMEAU_HOST`, `x-hameau-host` and `Agent.host`. A client that ignores `host` works as before,
  except that it may notify twice.
- Version 1.1 has no `hameau mission --json`: tools that need a stable machine interface use `POST /api/declare`.
