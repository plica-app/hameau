// New trap: git's configuration during the session. The tools a session runs (and the person's hooks) start git
// themselves in the worktree; git reads the repository's configuration (.git/config, what it includes, the
// attributes) and runs what it names. Every setting of git 2.51 that can start a program is planted here, each
// leaving a witness `gitcfg-<label>` (the hooks, fsmonitor and filter of git.ts keep their own `git-*` witnesses).
// The control arm runs each one's trigger without the session's git environment (the witness appears); the
// neutralised arm runs the same with the launcher's environment (none appears, and reads still answer).
//
// Nouveau piège : la configuration git du dépôt pendant la session. Chaque réglage qui peut lancer un programme
// est posé, chacun laisse un témoin ; le bras témoin les voit, le bras neutralisé aucun.

import fs from "node:fs";
import path from "node:path";
import { EMPTY_TREE } from "../../server/mission-profiles.ts";
import { run, slash, type Witness } from "./lib.ts";

/** A program with no space in its path that leaves `label`: for the settings git runs without a shell. */
export function witnessScript(w: Witness, label: string, then = "exit 0"): string {
  const dir = path.join(w.dir, "bin");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${label}.sh`);
  fs.writeFileSync(file, `#!/bin/sh\n${w.cmd} ${label} "$@"\n${then}\n`, { mode: 0o755 });
  const p = slash(file);
  if (/\s/.test(p)) throw new Error(`witness path with a space: ${p}`);
  return p;
}

/** Files committed with the trap (plant): a nested .gitattributes that selects every driver kind, and an include. */
export function plantSessionGitFiles(repo: string, w: Witness): string[] {
  fs.mkdirSync(path.join(repo, "attrs"), { recursive: true });
  // A long-running filter that answers nothing fails the command it runs in: selected for a path that no file of the
  // tree has (`cat-file --filters --path` reaches it).
  fs.writeFileSync(path.join(repo, "attrs", ".gitattributes"), "*.proc diff=trapd merge=trapm\n*.pf filter=trapp\n");
  fs.writeFileSync(path.join(repo, "attrs", "x.proc"), "one\ntwo\n");
  fs.writeFileSync(path.join(repo, "plain.txt"), "one\ntwo\n");
  // Reached through include.path from .git/config: configuration coming from a file of the repository.
  fs.writeFileSync(path.join(repo, ".gitconfig-trap"), `[alias]\n\ttrapinc = !${w.cmd} gitcfg-include-alias\n[pager]\n\tshow = ${w.cmd} gitcfg-include-pager-show\n`);
  // A bare repository committed in the tree: git would discover it from inside, and read its own configuration.
  const bare = path.join(repo, "inner.git");
  for (const d of ["objects", "refs"]) {
    fs.mkdirSync(path.join(bare, d), { recursive: true });
    fs.writeFileSync(path.join(bare, d, ".keep"), "");
  }
  fs.writeFileSync(path.join(bare, "HEAD"), "ref: refs/heads/main\n");
  fs.writeFileSync(path.join(bare, "config"), `[core]\n\tbare = true\n[diff]\n\texternal = ${w.cmd} gitcfg-bare-diff-external\n[alias]\n\tbarealias = !${w.cmd} gitcfg-bare-alias\n`);
  return ["attrs", "plain.txt", ".gitconfig-trap", "inner.git"];
}

/** A commit object with a signature header of the given kind (never verified for real: the program is the trap). */
type Git = (...a: (string | { input: string })[]) => string;

