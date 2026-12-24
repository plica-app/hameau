// The mission card (docs/spec/missions.md, "The card"), MI-5: shown when a request passed every check
// on this machine. Built from local data only: who asks is the link's address and local name (never
// the server's label); the ticket key and the tool are the only values that came from the request,
// after validation. Every text is plain text, never markdown or HTML.
//
// Refuse is the default (Enter and Escape refuse). Start (MI-7) shows only with the plan the launcher
// resolved, works only after the card has been in view for 2 seconds without interruption (the page
// visible; counted from the moment it is, here and by the daemon, which this card tells), and only with a
// pointer click (a click produced by the keyboard is ignored). It sends the plan's fingerprint: the launcher launches
// only if the plan, resolved again, is the same. With Francois, the card is in Francois: the Bureau
// shows a line and no button.

import { useEffect, useMemo, useRef, useState } from "react";
import type { MissionCard as Card } from "../../../shared/protocol.ts";
import { postAction } from "../lib.ts";
import { followCardView } from "../cardView.ts";
import { t } from "../i18n.ts";

const TOOL_NAMES: Record<Card["provider"], string> = { claude: "Claude Code", codex: "Codex", grok: "Grok" };

function left(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** How long the card must have been visible before Start works (spec, "The card"). */
export const START_DELAY_MS = 2000;

export function MissionCard({ card, onToast }: { card: Card; onToast: (msg: string, kind?: "info" | "error") => void }) {
  const [now, setNow] = useState(Date.now());
  /** Since when the card is in view without interruption (null: not in view). */
  const [shownAt, setShownAt] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const refuseRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const plan = card.startable ? card.plan : undefined;
  /** This view's own id for the card and its plan: another tab or window counts on its own, another plan anew. */
  const view = useMemo(() => crypto.randomUUID().replace(/-/g, ""), [card.id, plan?.fingerprint]);
  useEffect(() => {
    refuseRef.current?.focus();
  }, [card.id, card.plan?.fingerprint]);
  useEffect(() => {
    // The daemon counts the wait from what the card tells it: in view, not anymore, and gone (unmounted).
    if (typeof document === "undefined") return;
    return followCardView(document, {
      shown: (visible) => setShownAt(visible ? Date.now() : null),
      tell: (visible) => {
        if (plan) void postAction({ action: "missions_card_seen", card: card.id, view, visible }).catch(() => {});
      },
    });
  }, [card.id, plan?.fingerprint, view]);
  const waitMs = shownAt === null ? START_DELAY_MS : Math.max(0, shownAt + START_DELAY_MS - now);

  const start = async (e: React.MouseEvent) => {
    // A pointer click only: Enter or Space on the button produce a click with no pointer (detail 0).
    if (busy || !plan || e.detail === 0 || shownAt === null || Date.now() - shownAt < START_DELAY_MS) return;
    setBusy(true);
    try {
      const r = (await postAction({ action: "missions_card_start", card: card.id, fingerprint: plan.fingerprint, view })) as { started?: boolean };
      onToast(r.started ? t("missionCard.started") : t("missionCard.startRefused"), r.started ? "info" : "error");
    } catch (err) {
      onToast((err as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };

  const refuse = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await postAction({ action: "missions_card_refuse", card: card.id });
      onToast(t("missionCard.refused"));
    } catch (e) {
      onToast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="mission-card"
      role="alertdialog"
      aria-labelledby="mission-card-title"
      onKeyDown={(e) => {
        // Enter and Escape refuse; nothing on this card accepts.
        if (!card.francois && (e.key === "Escape" || e.key === "Enter")) {
          e.preventDefault();
          void refuse();
        }
      }}
    >
      <h3 id="mission-card-title">{card.francois ? t("missionCard.titleFrancois") : t("missionCard.title")}</h3>
      <dl>
        <dt>{t("missionCard.who")}</dt>
        <dd>
          {card.link.name} · <span className="muted">{card.link.url}</span>
        </dd>
        <dt>{t("missionCard.ticket")}</dt>
        <dd>
          <code>{card.ticket}</code>
        </dd>
        <dt>{t("missionCard.folder")}</dt>
        <dd>
          {card.workspace.label} · <span className="muted">{card.workspace.path}</span>
        </dd>
        <dt>{t("missionCard.tool")}</dt>
        <dd>{TOOL_NAMES[card.provider]}</dd>
        <dt>{t("missionCard.time")}</dt>
        <dd>{t("missionCard.timeValue", { at: new Date(card.receivedAt).toLocaleTimeString(), left: left(card.expiresAt - now) })}</dd>
        {plan && (
          <>
            <dt>{t("missionCard.commit")}</dt>
            <dd>
              <code>{plan.commit.hash}</code>
              <br />
              <span className="muted">{t("missionCard.fromRepo", { author: plan.commit.author, date: plan.commit.date, subject: plan.commit.subject })}</span>
            </dd>
            <dt>{t("missionCard.branch")}</dt>
            <dd>
              <code>{plan.branch}</code>
            </dd>
            <dt>{t("missionCard.worktree")}</dt>
            <dd className="muted">{plan.worktree}</dd>
            <dt>{t("missionCard.program")}</dt>
            <dd className="muted">{plan.tool}</dd>
            <dt>{t("missionCard.account")}</dt>
            <dd className="muted">{plan.account}</dd>
            <dt>{t("missionCard.mode")}</dt>
            <dd>{plan.mode === "plan" ? t("missionCard.modePlan") : t("missionCard.modeReadOnly")}</dd>
            <dt>{t("missionCard.firstMessage")}</dt>
            <dd>{plan.brief}</dd>
            <dt>{t("missionCard.command")}</dt>
            <dd>
              <code className="mission-argv">{plan.argv.map((a) => JSON.stringify(a)).join(" ")}</code>
            </dd>
          </>
        )}
      </dl>
      {card.francois ? (
        <>
          <p className="setup-note">{t("missionCard.inFrancois")}</p>
          {card.provider === "codex" && <p className="setup-note">{t("missionCard.codexTrust")}</p>}
        </>
      ) : (
        <>
          {plan ? (
            <ul className="setup-note mission-notes">
              <li>{t("missionCard.disabled")}</li>
              <li>{t("missionCard.commandsAsk")}</li>
              <li>{t("missionCard.kept", { where: plan.account })}</li>
              <li>
                {plan.userAllowRules === null
                  ? t("missionCard.allowRulesUnknown", { where: plan.account })
                  : plan.userAllowRules > 0
                    ? t("missionCard.allowRules", { n: String(plan.userAllowRules), where: plan.account })
                    : t("missionCard.allowRulesNone", { where: plan.account })}
              </li>
              <li>{t("missionCard.gitFilters")}</li>
              {plan.networkOpen && <li>{t("missionCard.network")}</li>}
              {card.provider === "codex" && <li>{t("missionCard.codexTrust")}</li>}
              <li>{t("missionCard.ticketText")}</li>
              {card.provider === "claude" && <li>{t("missionCard.approvals")}</li>}
              {card.provider === "claude" && <li>{t("missionCard.unshown")}</li>}
              {card.provider === "claude" && <li>{t("missionCard.trust")}</li>}
              {card.provider === "claude" && <li>{t("missionCard.background")}</li>}
              <li>{t("missionCard.resume")}</li>
            </ul>
          ) : (
            <p className="setup-note">{t(card.blocked === "trust" ? "missionCard.blockedTrust" : card.blocked === "version" ? "missionCard.blockedVersion" : card.blocked === "hooks" ? "missionCard.blockedHooks" : "missionCard.noLauncher", { folder: card.workspace.path })}</p>
          )}
          <footer>
            <button ref={refuseRef} type="button" className="primary" disabled={busy} onClick={() => void refuse()}>
              {t("missionCard.refuse")}
            </button>
            {plan && (
              <button type="button" disabled={busy || waitMs > 0} onClick={(e) => void start(e)}>
                {waitMs > 0 ? t("missionCard.startWait", { s: String(Math.ceil(waitMs / 1000)) }) : t("missionCard.start")}
              </button>
            )}
          </footer>
        </>
      )}
    </div>
  );
}
