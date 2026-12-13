import { test } from "node:test";
import assert from "node:assert/strict";
import { describeScope, expandPath, inScope, isUnder, normalizeScope, pathKey, suggestFolders, tildePath, unreadableFolders } from "./scope.ts";

const H = "/Users/me";

test("nothing is published without an include", () => {
  assert.equal(inScope("/Users/me/dev/acme", { include: [], exclude: [] }, H), false);
  assert.equal(inScope(null, { include: ["~"], exclude: [] }, H), false);
});

test("a folder covers its subfolders, on whole segments", () => {
  const s = { include: ["~/dev/acme"], exclude: [] };
  assert.equal(inScope("/Users/me/dev/acme", s, H), true);
  assert.equal(inScope("/Users/me/dev/acme/web/src", s, H), true);
  assert.equal(inScope("/Users/me/dev/acme-perso", s, H), false);
  assert.equal(inScope("/Users/me/code/hameau", s, H), false);
  assert.equal(inScope("/Users/me", s, H), false);
});

test("the deepest rule wins", () => {
  const s = { include: ["~/dev", "~/dev/acme/rh/public"], exclude: ["~/dev/acme/rh"] };
  assert.equal(inScope("/Users/me/dev/acme/web", s, H), true);
  assert.equal(inScope("/Users/me/dev/acme/rh/paie", s, H), false);
  assert.equal(inScope("/Users/me/dev/acme/rh/public/site", s, H), true);
});

test("the home folder", () => {
  assert.equal(inScope("/Users/me", { include: ["~"], exclude: [] }, H), true);
  assert.equal(inScope("/tmp/x", { include: ["~"], exclude: [] }, H), false);
});

test("paths", () => {
  assert.equal(expandPath("~/dev/x/", H), "/Users/me/dev/x");
  assert.equal(tildePath("/Users/me/dev/x", H), "~/dev/x");
  assert.equal(tildePath("/Users/me", H), "~");
  assert.deepEqual(normalizeScope({ include: [" ~/dev/x/ ", "/Users/me/dev/x", "relative", 3 as unknown as string] }, H), { include: ["~/dev/x"], exclude: [] });
  assert.match(describeScope({ include: [], exclude: [] }), /rien/);
});

test("suggestions", () => {
  assert.deepEqual(suggestFolders(["/Users/me/dev/acme/web", "/Users/me/code/hameau/server", "/Users/me", null, "/tmp"], H), ["~/code/hameau", "~/dev/acme"]);
});

// What these gave before Windows paths were understood: a backslash or a drive means nothing here.
test("POSIX results don't move", () => {
  const cases: [string, string, boolean][] = [
    ["/Users/me/dev\\secret", "~/dev", false],
    ["/Users/me/Dev/x", "~/dev", false],
    ["/Users/me//dev//x/", "~/dev/", true],
    ["//srv/share/x", "/srv/share", true],
    ["/Users/me/dev/../x", "~/dev", true],
    ["/Users/me/dev/SECRE~1", "~/dev", true],
    ["/any", "/", true],
    ["~\\dev\\x", "~", false],
    ["C:\\dev\\x", "C:\\dev", false],
    ["C:/dev/x", "C:/dev", false],
    ["\\\\srv\\share", "/", false],
  ];
  for (const [cwd, inc, expected] of cases) assert.equal(inScope(cwd, { include: [inc], exclude: [] }, H), expected, cwd);
  // An exclude POSIX rules don't know never blocked the rest.
  assert.equal(inScope("/Users/me/dev", { include: ["~"], exclude: ["C:\\x", "relative"] }, H), true);
  assert.deepEqual(normalizeScope({ include: ["~\\dev", "C:\\dev", "/Opt//x/", "/opt/x"], exclude: ["relative", "~/a", "~/A"] }, H), { include: ["/Opt/x", "/opt/x"], exclude: ["~/a", "~/A"] });
  assert.deepEqual(unreadableFolders({ include: ["C:\\dev"], exclude: ["relative"] }, H), []);
  assert.equal(tildePath("/Users/me/dev\\x", H), "~/dev\\x");
  assert.equal(tildePath("/users/me/dev", H), "/users/me/dev");
  assert.deepEqual(suggestFolders(["/Users/me/dev/x/y", "/Users/me/Dev/x"], H), ["~/Dev/x", "~/dev/x"]);
  assert.equal(isUnder("/w/a/b", "/w/a"), true);
  assert.equal(isUnder("/w/A/b", "/w/a"), false);
  assert.equal(isUnder("/w/a-b", "/w/a"), false);
  assert.equal(pathKey("/w//A/"), "/w//A/");
});

