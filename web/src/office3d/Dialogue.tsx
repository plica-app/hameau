// RPG-style dialogue box at the bottom of the 3D office (the camera has come down in front of the
// agent). Shows the agent's last message with a typewriter effect, its options as a menu, and a
// reply line. Piloted sessions don't take replies: you go through their orchestrator.

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { explainIfHostDown } from "../host.ts";
import type { ChoicesResponse } from "../../../shared/protocol.ts";
import type { Contact } from "../contacts.ts";
import { CONTROL_LABEL, STATUS_PHRASE, formatTime, internRole, readOnlyReason } from "../contacts.ts";
import { fetchChoices, fetchConversation, postAction } from "../lib.ts";
import { suggestReplies, type ReplyOption } from "../replies.ts";
import { Markdown } from "../components/Markdown.tsx";
import { tFixed, useT } from "../i18n.ts";
import { isTextField, keyBelongsElsewhere } from "../keys.ts";

interface Props {
  c: Contact;
  manager: Contact | undefined;
  /** Text to start the reply with (e.g. when coming from a piloted session). */
  prefill: string;
  onClose: () => void;
  onTerminal: () => void;
  onChat: () => void;
  /** Piloted session: open the orchestrator's dialogue, about this session. */
  onAskManager: (about: Contact) => void;
  onToast: (msg: string, kind?: "info" | "error") => void;
}

interface MenuItem {
  key: string;
  label: string;
  run: () => void;
  tone?: string;
}

