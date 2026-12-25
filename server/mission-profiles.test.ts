// The neutralisation profiles' own helpers (server/mission-profiles.ts).

import { test } from "node:test";
import assert from "node:assert/strict";
import { codexProjectsOverride, tomlLiteral, tomlLiteralOk } from "./mission-profiles.ts";

test("tomlLiteralOk: what a TOML literal string can't hold is refused (quote, control characters, DEL), tab and Unicode kept", () => {
  for (const ok of ["C:\\Users\\lou\\dev\\api", "C:\\Users\\Zoé\\dépôt", "a\tb", "~/x y"]) assert.ok(tomlLiteralOk(ok), JSON.stringify(ok));
  for (const bad of ["it's", "a\nb", "a\rb", "a\0b", "a\u0001b", "a\u001fb", "a\u007fb", "a\u000bb"]) {
    assert.equal(tomlLiteralOk(bad), false, JSON.stringify(bad));
    assert.throws(() => tomlLiteral(bad));
  }
  assert.throws(() => codexProjectsOverride(["C:\\a\u007fb"]));
});
