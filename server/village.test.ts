import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { assertPrivate } from "./testkit.ts";

// Never the real ~/.config/hameau: every file this test touches lives in a temporary folder.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-village-"));
process.env.HAMEAU_CLOUD_FILE = path.join(tmp, "cloud.json");
process.env.HAMEAU_ACCOUNT_FILE = path.join(tmp, "account.json");
process.env.HAMEAU_CONFIG = path.join(tmp, "config.json");
process.env.HAMEAU_STATE = path.join(tmp, "roster.json");
process.env.HAMEAU_DECLARATIONS = path.join(tmp, "decl.json");
const { villageUrlProblem, isLocalDevHost, checkVillageUrl, safeVerificationUri } = await import("./village-url.ts");
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const { readLinks, renameLink, sendable, startLogin, startPublisher, villageState } = await import("./publish.ts");
const { load } = await import("./account.ts");
const { defaultBuildingName, looksPersonal, randomBuildingName, cleanBuildingName } = await import("./building.ts");

const cloud = (content: unknown) => fs.writeFileSync(process.env.HAMEAU_CLOUD_FILE!, typeof content === "string" ? content : JSON.stringify(content));
const link = (over: Record<string, unknown> = {}) => ({ id: "a1", url: "https://village.example", token: "tok", secret: "sec", name: "Atelier X", scope: { include: ["~"], exclude: [] }, ...over });

// --- C9: http:// refused unless local ------------------------------------------------------------