export function Dialogue({ c, manager, prefill, onClose, onTerminal, onChat, onAskManager, onToast }: Props) {
  const t = useT();
  const piloted = !c.pinned && c.control !== "free";
  const [last, setLast] = useState<{ text: string; ts: string } | null>(null);
  const [typed, setTyped] = useState(0);
  const [choices, setChoices] = useState<ChoicesResponse | null>(null);
  const [text, setText] = useState(prefill);
  const [cursor, setCursor] = useState(0);
  const [sending, setSending] = useState(false);
  const rev = useRef(0);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => setText(prefill), [prefill, c.id]);

  // last message, refreshed while the dialogue is open
  useEffect(() => {
    const session = c.sessionId;
    setLast(null);
    rev.current = 0;
    if (!session) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const r = await fetchConversation(session, rev.current, 40);
        if (!stopped && !r.unchanged && r.items) {
          rev.current = r.rev;
          const a = r.items.findLast((i) => i.kind === "assistant");
          setLast(a && a.kind === "assistant" ? { text: a.text, ts: a.ts } : null);
        }
      } catch {
        /* keep the previous one */
      } finally {
        if (!stopped) timer = setTimeout(tick, 3000);
      }
    };
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [c.sessionId]);

  // options of a blocking question
  const blocked = c.status === "blocked" && !piloted;
  useEffect(() => {
    setChoices(null);
    if (!blocked || !c.caps.keys) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const r = await fetchChoices(c.id);
        if (!stopped) setChoices(r);
      } catch {
        /* keep the previous ones */
      } finally {
        if (!stopped) timer = setTimeout(tick, 2500);
      }
    };
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [blocked, c.id, c.caps.keys]);

  // typewriter on the plain text, then the full markdown
  const plain = useMemo(() => (last?.text ?? "").replace(/[#*`|>_]/g, "").replace(/\n{2,}/g, "\n"), [last]);
  const typer = useRef<ReturnType<typeof setInterval>>(undefined);
  useEffect(() => {
    setTyped(0);
    if (!plain) return;
    typer.current = setInterval(() => setTyped((n) => (n >= plain.length ? n : n + 3)), 16);
    return () => clearInterval(typer.current);
  }, [plain]);
  const done = typed >= plain.length;
  useEffect(() => {
    if (done) clearInterval(typer.current); // all typed (or skipped): stop ticking
  }, [done]);

  const send = useCallback(
    async (value: string) => {
      const v = value.trim();
      if (!v) return;
      setSending(true);
      try {
        await postAction({ action: "prompt", agent: c.id, text: v });
        setText("");
        onToast(t("dlg.sent", { first: c.first }));
      } catch (e) {
        onToast(t("chat.notSent", { error: explainIfHostDown((e as Error).message) }), "error");
      } finally {
        setSending(false);
      }
    },
    [c.id, c.first, onToast, t],
  );
  const keys = useCallback(
    (k: string[]) => postAction({ action: "keys", agent: c.id, keys: k }).catch((e) => onToast((e as Error).message, "error")),
    [c.id, onToast],
  );

  const replies: ReplyOption[] = useMemo(
    () => (!piloted && c.caps.prompt && last && c.status !== "working" && !blocked ? suggestReplies(last.text) : []),
    [piloted, c.caps.prompt, last, c.status, blocked],
  );
  const menu: MenuItem[] = [];
  if (blocked && c.caps.keys) {
    for (const o of choices?.options ?? []) menu.push({ key: o.key, label: o.label, run: () => void keys([o.key]) });
    menu.push({ key: "Esc", label: t("common.cancel"), run: () => void keys(["esc"]), tone: "ghost" });
  } else if (!blocked) {
    for (const r of replies) menu.push({ key: r.key ?? "›", label: r.label, run: () => void send(r.value), tone: r.tone });
  }
  if (piloted && manager) menu.push({ key: "◆", label: t("dlg.via", { first: manager.first }), run: () => onAskManager(c), tone: "pilot" });
  if (c.caps.terminal) menu.push({ key: "T", label: t("chat.terminal"), run: onTerminal, tone: "ghost" });
  menu.push({ key: "C", label: t("dlg.conversation"), run: onChat, tone: "ghost" });
  useEffect(() => setCursor(0), [c.id, menu.length]);

  // ↑ ↓ to move in the menu, Enter to pick, Esc to leave. Only when the key is free: typing in a
  // field, or pressing Enter on a button elsewhere (another panel, the "/" search), must never pick
  // an item here, since an item can answer a blocked agent.
  const keyState = useRef({ menu, cursor, done, plainLength: plain.length });
  keyState.current = { menu, cursor, done, plainLength: plain.length };
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (isTextField(e.target)) return;
      const inside = !!rootRef.current?.contains(e.target as Node | null);
      if (inside ? e.defaultPrevented : keyBelongsElsewhere(e)) return;
      const s = keyState.current;
      if (e.key === "ArrowDown") setCursor((k) => (k + 1) % s.menu.length);
      else if (e.key === "ArrowUp") setCursor((k) => (k - 1 + s.menu.length) % s.menu.length);
      else if (e.key === "Enter") {
        if (inside && (e.target as HTMLElement).tagName === "BUTTON") return; // the button's own click
        if (!s.done) setTyped(s.plainLength);
        else s.menu[s.cursor]?.run();
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void send(text);
  };
  const onInputKey = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    if (e.key === "Escape") {
      if (text) setText("");
      else onClose();
    }
  };

  const interns = c.interns.filter((i) => !i.finished);
  const question = blocked ? (choices?.question ?? t("dlg.question")) : null;
  return (
    <div ref={rootRef} className="o3-dialog" data-status={c.status} role="dialog" aria-label={t("dlg.aria", { first: c.first })} onPointerDown={(e) => e.stopPropagation()}>
      <div className="o3d-plate">
        <strong>{c.first}</strong>
        <span>{c.name}</span>
        <em>
          {STATUS_PHRASE[c.status]}
          {c.host && ` · ${t("hosted.in", { host: c.host })}`}
          {!c.pinned && `${t("dlg.session", { control: CONTROL_LABEL[c.control] })}${piloted && manager ? t("dlg.by", { first: manager.first }) : ""}`}
          {last ? ` · ${formatTime(last.ts)}` : ""}
        </em>
      </div>
      <button type="button" className="o3d-close" onClick={onClose} aria-label={t("dlg.closeEsc")}>✕</button>

      <div className="o3d-body">
        <div className="o3d-text" onClick={() => setTyped(plain.length)}>
          {question && <p className="o3d-q">{question}</p>}
          {!last ? (
            <p className="o3d-empty">{c.meta?.doing ? `$ ${tFixed(c.meta.doing)}` : "…"}</p>
          ) : done ? (
            <Markdown text={last.text} />
          ) : (
            <p className="o3d-typing">
              {plain.slice(0, typed)}
              <span className="o3d-caret">▌</span>
            </p>
          )}
          {piloted && <p className="o3d-note">{t("dlg.piloted", { who: manager?.first ?? t("dlg.theOrchestrator") })}</p>}
          {interns.length > 0 && (
            <p className="o3d-interns">
              {interns.map((i) => (
                <span key={i.id}>
                  ↓ <b>{i.first}</b> {internRole(i.type)} · {i.description}
                </span>
              ))}
            </p>
          )}
        </div>
        <ul className="o3d-menu" role="menu">
          {menu.map((m, k) => (
            <li key={`${m.key}-${m.label}`}>
              <button
                type="button"
                role="menuitem"
                data-active={k === cursor || undefined}
                data-tone={m.tone}
                disabled={sending}
                onMouseEnter={() => setCursor(k)}
                onClick={m.run}
              >
                <span className="o3d-arrow">▶</span>
                <b>{m.key}</b> {m.label}
              </button>
            </li>
          ))}
        </ul>
      </div>

      {!piloted && !c.caps.prompt && (
        <p className="o3d-readonly">{readOnlyReason(c)}</p>
      )}
      {!piloted && c.caps.prompt && (
        <form className="o3d-reply" onSubmit={submit}>
          <input
            value={text}
            placeholder={t("dlg.replyPlaceholder", { first: c.first })}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onInputKey}
          />
          <button type="submit" disabled={sending || !text.trim()}>{t("dlg.send")}</button>
        </form>
      )}
    </div>
  );
}
