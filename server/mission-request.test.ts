// Missions, what the server sends (docs/spec/missions.md, "GET /v1/missions", "The mission request"):
// read capped, JSON parsed strictly (duplicate keys refused), top level ignored whole when wrong,
// each item checked alone against the seven closed fields.

import { test } from "node:test";
import assert from "node:assert/strict";
import { idOf, parseMissionsResponse, parseStrictJson, readCapped, validateMission } from "./mission-request.ts";

/** Strict JSON gives null-prototype objects: compare their plain copy. */
const plain = (v: unknown) => JSON.parse(JSON.stringify(v));

const ok = { id: "Yq0f7Xb2LmN4pR8sT1uV", workspace: "k3Jx9QwErTyUiOpAsDfGhJ", ticket: "DEMO-137", provider: "claude", francois: false, createdAt: 1767225600000, requester: "u_8Hq2Lm4Np6Rt0000" };

test("strict JSON: what JSON.parse takes, except duplicate keys and what isn't JSON", () => {
  assert.deepEqual(plain(parseStrictJson('{"a":[1,2.5,-3e2,true,false,null,"x\\u00e9\\n"],"b":{}}')), { ok: true, value: { a: [1, 2.5, -300, true, false, null, "xé\n"], b: {} } });
  for (const bad of ['{"a":1,"a":2}', '{"a":{"b":1,"b":1}}', '{"__proto__":1,"__proto__":2}', "{'a':1}", '{"a":1,}', "[1,]", '{"a":01}', '"\u0001"', "{} x", "", "NaN", '{"a":1', '"\\x"', "1e", "-"]) {
    assert.equal(parseStrictJson(bad).ok, false, bad);
  }
  // __proto__ is an own key like any other, never the prototype.
  const p = parseStrictJson('{"__proto__":{"polluted":1}}');
  assert.ok(p.ok);
  assert.deepEqual(Object.keys(p.value as object), ["__proto__"]);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  // Deep nesting is refused, not a stack overflow.
  assert.equal(parseStrictJson("[".repeat(10_000) + "]".repeat(10_000)).ok, false);
});

test("the item: the seven fields, their types, patterns and bounds; anything else is invalid", () => {
  assert.deepEqual(validateMission(ok), { ok: true, value: ok });
  const bad: [string, unknown][] = [
    ["not an object", [ok]],
    ["null", null],
    ["unknown field", { ...ok, expiresAt: 1 }],
    ["prompt", { ...ok, prompt: "rm -rf" }],
    ["missing field", { ...ok, requester: undefined }],
    ["id short", { ...ok, id: "short" }],
    ["id long", { ...ok, id: "a".repeat(65) }],
    ["id chars", { ...ok, id: "Yq0f7Xb2LmN4pR8sT1u/" }],
    ["workspace 21", { ...ok, workspace: "k3Jx9QwErTyUiOpAsDfGh" }],
    ["ticket underscore", { ...ok, ticket: "DE_MO-1" }],
    ["ticket lowercase", { ...ok, ticket: "demo-1" }],
    ["ticket leading zero", { ...ok, ticket: "DEMO-01" }],
    ["ticket prefix 11", { ...ok, ticket: "ABCDEFGHIJK-1" }],
    ["ticket number 8 digits", { ...ok, ticket: "DEMO-12345678" }],
    ["ticket newline", { ...ok, ticket: "DEMO-1\n" }],
    ["provider", { ...ok, provider: "bash" }],
    ["provider case", { ...ok, provider: "Claude" }],
    ["francois string", { ...ok, francois: "false" }],
    ["createdAt float", { ...ok, createdAt: 1.5 }],
    ["createdAt string", { ...ok, createdAt: "1767225600000" }],
    ["createdAt zero", { ...ok, createdAt: 0 }],
    ["createdAt huge", { ...ok, createdAt: 2 ** 60 }],
    ["requester 14 (the spec's example)", { ...ok, requester: "u_8Hq2Lm4Np6Rt" }],
    ["requester type", { ...ok, requester: 12 }],
  ];
  for (const [name, item] of bad) {
    const clean = item && typeof item === "object" && !Array.isArray(item) ? JSON.parse(JSON.stringify(item)) : item;
    assert.equal(validateMission(clean).ok, false, name);
  }
  // A valid id is kept apart, so a refusal can be posted for it; an invalid one is never used.
  assert.equal(idOf({ ...ok, ticket: "x" }), ok.id);
  assert.equal(idOf({ ...ok, id: "../../v1/x" }), null);
  assert.equal(idOf("x"), null);
});

test("the response: v 1, at most 4 missions, nothing else, under 4 KiB; otherwise ignored whole", () => {
  const body = (o: unknown) => JSON.stringify(o);
  assert.deepEqual(plain(parseMissionsResponse(body({ v: 1, missions: [ok] }))), { ok: true, items: [ok] });
  assert.deepEqual(parseMissionsResponse(body({ v: 1, missions: [] })), { ok: true, items: [] });
  // An object with bad fields doesn't spoil the response: it is refused on its own later.
  assert.deepEqual(plain(parseMissionsResponse(body({ v: 1, missions: [ok, { id: "x" }] }))), { ok: true, items: [ok, { id: "x" }] });
  for (const bad of [
    body({ v: 2, missions: [] }),
    body({ v: 1 }),
    body({ v: 1, missions: {} }),
    body({ v: 1, missions: [], next: "x" }),
    body({ v: 1, missions: [ok, ok, ok, ok, ok] }),
    body([ok]),
    // Items that aren't objects: the top level doesn't match the schema.
    body({ v: 1, missions: [ok, "x"] }),
    body({ v: 1, missions: [null] }),
    body({ v: 1, missions: [[ok]] }),
    '{"v":1,"v":1,"missions":[]}',
    '{"v":1,"missions":[' + body(ok).replace('"ticket"', '"ticket":"A-1","ticket"') + "]}",
    "not json",
  ]) {
    assert.equal(parseMissionsResponse(bad).ok, false, bad);
  }
  assert.equal(parseMissionsResponse(body({ v: 1, missions: [] }) + " ".repeat(5000)).ok, false, "over 4 KiB");
});

test("reading a body stops at the limit, whatever the server announces", async () => {
  const stream = (chunks: string[]) =>
    new Response(
      new ReadableStream({
        pull(c) {
          const next = chunks.shift();
          if (next === undefined) c.close();
          else c.enqueue(new TextEncoder().encode(next));
        },
      }),
    );
  assert.deepEqual(await readCapped(stream(["ab", "cd"]), 10), { ok: true, text: "abcd" });
  let pulled = 0;
  const endless = new Response(
    new ReadableStream({
      pull(c) {
        pulled++;
        c.enqueue(new Uint8Array(1024));
      },
    }),
  );
  assert.deepEqual(await readCapped(endless, 4096), { ok: false });
  assert.ok(pulled <= 6, `read ${pulled} KiB`);
  // Not UTF-8: refused.
  assert.deepEqual(await readCapped(new Response(new Uint8Array([0x7b, 0xff, 0x7d])), 10), { ok: false });
});
