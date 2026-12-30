import type { Contact } from "../contacts.ts";
import { shortPath } from "../lib.ts";
import { Avatar } from "./Avatar.tsx";
import { Markdown } from "./Markdown.tsx";
import { CONTROL_LABEL, formatTime } from "../contacts.ts";
import { FirstName } from "./FirstName.tsx";
import { stepsSummary, type Activity } from "../thread.ts";
import { useT } from "../i18n.ts";

interface Props {
  contact: Contact;
  onTerminal: () => void;
  onFocus: () => void;
  activity: Activity | null;
  onCloseActivity: () => void;
  /** Closes the panel. Shown on narrow screens only, where the panel covers the conversation and its ⓘ. */
  onClose: () => void;
}

const SKIP = new Set(["Mission", "Session (reprise)"]);

export function InfoPanel({ contact: c, onTerminal, onFocus, activity, onCloseActivity, onClose }: Props) {
  const t = useT();
  if (activity) return <ActivityView activity={activity} onClose={onCloseActivity} />;
  const fields = c.mission?.fields.filter(([k]) => !SKIP.has(k)) ?? [];
  return (
    <aside className="info" aria-label={t("info.aria")}>
      <button type="button" className="ghost icon info-close" onClick={onClose} aria-label={t("common.close")} title={t("common.close")}>✕</button>
      <div className="info-head">
        <Avatar name={c.first} status={c.status} pinned={c.pinned} size={64} />
        <h3><FirstName c={c} /></h3>
        <div className="info-mission">{c.name}</div>
        <div className="muted small">{c.subtitle}</div>
        {!c.pinned && <div className="control-tag" data-control={c.control}>{t("info.session", { control: CONTROL_LABEL[c.control] })}</div>}
      </div>

      <div className="info-actions">
        {c.caps.terminal && <button type="button" onClick={onTerminal}>{t("info.seeTerminal")}</button>}
        {c.caps.focus && <button type="button" className="ghost" onClick={onFocus}>{t("info.focus")}</button>}
      </div>

      {fields.length > 0 && (
        <section className="info-section">
          <h4>{t("info.mission")}</h4>
          <dl>
            {fields.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd><Markdown text={v} /></dd>
                </div>
              ))}
          </dl>
        </section>
      )}

      <section className="info-section">
        <h4>{t("info.sessionTitle")}</h4>
        <dl>
          {c.host && <div><dt>{t("info.app")}</dt><dd>{c.host}</dd></div>}
          {c.origin === "mission" && <div><dt>{t("info.origin")}</dt><dd>{t("info.originMission")}</dd></div>}
          {c.place && <div><dt>{t("info.place")}</dt><dd>{c.place}</dd></div>}
          {c.cwd && <div><dt>{t("info.folder")}</dt><dd className="mono">{shortPath(c.cwd)}</dd></div>}
          <div><dt>{t("info.source")}</dt><dd>{c.source === "herdr" ? "herdr" : t("info.hooks")}</dd></div>
          {c.sessionId && <div><dt>{t("info.sessionTitle")}</dt><dd className="mono small">{c.sessionId}</dd></div>}
        </dl>
      </section>
    </aside>
  );
}

function ActivityView({ activity: a, onClose }: { activity: Activity; onClose: () => void }) {
  const t = useT();
  const summary = stepsSummary(a.steps);
  return (
    <aside className="info" aria-label={t("activity.aria")}>
      <div className="activity-head">
        <button type="button" className="ghost icon" onClick={onClose} aria-label={t("activity.back")}>‹</button>
        <div>
          <h4>{a.live ? t("activity.live") : t("activity.before", { time: formatTime(a.ts ?? undefined) })}</h4>
          <div className="muted small">{summary || (a.steps.length ? t("chat.eventsTitle") : t("activity.none"))}</div>
        </div>
      </div>
      {a.steps.length === 0 ? (
        <p className="muted small">{t("activity.noCommand")}</p>
      ) : (
        <ol className="steps">
          {a.steps.map((s, i) =>
            s.kind === "tool" ? (
              <li key={i} className="step" data-error={s.tool.error || undefined}>
                <span className="tool-name">{s.tool.name.replace(/^mcp__[^_]+__/, "")}</span>
                <span className="step-sum">{s.tool.summary || "—"}</span>
                {s.tool.error && <span className="step-err">{t("activity.error")}</span>}
              </li>
            ) : (
              <li key={i} className="step step-event">
                <span className="step-sum">{s.text}</span>
              </li>
            ),
          )}
        </ol>
      )}
      {a.live && <p className="muted small live-note">{t("activity.liveNote")}</p>}
    </aside>
  );
}
