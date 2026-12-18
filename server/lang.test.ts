import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { WINDOWS, assertPrivate } from "./testkit.ts";

// The interface language shared by every window of the machine (HAM-25): stored by the service, in
// /api/state, set by an action, written on the page it serves, and never sent to a village.
// Nothing here touches the real ~/.config/hameau nor ~/.claude, and no village is ever called.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-lang-"));
process.env.HOME = tmp;
process.env.USERPROFILE = tmp; // what Node reads under Windows instead of HOME
process.env.HAMEAU_HOME = path.join(tmp, "data");
for (const v of ["HAMEAU_CONFIG", "HAMEAU_STATE", "HAMEAU_CLOUD_FILE", "HAMEAU_DECLARATIONS", "HAMEAU_ACCOUNT_FILE", "HAMEAU_TOKEN_FILE", "HAMEAU_MISSIONS", "HAMEAU_PIN_SPACE"]) delete process.env[v];
process.env.CLAUDE_SETTINGS = path.join(tmp, "claude", "settings.json");
process.env.CLAUDE_PROJECTS_DIR = path.join(tmp, "claude", "projects");
// Made by the daemon's own code: private, so that what is written there can be checked.
(await import("./files.ts")).ensurePrivateDir(process.env.HAMEAU_HOME);
// Removed at exit (not in after(): the roster's debounced write may still recreate its file).
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));

const CONFIG = path.join(process.env.HAMEAU_HOME, "config.json");
const CLOUD = path.join(process.env.HAMEAU_HOME, "cloud.json");

const { storedLang, setStoredLang } = await import("./lang.ts");
const { runAction } = await import("./actions.ts");
const { BadRequest } = await import("./http.ts");
const { Live } = await import("./live.ts");
const { INTERFACE_CSP, LANG_ATTRIBUTE, injectLang, serveStatic } = await import("./static.ts");
const { createHandler } = await import("./router.ts");
const { LocalAuth } = await import("./auth.ts");
const { EventStreams } = await import("./sse.ts");
const { startPublisher, toBuilding } = await import("./publish.ts");
const { buildAgents } = await import("./agents.ts");

const readConfig = () => JSON.parse(fs.readFileSync(CONFIG, "utf8")) as Record<string, unknown>;
const forget = () => fs.rmSync(CONFIG, { force: true });
const mode = (f: string) => fs.statSync(f).mode & 0o777;

