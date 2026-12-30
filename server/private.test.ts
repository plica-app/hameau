import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// "Private" under Windows (docs/spec/local-api.md). The rule itself is checked everywhere; real
// access lists only under Windows. icacls is given identifiers, never names: they are translated.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-private-"));
const home = path.join(tmp, "data");
process.env.HAMEAU_HOME = home;
for (const v of ["HAMEAU_TOKEN_FILE", "HAMEAU_SOCKET", "HAMEAU_CLOUD_FILE"]) delete process.env[v];
process.env.HAMEAU_CONFIG = path.join(tmp, "elsewhere", "config.json");
const { WINDOWS, accessProblem, createPrivateFile, ensurePrivateDirWindows, fileProblemWindows, isMovedPrivateFile, lookAhead, tightenPrivateFilesWindows } = await import("./private.ts");
const { LocalAuth } = await import("./auth.ts");
const { writeFileAtomic } = await import("./files.ts");
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const windowsOnly = { skip: WINDOWS ? false : "Windows only" };

const EVERYONE = "S-1-1-0";
const icacls = (...args: string[]) => execFileSync(path.join(process.env.SystemRoot!, "System32", "icacls.exe"), args, { stdio: "pipe" });
const open = (p: string, right = "R") => icacls(p, "/grant", `*${EVERYONE}:${right}`);

test("the rule: an owner and entries among this user, SYSTEM and the administrators", () => {
  const me = { sid: "S-1-5-21-1-2-3-1001", owns: "S-1-5-21-1-2-3-1001" };
  const allow = (...sids: string[]) => sids.map((sid) => ({ type: "AccessAllowed", sid }));
  const ok = { owner: me.sid, closed: true, entries: allow(me.sid, "S-1-5-18", "S-1-5-32-544", "S-1-3-0", "S-1-3-4") };
  assert.equal(accessProblem(ok, me), null);
  assert.equal(accessProblem({ ...ok, closed: false }, me), null, "inherited entries count the same");
  assert.equal(accessProblem({ ...ok, entries: [] }, me), null, "nobody at all");
  for (const owner of ["S-1-5-18", "S-1-5-32-544"]) assert.equal(accessProblem({ ...ok, owner }, me), null);
  for (const owner of ["S-1-5-21-1-2-3-1002", "S-1-3-0", EVERYONE, ""]) assert.match(accessProblem({ ...ok, owner }, me)!, /appartient à un autre compte/);
  for (const sid of [EVERYONE, "S-1-5-32-545", "S-1-5-11", "S-1-5-21-1-2-3-1002", "S-1-15-2-1", "S-1-5-21-1-2-3-100"]) {
    assert.match(accessProblem({ ...ok, entries: [...ok.entries, ...allow(sid)] }, me)!, /ouvert à d'autres comptes/, sid);
  }
  assert.match(accessProblem({ ...ok, entries: null }, me)!, /aucune liste d'accès/);
  assert.equal(accessProblem({ ...ok, entries: [{ type: "AccessDenied", sid: EVERYONE }, ...ok.entries] }, me), null, "a refusal opens nothing");
  assert.match(accessProblem({ ...ok, entries: [{ type: "AccessAllowedCallback", sid: EVERYONE }] }, me)!, /ouvert/);
  assert.match(accessProblem({ ...ok, entries: [{ type: "SystemAudit", sid: "" }] }, me)!, /ouvert/, "an unknown kind is refused");
});

test("the data folder: created closed; an open one is closed, files included; a link is refused", windowsOnly, () => {
  assert.equal(ensurePrivateDirWindows(home), "ok");
  const token = path.join(home, "token");
  fs.writeFileSync(token, "x");
  assert.equal(fileProblemWindows(token), null, "its files inherit");
  open(token);
  assert.match(fileProblemWindows(token)!, /S-1-1-0/, "seen again when the access list changes");
  assert.deepEqual(tightenPrivateFilesWindows([token, path.join(home, "missing")]), [token]);
  assert.equal(fileProblemWindows(token), null);

  // Opened meanwhile, down to its files: the same folder under a new process.
  open(home, "(OI)(CI)R");
  assert.match(fileProblemWindows(token)!, /S-1-1-0/);
  assert.equal(ensurePrivateDirWindows(home), "wasOpen");
  assert.equal(ensurePrivateDirWindows(home), "ok");
  assert.equal(fileProblemWindows(token), null);

  const real = path.join(tmp, "real");
  fs.mkdirSync(real);
  const junction = path.join(tmp, "junction");
  fs.symlinkSync(real, junction, "junction");
  assert.throws(() => ensurePrivateDirWindows(junction), /n'est pas un vrai dossier/);
});

test("an entry that only concerns what will be created inside counts too", windowsOnly, () => {
  const dir = path.join(tmp, "inherit-only");
  assert.equal(ensurePrivateDirWindows(dir), "ok");
  const inner = path.join(dir, "inner");
  fs.mkdirSync(inner);
  open(inner, "(OI)(IO)R");
  assert.throws(() => ensurePrivateDirWindows(inner), /n'est pas privé.*S-1-1-0/);
});

test("another folder than the data folder is only checked, never changed", windowsOnly, () => {
  const dir = path.join(tmp, "shared");
  fs.mkdirSync(dir);
  open(dir);
  const before = icacls(dir).toString("latin1");
  assert.throws(() => ensurePrivateDirWindows(dir), /n'est pas privé/);
  assert.equal(icacls(dir).toString("latin1"), before);
});

test("a private file placed elsewhere: its own entries, kept at each replacement", windowsOnly, () => {
  const file = process.env.HAMEAU_CONFIG!;
  fs.mkdirSync(path.dirname(file));
  open(path.dirname(file), "(OI)(CI)R");
  assert.ok(isMovedPrivateFile(file));
  assert.ok(!isMovedPrivateFile(path.join(home, "token")));
  writeFileAtomic(file, "{}", { mode: 0o600 });
  assert.equal(fileProblemWindows(file), null);
  writeFileAtomic(file, '{"a":1}');
  assert.equal(fileProblemWindows(file), null);
  assert.equal(fs.readFileSync(file, "utf8"), '{"a":1}');
  // Left open by something else (an editor that replaced it): closed at start.
  fs.rmSync(file);
  fs.writeFileSync(file, "{}");
  lookAhead([file, path.join(tmp, "missing")]);
  assert.deepEqual(tightenPrivateFilesWindows([file]), [file]);
  assert.equal(fileProblemWindows(file), null);
  assert.throws(() => createPrivateFile(file), "never over an existing file");
});

test("the token: kept when private, replaced once when others could read it", windowsOnly, () => {
  const file = path.join(home, "t", "token");
  const logs: string[] = [];
  const auth = new LocalAuth(file, (m) => logs.push(m));
  const first = auth.current();
  const session = auth.issueSession();
  const again = new LocalAuth(file, () => {});
  assert.equal(again.current(), first);
  assert.ok(auth.checkSession(session));
  assert.ok(!again.checkSession(session), "a restart ends browser sessions (signed with a key held in memory only)");
  open(file);
  const second = auth.current();
  assert.notEqual(second, first);
  assert.match(logs.at(-1)!, /jeton local remplacé \(ouvert à d'autres comptes/);
  assert.equal(auth.current(), second);
  assert.equal(new LocalAuth(file, () => {}).current(), second);
});