// --- Windows: pure rules, so these run on every system ----------------------------------------

const W = "C:\\Users\\Me";
const win = (cwd: string, include: string[], exclude: string[] = []) => inScope(cwd, { include, exclude }, W);

test("Windows: a folder covers its subfolders, whatever the case and the separators", () => {
  for (const inc of ["E:\\hameau", "e:/HAMEAU/", " E:\\\\hameau\\ "]) {
    for (const cwd of ["E:\\hameau", "e:\\Hameau\\server", "E:/hameau/server", "e:\\hameau/web\\src\\"]) assert.equal(win(cwd, [inc]), true, inc + " " + cwd);
    for (const cwd of ["E:\\hameau-perso", "E:\\hameau.old\\x", "E:\\", "D:\\hameau", "E:\\x\\hameau"]) assert.equal(win(cwd, [inc]), false, inc + " " + cwd);
  }
  assert.equal(win("E:\\été\\x", ["e:\\ÉTÉ"]), true);
  assert.equal(win("E:\\any\\where", ["E:\\"]), true);
  assert.equal(win("D:\\any", ["E:\\"]), false);
});

test("Windows: the home folder, as ~\\ or ~/", () => {
  for (const inc of ["~\\dev", "~/dev", "c:\\users\\me\\dev"]) {
    assert.equal(win("C:\\Users\\Me\\dev\\x", [inc]), true, inc);
    assert.equal(win("C:\\Users\\Me\\dev-perso", [inc]), false, inc);
  }
  assert.equal(win("C:\\Users\\Me", ["~"]), true);
  assert.equal(win("C:\\Users\\Meg\\dev", ["~"]), false);
  assert.equal(win("E:\\dev", ["~"]), false);
  assert.equal(inScope("C:\\Users\\Me\\dev", { include: ["~/dev"], exclude: [] }, "c:/users/me/"), true);
});

test("Windows: the deepest rule wins, and an exclude wins a tie", () => {
  const s: [string[], string[]] = [["E:\\dev", "E:\\dev\\acme\\rh\\public"], ["e:/DEV/acme/RH"]];
  assert.equal(win("E:\\dev\\acme\\web", ...s), true);
  assert.equal(win("E:\\Dev\\Acme\\rh\\paie", ...s), false);
  assert.equal(win("E:\\dev\\acme\\rh\\public\\site", ...s), true);
  assert.equal(win("E:\\dev\\acme\\rh-public", ...s), true);
  assert.equal(win("E:\\dev", ["E:\\dev"], ["e:/dev"]), false);
});

const DOUBTFUL = [
  "\\\\serveur\\partage\\dev", "//serveur/partage/dev", "\\/serveur/partage", "\\\\wsl$\\Ubuntu\\home\\me", "\\\\wsl.localhost\\Ubuntu\\home",
  "\\\\?\\E:\\dev", "\\\\.\\E:\\dev", "\\\\?\\UNC\\serveur\\partage", "\\??\\E:\\dev",
  "E:\\dev\\..\\prive", "E:/dev/../prive", "E:\\dev\\..", "~\\..\\Autre", "E:\\dev\\.\\x", "E:\\dev\\...\\x",
  "E:dev", "E:", "E:..\\dev", "\\dev", "/dev", "/e/dev", "dev", ".\\dev", "~dev",
  "E:\\dev.", "E:\\dev \\x", "E:\\dev::$INDEX_ALLOCATION", "E:\\dev\\a:b", "E:\\dev\\*", "E:\\dev\\a\u0000b", "file:///E:/dev", "EE:\\dev",
];

test("Windows: a doubtful folder is out of scope, wherever it is written", () => {
  const all = ["E:\\", "C:\\", "~", "/", "\\\\serveur\\partage"];
  for (const p of DOUBTFUL) {
    assert.equal(win(p, [...all, p]), false, "working folder " + p);
    assert.equal(win("E:\\dev", [p]), false, "include " + p);
    // Ignoring the exclude would publish what it was meant to protect.
    assert.equal(win("E:\\dev\\x", ["E:\\dev"], [p]), false, "exclude " + p);
    assert.deepEqual(unreadableFolders({ include: ["E:\\ok", p], exclude: [p] }, W), [p, p]);
  }
  assert.equal(win("E:\\dev\\x ", ["E:\\dev"]), false);
});