const servers: http.Server[] = [];
after(() => {
  for (const s of servers) s.close();
});
async function listen(handler: http.RequestListener): Promise<string> {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`;
}

// --- storage --------------------------------------------------------------------------------------

test("storage: absent until someone chooses, then kept in config.json next to the rest", () => {
  forget();
  assert.equal(storedLang(), undefined);
  assert.equal(fs.existsSync(CONFIG), false, "reading creates nothing");

  assert.equal(setStoredLang("en"), "en");
  assert.equal(storedLang(), "en");
  assert.deepEqual(readConfig(), { lang: "en" });
  assertPrivate(CONFIG, "a new config file is private");

  assert.equal(setStoredLang("fr"), "fr");
  assert.equal(storedLang(), "fr");
});

test("storage: the sign's name, the boards and the file's permissions are kept", () => {
  fs.writeFileSync(CONFIG, JSON.stringify({ brand: "Atelier", boards: [{ path: "~/runs/index.md" }] }));
  fs.chmodSync(CONFIG, 0o640);
  assert.equal(storedLang(), undefined);
  setStoredLang("en");
  assert.deepEqual(readConfig(), { brand: "Atelier", boards: [{ path: "~/runs/index.md" }], lang: "en" });
  // Windows has no 0640: the file follows its folder, closed to others (server/state.test.ts).
  if (WINDOWS) assertPrivate(CONFIG);
  else assert.equal(mode(CONFIG), 0o640);
  // The same choice again writes nothing (the file is not replaced).
  const ino = fs.statSync(CONFIG).ino;
  setStoredLang("en");
  assert.equal(fs.statSync(CONFIG).ino, ino);
});

test("storage: only fr and en; anything else is refused and changes nothing", () => {
  forget();
  setStoredLang("fr");
  const before = fs.readFileSync(CONFIG, "utf8");
  for (const bad of ["de", "FR", "", " fr", "fr-FR", 42, null, undefined, true, ["fr"], { lang: "fr" }, '"><script>']) {
    assert.throws(() => setStoredLang(bad), /langue inconnue/, JSON.stringify(bad));
  }
  assert.equal(fs.readFileSync(CONFIG, "utf8"), before);
  assert.equal(storedLang(), "fr");
});

test("storage: a hand-edited or damaged config file gives no language (and is never replaced: server/config.test.ts)", () => {
  for (const bad of ["null", "[]", "{", "", JSON.stringify({ lang: "de" }), JSON.stringify({ lang: 1 }), JSON.stringify({ lang: ["fr"] })]) {
    fs.writeFileSync(CONFIG, bad);
    assert.equal(storedLang(), undefined, bad);
  }
  // A valid object with an unknown value: the choice replaces that value only.
  fs.writeFileSync(CONFIG, JSON.stringify({ lang: "de", brand: "Atelier" }));
  setStoredLang("en");
  assert.deepEqual(readConfig(), { lang: "en", brand: "Atelier" });
});

// --- the action -----------------------------------------------------------------------------------

function deps() {
  const scheduled: (number | undefined)[] = [];
  const d = { host: {}, live: { state: { agents: [] }, rawAgents: [], schedule: (ms?: number) => void scheduled.push(ms) }, auth: {}, hookSource: "", costsTick: () => {}, refreshAccount: () => {} };
  return { d: d as never, scheduled };
}

test("action set_lang: stores the choice and refreshes the state at once", async () => {
  forget();
  const { d, scheduled } = deps();
  assert.deepEqual(await runAction(d, { action: "set_lang", lang: "en" }), { lang: "en" });
  assert.equal(storedLang(), "en");
  assert.deepEqual(scheduled, [0]);
  assert.deepEqual(await runAction(d, { action: "set_lang", lang: "fr" }), { lang: "fr" });
  assert.equal(storedLang(), "fr");
});

test("action set_lang: an invalid language is a 400 (BadRequest) and nothing is stored", async () => {
  forget();
  const { d, scheduled } = deps();
  for (const bad of ["de", "EN", "", 1, null, undefined, ["en"], { toString: () => "en" }, 'en" onload="x']) {
    await assert.rejects(
      runAction(d, { action: "set_lang", lang: bad } as never),
      (e: unknown) => e instanceof BadRequest && e.code === "badLang",
      JSON.stringify(bad),
    );
  }
  assert.equal(storedLang(), undefined);
  assert.equal(fs.existsSync(CONFIG), false);
  assert.deepEqual(scheduled, []);
});

// --- /api/state -----------------------------------------------------------------------------------

const fakeHost = { kind: "herdr" as const, version: () => null, list: async () => [], watch: () => {} };

test("/api/state: no `lang` field until a language is chosen, then the choice; same proof as every action", async () => {
  forget();
  const auth = new LocalAuth(path.join(process.env.HAMEAU_HOME!, "token"), () => {});
  const live = new Live({ host: fakeHost as never, changed: () => {} });
  assert.equal("lang" in live.state, false, "absent from the very first state");
  const app = {
    auth,
    port: 0,
    host: fakeHost,
    live,
    streams: new EventStreams(),
    act: (body: Record<string, unknown>) => runAction({ host: fakeHost, live, auth, hookSource: "", costsTick: () => {}, refreshAccount: () => {} } as never, body),
  };
  const base = await listen(createHandler(app as never, { socket: false, ipv6: () => false }));
  app.port = Number(new URL(base).port); // the gate only accepts the Host the service listens on
  const token = { "x-hameau-token": auth.current() };
  const state = async () => {
    await live.refresh();
    const res = await fetch(`${base}/api/state`, { headers: token });
    assert.equal(res.status, 200);
    return (await res.json()) as Record<string, unknown>;
  };
  const act = (body: unknown, headers: Record<string, string>) => fetch(`${base}/api/action`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

  assert.equal("lang" in (await state()), false);

  // No proof, no change: the same gate as every other action.
  assert.equal((await act({ action: "set_lang", lang: "en" }, {})).status, 401);
  assert.equal(storedLang(), undefined);

  // A browser session may set it (the Bureau); the token alone may not (the brief, and so a card's plan, depends on it).
  const viaToken = await act({ action: "set_lang", lang: "en" }, token);
  assert.equal(viaToken.status, 403);
  assert.equal(((await viaToken.json()) as { code?: string }).code, "forbiddenProof");
  assert.equal(storedLang(), undefined);
  const ok = await act({ action: "set_lang", lang: "en" }, { "x-hameau-session": auth.issueSession() });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { ok: true, result: { lang: "en" } });
  assert.equal((await state()).lang, "en");

  const session = { "x-hameau-session": auth.issueSession() };
  const bad = await act({ action: "set_lang", lang: "de" }, session);
  assert.equal(bad.status, 400);
  assert.equal(((await bad.json()) as { code?: string }).code, "badLang");
  assert.equal((await state()).lang, "en", "a refused value leaves the choice as it was");

  assert.equal((await act({ action: "set_lang", lang: "fr" }, session)).status, 200);
  assert.equal((await state()).lang, "fr");
});

test("the state changes (and is pushed to every window) when the language does", async () => {
  forget();
  const pushed: (string | undefined)[] = [];
  const live = new Live({ host: fakeHost as never, changed: (s) => void pushed.push(s.lang) });
  await live.refresh();
  setStoredLang("en");
  await live.refresh();
  await live.refresh(); // nothing changed: nothing pushed
  setStoredLang("fr");
  await live.refresh();
  assert.deepEqual(pushed, [undefined, "en", "fr"]);
});

// --- the page the service serves ------------------------------------------------------------------

const BUILT = `<!doctype html>\n<html lang="fr">\n  <head>\n    <meta charset="utf-8" />\n    <script type="module" crossorigin src="/assets/index-abc.js"></script>\n  </head>\n  <body>\n    <div id="root"></div>\n  </body>\n</html>\n`;

test("injection: the choice is written on <html>, as attributes only (no inline script)", () => {
  assert.equal(LANG_ATTRIBUTE, "data-hameau-lang");
  assert.equal(injectLang(BUILT, undefined), BUILT, "no choice: the page as built");
  const en = injectLang(BUILT, "en");
  assert.ok(en.includes(`<html lang="en" data-hameau-lang="en">`), en);
  assert.equal(en.replace(`<html lang="en" data-hameau-lang="en">`, `<html lang="fr">`), BUILT, "nothing else changes");
  assert.equal((en.match(/<script/g) ?? []).length, 1, "no script added");
  assert.ok(injectLang(BUILT, "fr").includes(`<html lang="fr" data-hameau-lang="fr">`));
  // Injecting again replaces the previous choice; other attributes of the tag stay.
  assert.equal(injectLang(en, "fr"), injectLang(BUILT, "fr"));
  assert.equal(injectLang(`<HTML class="x" lang='fr' dir=ltr><head>`, "en"), `<html lang="en" data-hameau-lang="en" class="x" dir=ltr><head>`);
  // Only the two known values ever reach the page.
  for (const bad of ["de", `en"><script>alert(1)</script>`, "", null, 3]) assert.equal(injectLang(BUILT, bad as never), BUILT, String(bad));
});

