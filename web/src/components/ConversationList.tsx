import type { Contact } from "../contacts.ts";
import { STATUS_PHRASE, formatTime } from "../contacts.ts";
import { Avatar } from "./Avatar.tsx";
import { useT } from "../i18n.ts";

interface Props {
  contacts: Contact[];
  selected: string | null;
  unread: Set<string>;
  onSelect: (id: string) => void;
  /** herdr isn't running: hiring can't work, say how to start a session from a terminal instead. */
  hostDown: boolean;
  onHire: () => void;
}

/** Blocked first, then the most recent message. */
const rank = (c: Contact) => (c.status === "blocked" ? 0 : 1);
const byActivity = (a: Contact, b: Contact) =>
  rank(a) - rank(b) || (b.meta?.last?.ts ?? "").localeCompare(a.meta?.last?.ts ?? "");

export function ConversationList({ contacts, selected, unread, onSelect, hostDown, onHire }: Props) {
  const t = useT();
  const pinned = contacts.filter((c) => c.pinned);
  const others = contacts.filter((c) => !c.pinned).sort(byActivity);
  return (
    <nav className="convs" aria-label={t("convs.aria")}>
      {pinned.length > 0 && <div className="convs-section">{t("convs.pinned")}</div>}
      {pinned.length > 1 && (
        <div className="convs-warn" role="note">
          {t("convs.warn", { n: pinned.length })}
        </div>
      )}
      {pinned.map((c) => (
        <Row key={c.id} c={c} active={selected === c.id} unread={unread.has(c.id)} onSelect={onSelect} />
      ))}
      <div className="convs-section">{t("convs.missions")}</div>
      {others.length === 0 && (
        <div className="convs-empty">
          <p>{t("convs.empty")}</p>
          {/* One way to get someone here: hire (needs herdr), or start claude in a terminal. */}
          {hostDown ? (
            <p className="convs-hint">{t("convs.startHint")}</p>
          ) : (
            <button type="button" className="primary" onClick={onHire}>
              {t("convs.hire")}
            </button>
          )}
        </div>
      )}
      {others.map((c) => (
        <Row key={c.id} c={c} active={selected === c.id} unread={unread.has(c.id)} onSelect={onSelect} />
      ))}
    </nav>
  );
}

function Row({ c, active, unread, onSelect }: { c: Contact; active: boolean; unread: boolean; onSelect: (id: string) => void }) {
  const t = useT();
  const last = c.meta?.last;
  const preview =
    c.status === "blocked"
      ? `${STATUS_PHRASE.blocked}${c.host ? ` ${t("hosted.in", { host: c.host })}` : ""}`
      : last
        ? `${last.kind === "user" ? t("convs.you") : ""}${last.text}`
        : c.meta?.hasTranscript === false
          ? t("convs.noTranscript")
          : STATUS_PHRASE[c.status];
  return (
    <button
      type="button"
      className="conv"
      aria-current={active}
      data-pinned={c.pinned || undefined}
      data-unread={unread || undefined}
      data-status={c.status}
      onClick={() => onSelect(c.id)}
    >
      <Avatar name={c.first} status={c.status} pinned={c.pinned} />
      <span className="conv-body">
        <span className="conv-top">
          <span className="conv-name">
            <b>{c.first}</b>
            {c.ticket && <span className="conv-mission">{c.ticket}</span>}
            <span className="conv-mission">{c.name}</span>
          </span>
          <span className="conv-time">{formatTime(last?.ts)}</span>
        </span>
        <span className="conv-bottom">
          <span className="conv-preview">
            {c.status === "working" && <span className="typing-mini" aria-label={t("convs.working")} />}
            {preview}
          </span>
          {c.status === "blocked" ? (
            <span className="pill pill-blocked">!</span>
          ) : unread ? (
            <span className="pill">●</span>
          ) : null}
        </span>
      </span>
    </button>
  );
}
