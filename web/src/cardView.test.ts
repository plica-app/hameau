import { test } from "node:test";
import assert from "node:assert/strict";
import { followCardView, type VisibilityDoc } from "./cardView.ts";

function page(state: "visible" | "hidden") {
  const listeners = new Set<() => void>();
  const doc: VisibilityDoc = {
    visibilityState: state,
    addEventListener: (_t, f) => void listeners.add(f),
    removeEventListener: (_t, f) => void listeners.delete(f),
  };
  return { doc, listeners, set: (s: "visible" | "hidden") => ((doc as { visibilityState: string }).visibilityState = s, [...listeners].forEach((f) => f())) };
}

test("a card's view tells the daemon when it is in view, when not anymore, and when it goes away", () => {
  const p = page("visible");
  const told: boolean[] = [];
  const shown: boolean[] = [];
  const stop = followCardView(p.doc, { shown: (v) => shown.push(v), tell: (v) => told.push(v) });
  p.set("hidden");
  p.set("visible");
  stop();
  assert.deepEqual(told, [true, false, true, false], "the last one: the card left the page (unmounted, another plan)");
  assert.deepEqual(shown, [true, false, true], "the page's own state is not touched once gone");
  assert.equal(p.listeners.size, 0);
});

test("a view hidden from the start: told so, and told again when it goes away", () => {
  const p = page("hidden");
  const told: boolean[] = [];
  const stop = followCardView(p.doc, { shown: () => {}, tell: (v) => told.push(v) });
  stop();
  assert.deepEqual(told, [false, false]);
});
