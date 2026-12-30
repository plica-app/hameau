// How a view of the Bureau (a tab, the app's window) follows a mission card's visibility, and tells the daemon
// (`missions_card_seen`): in view, not anymore, and gone (the card left the page, the page moved on to another plan).
// The daemon counts Start's wait per view from this (server/mission-inbox.ts).

export interface VisibilityDoc {
  readonly visibilityState: string;
  addEventListener(type: "visibilitychange", f: () => void): void;
  removeEventListener(type: "visibilitychange", f: () => void): void;
}

/** Follows the page's visibility; returns what stops it, and tells the daemon the view is gone. */
export function followCardView(doc: VisibilityDoc, on: { shown: (visible: boolean) => void; tell: (visible: boolean) => void }): () => void {
  const follow = () => {
    const visible = doc.visibilityState === "visible";
    on.shown(visible);
    on.tell(visible);
  };
  follow();
  doc.addEventListener("visibilitychange", follow);
  return () => {
    doc.removeEventListener("visibilitychange", follow);
    on.tell(false);
  };
}
