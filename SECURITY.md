# Security policy

*En français : signale une faille en privé, par un avis de sécurité GitHub ou à bonjour@hameau.io, jamais dans une
issue publique. Réponse sous 5 jours ouvrés.*

## Report a vulnerability

Please **do not open a public issue**. Report it privately, either:

- with a [GitHub security advisory](https://github.com/plica-app/hameau/security/advisories/new)
  (preferred), or
- by email to **bonjour@hameau.io**, with "security" in the subject.

Include what you found, how to reproduce it, and what an attacker could do with it. We acknowledge within
**5 working days**, keep you informed, and credit you in the release notes unless you prefer otherwise. Please give
us a reasonable time to fix it before you talk about it publicly (90 days at most).

## Supported versions

Only the latest release gets security fixes while Hameau is in 0.x.

## What matters most

Hameau runs on your machine and sees your Claude Code sessions. The boundaries it defends, described in
[the local API spec](docs/spec/local-api.md):

- **The daemon's socket and token**: only your own account may read the state or act on your agents. Another
  account of the machine, or a web page you visit, must not (Host and Origin checks, no CORS, the token never sent
  over TCP by Hameau's own tools).
- **What leaves the machine**: nothing, unless you link the machine to a team server, and then only the thin
  snapshot described in [the publication spec](docs/spec/publication.md), for the folders you chose. If you turn
  missions on, also a label, ticket prefixes and tools for each folder you allowed, and coded statuses.
- **Missions** (specified, not released yet, off by default): a team server may ask your own machine to start an
  agent session on a Jira ticket, as described in [the missions spec](docs/spec/missions.md). The boundary: only on
  links and folders you turned on, on the machine; a request carries no text, path, mode or argument; nothing starts
  unless a person confirms on the machine a card built from local data, and what starts is exactly what the card
  showed; at launch the repository's git hooks, settings, hooks and MCP servers are disabled, and the session starts under a
  read-only ceiling. **V1: Windows, Claude Code only**, in plan mode; **Codex and Grok are excluded, with or without
  Francois** (Linux and macOS are refused until proved). Codex's read-only sandbox under Windows doesn't block the
  network (nor reading your files). The local token over TCP can't start, steer or set up anything: Start, the
  missions folders and limits take a Bureau session only. That session protects against forging (the token file
  can't make one), not against theft by a program of your account: one can get it through the socket, or read it
  from the browser's storage. A Claude Code mission session, without a system sandbox, runs such a program only
  through a command you approve or one of your own allow rules, which could already do anything you can; turning on
  again a tool whose sandbox reads your profile and reaches the loopback would need a capability for Start that is
  never stored, and the socket closed to it. In a mission session git starts no program the repository's configuration
  names, and your own filters, credential helpers, pager and signing programs are off too; a repository whose
  configuration names one that can't be switched off, or whose tree holds a folder shaped like a git directory, is
  refused. The repository is read when the card is built and again at Start; what the session brings in later (a
  pull, a checkout) is not read again, and a command that gives git another configuration (an option, a variable)
  runs what it names, like any command you approve. Starting an agent does run code on your machine, and some risks
  remain by design: a ticket's text and the repository's `CLAUDE.md` or `AGENTS.md` can steer the agent; a
  compromised server can propose a plausible launch that you accept; plan mode runs a command once you approve it,
  or when your own allow rules in `~/.claude` do, with your rights; a session you widen to writing does what you
  allow. They are listed in the spec's
  [residual risks](docs/spec/missions.md#residual-risks) and are not vulnerabilities in themselves.
- **Files Hameau writes** (token, links, declarations): private (`0600`, in a `0700` folder).

A way around any of these is a vulnerability: for missions, a launch without your confirmation, a launch that
differs from the card, a request that carries more than the spec allows, or repository code that runs at launch.
