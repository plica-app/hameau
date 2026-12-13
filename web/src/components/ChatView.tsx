import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { explainIfHostDown } from "../host.ts";
import type { ChoicesResponse } from "../../../shared/protocol.ts";
import type { Contact } from "../contacts.ts";
import { STATUS_PHRASE, dayLabel, formatTime, readOnlyReason } from "../contacts.ts";
import { fetchChoices, postAction, useUploadUrl, getUploadsDir } from "../lib.ts";
import { REF_RE, attachmentLine, attachmentRef, splitAttachments, type Attachment } from "../../../shared/attachments.ts";
import { useDraft } from "../drafts.ts";
import { useConversation } from "../hooks/useConversation.ts";
import { suggestReplies, type ReplyOption } from "../replies.ts";
import { TAIL_ID, activityOf, buildThread, stepsSummary, toolCount, type Activity, type Bubble } from "../thread.ts";
import { LazyTerminal } from "./LazyTerminal.tsx";
import { Avatar } from "./Avatar.tsx";
import { FirstName } from "./FirstName.tsx";
import { Markdown } from "./Markdown.tsx";
import { useLang, useT } from "../i18n.ts";

interface Props {
  contact: Contact;
  infoOpen: boolean;
  onToggleInfo: () => void;
  onTerminal: () => void;
  onBack: () => void;
  onToast: (msg: string, kind?: "info" | "error") => void;
  /** Message whose activity is shown in the right panel (bubble id, TAIL_ID, or null). */
  selectedMessage: string | null;
  onSelectMessage: (id: string | null) => void;
  /** Reports the selected message's activity, recomputed as the transcript grows. */
  onActivity: (activity: Activity | null) => void;
}

interface Pending {
  id: number;
  text: string;
  sentAt: string;
}

