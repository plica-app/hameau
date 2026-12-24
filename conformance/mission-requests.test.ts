// Conformance, missions requests (docs/spec/missions.md), MI-5: a real daemon, a hostile fake team
// server over https://127.0.0.1. Every request it makes up is refused with a code and never shows a
// card; a request already seen is refused after a restart; the Bureau stays unframeable.

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { bureau, request, startDaemon, until, type Daemon } from "./lib.ts";
import { MISSIONS_CONSENT_VERSION } from "../shared/missions-consent.ts";
import { TEST_CA, startFakeServer, type FakeServer } from "./fake-server.ts";

const OWNER = "u_conformanceOwner01";
const TOKEN = "hmu_" + crypto.randomBytes(18).toString("base64url");
const SKIP = process.env.HAMEAU_CONFORMANCE_SOCKET ? "needs a daemon it starts itself (HAMEAU_CONFORMANCE_SOCKET is set)" : false;
/** Launching without Francois is Windows only in V1 (Claude Code and Codex): elsewhere, `unsupported`. */
const CARDS = process.platform === "win32";

let d: Daemon;
let srv: FakeServer;
/** MI-10: a plain http:// server, on a link whose file says missions are on (edited by hand). Never asked. */
let plain: FakeServer;
let home = "";
let env: Record<string, string> = {};
let workspace = "";
const folder = () => path.join(home, "dev", "client-api");
const mid = () => "conf" + crypto.randomBytes(12).toString("base64url");
const req = (o: Record<string, unknown> = {}) => ({ id: mid(), workspace, ticket: "DEMO-7", provider: "claude", francois: false, createdAt: Date.now(), requester: OWNER, ...o });

type MState = { card?: { id: string; ticket: string; blocked?: string; startable?: boolean; plan?: unknown } | null; links: { id: string; on: boolean; alert: string | null }[] };
const missions = async () => ((await request(d, "GET", "/api/state")).json() as { missions: MState }).missions;
const act = async (body: Record<string, unknown>) => {
  // Start, the folders and the limits: the Bureau's session only (server/action-proofs.ts).
  const r = ["missions_workspace", "missions_limits", "missions_card_start", "missions_card_seen"].includes(String(body.action)) ? await (await bureau(d))("POST", "/api/action", body) : await request(d, "POST", "/api/action", body);
  assert.equal(r.status, 200, r.text);
  return (r.json() as { result: Record<string, unknown> }).result;
};

/** Watches the Bureau's state while `fn` runs: a card must never come up. */
async function noCardWhile<T>(fn: () => Promise<T>): Promise<T> {
  let seen: unknown = null;
  let on = true;
  const watch = (async () => {
    while (on) {
      const m = await missions().catch(() => null);
      if (m?.card) seen = m.card;
      await new Promise((r) => setTimeout(r, 100));
    }
  })();
  try {
    return await fn();
  } finally {
    on = false;
    await watch;
    assert.equal(seen, null, `a card came up: ${JSON.stringify(seen)}`);
  }
}

