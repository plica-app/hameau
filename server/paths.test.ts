import { test } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { expandHome, hameauHome, paths, privateFiles } from "./paths.ts";

const VARS = ["HAMEAU_HOME", "HAMEAU_TOKEN_FILE", "HAMEAU_SOCKET", "HAMEAU_CONFIG", "HAMEAU_CLOUD_FILE", "HAMEAU_STATE", "HAMEAU_DECLARATIONS", "HAMEAU_ACCOUNT_FILE", "HAMEAU_COSTS_SENT_FILE", "HAMEAU_MISSIONS_FILE", "HAMEAU_UPLOADS"];
function withEnv(env: Record<string, string>, fn: () => void) {
  const saved = Object.fromEntries(VARS.map((v) => [v, process.env[v]]));
  for (const v of VARS) delete process.env[v];
  Object.assign(process.env, env);
  try {
    fn();
  } finally {
    for (const v of VARS) {
      if (saved[v] === undefined) delete process.env[v];
      else process.env[v] = saved[v];
    }
  }
}
const all = () => Object.fromEntries(Object.entries(paths).map(([k, f]) => [k, f()]));

test("default: exactly where every earlier version wrote (nothing moves at an update)", () => {
  withEnv({}, () => {
    const cfg = path.join(os.homedir(), ".config", "hameau");
    assert.equal(hameauHome(), cfg);
    assert.deepEqual(all(), {
      token: path.join(cfg, "token"),
      socket: path.join(cfg, "hameau.sock"),
      hookSocket: path.join(cfg, "mission-hooks.sock"),
      config: path.join(cfg, "config.json"),
      cloud: path.join(cfg, "cloud.json"),
      roster: path.join(cfg, "roster.json"),
      declarations: path.join(cfg, "declarations.json"),
      account: path.join(cfg, "account.json"),
      costsSent: path.join(cfg, "costs-sent.json"),
      missions: path.join(cfg, "missions.json"),
      missionsSeen: path.join(cfg, "missions-seen.json"),
      missionsSessions: path.join(cfg, "missions-sessions.json"),
      missionsLog: path.join(cfg, "missions.log"),
      claudeDirs: path.join(cfg, "claude-dirs.json"),
      claudeProjects: path.join(cfg, "claude-projects.json"),
      hooks: path.join(cfg, "hooks"),
      bin: path.join(cfg, "bin"),
      uploads: path.join(os.homedir(), ".cache", "hameau", "uploads"),
    });
  });
});

test("HAMEAU_HOME: every file in the one folder, uploads included", () => {
  withEnv({ HAMEAU_HOME: "/x/h" }, () => {
    for (const [k, p] of Object.entries(all())) assert.ok(p.startsWith(path.join("/x/h/")), `${k}: ${p}`);
    assert.equal(paths.uploads(), path.join("/x/h", "uploads"));
  });
});

test("each file's own variable still wins over HAMEAU_HOME", () => {
  const own = { HAMEAU_TOKEN_FILE: "/t", HAMEAU_SOCKET: "/s", HAMEAU_CONFIG: "/c", HAMEAU_CLOUD_FILE: "/l", HAMEAU_STATE: "/r", HAMEAU_DECLARATIONS: "/d", HAMEAU_ACCOUNT_FILE: "/p", HAMEAU_COSTS_SENT_FILE: "/k", HAMEAU_MISSIONS_FILE: "/m", HAMEAU_UPLOADS: "/u" };
  withEnv({ HAMEAU_HOME: "/x/h", ...own }, () => {
    const p = all();
    assert.deepEqual([p.token, p.socket, p.config, p.cloud, p.roster, p.declarations, p.account, p.costsSent, p.missions, p.uploads], ["/t", "/s", "/c", "/l", "/r", "/d", "/p", "/k", "/m", "/u"]);
    assert.deepEqual([p.hooks, p.bin], [path.join("/x/h", "hooks"), path.join("/x/h", "bin")]);
    assert.deepEqual(privateFiles().sort(), ["/c", "/d", "/k", "/l", "/m", "/p", "/r", "/t", p.missionsSeen, p.missionsLog, p.missionsSessions, p.claudeDirs, p.claudeProjects].sort());
  });
});

test("~ is the home folder; ~\\ only under Windows, where a file can't be called that", () => {
  const W = "C:\\Users\\a$&b";
  for (const p of ["~/dev", "~\\dev", "~"]) assert.equal(expandHome(p, W, true), W + p.slice(1));
  assert.equal(expandHome("~/dev", "/Users/me", false), "/Users/me/dev");
  for (const p of ["~\\dev", "~me/dev", "/x/~/y"]) assert.equal(expandHome(p, "/Users/me", false), p);
  for (const p of ["~me\\dev", "E:\\~\\y"]) assert.equal(expandHome(p, W, true), p);
});
