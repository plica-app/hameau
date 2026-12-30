// The proof each action of POST /api/action needs (server/routes.ts checks it before server/actions.ts runs it).
//
// - "session": the Bureau, opened with a one-time code that only the socket hands out (`hameau open`, the app).
//   Its signature needs a key that lives in the daemon's memory only (server/auth.ts): a program that reads the
//   token file can't make one. It protects against forging, not against theft: a program of the account can ask
//   the socket for a code, or read the live session from the browser's storage (a bearer secret). A Claude Code
//   mission session (no system sandbox) runs such a program only through a command the person approves or an allow
//   rule of theirs, which could already do as much. Turning on again a tool whose sandbox reads the profile and
//   reaches the loopback would need a capability for Start that is never stored (the page's memory only, given when
//   the code is traded), and the socket closed to it.
// - "socket": this user's own tools over the Unix socket (Windows: the named pipe and its mutual proof).
// - "token": `x-hameau-token` over TCP. Anything that can read the token file has it, a program started by a
//   session included: only what reads, and the harmless actions. Never what starts or steers a session, never
//   what changes what leaves the machine, never the missions.
//
// Three actions only the Bureau may do: pressing Start on a mission card (and saying the card is in view), and the
// missions folders and limits. They have no command; the card is the human's confirmation. `missions_enable` also
// takes the socket, for `hameau missions enable` in a terminal: the daemon can't tell a person from a program of
// the same account on the socket. A session that runs under a sandbox can't open it (the read-only sandbox of
// the tools the missions launcher starts is proved to refuse it); one without a sandbox asks the person before
// each command (plan mode). The rest of the missions settings either only narrow what is accepted, or read.
//
// Missing from this table (an action added later): socket or session, never the token.
//
// Routes other than /api/action still take the token (server/routes.ts): reading the state, a transcript or an
// agent's screen, and /api/hook, /api/declare (what a session says of itself), /api/upload (a file kept for a
// prompt). None starts or steers a session, nor changes a setting.

import type { Action } from "../shared/protocol.ts";
import type { Proof } from "./routes.ts";

type Name = Action["action"];

const ALL: readonly Proof[] = ["socket", "token", "session"];
const LOCAL: readonly Proof[] = ["socket", "session"];
const BUREAU: readonly Proof[] = ["session"];

export const ACTION_PROOFS: Readonly<Record<Name, readonly Proof[]>> = {
  // Harmless: looks, names, colours.
  focus: ALL,
  set_name: ALL,
  mark_seen: ALL,
  set_brand: ALL,
  // The language also writes a mission's brief, so a card's plan: changing it would get an open card refused.
  set_lang: LOCAL,
  // Starts or steers a session.
  hire: LOCAL,
  prompt: LOCAL,
  keys: LOCAL,
  // The hooks (what observes the sessions), the token, what is published and where.
  hooks: LOCAL,
  rotate_token: LOCAL,
  village_login: LOCAL,
  village_logout: LOCAL,
  village_rename: LOCAL,
  village_scope: LOCAL,
  village_direct: LOCAL,
  // Missions.
  missions_consent: LOCAL,
  missions_journal: LOCAL,
  missions_disable: LOCAL,
  missions_halt: LOCAL,
  missions_workspace_remove: LOCAL,
  missions_card_refuse: LOCAL,
  missions_enable: LOCAL,
  missions_workspace: BUREAU,
  missions_limits: BUREAU,
  missions_card_seen: BUREAU,
  missions_card_start: BUREAU,
};

/** The proofs an action accepts; an unknown name gets the socket or a session (it is refused later anyway). */
export function actionProofs(name: unknown): readonly Proof[] {
  return typeof name === "string" && Object.hasOwn(ACTION_PROOFS, name) ? ACTION_PROOFS[name as Name] : LOCAL;
}