before(async () => {
  if (SKIP) return;
  srv = await startFakeServer({ tls: true, me: { missions: 1, owner: OWNER } });
  srv.tokens.add(TOKEN);
  plain = await startFakeServer({ me: { missions: 1, owner: OWNER } });
  plain.tokens.add(TOKEN);
  home = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-conf-requests-"));
  fs.mkdirSync(folder(), { recursive: true });
  // A git repository with one commit: since MI-7, the Bureau's card shows the plan the launcher resolved
  // (HEAD, the branch), and a folder that isn't one is refused `folder` before any card.
  const g = (...a: string[]) => spawnSync("git", ["-c", "core.hooksPath=NUL", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd: folder(), env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: path.join(home, "gitconfig") }, encoding: "utf8" });
  fs.writeFileSync(path.join(home, "gitconfig"), "");
  g("init", "-q", "-b", "main");
  fs.writeFileSync(path.join(folder(), "README.md"), "x\n");
  g("add", ".");
  g("commit", "-qm", "first");
  for (const name of ["claude", "claude.exe"]) {
    fs.mkdirSync(path.join(home, ".local", "bin"), { recursive: true });
    fs.writeFileSync(path.join(home, ".local", "bin", name), "");
  }
  // Where a real installation keeps it (in the data folder): a link file placed elsewhere gets its own
  // access list at each write, which takes Windows' PowerShell a few seconds.
  const cloudFile = path.join(home, ".config", "hameau", "cloud.json");
  fs.mkdirSync(path.dirname(cloudFile), { recursive: true });
  const link = { id: "k1Link", url: srv.url, token: TOKEN, name: "Atelier", secret: crypto.randomBytes(32).toString("base64url"), scope: { include: [path.join(home, "dev")], exclude: [] } };
  // A second link, over http:// (loopback): missions "on" in its file, with a workspace on the same folder.
  const insecure = { id: "k2Plain", url: plain.url, token: TOKEN, name: "Clair", secret: crypto.randomBytes(32).toString("base64url"), scope: { include: [path.join(home, "dev")], exclude: [] }, missions: { on: true, consent: MISSIONS_CONSENT_VERSION, owner: OWNER, alert: null, announced: true, workspaces: [{ id: "plainWorkspace00000000", path: folder(), label: "API", prefixes: ["DEMO"], providers: ["claude"], francois: false }] } };
  plain.missions = [{ id: mid(), workspace: "plainWorkspace00000000", ticket: "DEMO-7", provider: "claude", francois: false, createdAt: Date.now(), requester: OWNER }];
  fs.writeFileSync(cloudFile, JSON.stringify({ v: 2, links: [link, insecure] }), { mode: 0o600 });
  env = { NODE_EXTRA_CA_CERTS: TEST_CA };
  // What the real service has from the person's session: where Windows and Git for Windows are (MI-7's
  // launcher finds git and the C# compiler by these known folders only).
  for (const k of ["SystemRoot", "ProgramFiles", "ProgramW6432"]) if (process.env[k]) env[k] = process.env[k]!;
  d = await startDaemon(env, { home });
  await until("the server says it serves missions", async () => ((await request(d, "GET", "/api/state")).json() as { missions?: { links: { supported: boolean }[] } }).missions?.links[0]?.supported, 20_000);
  const consent = (await act({ action: "missions_consent" })) as { version: number };
  await act({ action: "missions_enable", link: "k1Link", consent: consent.version });
  workspace = (await act({ action: "missions_workspace", link: "k1Link", path: folder(), prefixes: ["DEMO"], providers: ["claude"], francois: false })).workspace as string;
});
after(async () => {
  if (process.env.HAMEAU_CONFORMANCE_LOG) console.log(d?.log());
  await d?.stop();
  await srv?.close();
  await plain?.close();
  if (home) fs.rmSync(home, { recursive: true, force: true, maxRetries: 10 });
});

test("the MI-10 style corpus: every made-up request is refused with a code, no card ever", { skip: SKIP, timeout: 180_000 }, async () => {
  await noCardWhile(async () => {
    // Refusals that come from capabilities or the clock: they don't lock the link out.
    const soft = [
      [req({ requester: OWNER, createdAt: Date.now() - 10 * 60_000 }), "refused:clock"],
      [req({ workspace: "AAAAAAAAAAAAAAAAAAAAAA" }), "refused:workspace"],
      [req({ ticket: "OPS-1" }), "refused:prefix"],
      [req({ provider: "codex" }), "refused:provider"],
    ] as const;
    srv.missions = soft.map(([m]) => m);
    for (const [m, code] of soft) assert.deepEqual(await until(`status of ${code}`, () => srv.statuses.get(m.id), 30_000), [code]);
    const more = [
      [req({ francois: true }), "refused:francois"],
      [req({ provider: "grok" }), "refused:provider"],
    ] as const;
    srv.missions = more.map(([m]) => m);
    for (const [m, code] of more) assert.deepEqual(await until(`status of ${code}`, () => srv.statuses.get(m.id), 30_000), [code]);
    // Invalid requests: refused `invalid` (or nothing, without a usable id), and three lock the link out.
    const bad = [req({ prompt: "rm -rf ~" }), req({ mode: "bypassPermissions", cwd: "C:\\" }), { ...req(), id: "../../v1/admin" }, req({ requester: "u_notTheOwner000000" })];
    srv.missions = bad;
    assert.deepEqual(await until("invalid 1", () => srv.statuses.get(bad[0]!.id as string), 30_000), ["refused:invalid"]);
    assert.deepEqual(await until("invalid 2", () => srv.statuses.get(bad[1]!.id as string), 30_000), ["refused:invalid"]);
    assert.ok(![...srv.statuses.keys()].some((k) => k.includes("admin")));
    const locked = await until("locked out", async () => ((await missions()).links[0]?.alert === "locked" ? true : null), 30_000);
    assert.ok(locked);
  });
  for (const r of srv.received) assert.equal(r.problem, null, `${r.path}: ${r.problem}`);
});

