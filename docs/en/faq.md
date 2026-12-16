# FAQ

Short answers to the questions people ask most about Hameau: herdr, supported systems, subscriptions, network traffic, design choices, known limits, contributing and the trademark.

## What is herdr? Do I need it?

[herdr](https://herdr.dev) is a terminal host: it runs your terminals and lets other programs drive them over a socket. You don't need it, and it isn't supported on Windows. Without herdr, Hameau sees every Claude Code session through its hooks: status, activity, conversation, interns, all read-only.

herdr adds what needs a hand on the terminal: **driving** an agent (reply, interrupt, pick an option), **reading its screen**, and **hiring** (starting a new Claude Code session from the Bureau). Install herdr, then run `npm run service:install` again. See [With herdr](quickstart.md#with-herdr).

## Does it run on Windows? On Linux?

On Windows, yes: a background service starts when you log on, without administrator rights. See [Windows](service.md#windows). Your sessions are read-only there: **driving them through herdr isn't supported** on Windows. WSL is untested.

On Linux the daemon works: run `npm start` under the tool of your choice. There is no service script yet (`npm run service:install` is for macOS and Windows only); a systemd unit is planned. See [Linux](service.md#linux).

macOS is the recommended system.

## Does it work with a Claude subscription?

Yes. Hameau doesn't call the Claude API and needs no API key. It watches the Claude Code CLI you already use, with your usual login, through its hooks and transcripts. Hiring starts the same interactive CLI.

The "direct" option of a team server can report an **API-equivalent** amount per ticket: what the tokens would cost at the public API price, even on a subscription. It is a yardstick, not a bill. See [The "direct" option](team-server.md#the-direct-option).

## What does it send over the Internet?

Nothing by default. Only two things can leave your machine, and both are opt-in:

- the thin snapshot sent to a team server you linked, for the folders you chose;
- your coordinates, rounded to about 1 km, sent to Open-Meteo every 15 minutes, if you turned on the real weather.

No telemetry. See [What leaves your machine](security.md#what-leaves-your-machine).

## Why a daemon and a socket?

A daemon, because the hooks need something always listening: every Claude Code session sends its events to it, and the Bureau, the `hameau` command and other clients all read the same live state.

A Unix socket, because only your account can connect to it, so no secret needs to travel. A TCP port can be taken over by another account while the daemon is stopped: Hameau's own tools never send anything to it. The port only serves the Bureau, behind a one-time code and a signed session. See [Security and privacy](security.md).

## Can I run it without the Bureau?

Yes: `HAMEAU_HTTP=off` keeps the daemon on its socket only, without a TCP port. See [Socket-only mode](concepts.md#socket-only-mode).

## Known limits

- The browser asks for the open conversation again every 1.5 seconds, and the daemon refreshes its state every 2 seconds (`HAMEAU_POLL_MS`). This is cheap: only the bytes added to a transcript are read.
- Only Claude Code sessions have a message thread. Other agents only show their terminal.
- Terminal output is read again every 1.5 seconds, without a continuous stream: herdr doesn't expose a raw terminal stream on its socket.
- A pane wider than about 135 columns becomes small in the standard panel.

## How do I contribute?

Read [CONTRIBUTING.md](../../CONTRIBUTING.md). Contributions are signed off under the DCO (`git commit -s`). For the code layout and the checks to run, see [Architecture](architecture.md).

## Can I use the name "Hameau"?

The code is under the Apache-2.0 license. The name and the logo are not: see [TRADEMARKS.md](../../TRADEMARKS.md).
