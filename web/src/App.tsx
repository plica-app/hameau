import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import type { Agent, BoardRow } from "../../shared/protocol.ts";
import type { Activity } from "./thread.ts";
import { postAction, setHome, setUploadsDir } from "./lib.ts";
import { t, useLang } from "./i18n.ts";
import { useHameauState } from "./hooks/useHameauState.ts";
import { useLangSync } from "./hooks/useLangSync.ts";
import { useAuth } from "./auth.ts";
import { LockScreen } from "./components/LockScreen.tsx";
import { useStatusNotifications } from "./hooks/useStatusNotifications.ts";
import { useMissionNotifications } from "./hooks/useMissionNotifications.ts";
import { MissionCard } from "./components/MissionCard.tsx";
import { useUnread } from "./hooks/useUnread.ts";
import { ChatView } from "./components/ChatView.tsx";
import { ConversationList } from "./components/ConversationList.tsx";
import { HirePanel } from "./components/HirePanel.tsx";
import { HooksCard } from "./components/HooksCard.tsx";
import { HERDR_COMMAND, bannerHiddenAfter, bannerShown, readHidden, setHostDown, writeHidden } from "./host.ts";
import { SetupPanel } from "./components/SetupPanel.tsx";
import { InfoPanel } from "./components/InfoPanel.tsx";
import { ErrorBoundary } from "./components/ErrorBoundary.tsx";
import { TerminalModal } from "./components/TerminalModal.tsx";
import { TopBar } from "./components/TopBar.tsx";

// three.js is only loaded once the page is up.
const Office3D = lazy(() => import("./office3d/Office3D.tsx"));

interface Toast {
  msg: string;
  kind: "info" | "error";
}

const NO_AGENTS: Agent[] = [];
const SETUP_SEEN = "hameau:setup-seen";
const NO_ROWS: BoardRow[] = [];

/** Deep link to a conversation: #agent=<id> (old links #pane=<pane id> map to herdr agents). */
function chatFromHash(): string | null {
  const m = /^#agent=(.+)$/.exec(location.hash);
  if (m?.[1]) return decodeURIComponent(m[1]);
  const old = /^#pane=(.+)$/.exec(location.hash);
  return old?.[1] ? `herdr:${decodeURIComponent(old[1])}` : null;
}

/**
 * One screen: the 3D office. Clicking someone opens the dialogue in the scene; the full
 * conversation (history, attachments, activity) slides in on the right, and the inbox
 * (every conversation, unread first) on the left.
 */