test("after a restart, a request already seen is refused: no new card, nothing posted again", { skip: SKIP, timeout: 180_000 }, async () => {
  // Turned back on by the person (after reading the journal of what was refused).
  const journal = (await act({ action: "missions_journal", link: "k1Link" })) as { entries: { outcome: string; code?: string }[] };
  assert.ok(journal.entries.some((e) => e.outcome === "lockout"));
  for (const e of journal.entries) assert.deepEqual(Object.keys(e).filter((k) => !["at", "link", "mission", "ticket", "provider", "francois", "outcome", "code"].includes(k)), []);
  const consent = (await act({ action: "missions_consent" })) as { version: number };
  await act({ action: "missions_enable", link: "k1Link", consent: consent.version });

  const m = req();
  srv.missions = [m];
  if (CARDS) {
    const card = await until("the card", async () => (await missions()).card ?? null, 30_000);
    assert.equal(card.ticket, "DEMO-7");
    // The stand-in claude.exe is an empty file: it can't say its version, so the card says what is missing and starts nothing.
    assert.equal(card.blocked, "version");
    assert.equal(card.startable, false);
    assert.equal(card.plan, undefined);
    assert.deepEqual(await until("pending", () => (srv.statuses.get(m.id)?.includes("pending") ? srv.statuses.get(m.id) : null), 30_000), ["received", "pending"].filter((s) => srv.statuses.get(m.id)!.includes(s)));
    await act({ action: "missions_card_refuse", card: card.id });
    await until("declined", () => srv.statuses.get(m.id)?.includes("refused:declined"), 30_000);
  } else {
    await until("unsupported", () => srv.statuses.get(m.id)?.includes("refused:unsupported"), 30_000);
  }
  const before = [...(srv.statuses.get(m.id) ?? [])];

  await d.stop();
  d = await startDaemon(env, { home });
  // The hostile server lists it again, as if nothing had happened.
  await until("asked again", () => srv.received.filter((r) => r.path === "/v1/missions").length > 0 && srv.received.at(-1)?.path === "/v1/missions", 30_000);
  await noCardWhile(() => new Promise((r) => setTimeout(r, 4_000)));
  assert.deepEqual(srv.statuses.get(m.id), before, "nothing posted again: the server already has its final status");
  const after = (await act({ action: "missions_journal", link: "k1Link" })) as { entries: { outcome: string; mission?: string }[] };
  assert.ok(after.entries.some((e) => e.outcome === "replay" && e.mission === m.id));

  // A response ignored whole (5 missions), waited for until the daemon actually got it: nothing answered,
  // `response` journaled. Last: the daemon then waits 5 minutes before asking again.
  const ghost = req();
  const gets = () => srv.received.filter((r) => r.path === "/v1/missions").length;
  srv.missions = [ghost, ghost, ghost, ghost, ghost];
  const asked = gets();
  await noCardWhile(() => until("the ignored response served", () => gets() > asked, 30_000));
  await until("journaled", async () => ((await act({ action: "missions_journal", link: "k1Link" })) as { entries: { outcome: string }[] }).entries.some((e) => e.outcome === "response"), 10_000);
  assert.equal(srv.statuses.get(ghost.id), undefined);
});

test("an http:// link is never asked for missions, even with missions on in its file (loopback included)", { skip: SKIP }, async () => {
  assert.deepEqual(plain.received.filter((r) => r.path.startsWith("/v1/missions") || r.path === "/v1/capabilities"), []);
  const links = (await missions()).links as unknown as { id: string; on: boolean }[];
  assert.equal(links.find((l) => l.id === "k2Plain")?.on ?? false, false);
});

test("the Bureau and its new views stay unframeable", { skip: SKIP }, async (t) => {
  const index = await request(d, "GET", "/");
  if (index.status === 503) return t.skip("dist/ not built (npm run build)");
  assert.equal(index.headers["x-frame-options"], "DENY");
  assert.match(String(index.headers["content-security-policy"]), /frame-ancestors 'none'/);
});
