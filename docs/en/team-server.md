# Team server

Publishing to a team server is optional. This page explains how to link your machine to one, what Hameau sends and never sends, how to choose the folders it covers, the "direct" option, and how to unlink.

Hameau knows **no server by default**: without a link, nothing leaves your machine. A team server is any server that implements [the publication spec](../spec/publication.md), such as Plica. It receives a thin snapshot of your building and shows your team's village. Hameau itself only publishes: the online view belongs to the team server.

## Link your machine

You need the `https://` address your team server gives you, and at least one folder to publish.

**From the Bureau**: **Settings → My villages → Link a village**. Fill in the address (required), an optional building name and the published folders, then **Link**. The Bureau shows a code and opens the page where you enter it. The window updates by itself once the server confirms.

**From a terminal**:

```bash
hameau link https://team.example --include ~/dev/my-project [--exclude ~/dev/my-project/hr] [--name "The workshop"]
```

or, with npm:

```bash
npm run village:login -- https://team.example "The workshop" --include ~/dev/my-project
npm run village:status
```

Both print a code and the page where you enter it, then wait. With `hameau link`, Ctrl-C stops waiting; the linking goes on in the Bureau. Linking follows the device authorization flow described in [the publication spec](../spec/publication.md#linking-a-machine).

## What is published

Once linked, the daemon publishes a reduced snapshot of its building, for the folders you chose:

- first names, statuses, which agent is the orchestrator;
- one word of activity (`read`, `test`, `git`…);
- how full the context is;
- the interns' first names.

It **never** publishes mission titles, paths, repositories, branches, messages, prompts or terminal output. Identifiers are replaced by an HMAC computed with a secret that never leaves the machine. By default, the team server sends nothing back to drive your machine: it only answers, and `GET /v1/me` says what it accepts. The one exception, [missions](#missions), is off until you turn it on, on the machine.

The Bureau on your machine always shows everything, whatever you publish.

## Scope: the folders you choose

A machine can be linked to several team servers (your company's, a personal one…). Each one only receives the agents working in **the folders you gave it**. A folder covers its subfolders, and you can exclude some. Nothing is published while no folder is chosen. A git worktree counts as its repository, wherever it was created: with `~/dev/my-project`, the agents of a worktree of that repository opened in `~/worktrees/my-project-feat` are published too (excluding `~/worktrees` keeps them out).

Change a link's folders in **Settings → My villages → Folders…**. The rule lives in [`shared/scope.ts`](../../shared/scope.ts), with no dependency, so other tools can reuse it.

Under Windows, write a folder `E:\projects`, `E:/projects` or `~\dev`: case doesn't matter. Network folders (`\\server\…`, `\\wsl$\…`), paths with `..` and `E:folder` are refused, and a session working in one is never published. As on macOS and Linux, links are not followed: exclude a junction's or a `subst` drive's own path too.

## The "direct" option

Off by default, set per link: **Also send each agent's ticket, wait and consumption**. When you turn it on, that server also receives, for each published agent:

- the ticket key read from the git branch name (for example `DEMO-137`), never the branch itself;
- whether it waits for a human (a permission, a decision or a review), and since when;
- its last activity, rounded to 5 minutes.

And, per ticket and per day (UTC), four numbers on what the agents consumed:

- an **API-equivalent** amount in cents: what those tokens would cost at the public per-token API price, even if you are on a subscription;
- the tokens of models without a known price;
- the total number of tokens;
- the **active minutes**.

Never per session, never a model name. Tickets are only sent for the ticket prefixes (Jira project keys) the server accepts, and consumption only to a server that announces `costs` in `/v1/me`. If you turned the option on with an older version, consumption is not included until you confirm it in the settings (**Include consumption**).

Prices live in [`server/prices.ts`](../../server/prices.ts), dated, with their source in a comment, fast mode included for the models whose price page gives one. An unknown model, or a fast-mode answer from a model without a fast price, keeps its tokens but gets no amount.

Active time is defined in [`server/costs.ts`](../../server/costs.ts): the moments an agent was working (its answers and its tools' results, at most 5 minutes per silence), never time spent waiting for a person, including the work of subagents (their own transcripts). Two agents on the same ticket at the same time count once on one machine; machines add up.

The keys already sent are kept in `~/.config/hameau/costs-sent.json` (`0600`, keys and days only), so Hameau can withdraw, by sending zeros, what the server must no longer keep: folders or prefixes reduced, option turned off, link removed.

The exact payloads are in [the publication spec](../spec/publication.md#the-direct-option).

## Missions

**Specified, not released yet. Off by default**, per server and per folder, and only you can turn it on, on your machine. The contract is [the missions spec](../spec/missions.md).

With missions on, the team server can ask **your own machine** to start an agent session on a Jira ticket, with or without Francois. **V1: Windows, Claude Code only; Codex and Grok are excluded, with or without Francois.** What it can send is closed: a ticket key, a tool, an id for one of the folders you allowed, Francois yes or no. Never a prompt, a path, a branch, a permission mode or an argument. Hameau fetches these requests itself; nothing new listens on your machine.

Nothing starts until you confirm it on the machine, on a card that shows the ticket, the folder, the commit, the tool, the account and the mode, all read locally. What starts is exactly what the card showed. The session starts read-only, with the repository's git hooks, settings, hooks and MCP servers disabled; you widen it yourself, in the session.

What leaves the machine in addition: for each folder you allowed, a label you choose (never its path or name), the accepted ticket prefixes and the available tools; and for each request, a status code (received, refused, started…). The session itself is published like any other of that folder, since [its worktree counts as its repository](#scope-the-folders-you-choose), without saying that it comes from a mission; exclude `~/hameau-missions` to keep these sessions out.

When a request arrives, Hameau checks it on the machine before anything else: its exact shape, that it comes from your own account, its time, the folder, the ticket prefix and the tool you allowed there. A request that fails any check is refused with a code and never shows a card. A request that passes shows a card in the Bureau (or in Francois, if you chose it for that folder), with a fixed notification ("A session is requested — to confirm in Hameau") that never repeats anything the server sent. A card lasts 10 minutes, one at a time; after 3 refusals in a row, or 3 invalid requests in a day, missions turn off for that server until you turn them back on, after reading the journal of what was refused. Every request, its outcome and why are kept in a private journal on the machine (`missions.log`, 30 days), shown in My villages.

**Without Francois, on Windows only**, with Claude Code only (Codex and Grok are excluded in V1; macOS and Linux are
until there is proof), the Bureau's card also shows what will run, read on the machine: the full `HEAD` commit (its
author, date and first line marked as text from the repository), the branch created (`mission/<KEY>`, refused if it
already exists), the working folder (`~/hameau-missions/…`, outside the repository), the program by its path, the
tool's configuration folder (its account), the effective mode (read-only), the exact command and the first message
("Ticket ESP-123. Start by reading the ticket and proposing a plan.": no ticket text, the agent reads it with your
own tools). It also says what the session will
ask you, what is refused to it, that its reading tools stay in the working folder, and that in the session git starts no program the repository's configuration names (and your filters are off). **Start** works only with a click, once the
card has been in view for 2 seconds (counted again when it comes back in view), and only from the Bureau. Just before launching, Hameau works
everything out again: if anything changed (the commit, a branch that appeared, a setting, the program updated),
nothing starts and the request fails with the code `changed`. The session opens in a new window, without a shell,
and shows in the hamlet with the origin "mission". For this, Hameau compiles once, on your machine, a small
launcher from its source (`server/native/hameau-launch.cs`), with the C# compiler that ships with Windows. The
request's folder must be the root of a git repository (not a subfolder, not a linked worktree). One such session at
a time by default (up to 4).

Starting an agent runs code on your machine, and some risks remain:

- the ticket's text and the repository's `CLAUDE.md` or `AGENTS.md` can steer the agent, within what read-only allows;
- a compromised server can propose a launch that looks plausible: read the card before you click;
- once you widen a session to writing, it runs what you allow (Codex and Grok, which would run what their sandbox allows without asking, are not in V1);
- a command you approve can do anything you can: your own "allow" rules in `~/.claude` don't lift these questions, but your other settings apply;
- resumed by hand (`claude --resume`), the session is an ordinary one: these rules are gone.

They are detailed in the spec's [residual risks](../spec/missions.md#residual-risks).

## Building name

Without a name you chose, your building is called "Atelier" followed by four random characters ("Atelier K7QM"), picked once and kept in `config.json`. Never your machine's name or your account name, which often say who you are.

A link made by an older version without a stored name takes this neutral name. A stored name is never changed without you, even if it is your machine's name: the settings warn you, and **Rename** changes it for that server.

## Server address

Only `https://` is accepted: the device token and the snapshots never travel in clear.

- `http://` is only accepted for a server running on your machine, under the names `localhost`, `127.0.0.1` or `[::1]`. Not `*.localhost` or `.test`: the system may hand those to an ordinary DNS.
- A link already saved with `http://` stays listed (so you can unlink it), but nothing is sent to it any more.
- Calls to the server follow no redirect.
- The verification page the server returns is only opened if it is `https://` (or `http://` on exactly the same origin as a local server: scheme, host and port).

## My account

Once linked, **Settings** shows **My account**: the login, a label and a link ("See my account"), as the server describes them in `/v1/me`. Hameau shows them and nothing else: it locks nothing and sells nothing. The last answer is kept in `account.json`.

## Unlink

In **Settings → My villages**, **Unlink** stops publishing to that server. From a terminal:

```bash
npm run village:logout -- <id>   # one link (ids from npm run village:status)
npm run village:logout           # every link
```

Before forgetting a link's token, Hameau sends zeros for the consumption figures it sent there, so the server can drop them. The machine may stay listed on the team server: remove it there too.
