import { test } from "node:test";
import assert from "node:assert/strict";
import { setHome, shortPath } from "./lib.ts";

test("a Windows folder is shown from ~ when it is under the service's home folder", () => {
  setHome("C:\\Users\\Ada");
  assert.equal(shortPath("C:\\Users\\Ada\\dev\\projet"), "~\\dev\\projet");
  assert.equal(shortPath("c:/users/ada/dev/projet"), "~\\dev\\projet");
  assert.equal(shortPath("C:\\Users\\Adam\\dev"), "C:\\Users\\Adam\\dev");
  assert.equal(shortPath("E:\\hameau"), "E:\\hameau");
  assert.equal(shortPath("\\\\serveur\\partage"), "\\\\serveur\\partage");
});

test("macOS and Linux folders are shown as before", () => {
  for (const home of ["/Users/me", "/home/me", undefined]) {
    setHome(home);
    assert.equal(shortPath("/Users/me/dev/x"), "~/dev/x");
    assert.equal(shortPath("/home/me/dev/x"), "/home/me/dev/x");
    assert.equal(shortPath(null), "");
  }
});
