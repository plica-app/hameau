// Where Hameau keeps its files: one data folder, HAMEAU_HOME (default ~/.config/hameau, where every
// version so far has written), from which every path derives. Each file keeps its own override
// (HAMEAU_TOKEN_FILE, HAMEAU_SOCKET…), so nothing moves for an existing installation.
//
// Functions, not constants: each module still resolves its path when it is first loaded, as it did
// before, so a test that sets HAMEAU_STATE before importing roster.ts keeps working even if another
// module was loaded first.
//
// The hook script and the `hameau` command (hooks/) apply the same rule for the socket, in shell.

import os from "node:os";
import path from "node:path";

/** The data folder: HAMEAU_HOME, or ~/.config/hameau. */
export function hameauHome(): string {
  return process.env.HAMEAU_HOME || path.join(os.homedir(), ".config", "hameau");
}

/** "~/x" (under Windows "~\x" too) -> the home folder's x. Anything else is kept as is. */
export function expandHome(p: string, home = os.homedir(), windows = process.platform === "win32"): string {
  return p.replace(windows ? /^~(?=$|[\\/])/ : /^~(?=$|\/)/, () => home);
}

/** A file of the data folder, unless its own variable says otherwise. */
const inHome = (variable: string, name: string) => () => process.env[variable] || path.join(hameauHome(), name);

export const paths = {
  /** The local token (0600). */
  token: inHome("HAMEAU_TOKEN_FILE", "token"),
  /** The service's Unix socket (0600, in a 0700 folder). */
  socket: inHome("HAMEAU_SOCKET", "hameau.sock"),
  /** The hooks' own transport, for the sessions the missions launcher starts: hook events only (Windows). */
  hookSocket: inHome("HAMEAU_HOOK_SOCKET", "mission-hooks.sock"),
  /** Mission boards, building name (written by the user too). */
  config: inHome("HAMEAU_CONFIG", "config.json"),
  /** The machine's links to villages, with their device tokens. */
  cloud: inHome("HAMEAU_CLOUD_FILE", "cloud.json"),
  /** First names and sessions seen. */
  roster: inHome("HAMEAU_STATE", "roster.json"),
  /** What sessions declared (missions, teams). */
  declarations: inHome("HAMEAU_DECLARATIONS", "declarations.json"),
  /** The account last described by the linked servers (GET /v1/me). */
  account: inHome("HAMEAU_ACCOUNT_FILE", "account.json"),
  /** Ticket keys and days already sent to a village. */
  costsSent: inHome("HAMEAU_COSTS_SENT_FILE", "costs-sent.json"),
  /** Missions, machine side: the emergency switch and the local limits (server/mission-links.ts). */
  missions: inHome("HAMEAU_MISSIONS_FILE", "missions.json"),
  /** Mission ids already seen, per link, with their latest status, and the local caps (server/mission-seen.ts). */
  missionsSeen: () => path.join(hameauHome(), "missions-seen.json"),
  /** The local missions journal, one JSON line per event (server/mission-journal.ts). */
  missionsLog: () => path.join(hameauHome(), "missions.log"),
  /** Sessions Hameau started for missions (server/mission-sessions.ts): the cap, the "mission" origin. */
  missionsSessions: () => path.join(hameauHome(), "missions-sessions.json"),
  /** The Claude configuration folders named to `hooks install`, besides ~/.claude (server/claude-dirs.ts). */
  claudeDirs: () => path.join(hameauHome(), "claude-dirs.json"),
  /** The other accounts' `projects` folders, where sessions were seen. */
  claudeProjects: () => path.join(hameauHome(), "claude-projects.json"),
  /** The installed copy of the hook script's folder. */
  hooks: () => path.join(hameauHome(), "hooks"),
  /** The installed `hameau` command's folder. */
  bin: () => path.join(hameauHome(), "bin"),
  /**
   * Attached files. Without HAMEAU_HOME they stay where they always were (~/.cache/hameau/uploads),
   * so an update moves nothing; with it, everything lives in the one folder.
   */
  uploads: () => process.env.HAMEAU_UPLOADS || (process.env.HAMEAU_HOME ? path.join(hameauHome(), "uploads") : path.join(os.homedir(), ".cache", "hameau", "uploads")),
};

/** The files that hold secrets or personal data: made 0600 at start whatever an older version left. */
export function privateFiles(): string[] {
  return [paths.token(), paths.cloud(), paths.config(), paths.costsSent(), paths.roster(), paths.declarations(), paths.account(), paths.missions(), paths.missionsSeen(), paths.missionsLog(), paths.missionsSessions(), paths.claudeDirs(), paths.claudeProjects()];
}
