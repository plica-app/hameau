# Declare your workflow

Hameau doesn't guess what a session is doing: an orchestrator (a plugin, your own tool, a script) **declares** it. This page shows the three ways to declare, and mission boards for workflows that declare nothing.

Declarations win over mission boards and over anything Hameau would infer. The norm, with every key, limit and rule, is in [the declarations spec](../spec/declarations.md).

## What you can declare

| Key | Values | Meaning |
|---|---|---|
| `role` | `orchestrator` or `agent` | An orchestrator is pinned and sits in the head office |
| `team` | text | One orchestrator and the sessions it pilots or watches (`acme`…) |
| `control` | `piloted`, `observed` or `free` | How the orchestrator relates to this session |
| `manager` | a session id | The orchestrator session that pilots this one, when there is no team |
| `title` | text | The mission's title |
| `status` | text | The mission's status, in your own words |
| `link` | `http://` or `https://` URL | A link to the mission (ticket, pull request) |
| `fields` | `key: value` pairs | Extra facts shown with the mission |

An empty value clears a key. Unknown keys and invalid values are ignored, never an error. See [Concepts](concepts.md#orchestrators-and-teams) for what roles, teams and control change in the Bureau.

## At launch: environment variables

The hook reads these variables at every event of the session it runs in:

| Variable | Meaning |
|---|---|
| `HAMEAU_ROLE` | `orchestrator` (pinned, in the head office) or `agent` |
| `HAMEAU_TEAM` | The team: an orchestrator and the sessions it pilots or watches (`acme`…) |
| `HAMEAU_CONTROL` | `piloted`, `observed` or `free` |
| `HAMEAU_MANAGER` | The session id of the orchestrator that pilots it (when there is no team) |
| `HAMEAU_MISSION` | The mission's title |

```bash
HAMEAU_ROLE=orchestrator HAMEAU_TEAM=acme claude
HAMEAU_TEAM=acme HAMEAU_CONTROL=piloted HAMEAU_MISSION="Release 1.1" claude
```

## Your application starts the sessions and answers them

If your application shows Claude Code sessions in its own window and answers them there, set one more variable, `HAMEAU_HOST`, to its short name:

```bash
HAMEAU_HOST=francois claude -p "Fix the login test"
```

- The session stays visible between two turns, even if each turn is its own process, as *done*, with "to review" when files changed. It leaves after 30 minutes without news, 12 hours when it waits for you.
- The Bureau says where to answer ("in francois"). It doesn't write to the session, even in herdr.
- Hameau doesn't notify for it: your application does.

It isn't a declaration: only the environment sets it, each event says it again, and it never leaves the machine. The exact rules are in [the spec](../spec/declarations.md#sessions-with-a-host-application).

## Along the way: the hameau command

The `hameau` command is installed with the hooks in `~/.config/hameau/bin`, and linked from `~/.local/bin` when possible. Run it from inside the session itself: it reads `CLAUDE_CODE_SESSION_ID`, which Claude Code sets for every session.

```bash
hameau mission --title "Release 1.1" --status "in review" --link https://tickets.example/DEMO-137 --field "Branch=feat/x"
hameau mission --role orchestrator --team acme
hameau mission --team acme --control piloted
hameau mission clear      # forget the mission
hameau forget             # forget everything this session declared
hameau whoami             # print this session's id
```

`--session <id>` declares for another session: an orchestrator declaring for the sessions it starts. `--field` repeats. Values never appear on a command line: the command sends them to the daemon on stdin, over its socket. See [The hameau command](cli.md#the-hameau-command).

## From any program: POST /api/declare

The same thing over the daemon's Unix socket, as JSON or as a form. No token is needed on the socket.

```bash
SOCK="${HAMEAU_SOCKET:-${HAMEAU_HOME:-$HOME/.config/hameau}/hameau.sock}"
curl -s --unix-socket "$SOCK" -X POST http://localhost/api/declare \
  -H 'content-type: application/json' \
  -d '{"session":"'"$CLAUDE_CODE_SESSION_ID"'","title":"Release 1.1","team":"acme","control":"piloted","fields":{"Branch":"feat/x"}}'
# {"ok":true,"changed":true}
```

`session` is required. `clear_mission: true` forgets the mission, `forget: true` forgets everything the session declared. See [the declarations spec](../spec/declarations.md#3-post-apideclare-for-any-program).

Declarations are kept for a week after their last change, in `~/.config/hameau/declarations.json` (mode `0600`). They never leave the machine as they are.

## Mission boards

For workflows that declare nothing, Hameau can read one or more **mission boards**: markdown tables your orchestrator keeps up to date, one row per mission. Each board has its own vocabulary. Describe them in `~/.config/hameau/config.json` (`HAMEAU_CONFIG`):

```json
{ "boards": [{
    "path": "~/runs/index.md",
    "team": "my-team",
    "columns": { "title": 0, "status": "Status", "agent": "Agent" },
    "control": { "piloted": "^\\s*pilot", "observed": "^\\s*observ" },
    "done": "done|closed|abandoned",
    "orchestrator": { "agent": "orchestrator", "space": "^My - Orchestrator$" }
}] }
```

| Key | Meaning | Default |
|---|---|---|
| `path` | The markdown file (`~` is your home folder). Required | |
| `team` | The board's orchestrator and its sessions form this team, with their own building | none |
| `columns` | The title, status and agent columns, by header name or index | title `0`, status `Statut`, agent `Agent` |
| `control` | Regular expressions on the status that make a session piloted or observed | `^\s*pilot`, `^\s*observ` |
| `done` | A regular expression on the status: finished missions leave the whiteboard | `termin\|fermée\|abandon\|done\|merged` |
| `orchestrator` | The orchestrator: its agent name, and a regular expression on its herdr space's label | agent `orchestrator`, no space |

Rows are matched to sessions by a session id found anywhere in the row, else by the agent's name (the herdr agent name, in the agent column). Regular expressions ignore case.

Without a config file, `HAMEAU_MISSIONS` (a path) and `HAMEAU_PIN_SPACE` (a regular expression on the herdr space's label) describe a single board with the default vocabulary.

`config.json` is your file. If it is not a valid JSON object, Hameau never overwrites it and logs the problem once per version of the file.

## Several orchestrators

Each orchestrator declares its team. Each session joins its own, by `HAMEAU_TEAM` or `HAMEAU_MANAGER`. A session of a team that has an orchestrator is piloted by default. Declared missions go on their team's whiteboard.

Without any declaration, the older rules apply: the agent named `orchestrator`, `HAMEAU_PIN_SPACE`, and the `HAMEAU_MISSIONS` board.
