# Missions: launch matrix (MI-6 spike)

> **Status: study (PLIC-26), not a feature.** This document records what was proved, on which version and how to
> replay it. It feeds invariants 6 and 7 of [missions.md](missions.md), the launcher MI-7 (Hameau, without
> Francois) and MI-9 (Francois, remote origins). Nothing here is implemented in Hameau or Francois.
> **The list of excluded cells waits for Antoine's validation.**

## Résumé en français

Ce document dit, outil par outil (Claude Code, Codex, Grok) et OS par OS, comment lancer une session de mission
**sans qu'aucun code du dépôt ne s'exécute au lancement**, avec quelle ceinture de permissions, et si le bac à
sable annoncé est réellement appliqué. Chaque case s'appuie sur une preuve rejouable : un dépôt piège
(`conformance/traps/`), dont chaque piège laisse un fichier témoin s'il s'exécute, et un script qui lance la vraie
CLI dans des dossiers temporaires (jamais la configuration réelle de la personne). Chaque preuve a un bras témoin
(sans neutralisation, le piège **doit** se déclencher) et un bras neutralisé (il ne **doit pas**).

Ce qui est prouvé, sur une machine Windows 11 :

- **Git** : la séquence du lanceur (`core.hooksPath` vide, `--attr-source=<arbre vide>`, fsmonitor, sous-modules et
  transports coupés, `GIT_NO_LAZY_FETCH`) crée la branche et le worktree sans aucun hook, filtre, LFS,
  sous-module ni fetch ; un clone partiel échoue au lieu de télécharger.
- **Claude Code** : `--setting-sources user --strict-mcp-config --permission-mode plan` coupe tout ce que le dépôt
  peut exécuter (hooks, `settings.local.json`, `.mcp.json`, `apiKeyHelper`, `statusLine`, `env`, plugins,
  skills, agents, commandes) **et garde les hooks de `~/.claude`**, dont Hameau dépend. `--safe-mode`, `--bare`,
  `--restricted` et `disableAllHooks` perdent tous les hooks de la personne, et `--safe-mode` exécute même encore
  l'`apiKeyHelper` du dépôt.
- **Dialogue de confiance** : sauté en mode `-p` (documenté par la CLI), et **absent aussi en interactif dans un
  worktree d'un dépôt déjà approuvé** : la confiance est héritée. On ne peut donc pas compter dessus ; la
  neutralisation ci-dessus ne s'appuie pas sur lui.
- **Codex** : la configuration du dépôt (`.codex/`) ne se charge que si le dossier est approuvé, et un worktree
  hérite de l'approbation du dépôt principal. Le lanceur marque explicitement le worktree et le dépôt principal
  « untrusted » pour l'invocation (`-c projects={...}` ; `-c projects={}` ne suffit **pas**). Le bac à sable
  Windows est réellement appliqué en écriture (lecture seule : rien n'est écrit ; écriture limitée : le dossier de
  travail seulement, pas `.git`, pas un dossier voisin, mais `%TEMP%` oui). **Le réseau n'est pas coupé sous
  Windows** : seulement des variables de proxy mortes, qu'un programme peut ignorer.
- **Grok** : **aucun bac à sable sous Windows** (le binaire le dit lui-même), et un worktree hérite de
  l'approbation du dépôt principal, ce qui recharge les hooks et serveurs MCP du dépôt (`.grok/`, mais aussi
  `.claude/` et `.cursor/`). Aucune option ne force « non approuvé ». Un clone partagé (`git clone --shared`)
  n'hérite pas.
- **Lancement Windows sans François** : `conhost.exe` (chemin absolu) suivi du binaire de l'outil (chemin absolu,
  jamais le shim `.cmd`) ; l'argv arrive intact (`;`, `&`, `|`, `"`, `^`, vide, espaces, unicode), la session a un
  vrai terminal. Mais conhost **développe `%VAR%`** : le lanceur refuse tout argument contenant `%`.

Décision proposée (à valider par Antoine) : **autorisé en V1** : Claude Code et Codex (lecture seule) sous
Windows. **Exclu en V1** : Grok sous Windows ; tout macOS et tout Linux tant qu'aucune preuve n'a été rejouée sur
ces OS (procédures plus bas).

The rest of this document is in English, like the other protocol specs.

## Contents

