import { test } from "node:test";
import assert from "node:assert/strict";
import { statusNews } from "./statusNews.ts";
import { readOnlyReason } from "./contacts.ts";
import { setHostDown } from "./host.ts";
import type { Agent, AgentStatus } from "../../shared/protocol.ts";

const agent = (id: string, status: AgentStatus, host?: string) => ({ id, status, ...(host ? { host } : {}) }) as Agent;
const run = (host: string | undefined, ...statuses: AgentStatus[]) => {
  let prev = null as ReturnType<typeof statusNews>["next"] | null;
  return statuses.map((s) => {
    const r = statusNews(prev, [agent("a", s, host)]);
    prev = r.next;
    return r.news.length;
  });
};

test("announced: blocked, and done after working; never the first state seen", () => {
  assert.deepEqual(run(undefined, "working", "blocked", "blocked", "working", "done", "idle", "done"), [0, 1, 0, 0, 1, 0, 0]);
  assert.deepEqual(run(undefined, "blocked"), [0]);
});

test("a session with a host application is never announced: that application does it", () => {
  assert.deepEqual(run("francois", "working", "blocked", "working", "done"), [0, 0, 0, 0]);
  // Taken over in a plain terminal while blocked: nothing new to say, then the usual rules.
  const { next } = statusNews(null, [agent("a", "blocked", "francois")]);
  assert.equal(statusNews(next, [agent("a", "blocked")]).news.length, 0);
});

test("where to answer: the host application, whether herdr runs or not", () => {
  const c = { ...agent("a", "blocked", "francois"), readOnlyCode: "host", readOnly: "x" } as Agent;
  for (const down of [true, false]) {
    setHostDown(down);
    assert.match(readOnlyReason(c), /^Réponds dans francois/);
    assert.doesNotMatch(readOnlyReason(c), /herdr/);
  }
  setHostDown(false);
});
