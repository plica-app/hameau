# Hameau

*[Français](README.fr.md)*

**See every Claude Code session on your machine, live, in a small 3D hamlet.** Who is working, who waits for
you, what each one is doing, their subagents, their missions. Answer them from one place.

![Hameau's 3D view: agents at their desks, interns in the basement, the hostess at the front desk](docs/assets/hameau.jpg)

Hameau is a small local daemon. It listens to the hooks of Claude Code, so it sees every session, wherever it
was started. It serves the **Bureau**, a web interface on `127.0.0.1`, and a versioned **protocol** that
orchestrators and other tools can plug into. Nothing leaves your machine unless you link it to a team server
yourself.

- **Every session, live**: status (working, waiting for a permission or a decision, done), current tool, context
  fill, full conversation, subagents ("interns").
- **Act from one place**: reply, interrupt, pick an option, read the terminal, start a new session. This needs
  the [herdr](https://herdr.dev) terminal host, which is **optional**. Without it, sessions are shown read-only.
- **Orchestrators and teams**: a workflow declares who pilots whom (`HAMEAU_TEAM`, `hameau mission …`), and the
  Bureau shows it.
- **A protocol, not just an app**: [declarations, local API and publication](docs/spec/README.md), with JSON
  Schemas and a conformance suite.

## Requirements

- macOS or Windows (Linux works with `npm start`)
- [Node.js](https://nodejs.org) 24 or later, git
- [Claude Code](https://claude.com/claude-code)
- Optional, on macOS and Linux: [herdr](https://herdr.dev), to drive the sessions and not only watch them

## Quick start

```bash
git clone https://github.com/TheBidouilleAgency/hameau.git
cd hameau
npm install
npm run service:install   # builds the Bureau, keeps the daemon running (launchd, or a scheduled task on Windows)
npm run hooks:install     # Claude Code sends its events to Hameau (a backup of settings.json is made)
npm run open              # opens the Bureau in your browser
```

Then start a new Claude Code session anywhere: it walks into the hamlet. `npm run status` says what runs.

**Without the service** (Linux, or just to try): `npm run build`, then `npm start` in one terminal, and
`npm run hooks:install` and `npm run open` in another.

**With herdr**: install it, then run `npm run service:install` again. Sessions started in herdr can then be
driven from the Bureau. This isn't supported on Windows: sessions are read-only there.

## Documentation

| | |
|---|---|
| [Quick start](docs/en/quickstart.md) | Install, update, troubleshoot |
| [Concepts](docs/en/concepts.md) | Daemon, Bureau, hooks and herdr, statuses, orchestrators, interns |
| [The Bureau](docs/en/bureau.md) | The 3D view, conversations, terminal, notifications |
| [Plug in a workflow](docs/en/declare.md) | Declare roles, teams and missions from any orchestrator |
| [CLI reference](docs/en/cli.md) | The `hameau` command, npm scripts, environment variables |
| [Running as a service](docs/en/service.md) | macOS, Windows, Linux, the data folder |
| [With Francois](docs/en/francois.md) | The sessions Francois starts, in the Bureau |
| [Team server](docs/en/team-server.md) | Optional publication to a server you choose |
| [Security and privacy](docs/en/security.md) | The socket, the token, what leaves the machine |
| [Uninstall](docs/en/uninstall.md) · [FAQ](docs/en/faq.md) · [Architecture](docs/en/architecture.md) | |
| [The protocol](docs/spec/README.md) | Declarations, local API, publication: specs and schemas |

The same documentation is on [hameau.io/en/docs](https://hameau.io/en/docs), and in French in [docs/fr](docs/fr/index.md).

## Contributing

Issues and pull requests are welcome, in English or French: see [CONTRIBUTING.md](CONTRIBUTING.md) (commits are
signed off, DCO) and the [code of conduct](CODE_OF_CONDUCT.md). Report vulnerabilities privately:
[SECURITY.md](SECURITY.md).

```bash
npm test && npm run typecheck && npm run build
npm run spec:check && npm run conformance
```

## License and trademark

Hameau's code is under the [Apache-2.0](LICENSE) license, © 2026 Enzo Viry (TheBidouilleAgency). Third-party
attributions (fonts under OFL, CC0 3D models, herdr) are in [NOTICE](NOTICE).

The name and the logo "Hameau" are not under a free license: see [TRADEMARKS.md](TRADEMARKS.md).
