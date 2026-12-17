// The mission card (docs/spec/missions.md, "The card"), MI-5: shown when a request passed every check
// on this machine. Built from local data only: who asks is the link's address and local name (never
// the server's label); the ticket key and the tool are the only values that came from the request,
// after validation. Every text is plain text, never markdown or HTML.
//
// Refuse is the default (Enter and Escape refuse). There is no Start here: launching is MI-7's, and
// it brings its own button (visible for 2 seconds before it works) with the plan it resolved.
// With Francois, the card is in Francois: the Bureau shows a line and no button.

import { useEffect, useRef, useState } from "react";
import type { MissionCard as Card } from "../../../shared/protocol.ts";
import { postAction } from "../lib.ts";
import { t } from "../i18n.ts";

const TOOL_NAMES: Record<Card["provider"], string> = { claude: "Claude Code", codex: "Codex", grok: "Grok" };

function left(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function MissionCard({ card, onToast }: { card: Card; onToast: (msg: string, kind?: "info" | "error") => void }) {
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const refuseRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    refuseRef.current?.focus();
  }, [card.id]);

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
      </dl>
      {card.francois ? (
        <p className="setup-note">{t("missionCard.inFrancois")}</p>
      ) : (
        <>
          <p className="setup-note">{card.startable ? t("missionCard.readOnly") : t("missionCard.noLauncher")}</p>
          <footer>
            <button ref={refuseRef} type="button" className="primary" disabled={busy} onClick={() => void refuse()}>
              {t("missionCard.refuse")}
            </button>
          </footer>
        </>
      )}
    </div>
  );
}
