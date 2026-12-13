#!/bin/sh
# Hameau: forwards one Claude Code hook event to the local Hameau daemon.
# Installed by `npm run hooks:install` (or the desktop app). It never blocks or fails Claude:
# the event is sent in the background with a 2 s cap, and the script always exits 0.
#
# What leaves this script: the hook's JSON (session id, cwd, transcript path, event, tool name
# and input), the host pane / Hameau agent id and the HAMEAU_* declarations (role, team, control,
# manager, mission) and HAMEAU_HOST (the application that starts the session and answers it), to the
# local daemon only.
#
# It goes ONLY over the daemon's Unix socket (~/.config/hameau/hameau.sock, 0600 in a 0700 folder:
# only this user can connect, so no secret is needed). No socket, or nothing answering on it: the
# event is dropped, silently. Never TCP: whatever listens on the port while Hameau is down (another
# account can) would get the event, and tool events carry code and prompts.

# When this event happened, first thing: each event is sent by its own curl in the background, so
# they may reach the daemon out of order; this clock puts them back in order (nanoseconds where
# `date` has them; otherwise the daemon falls back on arrival order).
at="$(date +%s%N 2>/dev/null)"

# Same rule as server/paths.ts: HAMEAU_SOCKET, else the data folder (HAMEAU_HOME, else ~/.config/hameau).
sock="${HAMEAU_SOCKET:-${HAMEAU_HOME:-$HOME/.config/hameau}/hameau.sock}"
payload="$(cat 2>/dev/null)" || exit 0
[ -n "$payload" ] || exit 0
[ -S "$sock" ] || exit 0
command -v curl >/dev/null 2>&1 || exit 0

# The declarations (mission title, team…) go in headers handed to curl on file descriptor 3, never as
# arguments: `ps` shows arguments to every account. Line breaks are removed so a value can't add a
# header of its own.
clean() { [ -n "$1" ] && printf '%s' "$1" | tr -d '\r\n'; }

(
  agent="$(clean "${HAMEAU_AGENT_ID:-}")"; pane="$(clean "${HERDR_PANE_ID:-}")"; pid="$(clean "${CLAUDE_PID:-}")"
  role="$(clean "${HAMEAU_ROLE:-}")"; team="$(clean "${HAMEAU_TEAM:-}")"; control="$(clean "${HAMEAU_CONTROL:-}")"
  manager="$(clean "${HAMEAU_MANAGER:-}")"; mission="$(clean "${HAMEAU_MISSION:-}")"; at="$(clean "$at")"
  host="$(clean "${HAMEAU_HOST:-}")"
  printf '%s' "$payload" | curl -s -m 2 --connect-timeout 1 -o /dev/null -X POST --unix-socket "$sock" "http://localhost/api/hook" \
    -H 'content-type: application/json' -H @/dev/fd/3 --data-binary @- 3<<EOF
x-hameau-agent: ${agent}
x-hameau-pane: ${pane}
x-hameau-pid: ${pid}
x-hameau-role: ${role}
x-hameau-team: ${team}
x-hameau-control: ${control}
x-hameau-manager: ${manager}
x-hameau-mission: ${mission}
x-hameau-at: ${at}
x-hameau-host: ${host}
EOF
) >/dev/null 2>&1 &

exit 0
