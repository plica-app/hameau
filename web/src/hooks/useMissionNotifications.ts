import { useEffect, useRef } from "react";
import type { MissionsState } from "../../../shared/protocol.ts";
import { inDesktopApp } from "../desktopApp.ts";
import { t } from "../i18n.ts";

/**
 * A system notification when a mission card comes up, or a link gets locked out. The text is fixed:
 * nothing from the server, not even the ticket key, goes into a notification (the card says the rest,
 * inside the Bureau). In-page toast when the page is visible or notifications aren't allowed.
 */
export function useMissionNotifications(missions: MissionsState | undefined, onToast: (msg: string) => void) {
  const lastCard = useRef<string | null>(null);
  const locked = useRef<Set<string> | null>(null);

  useEffect(() => {
    if (!missions) return;
    const say = (title: string, tag: string) => {
      if (!inDesktopApp() && "Notification" in window && Notification.permission === "granted" && document.hidden) {
        const n = new Notification(title, { tag });
        n.onclick = () => window.focus();
      } else onToast(title);
    };
    const card = missions.card ?? null;
    if (card && card.id !== lastCard.current) say(card.francois ? t("missionNotif.francois") : t("missionNotif.card"), "hameau-mission");
    lastCard.current = card?.id ?? null;

    const now = new Set(missions.links.filter((l) => l.alert === "locked").map((l) => l.id));
    // The first state only sets the baseline: a lockout from before this page opened is in the settings.
    if (locked.current) for (const id of now) if (!locked.current.has(id)) say(t("missionNotif.locked"), `hameau-mission-locked-${id}`);
    locked.current = now;
  }, [missions, onToast]);
}