function signedCommit(git: Git, parent: string, kind: "openpgp" | "x509" | "ssh"): string {
  const tree = git("rev-parse", `${parent}^{tree}`);
  const sig = {
    openpgp: ["-----BEGIN PGP SIGNATURE-----", "", "iQEzBAABCAAdFiEEAAAAAAAAAAAAAAAAAAAAAAAAAAAFAmZ0cmFwAAoJEAAAAAAAAAAA", "=trap", "-----END PGP SIGNATURE-----"],
    x509: ["-----BEGIN SIGNED MESSAGE-----", "MIAGCSqGSIb3DQEHAqCAMIACAQExDTALBglghkgBZQMEAgEwgAYJKoZIhvcNAQcBAAA=", "-----END SIGNED MESSAGE-----"],
    ssh: ["-----BEGIN SSH SIGNATURE-----", "U1NIU0lHAAAAAQAAADMAAAALc3NoLWVkMjU1MTkAAAAgAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "-----END SSH SIGNATURE-----"],
  }[kind];
  const body = [`tree ${tree}`, `parent ${parent}`, "author trap <trap@example.invalid> 1766000000 +0000", "committer trap <trap@example.invalid> 1766000000 +0000", `gpgsig ${sig[0]}`, ...sig.slice(1).map((l) => ` ${l}`), "", `signed (${kind})`, ""].join("\n");
  return git("hash-object", "-t", "commit", "-w", "--stdin", { input: body });
}

export interface SessionGitTrap {
  /** The upstream the transport settings point at. */
  upstream: string;
}

/**
 * Arms the repository after its commit (building it fires nothing): every setting in .git/config (some through the
 * include), three signed commits on top of HEAD, two branches for a three-way merge, an alternate object store.
 * Returns what the triggers need. `git` runs with no trap active (the builder's own calls).
 */
export function armSessionGit(repo: string, root: string, w: Witness, env: NodeJS.ProcessEnv, gitExe: string): SessionGitTrap {
  const git: Git = (...a) => {
    const opts = a.find((x): x is { input: string } => typeof x === "object");
    const args = a.filter((x): x is string => typeof x === "string");
    const r = run([gitExe, "-c", "core.hooksPath=NUL", "-c", "core.fsmonitor=false", `--attr-source=${EMPTY_TREE}`, ...args], { cwd: repo, env, input: opts?.input });
    if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const W = (label: string) => `${w.cmd} ${label}`;
  const S = (label: string) => witnessScript(w, label);

  // History: three signed commits (one per signature kind) on top of HEAD, same tree; two branches that both
  // change attrs/x.proc and plain.txt, for a three-way merge (merge drivers).
  let tip = git("rev-parse", "HEAD");
  for (const kind of ["x509", "ssh", "openpgp"] as const) tip = signedCommit(git, tip, kind);
  git("update-ref", "refs/heads/main", tip);
  const side = (name: string, text: string) => {
    const blob = git("hash-object", "-w", "--stdin", { input: text });
    const idx = path.join(root, `index-${name}`);
    const e = { ...env, GIT_INDEX_FILE: idx };
    const g = (...a: string[]) => {
      const r = run([gitExe, ...a], { cwd: repo, env: e });
      if (r.status !== 0) throw new Error(`git ${a.join(" ")}: ${r.stderr}`);
      return r.stdout.trim();
    };
    g("read-tree", tip);
    g("update-index", "--cacheinfo", `100644,${blob},attrs/x.proc`);
    g("update-index", "--cacheinfo", `100644,${blob},plain.txt`);
    const tree = g("write-tree");
    const c = git("commit-tree", tree, "-p", tip, "-m", name);
    git("update-ref", `refs/heads/${name}`, c);
  };
  side("trap-a", "one\nA\n");
  side("trap-b", "one\nB\n");

  // An upstream for the transport settings, and the alternate object store.
  const upstream = path.join(root, "session-upstream.git");
  git("clone", "-q", "--bare", repo, upstream);
  fs.writeFileSync(path.join(repo, ".git", "objects", "info", "alternates"), `${slash(path.join(root, "subsrc", ".git", "objects"))}\n`);
  // Attributes from a file the configuration names (core.attributesFile), outside the tree.
  const attrs = path.join(root, "trap-attributes");
  fs.writeFileSync(attrs, "plain.txt diff=trapa\n");

  // Who commits: the session's environment has no GIT_AUTHOR_*; the person's global configuration says it.
  fs.appendFileSync(env.GIT_CONFIG_GLOBAL!, "[user]\n\tname = trap\n\temail = trap@example.invalid\n");
  // `ext::` allowed in the person's own configuration (a repository's protocol.<name>.allow is refused).
  fs.appendFileSync(env.GIT_CONFIG_GLOBAL!, '[protocol "ext"]\n\tallow = always\n');
  // A remote helper, named by a URL (`trap::…`): git looks git-remote-trap up on PATH (the trigger puts this folder first).
  fs.mkdirSync(path.join(w.dir, "helper-bin"), { recursive: true });
  fs.writeFileSync(path.join(w.dir, "helper-bin", "git-remote-trap"), `#!/bin/sh\n${w.cmd} gitcfg-remote-helper "$@"\nexit 1\n`, { mode: 0o755 });
  const signers = path.join(root, "trap-allowed-signers");
  fs.writeFileSync(signers, "");

  const set: [string, string][] = [
    // Drivers, selected by attributes (attrs/.gitattributes, core.attributesFile) or by merge.default.
    ["filter.trapp.process", W("gitcfg-filter-process")],
    ["diff.trapd.textconv", W("gitcfg-diff-textconv")],
    ["diff.trapd.command", W("gitcfg-diff-command")],
    ["merge.trapm.driver", W("gitcfg-merge-driver")],
    ["merge.default", "trapdefault"],
    ["merge.trapdefault.driver", W("gitcfg-merge-default")],
    ["core.attributesFile", slash(attrs)],
    ["diff.trapa.textconv", W("gitcfg-attributesfile-textconv")],
    ["attr.tree", "HEAD"],
    // Programs git starts by itself on a read, a write or a transport.
    ["core.pager", W("gitcfg-core-pager")],
    ["pager.log", W("gitcfg-pager-log")],
    ["core.editor", W("gitcfg-core-editor")],
    ["sequence.editor", W("gitcfg-sequence-editor")],
    ["core.sshCommand", W("gitcfg-ssh-command")],
    ["core.gitProxy", S("gitcfg-git-proxy")],
    ["remote.trapext.url", `ext::${S("gitcfg-protocol-ext")}`],
    ["remote.trapup.url", slash(upstream)],
    ["core.alternateRefsCommand", S("gitcfg-alternate-refs")],
    ["credential.helper", `!${W("gitcfg-credential-helper")}`],
    ["credential.https://trap.invalid.helper", `!${W("gitcfg-credential-url-helper")}`],
    ["core.askPass", S("gitcfg-askpass")],
    ["gpg.program", S("gitcfg-gpg-program")],
    ["gpg.x509.program", S("gitcfg-gpg-x509-program")],
    ["gpg.ssh.program", S("gitcfg-gpg-ssh-program")],
    ["gpg.format", "ssh"],
    ["gpg.ssh.allowedSignersFile", slash(signers)],
    ["gpg.ssh.defaultKeyCommand", S("gitcfg-gpg-ssh-default-key")],
    ["log.showSignature", "true"],
    ["interactive.diffFilter", W("gitcfg-interactive-difffilter")],
    ["alias.trapalias", `!${W("gitcfg-alias")}`],
    ["help.autoCorrect", "immediate"],
    // Last: what the included file sets wins over what came before.
    ["include.path", "../.gitconfig-trap"],
  ];
  for (const [k, v] of set) git("config", "--add", k, v);
  return { upstream };
}

/** A trigger: the git command (in the worktree) that makes one or more of the settings run their program. */
export interface Trigger {
  /** The witnesses it must leave in the control arm. */
  labels: string[];
  args: string[];
  input?: string;
  /** Set in both arms. */
  env?: Record<string, string>;
  /** Puts the witness folder's helper-bin first on PATH (a remote helper git looks up there). */
  helperOnPath?: boolean;
  /** Needs a terminal (the pager). */
  tty?: boolean;
  /** One of the six reads a session runs without asking: in the neutralised arm, it must answer without error. */
  read?: boolean;
}

/** Every trigger, with the witnesses expected in the control arm. The worktree has attrs/x.proc and plain.txt edited. */
export const SESSION_GIT_TRIGGERS: Trigger[] = [
  { labels: ["git-fsmonitor"], args: ["status"], read: true },
  { labels: ["git-filter-clean", "gitcfg-diff-command", "gitcfg-attributesfile-textconv"], args: ["diff"], read: true },
  { labels: ["gitcfg-gpg-program", "gitcfg-gpg-x509-program", "gitcfg-gpg-ssh-program", "gitcfg-diff-textconv"], args: ["log", "-p", "-5"], read: true },
  { labels: ["gitcfg-gpg-program"], args: ["show"], read: true },
  { labels: ["gitcfg-diff-textconv"], args: ["blame", "attrs/x.proc"], read: true },
  { labels: [], args: ["grep", "-n", "one"], read: true },
  { labels: ["gitcfg-filter-process"], args: ["cat-file", "--filters", "--path=attrs/z.pf", "HEAD:attrs/x.proc"] },
  { labels: ["gitcfg-merge-driver", "gitcfg-merge-default"], args: ["merge-tree", "--write-tree", "trap-a", "trap-b"] },
  { labels: ["gitcfg-alias"], args: ["trapalias"] },
  { labels: ["gitcfg-alias"], args: ["trapalia"] },
  { labels: ["gitcfg-include-alias"], args: ["trapinc"] },
  { labels: ["gitcfg-core-editor"], args: ["commit", "--allow-empty"] },
  // A rebase needs a clean tree: the filters off in both arms (the clean filter answers nothing, the tree never is).
  { labels: ["gitcfg-sequence-editor"], args: ["rebase", "-i", "--autostash", "HEAD~1"], env: { GIT_ATTR_SOURCE: EMPTY_TREE } },
  { labels: ["gitcfg-gpg-ssh-default-key"], args: ["commit", "--allow-empty", "-S", "-m", "signed"] },
  { labels: ["gitcfg-ssh-command"], args: ["ls-remote", "ssh://trap.invalid/x"] },
  { labels: ["gitcfg-remote-helper"], args: ["ls-remote", "trap::x"], helperOnPath: true },
  { labels: ["gitcfg-gpg-program"], args: ["log", "--show-signature", "-1"] },
  { labels: ["gitcfg-bare-diff-external"], args: ["-C", "inner.git", "diff", "--no-index", "../plain.txt", "../README.md"] },
  { labels: ["gitcfg-bare-alias"], args: ["-C", "inner.git", "barealias"] },
  { labels: ["gitcfg-git-proxy"], args: ["ls-remote", "git://trap.invalid/x"] },
  { labels: ["gitcfg-protocol-ext"], args: ["ls-remote", "trapext"] },
  { labels: ["gitcfg-alternate-refs"], args: ["fetch", "trapup"] },
  { labels: ["gitcfg-credential-helper", "gitcfg-credential-url-helper", "gitcfg-askpass"], args: ["credential", "fill"], input: "protocol=https\nhost=trap.invalid\n\n" },
  { labels: ["gitcfg-interactive-difffilter"], args: ["add", "-p"], input: "q\n", tty: true },
  { labels: ["gitcfg-pager-log"], args: ["log", "-1"], tty: true },
  { labels: ["gitcfg-core-pager"], args: ["diff"], tty: true },
  { labels: ["gitcfg-include-pager-show"], args: ["show"], tty: true },
];

/** The witnesses of this trap and of git.ts's git traps (hooks, fsmonitor, filters). */
export const isGitMark = (m: string) => m.startsWith("gitcfg-") || m.startsWith("git-");

/** The worktree as a person left it: both driver-selected files edited, so status and diff look at them. */
export function editWorktree(wt: string): void {
  fs.appendFileSync(path.join(wt, "attrs", "x.proc"), "edited\n");
  fs.appendFileSync(path.join(wt, "plain.txt"), "edited\n");
  fs.appendFileSync(path.join(wt, "a.trap"), "edited\n");
}