export function App() {
  useLang(); // re-render everything when the language changes
  const { state, streaming } = useHameauState();
  // The language is shared by every window of the machine, through the local service.
  useLangSync(state);
  const auth = useAuth();
  /** Agent whose dialogue is open in the scene. */
  const [selected, setSelected] = useState<string | null>(null);
  /** Agent whose full conversation is open in the side panel. */
  const [chatFor, setChatFor] = useState<string | null>(chatFromHash);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [hireOpen, setHireOpen] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  // No hooks yet: a card on the scene offers them (HAM-22: the settings no longer open by themselves
  // over the hamlet). "Later" or closing the settings means later, for good (same key as before).
  const hooksMissing = !!state && !state.hooks.installed;
  const [hooksLater, setHooksLater] = useState(() => !!localStorage.getItem(SETUP_SEEN));
  const [hiring, setHiring] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const [terminalFor, setTerminalFor] = useState<string | null>(null);
  const [selectedMessage, setSelectedMessage] = useState<string | null>(null);
  const [activity, setActivity] = useState<Activity | null>(null);
  useEffect(() => setSelectedMessage(null), [chatFor]);
  const selectMessage = useCallback((id: string | null) => {
    setSelectedMessage(id);
    if (id) setInfoOpen(true);
  }, []);
  const [toast, setToast] = useState<Toast | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    history.replaceState(null, "", chatFor ? `#agent=${encodeURIComponent(chatFor)}` : location.pathname + location.search);
  }, [chatFor]);
  useEffect(() => {
    const onHash = () => setChatFor(chatFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const showToast = useCallback((msg: string, kind: Toast["kind"] = "info") => {
    setToast({ msg, kind });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2600);
  }, []);

  // Before the conversations render: which attachment paths the service can serve back.
  setUploadsDir(state?.uploadsDir);
  setHome(state?.home);
  // The panels read it while they render, to explain in place what needs herdr.
  setHostDown(!!state && !state.connected);
  const [bannerHidden, setBannerHidden] = useState(() => readHidden(localStorage));
  const hostConnected = !!state?.connected;
  useEffect(() => {
    // herdr seen running: "Masquer" is forgotten, so the banner comes back once if it drops again.
    const next = bannerHiddenAfter(bannerHidden, hostConnected);
    if (next !== bannerHidden) {
      writeHidden(localStorage, next);
      setBannerHidden(next);
    }
  }, [hostConnected, bannerHidden]);
  const hideBanner = useCallback(() => {
    writeHidden(localStorage, true);
    setBannerHidden(true);
  }, []);
  const contacts = state?.agents ?? NO_AGENTS;
  // Missions not finished yet, for the whiteboard in the orchestrator's room.
  const board = state?.board ?? NO_ROWS;

  const chat = contacts.find((c) => c.id === chatFor);
  // What the user is looking at: the open conversation wins over the dialogue.
  const viewing = chat ? chat.id : selected;
  const unread = useUnread(contacts, viewing);
  const notifications = useStatusNotifications(state?.agents, showToast, setSelected);
  useMissionNotifications(state?.missions, showToast);

  const blocked = contacts.filter((c) => c.status === "blocked").length;
  const attention = blocked + unread.size;
  useEffect(() => {
    document.title = attention ? `(${attention}) Hameau` : "Hameau";
  }, [attention]);

  // Opening a finished session counts as having seen it: the server then shows it as idle, like
  // herdr does when the pane is focused in its own client. Only while this page is visible.
  const viewingStatus = contacts.find((c) => c.id === viewing)?.status;
  useEffect(() => {
    if (!viewing || viewingStatus !== "done") return;
    const mark = () => {
      if (document.visibilityState === "visible") void postAction({ action: "mark_seen", agent: viewing }).catch(() => {});
    };
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
  }, [viewing, viewingStatus]);

  const openChat = useCallback((id: string) => {
    setSelected(null);
    setChatFor(id);
  }, []);
  const closeChat = useCallback(() => setChatFor(null), []);
  const closeTerminal = useCallback(() => setTerminalFor(null), []);
  const focusAgent = (agentId: string) =>
    postAction({ action: "focus", agent: agentId })
      .then(() => showToast(t("app.focused")))
      .catch((e) => showToast((e as Error).message, "error"));
  const closeHire = useCallback(() => setHireOpen(false), []);
  const closeSetup = useCallback(() => {
    localStorage.setItem(SETUP_SEEN, "1");
    setHooksLater(true);
    setSetupOpen(false);
  }, []);
  const hooksLaterNow = useCallback(() => {
    localStorage.setItem(SETUP_SEEN, "1");
    setHooksLater(true);
  }, []);
  const onHired = useCallback((id: string | null) => {
    setHiring(false);
    setHireOpen(false);
    if (id) setSelected(id);
  }, []);

  /** The 3D view can't run (no WebGL, models missing, a crash): say so and keep the conversations. */
  const fail3d = useCallback(
    (msg: string) => {
      showToast(msg, "error");
      setFailed(t("app.failedKeep", { msg }));
    },
    [showToast],
  );
  /** A panel crashed: close it and say why, the rest of the page stays. */
  const panelCrashed = (close: () => void) => (e: Error) => {
    close();
    showToast(e.message, "error");
  };

  const connected = streaming && !!state?.connected;
  const inboxShown = inboxOpen || !!failed;

  // No session (address typed by hand, token rotated): nothing to show but how to open Hameau.
  if (auth.phase !== "ready") return <LockScreen />;

  return (
    <>
      <TopBar
        agents={contacts}
        connected={connected}
        hostLabel={state?.host ? [state.host.kind, state.host.version].filter(Boolean).join(" ") : undefined}
        notifications={notifications.permission}
        desktopApp={notifications.desktop}
        onNotifications={notifications.request}
        onNotificationSettings={notifications.openSettings}
      />
      {!streaming && state ? (
        <div className="banner" data-kind="error" role="status">
          <div className="banner-body">
            <span className="banner-title">{t("app.lostServer")}</span>
          </div>
        </div>
      ) : bannerShown(state, bannerHidden) ? (
        <HostBanner error={state!.error} onHide={hideBanner} />
      ) : null}

      <div className="office" data-chat={chat ? "" : undefined}>
        {inboxShown && (
          <div className="inbox">
            <ConversationList
              contacts={contacts}
              selected={chatFor}
              unread={unread}
              onSelect={openChat}
              hostDown={!!state && !state.connected}
              onHire={() => setHireOpen(true)}
            />
          </div>
        )}
        <div className="office-stage">
          {failed ? (
            <div className="office-canvas">
              <p className="office-empty">{failed}</p>
            </div>
          ) : (
            <ErrorBoundary onError={(e) => fail3d(t("o3.unavailable", { error: e.message }))}>
              <Suspense fallback={<div className="office-canvas"><p className="office-empty">{t("app.loading")}</p></div>}>
                <Office3D
                  brand={state ? (state.brandDefault ? t("brand.default") : state.brand) : undefined}
                  contacts={contacts}
                  selected={selected}
                  onSelect={setSelected}
                  board={board}
                  unread={unread}
                  onTerminal={setTerminalFor}
                  onChat={openChat}
                  onToast={showToast}
                  onFail={fail3d}
                />
              </Suspense>
            </ErrorBoundary>
          )}
          <div className="stage-actions">
            {!failed && (
              <button
                type="button"
                className="inbox-toggle"
                aria-pressed={inboxOpen}
                onClick={() => setInboxOpen((o) => !o)}
                title={inboxOpen ? t("app.hideConvs") : t("app.allConvs")}
              >
                <Icon d={ICON.convs} />
                <span className="label">{t("app.convs")}</span>{unread.size > 0 && <b>{unread.size}</b>}
              </button>
            )}
            <button
              type="button"
              className="inbox-toggle"
              aria-pressed={hireOpen}
              disabled={hiring}
              onClick={() => setHireOpen((o) => !o)}
              title={t("app.hireTitle")}
            >
              <Icon d={ICON.hire} />
              <span className="label">{hiring ? t("app.hiring") : t("app.hire")}</span>
            </button>
            <button
              type="button"
              className="inbox-toggle"
              aria-pressed={setupOpen}
              onClick={() => (setupOpen ? closeSetup() : setSetupOpen(true))}
              title={t("app.settingsTitle")}
            >
              <Icon d={ICON.settings} />
              <span className="label">{t("app.settings")}</span>{hooksMissing && <b>!</b>}
            </button>
          </div>
          {hireOpen && (
            <ErrorBoundary onError={panelCrashed(closeHire)}>
              <HirePanel onClose={closeHire} onHired={onHired} onToast={showToast} onPending={setHiring} />
            </ErrorBoundary>
          )}
          {hooksMissing && !hooksLater && !setupOpen && !hireOpen && !failed && (
            <HooksCard onLater={hooksLaterNow} onToast={showToast} />
          )}
          {setupOpen && state && !hireOpen && (
            <ErrorBoundary onError={panelCrashed(closeSetup)}>
              <SetupPanel state={state} onClose={closeSetup} onToast={showToast} />
            </ErrorBoundary>
          )}
        </div>
        {chat && (
          <ErrorBoundary key={chat.id} onError={panelCrashed(closeChat)}>
            <div className="convo">
              <ChatView
                key={chat.id}
                contact={chat}
                infoOpen={infoOpen}
                onToggleInfo={() => setInfoOpen((o) => !o)}
                onTerminal={() => setTerminalFor(chat.id)}
                onBack={closeChat}
                onToast={showToast}
                selectedMessage={selectedMessage}
                onSelectMessage={selectMessage}
                onActivity={setActivity}
              />
              {infoOpen && (
                <InfoPanel
                  contact={chat}
                  onTerminal={() => setTerminalFor(chat.id)}
                  onFocus={() => focusAgent(chat.id)}
                  activity={selectedMessage ? activity : null}
                  onCloseActivity={() => setSelectedMessage(null)}
                  onClose={() => setInfoOpen(false)}
                />
              )}
            </div>
          </ErrorBoundary>
        )}
      </div>

      {terminalFor && (
        <TerminalModal
          agentId={terminalFor}
          title={contacts.find((c) => c.id === terminalFor)?.name ?? terminalFor}
          onClose={closeTerminal}
        />
      )}

      {/* A mission request that passed every check on this machine (MI-5): above everything, Refuse focused. */}
      {state?.missions?.card && <MissionCard key={state.missions.card.id} card={state.missions.card} onToast={showToast} />}

      {toast && (
        <div className="toast" data-kind={toast.kind} role="status">
          {toast.msg}
        </div>
      )}
    </>
  );
}

/** The terminal host is down: what is missing and how to start it, the raw reason small underneath. */
function HostBanner({ error, onHide }: { error: string | null; onHide: () => void }) {
  // "connect ENOENT …" (no socket) or ECONNREFUSED (a socket nobody answers on): herdr isn't running.
  const notRunning = !!error && /ENOENT|ECONNREFUSED/.test(error);
  return (
    <div className="banner banner-host" role="status">
      <div className="banner-body">
        <span className="banner-title">{t(notRunning ? "app.hostNotRunning" : "app.hostDown")}</span>
        <span className="banner-how">
          {t("app.hostHow")} <code>{HERDR_COMMAND}</code> {t("app.hostHow2")}
        </span>
        <span className="banner-raw">{error ?? t("app.unknownReason")}</span>
      </div>
      <button type="button" className="ghost banner-hide" onClick={onHide} title={t("app.hideBannerTitle")}>
        {t("app.hideBanner")}
      </button>
    </div>
  );
}

/** Small line icons for the scene's buttons (16 px, currentColor). */
const ICON = {
  convs: "M3 4.5h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H8l-3 2.2V12.5H3a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z",
  hire: "M8 3.5v9M3.5 8h9",
  settings: "M2.5 4.5h7M12.5 4.5h1M2.5 11.5h1M6.5 11.5h7M11 3v3M5 10v3",
} as const;

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
