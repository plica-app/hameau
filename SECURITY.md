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
  from the browser's storage. A Claude Code mission session has no system sandbox, and two barriers stand between the
  repository and a program that runs. First, **only the listed tools run without asking you**: the launcher gives
  Claude Code, on the
  command line, the list of tools the session has, and an "ask" rule for each one that runs a command (Bash, PowerShell,
  a background monitor), that edits a file (Edit, Write, NotebookEdit), that reaches the web (WebFetch, WebSearch) or that
  starts more work (subagents, workflows, skills), which wins
  over your own allow rules, over a hook that allows, and over the permission classifier; a subagent's commands,
  edits and fetches ask too, and none of these runs without your answer (the tools of the version proved). Claude Code's
  reading tools (Read, Grep, Glob) stay in the mission's worktree and the session's own files, and the memory Claude Code
  keeps for the repository is off. In your Claude Code configuration folder (`~/.claude`), they can still read, without
  asking you, what Claude Code loads from it: your `CLAUDE.md` and the `skills/`, `rules/`, `commands/`, `agents/` and
  `plugins/` folders; in `plugins/`, only what plugins store (`data/`, `store/`), `marketplaces/` and the `.json` files at its
  root are refused. Keep no secret in the rest: what the agent reads goes to the model's provider. Moving the session to another worktree, reaching your other sessions, scheduling, notifying,
  publishing and MCP tools are refused. Nothing starts with a Claude Code older than the version proved, nor in a repository
  you haven't already trusted in Claude Code yourself: a mission never makes that lasting choice for you. Resumed by hand without the launcher's options
  (`claude --resume`), the session is an ordinary one, outside this frame, and the repository's settings and hooks load in it: the card says so. The request shown
  in the terminal leaves out the instructions given to a subagent and a skill's arguments. A subagent you approve may get a worktree and a
  branch of its own, made in your main repository: the request doesn't show it either; its commands and edits still ask you.
  **What the terminal can't show in full is refused without asking you**: stacked accents, control, invisible and private use characters; a command, a
  search or an address taller than the window; a text of more than 400 lines or with a line of more than 1,900 characters; a change to a
  file that would not be shown whole, or to a file outside the worktree. Ordinary accents, emoji and other scripts still ask. A file
  may be taller than the window: **scroll up to read all of it before you answer**. This can't catch every case (a hook
  that can't start, a file changed meanwhile, options Claude Code never shows): **if the terminal says "cannot be shown in full", "not all shown", "places not
  shown" or "[+N chars]", answer No**: the rest is shown nowhere, and "Yes" runs it anyway. "↑ N more lines": scroll up to read the rest, or answer No.
  *En français : ce que le terminal ne peut pas montrer en entier (accents empilés, caractères invisibles, commande plus haute que la
  fenêtre, texte de plus de 400 lignes ou avec une ligne de plus de 1 900 caractères, fichier dont la modification ne se
  verrait pas ou hors du worktree) est refusé sans te demander. Un fichier peut dépasser la fenêtre : remonte pour tout lire avant de répondre.
  Tout n'est pas couvert : si le terminal dit « cannot be shown in full », « not all shown », « places not shown » ou « [+N chars] »,
  réponds No : le reste n'est affiché nulle part et « Yes » l'exécuterait. « ↑ N more lines » : remonte lire le reste, ou réponds No.* Nothing starts while your own settings turn every hook off (`disableAllHooks`).
  Second, git: in a mission session git starts no
  program the repository's configuration names, and your own filters, credential helpers, pager and signing programs
  are off too; a repository whose configuration names one that can't be switched off, whose tree holds a folder shaped
  like a git directory (checked again on the disk once extracted) or a file pointing to one (`gitdir:`), is refused.
  The repository is read when the card is built and again at Start; what the session brings in later (a pull, a
  checkout) is not read again. A command or an edit you approve runs with your rights and can do anything you can, a
  command that gives git another configuration (an option, a variable) or an edit of a file under `.git` included; read
  it before you approve. Turning on again a
  tool whose sandbox reads your profile and reaches the loopback would need a capability for Start that is never
  stored, and the socket closed to it. Starting an agent does run code on your machine, and some risks remain by
  design: a ticket's text and the repository's `CLAUDE.md` or `AGENTS.md` can steer the agent toward a command you may
  approve; a compromised server can propose a plausible launch that you accept; a tool a later version of Claude Code
  adds, or a managed policy that keeps only its own permission rules, is not covered until proved; a session you widen
  to writing does what you allow. They are listed in the spec's
  [residual risks](docs/spec/missions.md#residual-risks) and are not vulnerabilities in themselves.
- **Files Hameau writes** (token, links, declarations): private (`0600`, in a `0700` folder).

A way around any of these is a vulnerability: for missions, a launch without your confirmation, a launch that
differs from the card, a request that carries more than the spec allows, or repository code that runs at launch.
