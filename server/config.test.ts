import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { WINDOWS, assertPrivate } from "./testkit.ts";

// config.json is the user's own file: boards written by hand, plus the settings Hameau adds (sign,
// language, default building name). A file that cannot be read as a JSON object is never replaced.
// Nothing here touches the real ~/.config/hameau nor ~/.claude.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-config-"));
process.env.HOME = tmp;
process.env.USERPROFILE = tmp; // what Node reads under Windows instead of HOME
process.env.HAMEAU_HOME = path.join(tmp, "data");
for (const v of ["HAMEAU_CONFIG", "HAMEAU_STATE", "HAMEAU_CLOUD_FILE", "HAMEAU_DECLARATIONS", "HAMEAU_ACCOUNT_FILE", "HAMEAU_TOKEN_FILE", "HAMEAU_MISSIONS", "HAMEAU_PIN_SPACE"]) delete process.env[v];
process.env.CLAUDE_SETTINGS = path.join(tmp, "claude", "settings.json");
process.env.CLAUDE_PROJECTS_DIR = path.join(tmp, "claude", "projects");
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));

const CONFIG = path.join(process.env.HAMEAU_HOME, "config.json");
// Made by the daemon's own code: private, so that what is written there can be checked.
(await import("./files.ts")).ensurePrivateDir(process.env.HAMEAU_HOME);

const { ConfigUnreadable, readConfig, updateConfig } = await import("./config.ts");
const { storedLang, setStoredLang } = await import("./lang.ts");
const { brand, setBrand } = await import("./brand.ts");
const { defaultBuildingName } = await import("./building.ts");
const { runAction } = await import("./actions.ts");
const { BadRequest } = await import("./http.ts");
const { Live } = await import("./live.ts");
const { createHandler } = await import("./router.ts");
const { LocalAuth } = await import("./auth.ts");
const { EventStreams } = await import("./sse.ts");

const servers: http.Server[] = [];
after(() => {
  for (const s of servers) s.close();
});

const mode = (f: string) => fs.statSync(f).mode & 0o777;
/** The file exactly as it is on disk: bytes, inode, time of the last write, permissions. */
const snapshot = () => {
  const st = fs.statSync(CONFIG);
  return { bytes: fs.readFileSync(CONFIG).toString("hex"), ino: st.ino, mtimeMs: st.mtimeMs, mode: st.mode & 0o777 };
};
/** Only config.json in its folder: no temporary file left behind either. */
const alone = () => assert.deepEqual(fs.readdirSync(path.dirname(CONFIG)).filter((f) => f.startsWith("config.json")), ["config.json"]);

// A board written by hand, with one mistake: the comma after "path" is missing.
const TYPO = `{\n  "boards": [{ "path": "~/runs/index.md" "team": "atelier" }],\n  "brand": "Atelier"\n}\n`;
/** Files that exist but do not hold a JSON object. */
const UNREADABLE: [string, string][] = [
  ["a syntax error in a hand-written board", TYPO],
  ["a truncated file", `{ "boards": [`],
  ["a trailing comma", `{ "brand": "Atelier", }`],
  ["an empty file", ""],
  ["blank lines only", "\n\n"],
  ["null", "null"],
  ["a list", `[{ "path": "~/runs/index.md" }]`],
  ["a string", `"boards"`],
  ["a number", "42"],
  ["true", "true"],
];
/** Every setting Hameau writes into the file. */
const WRITERS: [string, () => unknown][] = [
  ["the language", () => setStoredLang("en")],
  ["the sign's name", () => setBrand("Enseigne")],
  ["the sign's name, cleared", () => setBrand("")],
  ["any setting", () => updateConfig((c) => void (c.anything = 1))],
];

test("a missing config file is created, private, with the setting alone", () => {
  for (const [what, write, expected] of [
    ["the language", () => setStoredLang("en"), { lang: "en" }],
    ["the sign's name", () => setBrand("Enseigne"), { brand: "Enseigne" }],
  ] as const) {
    fs.rmSync(CONFIG, { force: true });
    write();
    assert.deepEqual(JSON.parse(fs.readFileSync(CONFIG, "utf8")), expected, what);
    assertPrivate(CONFIG, what);
    alone();
  }
  // Nothing to store, no file: none is created for nothing.
  fs.rmSync(CONFIG, { force: true });
  assert.equal(setBrand(""), "Mon hameau");
  assert.equal(fs.existsSync(CONFIG), false);
});

test("a valid config file keeps every other key, and its permissions", () => {
  const mine = { boards: [{ path: "~/runs/index.md", team: "atelier", columns: { title: 0, status: "Statut" } }], notes: { kept: [1, 2, 3] }, brand: "Atelier" };
  fs.writeFileSync(CONFIG, JSON.stringify(mine));
  fs.chmodSync(CONFIG, 0o640);

  assert.equal(setStoredLang("fr"), "fr");
  assert.deepEqual(JSON.parse(fs.readFileSync(CONFIG, "utf8")), { ...mine, lang: "fr" });
  assert.equal(setBrand("Enseigne"), "Enseigne");
  assert.deepEqual(JSON.parse(fs.readFileSync(CONFIG, "utf8")), { ...mine, brand: "Enseigne", lang: "fr" });
  assert.equal(setBrand(""), "Mon hameau");
  assert.deepEqual(JSON.parse(fs.readFileSync(CONFIG, "utf8")), { boards: mine.boards, notes: mine.notes, lang: "fr" });
  // Windows has no 0640: the file follows its folder, closed to others (server/state.test.ts).
  if (WINDOWS) assertPrivate(CONFIG);
  else assert.equal(mode(CONFIG), 0o640);

  // The same value again: the file is not even rewritten.
  const before = snapshot();
  setStoredLang("fr");
  setBrand("");
  assert.deepEqual(snapshot(), before);
  alone();
});