test("Windows: in doubt, an exclude covers and an include doesn't", () => {
  // A short name may be the excluded folder.
  assert.equal(win("E:\\dev\\SECRET~1\\x", ["E:\\dev"], ["E:\\dev\\secret-projet"]), false);
  assert.equal(win("E:\\dev\\secret-projet", ["E:\\dev"], ["E:\\dev\\SECRET~1"]), false);
  assert.equal(win("E:\\dev\\SECRET~1", ["E:\\dev\\secret-projet"]), false);
  assert.equal(win("E:\\dev\\SECRET~1", ["E:\\dev"]), true);
  assert.equal(win("C:\\Users\\ADALOV~1\\dev\\x", ["C:\\Users\\ADALOV~1\\dev"], ["C:\\Users\\ADALOV~1\\prive"]), true);
  // The Kelvin sign is not "k" for Windows, though Unicode folds it to it.
  assert.equal(win("E:\\\u212Aelvin", ["E:\\kelvin"]), false);
  assert.equal(win("E:\\dev\\\u212Aelvin", ["E:\\dev"], ["E:\\dev\\kelvin"]), false);
  // "é" in one character or two.
  assert.equal(win("E:\\dev\\e\u0301te\u0301", ["E:\\dev"], ["E:\\dev\\\u00E9t\u00E9"]), false);
});

test("Windows: a home folder on a network share is never published", () => {
  const home = "\\\\serveur\\profils\\me";
  assert.equal(inScope(home + "\\dev", { include: ["~", home], exclude: [] }, home), false);
  assert.equal(inScope("E:\\dev\\x", { include: ["E:\\dev"], exclude: [] }, home), true);
  assert.equal(tildePath("E:/dev", home), "E:\\dev");
});

test("Windows: paths, shown and stored", () => {
  assert.equal(tildePath("C:\\Users\\Me\\dev\\Projet", W), "~\\dev\\Projet");
  assert.equal(tildePath("c:/users/me/dev/Projet/", W), "~\\dev\\Projet");
  assert.equal(tildePath("~/dev/x", W), "~\\dev\\x");
  assert.equal(tildePath("C:\\Users\\Me\\", W), "~");
  assert.equal(tildePath("C:\\Users\\Meg\\x", W), "C:\\Users\\Meg\\x");
  assert.equal(tildePath("e:/", W), "E:\\");
  for (const p of DOUBTFUL) assert.equal(tildePath(p, W), p.trim(), "shown as it is");
  assert.equal(expandPath("~/dev/x/", W), "C:\\Users\\Me\\dev\\x");
  assert.deepEqual(
    normalizeScope({ include: [" ~/dev/x/ ", "c:\\users\\me\\DEV\\x", "E:/Projets/", "\\\\srv\\x", "relative", 3 as unknown as string], exclude: ["e:\\projets\\rh", "E:/Projets/RH", "E:\\projets\\..\\x"] }, W),
    { include: ["~\\dev\\x", "E:\\Projets"], exclude: ["E:\\projets\\rh", "E:\\projets\\..\\x"] },
  );
  const many = Array.from({ length: 60 }, (_, i) => "E:\\d" + i);
  const capped = normalizeScope({ include: many, exclude: many }, W);
  assert.deepEqual([capped.include.length, capped.exclude.length], [50, 60]);
  const once = normalizeScope({ include: ["~/dev", "E:/x"], exclude: ["E:dev"] }, W);
  assert.deepEqual(normalizeScope(once, W), once);
  assert.deepEqual(suggestFolders(["C:\\Users\\Me\\dev\\acme\\web", "c:/users/me/DEV/acme", "C:\\Users\\Me", "E:\\x", null], W), ["~\\dev\\acme"]);
});

test("Windows: grouping", () => {
  assert.equal(pathKey("e:/Dev//X/"), pathKey("E:\\dev\\x"));
  assert.equal(isUnder("e:\\Hameau\\server", "E:/hameau"), true);
  assert.equal(isUnder("E:\\hameau-perso", "E:\\hameau"), false);
  assert.equal(isUnder("E:\\x", "e:\\"), true);
  assert.equal(isUnder("E:\\hameau\\..\\x", "E:\\hameau"), false);
});
