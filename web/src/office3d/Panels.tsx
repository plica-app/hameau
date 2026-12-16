// Overlays of the 3D office: the "/" search, the lobby's register, a zoom on an agent's screen.

import { useEffect, useMemo, useRef, useState } from "react";
import { contextLevel, contextPct, type Contact } from "../contacts.ts";
import { readAgent } from "../lib.ts";
import { HERDR_COMMAND, explainIfHostDown, isHostDown } from "../host.ts";
import { toolIcon, type OfficeEvent } from "./engine.ts";
import { locale, tCode, tFixed, useT } from "../i18n.ts";

// --- "/" : go to someone by first name -------------------------------------------------------

export function Finder({ contacts, onGo, onTalk, onClose }: { contacts: Contact[]; onGo: (id: string) => void; onTalk: (id: string) => void; onClose: () => void }) {
  const t = useT();
  const [q, setQ] = useState("");
  const [k, setK] = useState(0);
  const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const hits = useMemo(() => {
    const n = norm(q.trim());
    return contacts
      .filter((c) => !n || norm(c.first).includes(n) || norm(c.name).includes(n))
      .sort((a, b) => Number(!norm(a.first).startsWith(norm(q))) - Number(!norm(b.first).startsWith(norm(q))))
      .slice(0, 7);
  }, [contacts, q]);
  useEffect(() => setK(0), [q]);
  const pick = hits[k];
  return (
    <div className="o3-finder" role="dialog" aria-label={t("finder.aria")}>
      <input
        autoFocus
        value={q}
        placeholder={t("finder.placeholder")}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
          else if (e.key === "ArrowDown") setK((x) => Math.min(hits.length - 1, x + 1));
          else if (e.key === "ArrowUp") setK((x) => Math.max(0, x - 1));
          else if (e.key === "Enter" && pick) {
            if (e.shiftKey) onTalk(pick.id);
            else onGo(pick.id);
            onClose();
          } else return;
          e.preventDefault();
        }}
      />
      <ul>
        {hits.map((c, i) => (
          <li key={c.id} data-on={i === k || undefined} data-status={c.status} onMouseEnter={() => setK(i)} onClick={() => (onGo(c.id), onClose())}>
            <i />
            <b>{c.first}</b>
            <span>{c.name}</span>
            {c.status === "working" && <em>{toolIcon(c.meta?.doing)}</em>}
          </li>
        ))}
        {!hits.length && <li className="o3-empty">{t("finder.none")}</li>}
      </ul>
      <footer>{t("finder.help")}</footer>
    </div>
  );
}

// --- the lobby's register --------------------------------------------------------------------

const LOG_KEY = "hameau:register";
const today = () => new Date().toDateString();

/** Today's comings and goings, kept across reloads (reset each day). */
export function useRegister() {
  const [events, setEvents] = useState<OfficeEvent[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(LOG_KEY) ?? "null") as { day: string; events: OfficeEvent[] } | null;
      return saved?.day === today() ? saved.events : [];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(LOG_KEY, JSON.stringify({ day: today(), events: events.slice(-300) }));
    } catch {
      /* storage full or unavailable: the register just won't survive a reload */
    }
  }, [events]);
  const add = (e: OfficeEvent) =>
    setEvents((xs) => {
      const fresh = xs.length && new Date(xs[0]!.at).toDateString() !== today() ? [] : xs;
      // the same line twice in a row within 10 s: once
      const last = fresh.at(-1);
      if (last && last.text === e.text && e.at - last.at < 10_000) return fresh;
      return [...fresh, e].slice(-300);
    });
  return { events, add };
}

const ICON: Record<OfficeEvent["kind"], string> = { arrive: "🌀", leave: "👋", report: "📄", done: "🎉", blocked: "❓", compact: "♻", visit: "🚶" };

/** A line of the register, in the current language when the engine gave its key. */
const eventText = (e: OfficeEvent) => (e.key && tCode(e.key, e.vars)) || e.text;

export function Register({ events, onPick, onClose }: { events: OfficeEvent[]; onPick: (id: string) => void; onClose: () => void }) {
  const t = useT();
  const list = [...events].reverse();
  return (
    <div className="o3-register" role="dialog" aria-label={t("register.title")}>
      <header>
        <b>{t("register.title")}</b>
        <span>{new Date().toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "long" })}</span>
        <button type="button" className="icon" onClick={onClose} aria-label={t("common.close")}>
          ×
        </button>
      </header>
      <ol>
        {list.map((e, k) => (
          <li key={`${e.at}-${k}`} onClick={() => onPick(e.id)}>
            <time>{new Date(e.at).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" })}</time>
            <i>{ICON[e.kind]}</i>
            <span>{eventText(e)}</span>
          </li>
        ))}
        {!list.length && <li className="o3-empty">{t("register.empty")}</li>}
      </ol>
    </div>
  );
}

// --- zoom on a screen ------------------------------------------------------------------------

export function ScreenView({ c, onTerminal, onTalk, onClose }: { c: Contact; onTerminal: () => void; onTalk: () => void; onClose: () => void }) {
  const t = useT();
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const pre = useRef<HTMLPreElement>(null);
  const canRead = c.caps.terminal;
  useEffect(() => {
    if (!canRead) return;
    let alive = true;
    const load = () =>
      readAgent(c.id, "text", 60)
        .then((r) => {
          if (!alive) return;
          setErr(null);
          setText(r.text.replace(/\s+$/, ""));
        })
        .catch((e: Error) => alive && setErr(e.message));
    void load();
    const t = setInterval(load, 2000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [c.id, canRead]);
  useEffect(() => {
    if (pre.current) pre.current.scrollTop = pre.current.scrollHeight;
  }, [text]);
  const pct = contextPct(c.meta?.context);
  return (
    <div className="o3-screen" role="dialog" aria-label={t("screen.aria", { first: c.first })} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div className="o3-screen-bezel">
        <header data-status={c.status}>
          <b>{c.first}</b>
          <span>{c.name}</span>
          {pct !== null && (
            <span className="o3-screen-ctx" data-level={contextLevel(pct)} title={t("screen.ctx")}>
              <i style={{ width: `${pct}%` }} />
              ctx {pct} %
            </span>
          )}
          <button type="button" className="icon" onClick={onClose} aria-label={t("common.close")}>
            ×
          </button>
        </header>
        <pre ref={pre}>
          {!canRead
            ? `${c.host ? t("hosted.screen", { host: c.host }) : isHostDown() ? t("screen.hostDown", { cmd: HERDR_COMMAND }) : t("screen.unreadable")}${c.meta?.doing ? `\n\n$ ${tFixed(c.meta.doing)}` : ""}`
            : err
              ? `⚠ ${explainIfHostDown(err)}`
              : text || "…"}
        </pre>
        <footer>
          <span>{canRead ? t("screen.refresh") : t("common.readonly")}</span>
          <button type="button" onClick={onTalk}>
            {t("screen.talk")}
          </button>
          {canRead && (
            <button type="button" onClick={onTerminal}>
              {t("screen.openTerminal")}
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}
