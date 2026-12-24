// Missions: where a request goes once it passed every check (docs/spec/missions.md, "Launching",
// "Hameau and Francois: mission.offer"). MI-5 (PLIC-25) routes; it never launches anything.
//
// - Without Francois: a card in the Bureau. What it may start, and how, is MI-7's: it plugs in as a
//   `MissionLauncher`. Without one, the card only offers Refuse.
// - With Francois: one offer through `mission.offer` (MI-8 is Francois's side). Hameau never starts
//   Francois itself, and checks who serves its pipe before sending a byte (server/francois.ts).

import type { MissionBlock, MissionCardPlan, MissionFailureCode, MissionProvider, MissionRefusalCode } from "../shared/protocol.ts";
import type { LocalWorkspace } from "./mission-links.ts";

/** A request that passed validation, with what the machine resolved for it. Local only. */
export interface MissionHandoff {
  link: { id: string; url: string; name: string };
  /** The server's mission id (never given to Francois). */
  mission: string;
  ticket: string;
  provider: MissionProvider;
  workspace: LocalWorkspace;
  /** Local time of receipt, and of expiry (receipt + 10 min). */
  receivedAt: number;
  expiresAt: number;
}

/** The plan step before the card: `folder`, `head`, `branch_exists`, `unsupported`; `busy` when the cap of sessions of remote origin is reached. */
export type PlanRefusal = Extract<MissionRefusalCode, "folder" | "head" | "branch_exists" | "unsupported" | "busy">;

/**
 * What `prepare` gives the card: the plan as shown, with its fingerprint. `blocked`: refused for something the person
 * can settle themselves; the card says what, offers no Start, and the plan is resolved again while it is open.
 */
export type PreparedPlan = { ok: true; card: MissionCardPlan } | { ok: false; code: PlanRefusal; blocked?: MissionBlock };

/**
 * Without Francois (MI-7). `prepare` resolves the plan once, before the card is shown, and gives what
 * the card shows with its fingerprint; `start` is called when the person clicked Start on that card,
 * before its expiry, with that fingerprint, and reports what happened through `report` (accepted,
 * started, finished, failed + code). MI-5 never calls anything else.
 */
export interface MissionLauncher {
  prepare(h: MissionHandoff): Promise<PreparedPlan>;
  start(h: MissionHandoff, fingerprint: string, report: (status: "accepted" | "started" | "finished" | { failed: MissionFailureCode }) => void): Promise<void>;
  /** Whether the session it started for this mission still runs (after a restart of the daemon). */
  running?(link: string, mission: string): boolean;
}

/**
 * The one place that says which tools may be launched without Francois, by OS: Windows only, Claude Code only.
 * Grok is excluded under Windows; Linux and macOS are excluded in V1 until there is proof. Codex is excluded too:
 * its read-only sandbox under Windows lets the session read the person's files and reach the loopback, so its
 * read-only ceiling can't be proved to hold against what the person's own account can do on this machine. Its
 * profile (codex-v1) stays proved and kept, for the day it can. Any other case is refused `unsupported` before a card.
 */
export function launchSupported(provider: MissionProvider, platform: NodeJS.Platform = process.platform): boolean {
  return platform === "win32" && provider === "claude";
}

// --- Francois ---------------------------------------------------------------------------------------

/** What Hameau learns of Francois before an offer: whether it answers, as who, and with missions. */
export type FrancoisProbe = "ok" | "unavailable" | "untrusted";

/** The states of an offer (spec, mission.wait). */
export const OFFER_STATES = ["awaitingApproval", "declined", "expired", "cancelled", "accepted", "started", "finished", "failed"] as const;
export type OfferState = (typeof OFFER_STATES)[number];

/** What came back for one call: a state, or an error code Francois gave (its message is never shown). */
export type OfferAnswer = { ok: true; state: OfferState; timedOut?: boolean; code?: string } | { ok: false; error: string };

/** Francois's side, reached through its CLI pipe or socket after the owner check (server/francois.ts). */
export interface FrancoisRoute {
  /** `version` on a connection of its own: answers, served by this user, and `missions: 1`. */
  probe(): Promise<FrancoisProbe>;
  offer(p: { offerId: string; ticket: string; provider: MissionProvider; cwd: string; ttlMs: number }): Promise<OfferAnswer>;
  wait(offerId: string, timeoutMs: number): Promise<OfferAnswer>;
  cancel(offerId: string): Promise<OfferAnswer>;
}

/** Francois's error codes, and the refusal Hameau sends for each (spec, "Error codes"). */
export function refusalForFrancoisError(code: string): MissionRefusalCode {
  switch (code) {
    case "MISSION_UNKNOWN_PROJECT":
      return "folder";
    case "MISSION_PROVIDER_UNAVAILABLE":
      return "provider";
    case "MISSION_BUSY":
      return "busy";
    case "UNTRUSTED":
      return "francois_untrusted";
    default:
      // INVALID_INPUT, MISSION_DISABLED, CLI_BUSY (after its retry), absent, anything unknown.
      return "francois_unavailable";
  }
}

/** A Francois failure code as Hameau sends it: its own when it is one of the spec's, else `francois`. */
export function failureForFrancois(code: string | undefined): MissionFailureCode {
  return code === "changed" || code === "worktree" || code === "launch" ? code : "francois";
}
