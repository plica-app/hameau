# The Hameau protocol

Hameau is a small daemon that sees the Claude Code sessions of one person on one machine. The protocol is how
other tools plug into it. Hameau is one implementation of it; an orchestrator, a desktop app or a team server can
implement either side without using any of Hameau's code.

The protocol has four parts, each with its own document and its own version:

| Spec | Who talks to whom | Version |
|---|---|---|
| [Declarations](declarations.md) | A session, or the tool that launched it, tells the daemon what the session is: role, team, control, mission, host application | 1.1 |
| [Local API](local-api.md) | A client on the same machine (the Bureau, a native app, a cockpit, a script) reads the live state and acts on agents | 1.1 |
| [Publication](publication.md) | The daemon sends a thin snapshot to a team server the person chose, and reads back what that server accepts | 1.1 |
| [Missions](missions.md) | Off by default. The daemon pulls closed requests to start a session on a ticket on the person's own machine; a person confirms each one there. Includes the contract between Hameau and Francois. Launch matrix per tool and OS (MI-6 spike): [missions-launch-matrix.md](missions-launch-matrix.md) | 1.0 (specified, not implemented) |

What the protocol deliberately does not cover: anything hosted, or shared by several people. Hameau stops at one
machine and one person. A team server receives the publication and is free to do what it wants with it.

## Source of truth and schemas

The types live in [`shared/protocol.ts`](../../shared/protocol.ts). Each message a client or a server may need to
check has a JSON Schema (draft-07) in [`schema/`](schema/), generated from those types:

| Spec | Schemas |
|---|---|
| Declarations | `DeclareRequest`, `DeclareResponse` |
| Local API | `HealthResponse`, `StatusResponse`, `HameauState`, `Action`, `ActionResponse`, `ErrorResponse`, `ConversationResponse`, `ChoicesResponse`, `ReadResponse` |
| Publication | `PublicBuilding`, `PublicCosts`, `DeviceStartResponse`, `DeviceTokenRequest`, `DeviceTokenResponse`, `MeResponse` |
| Missions | `PublicCapabilities` (the other bodies: in [the spec](missions.md) until their types exist) |

`npm run spec:gen` writes the schemas, and `npm run spec:check` fails when a committed schema no longer matches
the types. The CI runs the check, so a type can't change without its schema, or the reverse.

## Versions

Each spec has a version `MAJOR.MINOR`. The daemon reports the local one in `GET /api/health` (`protocol`) and in
every state (`HameauState.protocol`). Publication payloads carry their own `v`.

- **Minor**: something is added. A new optional field, a new route, a new action, a new value a client may ignore.
  A client written for 1.0 keeps working with 1.3.
- **Major**: something is removed, renamed, or changes meaning. A required field added to a request, a route
  removed, a field whose unit changes. A client must check the major version before relying on anything.

Rules for both sides:

- **Clients ignore what they don't know**: unknown fields in a state, unknown actions in a newer spec, unknown
  statuses (treat them as `unknown`).
- **The daemon ignores what it doesn't know** in declarations (an unknown key, an invalid value: ignored, never an
  error), so a newer orchestrator never breaks an older daemon.
- **Publication payloads are strict**: a team server should refuse unknown fields (`additionalProperties: false`)
  and the daemon bumps `v` instead of adding one silently.
- **The schemas follow these rules.** `PublicBuilding`, `PublicCosts` and `PublicCapabilities` set `additionalProperties: false`. Every
  other schema accepts fields it doesn't list, so a daemon or a server that adds one in a minor version still
  validates. A team server may, for example, send more fields in `GET /v1/me` than `MeResponse` lists.

### History

| Version | Specs | What changed |
|---|---|---|
| 1.1 | Publication | [Missions](missions.md), off by default: `missions` and `owner` in `GET /v1/me`, three routes. Specified before any code: no release implements them yet |
| 1.0 | Missions | First version, specified (epic PLIC-19). The schemas are in the spec until the types exist |
| 1.1 | Declarations, Local API | [Sessions with a host application](declarations.md#sessions-with-a-host-application) (`HAMEAU_HOST`, `x-hameau-host`, `agents[].host`). The [Windows transport](local-api.md#the-windows-transport), a named pipe with a mutual proof; nothing changes on macOS and Linux |
| 1.0 | All three | First version |

The documents come before the code: a daemon reports `1.1` once it applies these rules. Hameau 0.6.0 reports `1.0`.

## Conformance

[`conformance/`](../../conformance/) holds a suite that checks an implementation against these documents and the
schemas, never against the TypeScript types:

- `local.test.ts` starts a daemon (this one, or yours with `HAMEAU_CONFORMANCE_SOCKET=/path/to/hameau.sock`;
  under Windows, the path of the [address file](local-api.md#the-address-file)),
  replays Claude Code hook fixtures, declares, acts, and validates every answer.
- `publication.test.ts` links a daemon to a fake team server (`fake-server.ts`), which validates every request it
  receives and checks that nothing private leaves the machine.
- `fake-server.ts` also runs on its own (`node conformance/fake-server.ts 8787`), to try a daemon by hand.

```bash
npm run spec:check     # schemas match the types
npm run conformance    # the suite, against this repository's daemon
```

## Examples

Every example of the local API goes through the daemon's Unix socket, which needs no token. Under Windows,
`curl` can't open the daemon's pipe: use the `hameau` command, or a client that does the
[mutual proof](local-api.md#the-mutual-proof).

```bash
SOCK="${HAMEAU_SOCKET:-${HAMEAU_HOME:-$HOME/.config/hameau}/hameau.sock}"
curl -s --unix-socket "$SOCK" http://localhost/api/health
```
