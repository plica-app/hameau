import { useCallback, useEffect, useRef, useState } from "react";
import type { Agent } from "../../../shared/protocol.ts";
import { askApp, inDesktopApp, onAppPermission, type NotifPermission } from "../desktopApp.ts";
import { t } from "../i18n.ts";
import { statusNews, type Statuses } from "../statusNews.ts";

export type { NotifPermission };

const browserPermission = (): NotifPermission => ("Notification" in window ? Notification.permission : "unsupported");

/**
 * Fires a notification when an agent becomes blocked, or finishes after working.
 * System notification when the tab is hidden, in-page toast otherwise. Neither for a session with a
 * host application: that application tells the person (statusNews.ts).
 *
 * In the desktop app the web view cannot show system notifications: the app asks macOS for the
 * permission, sends the trial notification and notifies blocked agents itself; the page only
 * shows the permission (`null` until the app has answered) and its toasts.
 */
export function useStatusNotifications(
  agents: Agent[] | undefined,
  onToast: (msg: string) => void,
  onOpen: (agentId: string) => void,
) {
  const desktop = inDesktopApp();
  const [permission, setPermission] = useState<NotifPermission | null>(() => (desktop ? null : browserPermission()));
  const prev = useRef<Statuses | null>(null);

  useEffect(() => {
    if (desktop) {
      const off = onAppPermission(setPermission);
      askApp("notifications");
      return off;
    }
    // changed in the site settings meanwhile: read it again when coming back
    const sync = () => setPermission(browserPermission());
    window.addEventListener("focus", sync);
    return () => window.removeEventListener("focus", sync);
  }, [desktop]);

  useEffect(() => {
    if (!agents) return;
    const { news, next } = statusNews(prev.current, agents);
    for (const a of news) {
      const who = `${a.first} (${a.name})`;
      const title = a.status === "blocked" ? t("notif.blocked", { who }) : t("notif.done", { who });
      if (!desktop && permission === "granted" && document.hidden) {
        const n = new Notification(title, { body: a.place ?? a.subtitle, tag: a.id });
        n.onclick = () => {
          window.focus();
          onOpen(a.id);
        };
      } else {
        onToast(title);
      }
    }
    prev.current = next;
  }, [agents, permission, onToast, onOpen, desktop]);

  /** Asks for the permission, then sends a trial notification; granted already: the trial only. */
  const request = useCallback(async () => {
    if (desktop) {
      askApp(permission === "granted" ? "notifications/test" : "notifications/request");
      return;
    }
    if (!("Notification" in window)) return;
    const p = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
    setPermission(p);
    if (p === "granted") new Notification(t("notif.testTitle"), { body: t("notif.testBody"), tag: "hameau-test" });
  }, [desktop, permission]);

  /** System Settings at the app's notifications (desktop app only). */
  const openSettings = useCallback(() => askApp("notifications/settings"), []);

  return { permission, desktop, request, openSettings };
}