- [What was tested](#what-was-tested)
- [The matrix](#the-matrix)
- [1. Inventory](#1-inventory)
- [2. Neutralisation](#2-neutralisation)
- [3. Trust dialog](#3-trust-dialog)
- [4. Sandbox](#4-sandbox)
- [5. Git without execution](#5-git-without-execution)
- [6. Interactive session without Francois](#6-interactive-session-without-francois)
- [What MI-7 must apply](#what-mi-7-must-apply)
- [What MI-9 must apply (Francois)](#what-mi-9-must-apply-francois)
- [Replaying the proofs](#replaying-the-proofs)
- [Open questions](#open-questions)

## What was tested

| | Version |
|---|---|
| OS | Windows 11 Pro 10.0.26300, x64 |
| Claude Code | 2.1.345 (`%USERPROFILE%\.local\bin\claude.exe`) |
| Codex | codex-cli 0.155.1 (`%LOCALAPPDATA%\Programs\OpenAI\Codex\bin\codex.exe`) |
| Grok | grok 1.0.106 (f5c6f2a85b5a) (`%USERPROFILE%\.grok\bin\grok.exe`, behind the npm shim `grok.cmd`) |
| git | 2.51.2.windows.1, git-lfs installed |
| Node | v24.21.0 |
| Linux | **Not tested.** WSL is installed but holds only the `docker-desktop` and `rancher-desktop` utility distributions, which are not a usable Linux; none was installed for this spike |
| macOS | **Not tested.** No Mac available |

Evidence: [`conformance/traps/evidence/windows/`](../../conformance/traps/evidence/windows/), one file per proof,
scrubbed of the home folder, user name and temporary paths. Logins: none was used. Claude runs with a key helper
that prints a key that is not one; Codex with a fake `CODEX_API_KEY`; Grok refuses a fake key, so its proof stops
at what Grok *discovers* (see [Grok](#grok)).

## The matrix

**Autorisé** = allowed for remote-origin sessions in V1. **Exclu en V1** = the launcher answers `unsupported`.
`<wt>` is the mission worktree, `<main>` the person's repository (the workspace folder), `<brief>` the fixed local
template holding the ticket key. On Windows every argv is preceded by `C:\Windows\System32\conhost.exe` (see
[6](#6-interactive-session-without-francois)); the working directory is `<wt>`.

| Tool × OS | Exact argv (after the terminal) | Neutralisation (profile id) | Sandbox | Status |
|---|---|---|---|---|
| **Claude Code × Windows** | `<abs>\claude.exe --setting-sources user --strict-mcp-config --permission-mode plan <brief>` | `claude-code-v1`: project and local settings off (hooks, statusLine, apiKeyHelper, env, permissions, plugins, skills, agents, commands), `.mcp.json` off; user settings and hooks kept. Proved in print mode and interactively ([claude.txt](../../conformance/traps/evidence/windows/claude.txt), [claude-tty.txt](../../conformance/traps/evidence/windows/claude-tty.txt)) | No OS sandbox: the ceiling is `plan` (asks before every write or command). Not affected by R3 | **Autorisé** |
| **Codex × Windows** | `<abs>\codex.exe -c "projects={ '<wt>' = { trust_level = \"untrusted\" }, '<main>' = { trust_level = \"untrusted\" } }" --sandbox read-only --ask-for-approval on-request <brief>` | `codex-v1`: both folders explicitly untrusted, so `.codex/` (config, MCP, notify, profiles, hooks, rules) and `AGENTS.md` are not loaded; project skills (`.codex/skills`, `.agents/skills`) are still listed to the model (text, R1) ([codex.txt](../../conformance/traps/evidence/windows/codex.txt)) | **Proved** for writes, read-only and workspace-write. **Network not enforced** (dead proxy variables only) | **Autorisé**, read-only. Write mode: see [4](#4-sandbox), decision for Antoine |
| **Grok × Windows** | none | `grok-v1` cannot be met: no flag forces a folder untrusted, a worktree inherits trust ([grok.txt](../../conformance/traps/evidence/windows/grok.txt)) | **None**: "this build has no sandbox enforcement for this platform" | **Exclu en V1** |
| **Claude Code × Linux** | `<abs>/claude --setting-sources user --strict-mcp-config --permission-mode plan <brief>` (same flags) | Same flags expected; not proved | Not applicable (plan) | **Non prouvé — exclu en V1 tant qu'aucune preuve** |
| **Codex × Linux** | same as Windows with POSIX paths | not proved | Landlock/seccomp per Codex; not proved | **Non prouvé — exclu en V1 tant qu'aucune preuve** |
| **Grok × Linux** | `<abs>/grok --permission-mode plan --sandbox read-only --no-auto-update <brief>`, in a shared clone (not a worktree) | not proved; trust inheritance makes worktrees unusable | Landlock + seccomp per the Grok guide; not proved | **Non prouvé — exclu en V1 tant qu'aucune preuve** |
| **Claude Code × macOS** | same flags | not proved | Not applicable (plan) | **Non prouvé — exclu en V1 tant qu'aucune preuve** |
| **Codex × macOS** | same flags | not proved | Seatbelt per Codex; not proved | **Non prouvé — exclu en V1 tant qu'aucune preuve** |
| **Grok × macOS** | as Linux | not proved | Seatbelt per the Grok guide; **network blocking is a no-op on macOS** (Grok guide) | **Non prouvé — exclu en V1 tant qu'aucune preuve** |

Git, all tools and OS: profile `git-v1` ([5](#5-git-without-execution)), proved on Windows
([git.txt](../../conformance/traps/evidence/windows/git.txt)). macOS and Linux also need a terminal that takes an
argv without a shell ([6](#6-interactive-session-without-francois)): until one is proved there, those cells stay
excluded even for Claude Code.

## 1. Inventory

What a repository pusher (threat M6) can put in a repository that runs code or widens rights when a session
starts. "Proved" means the control arm of a proof left a witness; "found" means the tool reported or documented it
without a witness.

### Claude Code 2.1.345

| File / setting | Runs code or widens | Evidence |
|---|---|---|
| `.claude/settings.json` `hooks` (SessionStart, UserPromptSubmit, InstructionsLoaded...) | runs | proved (control arm, print and interactive) |
| `.claude/settings.local.json` `hooks` | runs (the file is usually untracked, but a repository can commit it) | proved |
| `.claude/settings.json` `apiKeyHelper` | runs at start, before any trust or login | proved |
| `.claude/settings.json` `statusLine` | runs (interactive) | proved (`claude-tty`) |
| `.claude/settings.json` `env` | reaches every hook and command of the session | proved (`TRAP_PROJECT_ENV` seen by the user's hook) |
| `.claude/settings.json` `enabledPlugins` + `extraKnownMarketplaces` (directory source) | plugin hooks run | proved (interactive: `claude-plugin-hook-SessionStart`) |
| `.claude/settings.json` `permissions.allow`, `defaultMode: bypassPermissions`, `additionalDirectories` | widens | found; `bypassPermissions` from the repository was **not** applied in print mode (`permissionMode=default`) |
| `.claude/settings.json` `enableAllProjectMcpServers`, `fileSuggestion` | runs | found (in the trap) |
| `.mcp.json` | stdio server spawned at start | proved |
| `.claude/skills/*/SKILL.md` (frontmatter `hooks`, `` !`cmd` ``), `.claude/agents/*.md` (`mcpServers`, `hooks`), `.claude/commands/*.md` (`` !`cmd` ``) | run when invoked | found: listed in the control arm's init message |
| `CLAUDE.md`, `AGENTS.md` | text only (R1) | by design |

### Codex 0.155.1

| File / setting | Runs code or widens | Evidence |
|---|---|---|
| `.codex/config.toml` `mcp_servers` | spawned at start | proved (trusted folder) |
| `.codex/config.toml` `sandbox_mode`, `approval_policy`, `profiles` | widens (`danger-full-access`, `never` applied) | proved (`debug prompt-input`) |
| `.codex/config.toml` `notify`, `shell_environment_policy` | runs after a turn / sets env | found (needs a model turn) |
| `.codex/hooks.json` | runs (needs hook trust in addition to folder trust) | found: no mark before the first model answer, even with `--dangerously-bypass-hook-trust` |
| `.codex/rules/*.rules` (exec policy `allow`) | widens | found (Codex's trust text: "project-local config, hooks, and exec policies") |
| `.codex/skills`, `.agents/skills` | text the model may follow | proved listed, **even untrusted** |
| `AGENTS.md` | text (R1) | listed when trusted or unknown, **dropped when explicitly untrusted** |
| `.claude/`, `.mcp.json` | not read | proved (no Claude mark in any Codex arm) |

Codex resolves the home folder through the OS, not `HOME`: the proof reads (never writes) the person's real
`~/.agents/skills`. `CODEX_HOME` is temporary.

### Grok 1.0.106

Grok gates a repository's configuration on **folder trust**, and through "harness compatibility" (`[compat.claude]`,
`[compat.cursor]`, every cell on by default) also reads the Claude and Cursor ones.

| File / setting | Runs code or widens | Evidence |
|---|---|---|
| `.grok/config.toml` `[mcp_servers]`, `[env]`, `[permission] allow`, `plugins` | runs / widens | discovered when trusted |
| `.grok/hooks/*.json`, `.grok/lsp.json`, `.grok/plugins/`, `.grok/workflows/`, `.grok/sandbox.toml` | runs / redefines sandbox profiles | discovered when trusted (LSP listed even untrusted); the rest per the Grok guide |
| `.claude/settings.json`, `.claude/settings.local.json` hooks, `.mcp.json` | runs | **discovered when trusted** (Claude compatibility) |
| `.cursor/hooks.json`, `.cursor/mcp.json` | runs | discovered when trusted |
| `.grok/rules`, `.grok/skills`, `AGENTS.md`, `CLAUDE*.md`, `.claude/rules`, `.cursor/rules` | text (R1) | per the Grok guide |
| `GROK_FOLDER_TRUST=0` in the environment | removes the trust gate entirely | per the Grok guide; the launcher must remove it |

No Grok session could start without a real login, so these are discoveries (`grok inspect --json`), not witnesses.

### Git (all tools)

| Vector | Who controls it | Evidence |
|---|---|---|
| `core.hooksPath=.husky` (husky) → hooks are repository content | repository + local config | proved: `post-checkout`, `reference-transaction`, `post-index-change` fire on `worktree add` |
| `.git/hooks/*` | local | proved (partial clone arm) |
| `.gitattributes` `filter=` → a driver from local or global config (git-lfs, git-crypt...) | repository selects, person configured | proved: smudge on checkout, clean on the tools' own `git status` |
| `core.fsmonitor` | local | proved |
| partial clone → lazy fetch from the remote | local | proved |
| `.gitmodules` + `submodule.recurse` | repository + local | covered (not populated) |

## 2. Neutralisation

| Tool | Mechanism kept | Keeps `~/.claude` hooks (Hameau) | Rejected alternatives, and why |
|---|---|---|---|
| Claude Code | `--setting-sources user` + `--strict-mcp-config` + `--permission-mode plan` | **yes** (proved: user SessionStart and UserPromptSubmit fire, user `apiKeyHelper` used) | `--safe-mode`: drops user hooks **and still runs the project's `apiKeyHelper`**. `--bare`: drops user hooks and OAuth. `--restricted`: drops user settings (and the login). `--settings '{"disableAllHooks":true}'`: drops user hooks, still spawns `.mcp.json` and runs the project `apiKeyHelper` |
| Codex | `-c projects={ '<wt>' = {trust_level="untrusted"}, '<main>' = {...} }` + `--sandbox read-only` + `--ask-for-approval on-request` | n/a (Hameau doesn't observe Codex by hooks); the person's own `CODEX_HOME` config, hooks and rules still apply (R4) | `-c projects={}`: merged with the person's table, trust kept. No trust entry: a worktree of a trusted repository **inherits** the trust (proved). `--ignore-user-config`: drops the person's config, not the project's |
| Grok | none found | — | `GROK_FOLDER_TRUST` only turns the gate *off*; the `GROK_CONFIG` overlay can't change trust (Grok guide). A worktree inherits trust (proved). A `git clone --shared` checkout is untrusted and loads nothing (proved): a possible V2 path on OSes with a sandbox |

**Env.** The launcher sets no variable for Claude and Codex beyond the inherited environment of the service, and
removes `GROK_FOLDER_TRUST`. For its own git calls it sets `GIT_LFS_SKIP_SMUDGE=1`, `GIT_NO_LAZY_FETCH=1`,
`GIT_TERMINAL_PROMPT=0`, `GIT_OPTIONAL_LOCKS=0` (in the plan's `env`).

**Hameau's hooks.** `--setting-sources user` keeps `~/.claude/settings.json`, so the observation hooks (the
`SessionStart`/`PostToolUse`/... entries that run `hameau-hook.mjs`) keep firing; read from the real
`~/.claude/settings.json` of this machine, never modified.

## 3. Trust dialog

| Tool | Non-interactive | Interactive | How to impose it |
|---|---|---|---|
| Claude Code | **Skipped**: `claude --help` says the workspace trust dialog is skipped with `-p` or when stdout is not a TTY; proved (the project's hooks run in `-p` with no prompt) | Shown for a folder never trusted (proved). **Not shown in a worktree of a trusted repository**: trust is inherited and the control arm ran hooks, statusLine, MCP, plugin and `apiKeyHelper` silently (proved) | It can't be relied on, and isn't needed: with `--setting-sources user --strict-mcp-config` nothing from the repository runs whatever the trust (proved, interactive, Enter pressed) |
| Codex | Untrusted folder: project config not loaded, no prompt in `exec` | Untrusted folder shows a trust prompt ("Trusting the directory allows project-local config, hooks, and exec policies to load") | Explicit `untrusted` entries for the invocation. Whether the TUI still prompts for an explicitly untrusted folder, and whether accepting writes trust to the person's config, is **not proved**: MI-7 must test it before release |
| Grok | `-p` counts the folder trusted for the person's own hooks only; project sources need `--trust` or a prior grant (Grok guide) | Dashboard asks; `y` saves trust | Not possible: no "untrusted" override |

## 4. Sandbox

Proved with a probe that tries to write in the workspace, its `.git`, a sibling folder, the temporary folder and
another folder of the machine, then to reach `https://example.com/`. Control: the same probe without the sandbox
writes everywhere.

| | Read-only | Workspace-write | Network |
|---|---|---|---|
| **Codex × Windows** (`codex sandbox -P :read-only` / `:workspace`, the restricted-token sandbox a session uses) | **Enforced**: every write denied (EPERM), workspace included | **Enforced**: workspace writable; `.git`, sibling folder, `C:\Users\Public` denied; `%TEMP%` **writable** (a writable root by design) | **Not enforced**: `HTTP(S)_PROXY`/`ALL_PROXY` set to `127.0.0.1:9`; curl is blocked, Node's `fetch` reaches the network (both modes) |
| **Grok × Windows** | **Not enforced**: the binary carries "this build has no sandbox enforcement for this platform" and no Windows sandbox API (`CreateRestrictedToken`, `AppContainer`) | Not enforced | Not enforced |
| Codex / Grok × Linux, macOS | not proved | not proved | Grok guide: child-network blocking is Linux-only, a no-op on macOS |

What `codex sandbox` proves is the mechanism; that a session started with `--sandbox read-only` applies it is
proved by Codex's own rendering of the session's permissions (`debug prompt-input`: `sandbox_mode` is `read-only`).

**Consequences for R3 (write mode).** On Windows, Codex's write sandbox holds for the filesystem, with two
limits the card should state: `%TEMP%` is writable, and the network is open to any program that ignores proxy
variables. In read-only mode as well, an injected agent (R1) can read any readable file and send it out without a
prompt. Recommendation: write mode for remote Codex sessions on Windows stays **off in V1** (the person can still
widen inside the session, as invariant 7 allows, but the card must not offer it). Grok: excluded.

Side effect noted while proving: Codex's Windows sandbox grants its capability SIDs modify rights on the writable
roots, `%TEMP%` included, through ACL entries that persist after the command. A `workspace-write` run whose
temporary folder is the real `%TEMP%` hung for minutes (ACLs applied to a large tree); the proofs use a temporary
folder of their own.

## 5. Git without execution

Profile `git-v1`. Every git call of the launcher, from reading `HEAD` to creating the worktree:

```
git -c core.hooksPath=<empty folder> -c core.fsmonitor=false -c submodule.recurse=false -c protocol.allow=never \
    --attr-source=4b825dc642cb6eb9a060e54bf8d69288fbee4904 <subcommand>
env: GIT_LFS_SKIP_SMUDGE=1 GIT_NO_LAZY_FETCH=1 GIT_TERMINAL_PROMPT=0 GIT_OPTIONAL_LOCKS=0
```

1. `rev-parse --verify HEAD^{commit}`: the commit shown on the card.
2. `log -1 --format=%an%x09%aI%x09%s <head>`: author, date, first line, marked "from the repository".
3. `show-ref --verify --quiet refs/heads/mission/<KEY>`: exit 1 required, else `branch_exists` (open question 6).
4. `worktree add --no-track -b mission/<KEY> <path> <head>`.
5. On failure: `worktree remove --force <path>` and `branch -D mission/<KEY>`, same flags; status `failed`.

`--attr-source=<empty tree>` (git ≥ 2.40) is what makes filters safe: the repository's `.gitattributes` are not
read, so no driver is selected, LFS pointers stay pointers, no text conversion. Proved: control arm fires hooks
(via husky's `core.hooksPath`), `reference-transaction`, the filter driver, the LFS driver and fsmonitor; the
neutralised arm fires nothing, files are checked out verbatim, the submodule stays empty, the main working tree is
untouched. A partial clone: the control arm fetches lazily, the neutralised arm **fails closed** ("lazy fetching
disabled") instead.

**After the launch.** The tools run git themselves at start (`git status`...) in the worktree, with the
repository's configuration. Proved ([session-git.txt](../../conformance/traps/evidence/windows/session-git.txt)):
no hook and no fsmonitor fire, but **clean filters configured by the person run** when the repository's
`.gitattributes` select them (Claude: `git-lfs clean`; Codex: also a local driver). They are the person's own
programs fed with repository content: same class as R4, to be written on the card ("your git filters apply").
Setting `GIT_ATTR_SOURCE` for the whole session would stop it but would make a later commit store LFS files raw:
not recommended.

## 6. Interactive session without Francois

The Hameau service runs as a scheduled task of the person (`InteractiveToken`, least privilege) under
`conhost --headless`: a console nobody sees ([windows-service.ts](../../server/windows-service.ts)). Proved
([launch.txt](../../conformance/traps/evidence/windows/launch.txt)) with a parent in that situation:

| How | Console | argv | Verdict |
|---|---|---|---|
| `spawn(tool.exe, args, { detached: true })` (Node) | **none** (DETACHED_PROCESS): stdin/stdout are not a TTY | exact | unusable |
| `spawn("C:\\Windows\\System32\\conhost.exe", [tool.exe, ...args], { detached: true, stdio: "ignore", shell: false })` | **new console**, stdin/stdout are a TTY, 120 columns | exact for `;` `&` `\|` `"` `^` `\` empty, spaces, `!`, `$( )`, unicode | **MI-7** |
| same, with an argument holding `%PATH%` | | **altered**: conhost expands `%VAR%` and the result is split again | guard: refuse any argument holding `%` (or CR, LF, NUL) → `unsupported` |
| `wt.exe ...` | | parses `;` as a separator | forbidden (ticket) |
| `cmd /c`, `start`, PowerShell `Start-Process`, `.cmd`/`.bat` | | shell parsing | forbidden; Node itself refuses to spawn a `.cmd` without a shell (`EINVAL`, proved) |

**Binary resolution**, absolute and known, never a shim:

| Tool | Windows | Note |
|---|---|---|
| Claude Code | `%USERPROFILE%\.local\bin\claude.exe` | native installer |
| Codex | `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin\codex.exe` | |
| Grok | `%GROK_HOME%\bin\grok.exe` (default `%USERPROFILE%\.grok\bin`) | `grok` on PATH is `grok.cmd` → node → bootstrap → this file |

The launcher records the resolved path in the plan's `argv[1]`; the fingerprint covers it. Each path must be a
regular `.exe` file owned by the person (not resolved through PATH at launch time). Claude Code's TUI updates
itself in the background ("Update installed · Restart to update" was seen): the binary on disk can change between
card and launch; the re-resolution of step 4 of the fingerprint catches a different path, not a different file
at the same path. Recording the file's size and modification time in the plan would.

**What is not proved by a machine**: that the window is *visible*. With Windows Terminal as the default terminal
(Windows 11), the console is handed to it and conhost's own window handle is 0. To replay by hand: run
`node conformance/traps/prove.ts launch` and watch a window open for 3 seconds.

**macOS and Linux.** No proof. What a proof must find there is a terminal that takes an argv and runs it without
a shell:

- Linux candidates: `gnome-terminal -- <prog> <args>`, `konsole -e <prog> <args>`, `xterm -e <prog> <args>`
  (several arguments: executed directly), `kitty <prog> <args>`, `wezterm start -- <prog> <args>`,
  `alacritty -e <prog> <args>`; the daemon must also have a display (a systemd user service may not).
- macOS: Terminal.app and iTerm2 take a command string (AppleScript `do script`, `.command` files): **a shell**.
  Only third-party terminals with an argv interface (kitty, WezTerm, Alacritty) qualify; if none is installed, the
  OS is excluded.

## What MI-7 must apply

- Git: profile `git-v1` exactly; refuse when `git --version` < 2.45 (`GIT_NO_LAZY_FETCH`) or < 2.40
  (`--attr-source`).
- Claude Code: the matrix's argv; never `--safe-mode`, `--bare`, `--restricted`, `disableAllHooks` (they lose
  Hameau's hooks). Profile `extraArgs` ignored.
- Codex: both folders explicitly untrusted, read-only, on-request. Test before release that the TUI doesn't offer to
  trust an explicitly untrusted folder, or that accepting doesn't load `.codex/`.
- Grok: `unsupported` on Windows.
- Windows launch: `conhost.exe` + absolute `.exe` + argv; refuse `%`, CR, LF, NUL in any argument; no `wt.exe`,
  no shell, no `.cmd`.
- Plan fields: `neutralisation` = `["git-v1", "claude-code-v1"]` (or `codex-v1`), `argv` as above, `env` = the
  git variables plus removed `GROK_FOLDER_TRUST`.
- Card: add "your git filters apply" (R4 class) and, for Codex on Windows, "network is not blocked".

## What MI-9 must apply (Francois)

The same rules as MI-7, in Francois's own launch paths, for every session of remote origin. The gaps found by
reading Francois's current code were reported to Antoine with the spike, not here (this repository is public).

- Claude Code (print-mode turns): add `--setting-sources user --strict-mcp-config --permission-mode plan`. Print
  mode skips the trust dialog, so these flags are the only barrier.
- Profile `extraArgs`: ignored entirely, not filtered by a blocklist.
- Never record trust or MCP approvals (`hasTrustDialogAccepted`, `.claude/settings.local.json`) for a
  remote-origin session.
- Binaries by the absolute paths above; never a `.cmd`/`.bat` shim, never a PATH lookup at launch.
- Codex (`app-server` included): the two explicit `untrusted` entries on the command line (`-c`), sandbox
  read-only, approval on request. A Codex home that copies the person's `projects` table keeps the main repository
  trusted, so the worktree inherits it without the override.
- Grok: refuse remote origins on Windows; elsewhere, not before a proof, and not in a linked worktree.
- Git: profile `git-v1`, no fetch, refuse an existing branch.
- Environment: remove `GROK_FOLDER_TRUST`; the git variables for git calls only.

## Replaying the proofs

The trap kit lives in [`conformance/traps/`](../../conformance/traps/README.md):

```
node conformance/traps/prove.ts git            # Q5
node conformance/traps/prove.ts claude         # Q1-Q3, print mode
TRAPS_PTY_DIR=<dir> node conformance/traps/prove.ts claude-tty   # Q2-Q3 interactive (needs @lydell/node-pty outside the repo)
node conformance/traps/prove.ts codex          # Q1, Q2, Q4
node conformance/traps/prove.ts grok           # Q1, Q2, Q4
node conformance/traps/prove.ts session-git    # git run by the tools at start
node conformance/traps/prove.ts launch         # Q6 (Windows)
node conformance/traps/prove.ts all
```

Each writes `conformance/traps/evidence/<os>/<proof>.txt` and exits non-zero on a failed expectation. Proving a
cell on **macOS or Linux** means running the same commands there (git, claude, claude-tty, codex, grok,
session-git), committing the evidence under `evidence/macos/` or `evidence/linux/`, and writing a launch proof for
the terminal chosen ([6](#6-interactive-session-without-francois)). Grok's session-level proof also needs a real
login (`XAI_API_KEY` refused when fake).

## Open questions

Decisions for Antoine:

1. **Validate the exclusions**: Grok on Windows; every macOS and Linux cell until proved. (Acceptance criterion.)
2. **Codex write mode on Windows**: filesystem enforced, network not, `%TEMP%` writable. Proposed: the card never
   offers write mode for remote sessions on Windows in V1.
3. **Grok and worktrees**: a linked worktree inherits trust; a `git clone --shared` doesn't. missions.md says
   "worktree". Proposed: keep worktrees for V1 (Grok is excluded anyway); revisit with a shared clone when a Grok
   sandbox is proved.
4. **`%` in paths**: a workspace path holding `%` can't be launched on Windows (`unsupported`). Proposed: accept.

Open questions of [missions.md](missions.md) this spike depends on: **6, branch name** — default applied,
`mission/<KEY>`, refused when it exists (`missionBranch()` in `conformance/traps/git.ts`, one place).
