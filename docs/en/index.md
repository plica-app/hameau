# Hameau documentation

Hameau is a small open-source daemon (Apache-2.0) that runs on your machine and sees your Claude Code sessions. It shows them in the Bureau, a 3D office in your browser, where you can see who is working, who waits for you, and read every conversation. It also exposes a versioned protocol, so other tools can plug into it.

## What it does

Hameau works for one person on one machine. It learns what each Claude Code session does through Claude Code hooks: a session starts, sends a message, runs a tool, asks for a permission, ends a turn. It reads each session's transcript to show the full conversation, and the transcripts of its subagents, which the Bureau shows as interns in the basement.

When your sessions run inside [herdr](https://herdr.dev), a terminal host, Hameau can also drive them: reply, interrupt, pick an option in a dialog, read the screen, and start new sessions from the Bureau. herdr is optional. Without it, every session still shows, read-only.

Nothing leaves your machine unless you link it to a team server whose address you give. Hameau knows no server by default, sells nothing and locks nothing.

```text
claude (your subscription) ── hooks ──▶ Hameau daemon ◀── socket ──▶ herdr (terminal host, optional)
                                          │  transcripts, interns, first names, missions
                                          ├── Unix socket ──▶ the hameau command, scripts, native clients
                                          ├── SSE / POST (127.0.0.1:7420) ──▶ the Bureau (3D, in your browser)
                                          └── publication only ──▶ a team server (optional, off by default)
```

## Pages

| Page | What you find there |
|---|---|
| [Quick start](quickstart.md) | Install on macOS or Windows, see your first session, update, fix an empty Bureau |
| [Concepts](concepts.md) | The daemon, the Bureau, sources, statuses, orchestrators and teams, interns, first names, missions |
| [The Bureau](bureau.md) | The 3D office, messaging, the terminal, notifications, hiring, the interface language |
| [Declare your workflow](declare.md) | Tell Hameau what a session is: environment variables, the `hameau mission` command, `POST /api/declare`, mission boards |
| [Reference](cli.md) | The `hameau` command, npm scripts, environment variables, dev mode |
| [Running as a service](service.md) | macOS, Windows, Linux, the data folder |
| [With Francois](francois.md) | The sessions Francois starts, in the Bureau |
| [Team server](team-server.md) | Publishing to a team server: what is sent, what never is, folder scope, the "direct" option |
| [Security and privacy](security.md) | How the local service is protected, what leaves the machine, reporting a vulnerability |
| [Uninstall](uninstall.md) | Remove everything Hameau put on your machine |
| [FAQ](faq.md) | herdr, Windows and Linux, subscriptions, network traffic, known limits |
| [Architecture](architecture.md) | For contributors: code layout, tests, type checks, schemas, conformance |

The protocol itself is specified in [the spec](../spec/README.md): [declarations](../spec/declarations.md), [local API](../spec/local-api.md) and [publication](../spec/publication.md).