test("served page: the Bureau's page carries the choice before any script runs; other files are served as built", async () => {
  const dist = path.join(tmp, "dist");
  fs.mkdirSync(path.join(dist, "assets"), { recursive: true });
  fs.writeFileSync(path.join(dist, "index.html"), BUILT);
  fs.writeFileSync(path.join(dist, "other.html"), BUILT);
  fs.writeFileSync(path.join(dist, "assets", "index-abc.js"), `document.querySelector("html");\n`);
  let given: "fr" | "en" | undefined;
  const base = await listen((req, res) => serveStatic(res, new URL(req.url!, "http://x").pathname, { dist, lang: () => given }));
  const stored = await listen((req, res) => serveStatic(res, new URL(req.url!, "http://x").pathname, { dist }));
  const get = async (url: string) => {
    const res = await fetch(url);
    return { status: res.status, text: await res.text(), headers: res.headers };
  };

  // Never chosen: exactly the built page.
  assert.equal((await get(`${base}/`)).text, BUILT);

  given = "en";
  for (const p of ["/", "/index.html"]) {
    const page = await get(`${base}${p}`);
    assert.equal(page.status, 200);
    assert.ok(page.text.includes(`<html lang="en" data-hameau-lang="en">`), p);
    assert.equal(page.headers.get("content-security-policy"), INTERFACE_CSP, "same strict CSP: an attribute needs no exception");
    assert.equal(page.headers.get("cache-control"), "no-cache", "asked again at each load: a new choice is seen");
    assert.match(page.headers.get("content-type") ?? "", /^text\/html/);
  }
  assert.ok(!/script-src[^;]*('unsafe-inline'|'nonce-)/.test(INTERFACE_CSP));
  // The village viewer's page and the assets: untouched.
  assert.equal((await get(`${base}/other.html`)).text, BUILT);
  assert.equal((await get(`${base}/assets/index-abc.js`)).text, `document.querySelector("html");\n`);

  // Without an explicit choice given, the page gets what the service stored, read at each load.
  forget();
  assert.equal((await get(`${stored}/`)).text, BUILT);
  setStoredLang("fr");
  assert.ok((await get(`${stored}/`)).text.includes(`<html lang="fr" data-hameau-lang="fr">`));
  setStoredLang("en");
  assert.ok((await get(`${stored}/`)).text.includes(`<html lang="en" data-hameau-lang="en">`));
});

// --- privacy: nothing about the language leaves the machine ---------------------------------------

test("the published payload is the same with or without a chosen language: it never reaches a village", async () => {
  const cwd = path.join(tmp, "work");
  fs.mkdirSync(cwd, { recursive: true });
  const raw = {
    id: "session:1",
    source: "hooks" as const,
    sessionId: "00000001-cccc-0000-0000-000000000000",
    label: null,
    title: "t",
    subtitle: "",
    status: "working" as const,
    cwd,
    group: { key: "g", label: "g", order: 0 },
    place: null,
    caps: { prompt: false, keys: false, terminal: false, focus: false },
    activeAt: 4242,
  };
  const agents = buildAgents({ raws: [raw], names: { [raw.sessionId]: "Camille" }, boards: { entries: {}, orchestrators: [] }, metas: new Map(), subagents: new Map() });
  fs.writeFileSync(CLOUD, JSON.stringify({ v: 2, links: [{ id: "l1", url: "https://village.example", token: "tok", secret: "sec", name: "Atelier X", scope: { include: [tmp], exclude: [] } }] }));

  const real = globalThis.fetch;
  const sent: { url: string; body: string }[] = [];
  globalThis.fetch = (async (u: string | URL, init?: RequestInit) => {
    sent.push({ url: String(u), body: String(init?.body) });
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  /** What one publisher sends for these agents (a new publisher each time: no minimum interval between the two). */
  const publish = async () => {
    const n = sent.length;
    startPublisher(() => agents).changed();
    for (let i = 0; i < 200 && sent.length === n; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(sent.length, n + 1, "one snapshot sent");
    assert.equal(sent[n]!.url, "https://village.example/v1/building");
    return JSON.parse(sent[n]!.body) as Record<string, unknown>;
  };
  try {
    forget();
    const without = await publish();
    setStoredLang("en");
    const withEn = await publish();
    setStoredLang("fr");
    const withFr = await publish();

    assert.deepEqual(Object.keys(without).sort(), ["agents", "at", "name", "v"]);
    assert.equal((without.agents as { first: string }[])[0]!.first, "Camille");
    for (const p of [withEn, withFr]) {
      assert.deepEqual({ ...p, at: 0 }, { ...without, at: 0 }, "identical apart from the snapshot's time");
      assert.ok(!/lang/i.test(JSON.stringify(p)));
    }
    // And the snapshot itself is built from the agents alone.
    assert.deepEqual(Object.keys(toBuilding(agents, { name: "Atelier X", secret: "sec" }, 1)).sort(), ["agents", "at", "name", "v"]);
  } finally {
    globalThis.fetch = real;
    fs.rmSync(CLOUD, { force: true });
  }
});
