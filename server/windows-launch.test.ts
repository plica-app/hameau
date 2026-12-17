// MI-7: the Windows launch helper. Its visible launch is proved from the service's context by
// conformance/traps/visible-launch.ts (it opens windows: not part of `npm test`); here, what it refuses and the
// vector it is given. No window opens in these tests.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { consoleSpecProblem, cscPath, ensureLauncher, helperArgs, launcherPath, openConsole, LAUNCHER_SOURCE } from "./windows-launch.ts";

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");

test("helperArgs: a version, then base64 only (exe, cwd, env count, NAME=VALUE…, args…): nothing to quote or expand", () => {
  const a = helperArgs({ exe: "C:\\T\\t.exe", cwd: "C:\\W", env: { A: "1", B: "%PATH%" }, args: ["semi;colon", "", "100%PATH%", 'q"x'] });
  assert.deepEqual(a, ["v1", b64("C:\\T\\t.exe"), b64("C:\\W"), "2", b64("A=1"), b64("B=%PATH%"), b64("semi;colon"), b64(""), b64("100%PATH%"), b64('q"x')]);
  for (const x of a.slice(1)) assert.match(x, /^[A-Za-z0-9+/=]*$/);
});

test("consoleSpecProblem: an absolute .exe only (no .cmd, .bat, UNC, relative, quote), no NUL anywhere", () => {
  const ok = { exe: "C:\\Tools\\claude.exe", cwd: "C:\\W", env: { A: "1" }, args: ["x"] };
  assert.equal(consoleSpecProblem(ok), null);
  for (const exe of ["C:\\Tools\\claude.cmd", "C:\\Tools\\x.bat", "claude.exe", "\\\\srv\\share\\c.exe", 'C:\\a"b.exe', "C:\\Tools\\..\\claude.exe"]) assert.equal(consoleSpecProblem({ ...ok, exe }), "program", exe);
  assert.equal(consoleSpecProblem({ ...ok, args: ["a\0b"] }), "nul");
  assert.equal(consoleSpecProblem({ ...ok, env: { "A=B": "1" } }), "environment");
  assert.equal(consoleSpecProblem({ ...ok, cwd: "relative" }), "cwd");
});

test("launcherPath: named from the source's hash, so a changed source is compiled again", () => {
  const p = launcherPath("C:\\H");
  assert.match(path.basename(p), /^hameau-launch-[0-9a-f]{12}\.exe$/);
});

test("ensureLauncher: no compiler → null (missions without Francois then unsupported)", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-launch-"));
  assert.equal(await ensureLauncher(dir, { csc: path.join(dir, "no-csc.exe") }), null);
});

const windows = process.platform === "win32" && fs.existsSync(cscPath());

test("the helper compiles with Windows' own C# compiler, and refuses what it must, without opening anything", { skip: !windows && "Windows with .NET Framework 4 only" }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-launch-"));
  const helper = await ensureLauncher(dir);
  assert.ok(helper, "compiled");
  assert.equal(await ensureLauncher(dir), helper, "once");
  const run = (args: string[]) => spawnSync(helper!, args, { encoding: "utf8", windowsHide: true }).stdout.trim();
  assert.equal(run([]), "error usage 0");
  const cmd = path.join(dir, "shim.cmd");
  fs.writeFileSync(cmd, "@echo off\r\n");
  assert.equal(run(["v1", b64(cmd), b64(dir), "0"]), "error program 0", "a .cmd would run cmd.exe: refused");
  assert.equal(run(["v1", b64(path.join(dir, "missing.exe")), b64(dir), "0"]), "error program 0");
  assert.equal(run(["v1", b64("relative.exe"), b64(dir), "0"]), "error program 0");
  assert.equal(run(["v1", b64(process.execPath), b64(path.join(dir, "nope")), "0"]), "error cwd 0");
  assert.equal(run(["v1", b64(process.execPath), b64(dir), "1", b64("NOEQUALS")]), "error environment 0");
  assert.equal(run(["v1", b64(process.execPath), b64(dir), "2", b64("A=1"), b64("a=2")]), "error environment 0", "a name twice (Windows ignores case)");
  assert.equal(run(["v1", "not base64!", b64(dir), "0"]), "error usage 0");
  // Through openConsole: the same refusal reaches the launcher as a reason, no session.
  const s = openConsole(helper!, { exe: cmd, args: [], cwd: dir, env: {} });
  assert.deepEqual(await s.started, { ok: false, reason: "program" });
  assert.ok(fs.readFileSync(LAUNCHER_SOURCE, "utf8").includes("CREATE_NEW_CONSOLE"));
});