for (const [what, content] of UNREADABLE) {
  test(`a config file that is not a JSON object is never replaced: ${what}`, () => {
    for (const [setting, write] of WRITERS) {
      fs.writeFileSync(CONFIG, content);
      fs.chmodSync(CONFIG, 0o644);
      const before = snapshot();
      assert.throws(
        write,
        (e: unknown) => e instanceof ConfigUnreadable && e.code === "configUnreadable" && e.params?.path === CONFIG && /laissé tel quel/.test(e.message),
        setting,
      );
      assert.deepEqual(snapshot(), before, `${setting}: byte for byte, same inode, same time`);
      assert.equal(fs.readFileSync(CONFIG, "utf8"), content);
      alone();
    }
    // Reading stays harmless: no settings, no error.
    assert.deepEqual(readConfig(), {});
    assert.equal(storedLang(), undefined);
    assert.equal(brand(), "Mon hameau");
  });
}

test("once the file is fixed by hand, the setting goes in and the boards are still there", () => {
  fs.writeFileSync(CONFIG, TYPO);
  assert.throws(() => setStoredLang("en"), ConfigUnreadable);
  fs.writeFileSync(CONFIG, TYPO.replace(`"~/runs/index.md" "team"`, `"~/runs/index.md", "team"`));
  assert.equal(setStoredLang("en"), "en");
  assert.deepEqual(JSON.parse(fs.readFileSync(CONFIG, "utf8")), { boards: [{ path: "~/runs/index.md", team: "atelier" }], brand: "Atelier", lang: "en" });
});

test("the default building name is not stored over an unreadable file either; it stays the same meanwhile", () => {
  fs.writeFileSync(CONFIG, TYPO);
  const before = snapshot();
  const name = defaultBuildingName();
  assert.match(name, /^Atelier [2-9A-HJKMNP-Z]{4}$/);
  assert.equal(defaultBuildingName(), name, "not a new name at each call");
  assert.deepEqual(snapshot(), before);
  // Fixed: the same name is stored, next to what was there.
  fs.writeFileSync(CONFIG, JSON.stringify({ boards: [] }));
  assert.equal(defaultBuildingName(), name);
  assert.deepEqual(JSON.parse(fs.readFileSync(CONFIG, "utf8")), { boards: [], defaultBuilding: name });
});

test("the actions answer 400 with the code `configUnreadable`, change nothing, and the state goes on", async () => {
  fs.writeFileSync(CONFIG, TYPO);
  const before = snapshot();
  const auth = new LocalAuth(path.join(process.env.HAMEAU_HOME!, "token"), () => {});
  const host = { kind: "herdr" as const, version: () => null, list: async () => [], watch: () => {} };
  const live = new Live({ host: host as never, changed: () => {} });
  const deps = { host, live, auth, hookSource: "", costsTick: () => {}, refreshAccount: () => {} } as never;

  for (const body of [{ action: "set_lang", lang: "en" }, { action: "set_brand", name: "Enseigne" }]) {
    await assert.rejects(runAction(deps, body as never), (e: unknown) => e instanceof BadRequest && e.code === "configUnreadable", body.action);
  }

  const app = { auth, port: 0, host, live, streams: new EventStreams(), act: (body: Record<string, unknown>) => runAction(deps, body) };
  const server = http.createServer(createHandler(app as never, { socket: false, ipv6: () => false }));
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  app.port = (server.address() as net.AddressInfo).port;
  const base = `http://127.0.0.1:${app.port}`;
  const headers = { "content-type": "application/json", "x-hameau-token": auth.current() };
  // The language takes the socket or the Bureau's session (server/action-proofs.ts): the Bureau's here.
  const bureau = { "content-type": "application/json", "x-hameau-session": auth.issueSession() };

  const logged: string[] = [];
  const realError = console.error;
  console.error = (...a: unknown[]) => void logged.push(a.join(" "));
  try {
    for (const body of [{ action: "set_lang", lang: "en" }, { action: "set_lang", lang: "fr" }, { action: "set_brand", name: "Enseigne" }]) {
      const res = await fetch(`${base}/api/action`, { method: "POST", headers: body.action === "set_lang" ? bureau : headers, body: JSON.stringify(body) });
      assert.equal(res.status, 400, body.action);
      const answer = (await res.json()) as { error: string; code: string; params: { path: string } };
      assert.equal(answer.code, "configUnreadable");
      assert.equal(answer.params.path, CONFIG);
      assert.match(answer.error, /n'est pas un objet JSON valide/);
    }
    // The service keeps running on what it can read: a state without a language, the default sign.
    await live.refresh();
    const state = (await (await fetch(`${base}/api/state`, { headers })).json()) as Record<string, unknown>;
    assert.equal("lang" in state, false);
    assert.equal(state.brand, "Mon hameau");
    assert.deepEqual(snapshot(), before, "after every refused action and a refresh");
    // Refusing writes nothing in the journal (the page asks again at each load: no line per attempt),
    // and the unreadable file itself is reported once, not at every refresh.
    for (let i = 0; i < 5; i++) await live.refresh();
    assert.deepEqual(logged.filter((l) => !l.startsWith("config : ")), []);
    assert.equal(logged.filter((l) => l.startsWith("config : ")).length, 1, logged.join("\n"));
    // Edited again and still wrong: said once more, for that version.
    fs.writeFileSync(CONFIG, TYPO + "\n");
    fs.utimesSync(CONFIG, new Date(), new Date(Date.now() + 5000));
    for (let i = 0; i < 3; i++) await live.refresh();
    assert.equal(logged.filter((l) => l.startsWith("config : ")).length, 2);
  } finally {
    console.error = realError;
  }
});