export function ChatView({
  contact: c,
  infoOpen,
  onToggleInfo,
  onTerminal,
  onBack,
  onToast,
  selectedMessage: selectedId,
  onSelectMessage,
  onActivity,
}: Props) {
  const t = useT();
  const { items, loading, error } = useConversation(c.meta?.hasTranscript ? c.sessionId : null);
  const thread = useMemo(() => buildThread(items), [items]);

  // Keep the panel in sync as the transcript grows (live "en cours" activity included).
  const activity = useMemo(() => activityOf(thread, selectedId), [thread, selectedId]);
  useEffect(() => onActivity(activity), [activity, onActivity]);
  useEffect(() => () => onActivity(null), [onActivity]);

  // Stable across selections, so the memoized bubbles (and their markdown) don't all re-render.
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const selectMessage = useCallback(
    (id: string) => onSelectMessage(id === selectedRef.current ? null : id),
    [onSelectMessage],
  );
  const [pending, setPending] = useState<Pending[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const [showJump, setShowJump] = useState(false);

  // Drop optimistic bubbles once the transcript contains them.
  useEffect(() => {
    if (!pending.length) return;
    setPending((ps) =>
      ps.filter((p) => !items.some((it) => it.kind === "user" && it.ts >= p.sentAt.slice(0, 19) && it.text.trim() === p.text.trim())),
    );
  }, [items, pending.length]);

  // Stick to the bottom unless the user scrolled up.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (atBottom.current) el.scrollTop = el.scrollHeight;
    else setShowJump(true);
  }, [items, pending, c.status]);

  useLayoutEffect(() => {
    atBottom.current = true;
    setShowJump(false);
    setPending([]);
  }, [c.id]);

  const onScroll = () => {
    const el = scrollRef.current!;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    if (atBottom.current) setShowJump(false);
  };
  const jump = () => {
    const el = scrollRef.current!;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };

  const send = useCallback(
    async (text: string) => {
      const p: Pending = { id: Date.now(), text, sentAt: new Date().toISOString() };
      setPending((ps) => [...ps, p]);
      // Safety net if the transcript text differs from what was typed.
      setTimeout(() => setPending((ps) => ps.filter((x) => x.id !== p.id)), 30_000);
      atBottom.current = true;
      try {
        await postAction({ action: "prompt", agent: c.id, text });
      } catch (e) {
        setPending((ps) => ps.filter((x) => x.id !== p.id));
        onToast(t("chat.notSent", { error: explainIfHostDown((e as Error).message) }), "error");
        throw e;
      }
    },
    [c.id, onToast],
  );

  const keys = useCallback(
    (k: string[]) => postAction({ action: "keys", agent: c.id, keys: k }).catch((e) => onToast((e as Error).message, "error")),
    [c.id, onToast],
  );

  const noTranscript = c.meta?.hasTranscript === false;

  // Reply buttons only while the agent waits on its last message.
  const lastBubble = thread.bubbles.findLast((b) => b.kind !== "notice");
  const replies = useMemo(
    () => (lastBubble?.kind === "assistant" ? suggestReplies(lastBubble.text) : []),
    [lastBubble],
  );
  const showReplies = !c.host && replies.length > 0 && !pending.length && c.status !== "working" && c.status !== "blocked";

  return (
    <section className="chat" aria-label={t("chat.aria", { name: c.name })}>
      <header className="chat-head">
        <button type="button" className="ghost icon back" onClick={onBack} aria-label={t("chat.close")} title={t("chat.close")}>✕</button>
        <Avatar name={c.first} status={c.status} pinned={c.pinned} size={38} />
        <div className="chat-who">
          <strong>
            <FirstName c={c} onError={(m) => onToast(m, "error")} />
            <span className="chat-mission">{c.name}</span>
          </strong>
          <span className="chat-status" data-status={c.status}>{STATUS_PHRASE[c.status]}{c.host && ` · ${t("hosted.in", { host: c.host })}`}</span>
        </div>
        <span className="spacer" />
        {c.caps.terminal && <button type="button" className="ghost" onClick={onTerminal} title={t("chat.terminalTitle")}>{t("chat.terminal")}</button>}
        <button type="button" className="ghost icon" onClick={onToggleInfo} aria-pressed={infoOpen} title={t("chat.details")}>ⓘ</button>
      </header>

      {noTranscript ? (
        <div className="chat-terminal">
          {c.caps.terminal ? (
            <>
              <p className="muted small">{t("chat.noTranscriptTerm")}</p>
              <LazyTerminal agentId={c.id} follow />
            </>
          ) : (
            <p className="muted small">{t("chat.noTranscript")}</p>
          )}
        </div>
      ) : (
        <div className="chat-scroll" ref={scrollRef} onScroll={onScroll}>
          <div className="chat-inner">
            {loading && !items.length && <div className="chat-hint">{t("chat.loading")}</div>}
            {error && <div className="chat-hint">{t("chat.unreadable", { error })}</div>}
            <Bubbles bubbles={thread.bubbles} selected={selectedId} onSelect={selectMessage} />
            {showReplies && <ReplyChips options={replies} onPick={(v) => void send(v).catch(() => {})} />}
            {pending.map((p) => (
              <div key={p.id} className="msg msg-user pending">
                <UserContent text={p.text} />
                <span className="msg-meta">{t("chat.sending")}</span>
              </div>
            ))}
            {c.status === "working" && (
              <div className="msg msg-agent" data-selected={selectedId === TAIL_ID || undefined}>
                <button
                  type="button"
                  className="bubble typing clickable"
                  aria-label={t("chat.workingAria")}
                  onClick={() => selectMessage(TAIL_ID)}
                >
                  <span /><span /><span />
                  {thread.tail.length > 0 && <em className="typing-count">{stepsSummary(thread.tail) || t("chat.events", { n: thread.tail.length })}</em>}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {showJump && (
        <button type="button" className="jump" onClick={jump}>{t("chat.jump")}</button>
      )}

      {c.status === "blocked" && (
        <QuickReplies
          agentId={c.id}
          canKeys={c.caps.keys}
          canRead={c.caps.terminal}
          onKeys={keys}
          onTerminal={c.caps.terminal ? onTerminal : undefined}
        />
      )}

      {c.caps.prompt ? (
        <Composer draftKey={c.id} name={c.name} onSend={send} onToast={onToast} />
      ) : (
        <p className="readonly-note">{readOnlyReason(c)}</p>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------

interface BubblesProps {
  bubbles: Bubble[];
  selected: string | null;
  onSelect: (id: string) => void;
}

const Bubbles = memo(function Bubbles({ bubbles, selected, onSelect }: BubblesProps) {
  useLang(); // day separators follow the language
  let lastDay = "";
  return (
    <>
      {bubbles.map((b) => {
        const day = new Date(b.ts).toDateString();
        const sep = day !== lastDay ? <div className="day-sep" key={`d-${b.id}`}><span>{dayLabel(b.ts)}</span></div> : null;
        lastDay = day;
        return [sep, <BubbleView key={b.id} bubble={b} selected={selected === b.id} onSelect={onSelect} />];
      })}
    </>
  );
});

const BubbleView = memo(function BubbleView({ bubble: b, selected, onSelect }: { bubble: Bubble; selected: boolean; onSelect: (id: string) => void }) {
  const t = useT();
  if (b.kind === "notice") {
    return (
      <div className="notice" title={formatTime(b.ts, true)}>
        <span>{b.code === "compacted" ? t("chat.compacted") : b.text} · {formatTime(b.ts)}</span>
      </div>
    );
  }
  if (b.kind === "user") {
    return (
      <div className="msg msg-user">
        <UserContent text={b.text} images={b.images} />
        <span className="msg-meta">{formatTime(b.ts)}</span>
      </div>
    );
  }
  const n = toolCount(b.steps);
  const errors = b.steps.filter((s) => s.kind === "tool" && s.tool.error).length;
  const open = () => onSelect(b.id);
  return (
    <div className="msg msg-agent" data-selected={selected || undefined}>
      {/* Clicking the bubble shows what the agent did before writing it; text selection still works. */}
      <div
        className="bubble clickable"
        onClick={(e) => {
          if ((e.target as HTMLElement).closest("a") || window.getSelection()?.toString()) return;
          open();
        }}
      >
        <Markdown text={b.text} />
      </div>
      <span className="msg-meta">
        {formatTime(b.ts)}
        {b.steps.length > 0 && (
          <button type="button" className="activity-link" aria-pressed={selected} onClick={open} title={stepsSummary(b.steps) || t("chat.eventsTitle")}>
            ⚙ {n || b.steps.length}
            {errors > 0 && <span className="tools-err"> · {errors} ✕</span>}
          </button>
        )}
      </span>
    </div>
  );
});

// ---------------------------------------------------------------------------

function ReplyChips({ options, onPick }: { options: ReplyOption[]; onPick: (value: string) => void }) {
  const t = useT();
  return (
    <div className="chips" role="group" aria-label={t("chat.suggested")}>
      {options.map((o) => (
        <button key={o.value} type="button" className="chip" data-tone={o.tone} onClick={() => onPick(o.value)}>
          {o.key && <span className="quick-key">{o.key}</span>}
          {o.label}
        </button>
      ))}
    </div>
  );
}

interface QuickRepliesProps {
  agentId: string;
  /** Keys can be sent: show the option buttons and Esc. */
  canKeys: boolean;
  /** The screen can be read: poll the numbered options. */
  canRead: boolean;
  onKeys: (k: string[]) => Promise<unknown>;
  onTerminal?: () => void;
}

function QuickReplies({ agentId, canKeys, canRead, onKeys, onTerminal }: QuickRepliesProps) {
  const t = useT();
  const [choices, setChoices] = useState<ChoicesResponse | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!canRead) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const r = await fetchChoices(agentId);
        if (!stopped) setChoices(r);
      } catch {
        /* keep previous */
      } finally {
        if (!stopped) timer = setTimeout(tick, 2000);
      }
    };
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [agentId, canRead]);

  const press = async (k: string[]) => {
    setBusy(true);
    await onKeys(k);
    setTimeout(() => setBusy(false), 800);
  };

  return (
    <div className="quick" role="group" aria-label={t("chat.quick")}>
      <div className="quick-q">
        <span className="sdot" data-status="blocked" />
        {choices?.question ?? t("chat.waits")}
      </div>
      <div className="quick-opts">
        {canKeys &&
          choices?.options.map((o) => (
            <button key={o.key} type="button" disabled={busy} onClick={() => press([o.key])}>
              <span className="quick-key">{o.key}</span> {o.label}
            </button>
          ))}
        {canKeys && <button type="button" className="ghost" disabled={busy} onClick={() => press(["esc"])}>Esc</button>}
        {onTerminal && !(canKeys && choices?.options.length) && (
          <button type="button" className="ghost" onClick={onTerminal}>{t("chat.seeScreen")}</button>
        )}
      </div>
    </div>
  );
}

/** A user message: its attachments, then its text with "[Image #1]" references as pills. */
function UserContent({ text, images = 0 }: { text: string; images?: number }) {
  const t = useT();
  const dir = getUploadsDir();
  const { text: body, attachments } = useMemo(() => splitAttachments(text, dir), [text, dir]);
  return (
    <div className="bubble">
      {attachments.length > 0 && (
        <div className="attachments">
          {attachments.map((a, i) => <AttachmentView key={i} a={a} />)}
        </div>
      )}
      {images > 0 && <div className="att-note">{t("chat.pasted", { n: images })}</div>}
      {body && <div className="plain">{withRefs(body)}</div>}
    </div>
  );
}

function withRefs(text: string) {
  const out: (string | React.ReactElement)[] = [];
  let last = 0;
  for (const m of text.matchAll(REF_RE)) {
    out.push(text.slice(last, m.index));
    out.push(<span key={m.index} className="att-ref">{m[0].slice(1, -1)}</span>);
    last = m.index + m[0].length;
  }
  out.push(text.slice(last));
  return out;
}

function AttachmentView({ a }: { a: Attachment }) {
  // Fetched with the session header, shown from a blob: URL (web/src/lib.ts).
  const href = useUploadUrl(a.upload);
  const tag = a.ref ? <span className="att-tag">{a.ref.slice(1, -1).replace(/^\w+ /, "")}</span> : null;
  if (a.image && href) {
    return (
      <a className="att-image" href={href} target="_blank" rel="noreferrer" title={a.label}>
        <img src={href} alt={a.label} loading="lazy" />
        {tag}
      </a>
    );
  }
  const body = <>📎 {tag && <>{a.ref!.slice(1, -1).replace(/^\w+ /, "")} · </>}{a.label}</>;
  return href ? <a className="att-file" href={href} download={a.upload ?? undefined} title={a.path}>{body}</a> : <span className="att-file" title={a.path}>{body}</span>;
}

/** A draft's thumbnail: its local preview, else the uploaded image (with the session header). */
function DraftPreview({ preview, upload, label }: { preview?: string | null; upload?: string | null; label: string }) {
  const fetched = useUploadUrl(preview ? null : upload);
  const src = preview ?? fetched;
  return src ? <img src={src} alt="" /> : <span className="draft-name">📎 {label}</span>;
}

function Composer({ draftKey, name, onSend, onToast }: { draftKey: string; name: string; onSend: (text: string) => Promise<void>; onToast: Props["onToast"] }) {
  const t = useT();
  const { draft, setText, addFiles, removeFile, clear, restore } = useDraft(draftKey);
  const { text, files } = draft;
  const [dragging, setDragging] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Auto-grow up to ~8 lines.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [text]);

  /** Adds files and inserts their "[Image #n]" references at the cursor, like Claude Code. */
  const attach = (list: Iterable<File>) => {
    const refs = addFiles(list, (n, msg) => onToast(t("composer.fileErr", { name: n, msg }), "error"));
    if (!refs.length) return;
    const el = ref.current;
    const cur = el && document.activeElement === el ? el.selectionStart : text.length;
    const before = text.slice(0, cur);
    const after = text.slice(el && document.activeElement === el ? el.selectionEnd : cur);
    const ins = `${before && !/\s$/.test(before) ? " " : ""}${refs.join(" ")}${after && !/^\s/.test(after) ? " " : " "}`;
    setText(before + ins + after);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(before.length + ins.length, before.length + ins.length);
    });
  };

  const uploading = files.some((f) => !f.path && !f.error);
  const ready = files.filter((f) => f.path);
  const canSend = !uploading && (!!text.trim() || ready.length > 0);

  const submit = async () => {
    if (!canSend) return;
    const saved = draft;
    const value = text.trim();
    const message = [value, ...ready.map((f) => attachmentLine(attachmentRef(f.image, f.ref), f.path!))].filter(Boolean).join("\n");
    clear();
    try {
      await onSend(message);
    } catch {
      restore(saved); // give it back to retry
    }
    ref.current?.focus();
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    }
  };

  return (
    <form
      className="composer"
      data-dragging={dragging || undefined}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setDragging(false);
        attach(e.dataTransfer.files);
      }}
    >
      {files.length > 0 && (
        <div className="drafts">
          {files.map((f) => {
            return (
              <div key={f.id} className="draft" data-state={f.error ? "error" : f.path ? "ready" : "uploading"} title={f.error ?? f.label}>
                <DraftPreview preview={f.preview} upload={f.image ? f.upload : undefined} label={f.label} />
                <span className="draft-ref">#{f.ref}</span>
                <button type="button" className="draft-x" onClick={() => removeFile(f.id)} aria-label={t("common.remove", { label: f.label })}>×</button>
              </div>
            );
          })}
        </div>
      )}
      <div className="composer-row">
        <button type="button" className="ghost icon attach" onClick={() => fileRef.current?.click()} aria-label={t("composer.attach")} title={t("composer.attachTitle")}>
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <path d="M16.5 6.5 8.8 14.2a1.8 1.8 0 0 0 2.5 2.5l7.9-7.9a3.6 3.6 0 0 0-5.1-5.1L6.2 11.6a5.4 5.4 0 0 0 7.6 7.6l6.7-6.7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </button>
        <input
          ref={fileRef}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files) attach([...e.target.files]);
            e.target.value = "";
          }}
        />
        <textarea
          ref={ref}
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          onPaste={(e) => {
            if (!e.clipboardData.files.length) return;
            e.preventDefault();
            attach([...e.clipboardData.files]);
          }}
          placeholder={t("composer.placeholder", { name })}
        />
        <button type="submit" className="send" disabled={!canSend} aria-label={t("composer.send")} title={uploading ? t("composer.uploading") : undefined}>
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <path d="M3.4 20.4 21 12 3.4 3.6 3.4 10.2 15 12 3.4 13.8z" fill="currentColor" />
          </svg>
        </button>
      </div>
    </form>
  );
}