test("village address: https everywhere, http only for a village on this machine", () => {
  for (const ok of ["https://server.example", "https://x.example:8443/path", "http://localhost:8787", "http://127.0.0.1:8787", "http://[::1]:8787"]) {
    assert.equal(villageUrlProblem(ok), null, ok);
  }
  // .test is answered by ordinary DNS: no longer local. *.localhost only once it resolved to loopback.
  for (const bad of ["http://server.example", "http://192.168.1.10:8787", "http://localhost.evil.example", "http://hameau.test:3000", "http://never-resolved.localhost", "http://village.localhost", "ftp://x.example", "javascript:alert(1)", "not a url", "http://127.0.0.2"]) {
    assert.notEqual(villageUrlProblem(bad), null, bad);
  }
  assert.match(villageUrlProblem("http://server.example")!, /https:\/\//);
  assert.ok(isLocalDevHost("LOCALHOST"));
});

test("local means the loopback literals only: no *.localhost, no .test, even if they resolve locally", async () => {
  for (const bad of ["http://dev.localhost:8787", "http://village.localhost", "http://hameau.test"]) {
    assert.notEqual(await checkVillageUrl(bad), null, bad);
    assert.ok(!isLocalDevHost(new URL(bad).hostname));
  }
  assert.equal(await checkVillageUrl("http://localhost:8787"), null);
});

test("verification page sent by a village: https, or http on the village's own local host only", () => {
  assert.equal(safeVerificationUri("https://server.example/device?c=1", "https://server.example"), "https://server.example/device?c=1");
  assert.equal(safeVerificationUri("http://localhost:8787/device", "http://localhost:8787"), "http://localhost:8787/device");
  for (const bad of ["javascript:alert(document.cookie)", "data:text/html,<script>1</script>", "http://evil.example/d", "http://127.0.0.1:8787/d", "file:///etc/passwd", 42, null]) {
    assert.equal(safeVerificationUri(bad, "http://localhost:8787"), null, String(bad));
  }
  assert.equal(safeVerificationUri("http://localhost/x", "https://server.example"), null, "an https village can't send to http");
  // The full origin must match: another port of localhost is another program.
  assert.equal(safeVerificationUri("http://localhost:9999/device", "http://localhost:8787"), null);
  assert.equal(safeVerificationUri("http://127.0.0.1:8787/device", "http://localhost:8787"), null);
});

test("linking refuses a village that answers with a javascript: verification page; village calls never follow redirects", async () => {
  const inits: RequestInit[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (_u: string | URL, init?: RequestInit) => {
    inits.push(init ?? {});
    return new Response(JSON.stringify({ device_code: "d", user_code: "U", verification_uri: "javascript:alert(1)", interval: 5, expires_in: 60 }), { status: 200 });
  }) as typeof fetch;
  try {
    await assert.rejects(startLogin("https://village.example", "x", { include: ["~"], exclude: [] }, () => {}), /adresse de vérification refusée/);
  } finally {
    globalThis.fetch = real;
  }
  assert.equal(inits[0]!.redirect, "error");
});

test("linking refuses an http:// village before anything is sent", async () => {
  const calls: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (u: string | URL) => {
    calls.push(String(u));
    throw new Error("no network in tests");
  }) as typeof fetch;
  try {
    await assert.rejects(startLogin("http://server.example", "x", { include: ["~"], exclude: [] }, () => {}), /https:\/\//);
    assert.deepEqual(calls, []);
  } finally {
    globalThis.fetch = real;
  }
});

test("a stored http:// link is shown (so it can be removed) but nothing is ever sent to it", async () => {
  cloud({ v: 2, links: [link({ id: "bad", url: "http://village.example" }), link({ id: "dev", url: "http://localhost:8787" })] });
  const links = readLinks();
  assert.equal(links.length, 2);
  assert.equal(sendable(links[0]!), false);
  assert.equal(sendable(links[1]!), true);
  const v = villageState([]);
  assert.equal(v.links[0]!.insecure, true);
  assert.equal(v.links[1]!.insecure, undefined);

  const sent: string[] = [];
  const real = globalThis.fetch;
  const err = console.error;
  console.error = () => {};
  const redirects: (RequestRedirect | undefined)[] = [];
  globalThis.fetch = (async (u: string | URL, init?: RequestInit) => {
    sent.push(String(u));
    redirects.push(init?.redirect);
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  try {
    startPublisher(() => []).changed();
    await new Promise((r) => setTimeout(r, 50));
  } finally {
    globalThis.fetch = real;
    console.error = err;
  }
  assert.ok(sent.every((u) => u.startsWith("http://localhost:8787/")), sent.join(", "));
  assert.ok(!sent.some((u) => u.includes("village.example")));
  assert.ok(redirects.length > 0 && redirects.every((r) => r === "error"), "publishing never follows a redirect");
});

// --- C3: malformed files on disk ----------------------------------------------------------------

test("cloud.json: null, a list, wrong types are ignored instead of trusted", () => {
  for (const bad of ["null", "[]", "42", '"x"', "{", JSON.stringify({ links: null }), JSON.stringify({ links: [null, 3, "x"] })]) {
    cloud(bad);
    assert.deepEqual(readLinks(), [], bad);
  }
  cloud({ v: 2, links: [link({ token: 42 }), link({ id: null }), link({ url: ["https://x"] }), link({ secret: "" }), link({ id: "good" })] });
  assert.deepEqual(
    readLinks().map((l) => l.id),
    ["good"],
  );
  cloud({ url: "https://village.example", token: { x: 1 }, secret: "s" });
  assert.deepEqual(readLinks(), []);
});

test("account.json: null and wrong shapes are ignored", () => {
  const f = process.env.HAMEAU_ACCOUNT_FILE!;
  for (const bad of ["null", "[]", "{", "7"]) {
    fs.writeFileSync(f, bad);
    assert.deepEqual(load(f), {}, bad);
  }
  fs.writeFileSync(
    f,
    JSON.stringify({
      a: null,
      b: { account: null, validUntil: 1 },
      c: { account: "gold", validUntil: 1 },
      d: { account: { label: "x" }, validUntil: "soon" },
      ok: { account: { login: "x", label: "y", url: null, checkedAt: 1 }, validUntil: 5 },
    }),
  );
  assert.deepEqual(Object.keys(load(f)), ["ok"]);
});

// --- default building name ----------------------------------------------------------------------

test("default building name: neutral, never the host or account name, stable once chosen", () => {
  fs.rmSync(process.env.HAMEAU_CONFIG!, { force: true });
  const a = defaultBuildingName();
  assert.match(a, /^Atelier [2-9A-HJKMNP-Z]{4}$/);
  assert.ok(!a.toLowerCase().includes(os.hostname().toLowerCase().replace(/\.local$/, "")));
  assert.ok(!a.toLowerCase().includes(os.userInfo().username.toLowerCase()));
  assert.equal(defaultBuildingName(), a, "stored, so the same name every time");
  assert.equal(JSON.parse(fs.readFileSync(process.env.HAMEAU_CONFIG!, "utf8")).defaultBuilding, a);
  assertPrivate(process.env.HAMEAU_CONFIG!);
  assert.notEqual(randomBuildingName(), randomBuildingName()); // 31^4 names: a collision here is a bug
});

test("the default name keeps the rest of config.json", () => {
  fs.writeFileSync(process.env.HAMEAU_CONFIG!, JSON.stringify({ brand: "Ma boîte", boards: [] }));
  const name = defaultBuildingName();
  const cfg = JSON.parse(fs.readFileSync(process.env.HAMEAU_CONFIG!, "utf8"));
  assert.equal(cfg.brand, "Ma boîte");
  assert.deepEqual(cfg.boards, []);
  assert.equal(cfg.defaultBuilding, name);
});

test("a link without a name gets the neutral default, never the host name", () => {
  cloud({ v: 2, links: [link({ name: undefined }), link({ id: "b", name: "" }), link({ id: "c", name: 12 })] });
  const names = readLinks().map((l) => l.name);
  assert.deepEqual(names, [defaultBuildingName(), defaultBuildingName(), defaultBuildingName()]);
  assert.ok(!names.includes(os.hostname()));
  cloud({ url: "https://village.example", token: "t", secret: "s" });
  assert.equal(readLinks()[0]!.name, defaultBuildingName());
});

test("a name the person kept is never renamed; a personal-looking one is only pointed out", () => {
  // As stored: a name is cut to the published length (a CI runner's host name can be longer).
  const host = os.hostname().slice(0, 40);
  const user = os.userInfo().username;
  cloud({ v: 2, links: [link({ id: "h", name: host }), link({ id: "u", name: `L'atelier de ${user}` }), link({ id: "n", name: "Chez nous" })] });
  const v = villageState([]);
  assert.deepEqual(
    v.links.map((l) => [l.name, l.personalName ?? false]),
    [
      [host, true],
      [`L'atelier de ${user}`, true],
      ["Chez nous", false],
    ],
  );
  assert.ok(looksPersonal("MacBook-de-Jean.local".replace(".local", ""), "MacBook-de-Jean.local", "jean"));
  assert.ok(!looksPersonal("Atelier K7Q2", "MacBook-de-Jean.local", "jean"));
  const long = "runner-0123456789-abcdef-0123456789-abcdef-0123.local";
  assert.ok(looksPersonal(long.slice(0, 40), long, "x"), "a long host name, cut as it is stored");
});

test("renaming a building in one village", () => {
  cloud({ v: 2, links: [link({ id: "r", name: os.hostname() }), link({ id: "s" })] });
  assert.equal(renameLink("r", "  Le  grenier\n"), "Le grenier");
  assert.deepEqual(
    readLinks().map((l) => l.name),
    ["Le grenier", "Atelier X"],
  );
  assert.throws(() => renameLink("r", "   "), /nom vide/);
  assert.throws(() => renameLink("nope", "x"), /liaison inconnue/);
  assertPrivate(process.env.HAMEAU_CLOUD_FILE!);
  assert.equal(cleanBuildingName("a".repeat(60)).length, 40);
});
