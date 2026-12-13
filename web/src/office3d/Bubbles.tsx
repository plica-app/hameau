// Above the heads, in the 3D office:
// - a small status bubble when an agent needs you: "!" (it waits for an answer) or "💬" (a message
//   you haven't read). Only for orchestrators and free sessions: piloted ones talk through their
//   orchestrator.
// - now and then, a little line from anyone (agents and interns): office life.

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { Contact } from "../contacts.ts";
import type { OfficeEngine, Talker } from "./engine.ts";
import { goodbye, hostJoke, pickLine, welcome } from "./chatter.ts";
import { currentHour, skyAt } from "./world.ts";
import { useT } from "../i18n.ts";

interface Props {
  engine: OfficeEngine | null;
  tick: number;
  contacts: Contact[];
  unread: Set<string>;
  selected: string | null;
  onOpen: (id: string) => void;
  /** What the receptionist says: welcome, goodbye, or a joke when clicked. */
  hostEvent: { kind: "in" | "out" | "click"; first: string; n: number } | null;
}

/** Who must hear from you: not piloted sessions (their orchestrator handles them). */
export const talksToYou = (c: Contact) => c.pinned || c.control === "free";

export function Bubbles({ engine, tick, contacts, unread, selected, onOpen, hostEvent }: Props) {
  const tr = useT();
  const [chat, setChat] = useState<{ id: string; text: string; until: number } | null>(null);

  // A line every 10 to 25 s, said by someone at random, for 5 s.
  useEffect(() => {
    if (!engine) return;
    let timer: ReturnType<typeof setTimeout>;
    const next = () => {
      timer = setTimeout(() => {
        // the receptionist only speaks when someone comes, leaves, or clicks her
        const talkers = engine.talkers().filter((t) => t.id !== selected && t.kind !== "host");
        const t = talkers[Math.floor(Math.random() * talkers.length)];
        if (t) setChat({ id: t.id, text: pickLine(t, skyAt(currentHour()).day < 0.15), until: Date.now() + 5200 });
        next();
      }, 10_000 + Math.random() * 15_000);
    };
    next();
    return () => clearTimeout(timer);
  }, [engine, selected]);
  useEffect(() => {
    if (!hostEvent) return;
    const text = hostEvent.kind === "in" ? welcome(hostEvent.first) : hostEvent.kind === "out" ? goodbye(hostEvent.first) : hostJoke();
    setChat({ id: "host", text, until: Date.now() + (hostEvent.kind === "click" ? 6500 : 5200) });
  }, [hostEvent]);
  useEffect(() => {
    if (!chat) return;
    const t = setTimeout(() => setChat(null), chat.until - Date.now());
    return () => clearTimeout(t);
  }, [chat]);

  void tick;
  if (!engine) return null;
  const byId = new Map<string, Talker>(engine.talkers().map((t) => [t.id, t]));
  const out: React.ReactNode[] = [];
  for (const c of contacts) {
    if (c.id === selected || !talksToYou(c)) continue;
    const host = engine.bubbleHost(c.id);
    if (!host) continue;
    const kind = c.status === "blocked" ? "ask" : unread.has(c.id) || c.status === "done" ? "msg" : null;
    if (!kind) continue;
    out.push(
      createPortal(
        <button
          type="button"
          className="o3-status"
          data-kind={kind}
          onClick={() => onOpen(c.id)}
          title={kind === "ask" ? `${tr("bubble.ask", { first: c.first })}${c.host ? ` ${tr("hosted.in", { host: c.host })}` : ""}` : tr("bubble.msg", { first: c.first })}
        >
          {kind === "ask" ? "!" : "💬"}
        </button>,
        host,
        `s:${c.id}`,
      ),
    );
  }
  if (chat) {
    const t = byId.get(chat.id);
    if (t) {
      out.push(
        createPortal(
          <div className="o3-chatter" data-kind={t.kind}>
            {chat.text}
          </div>,
          t.el,
          `c:${chat.id}`,
        ),
      );
    }
  }
  return <>{out}</>;
}
