# Missions: launch matrix (MI-6 spike)

> **Status: study (PLIC-26), completed by MI-7 (PLIC-27).** This document records what was proved, on which version
> and how to replay it. It feeds invariants 6 and 7 of [missions.md](missions.md), the launcher MI-7 (Hameau, without
> Francois, implemented in `server/mission-launch.ts`) and MI-9 (Francois, remote origins).
> **Antoine's decision (V1 scope): Windows only, Claude Code only. Codex and Grok are excluded, with or without
> Francois**; macOS and Linux are excluded until there is proof. MI-7 proved the visible launch section 6 asked for.
> Why Codex is out: under its read-only sandbox a session reads the person's files and reaches the loopback, so its
> read-only ceiling can't be proved to hold against what the person's own account can do on the machine. The
> `codex-v1` profile below stays proved and kept, for a later version; it is not launched.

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
- **Seuls les outils listés tournent sans demander** (`claude-code-v8`) : le lanceur donne à Claude Code, sur la ligne
  de commande, la liste des outils que la session possède (`--tools`) et ses règles (`--settings`). Libres : lire dans
  le worktree (Read, Grep, Glob), poser une question, le mode plan, arrêter une tâche, charger un outil. Demandés :
  chaque commande, chaque modification de fichier, chaque accès au web (WebFetch, WebSearch), les sous-agents,
  workflows et skills. Refusés : les outils de worktree, ceux qui joignent une autre session ou un service (messages,
  notifications, publication), la planification (réveils compris) et les outils MCP. Une lecture hors du worktree par ces
  outils est refusée, quelle que soit l'écriture du chemin, sauf les fichiers propres à la session (plan, conversation,
  résultats d'outils). Dans le dossier de configuration de la personne, restent lisibles son
  `CLAUDE.md`, `skills`, `rules`, `commands`, `agents` et `plugins`, sauf, dans `plugins`, ce que les plugins
  rangent (`data`, `store`), `marketplaces` et les fichiers `.json` à sa racine. La mémoire que Claude Code garde pour le dépôt est coupée, et ses fichiers refusés. Prouvé avec la vraie CLI et un faux serveur d'API qui répond
  « autoriser » au classifieur de permissions, en mode plan, default, acceptEdits et auto, sous-agents compris : la
  demande prime sur les règles « autoriser » de la personne et sur un hook qui autorise ; sans réponse ou sur refus,
  rien ne s'exécute, rien n'est écrit, rien ne sort. Détail :
  [2](#only-the-listed-tools-run-without-asking-claude-code-v8).
- **Seul passe ce que le terminal a été vu montrer en entier ; le reste est refusé d'office**, sans question. Claude Code
  coupe ou remplace par un avis ce qu'il ne peut pas montrer, et « Yes » agit quand même. Un hook donné par le lanceur
  refuse donc : les caractères qui se dessinent mal (accents empilés, invisibles, de contrôle, à usage privé) ; une commande, une
  recherche ou une adresse plus haute que la fenêtre ; un texte de plus de 400 lignes, ou avec une ligne de plus de
  1 900 caractères ; un fichier déjà présent dont le remplacement ou la modification ne se montrerait pas ; un fichier
  hors du worktree. L'agent en reçoit la raison et découpe. Un fichier, une cellule ou un workflow peut dépasser la fenêtre : il
  faut alors **remonter dans le terminal** pour tout lire avant de répondre. Si le terminal dit « cannot be shown in full », « not all
  shown », « places not shown » ou « [+N chars] » : répondre No, le reste n'est affiché nulle part. « ↑ N more lines » : remonter lire le reste, ou répondre No
  ([détail, mesures et limites](#a-request-the-terminal-cant-show)).
- **Reprise à la main** : `claude --resume` sans les options du lanceur ouvre une session ordinaire, sans ces règles, et
  charge les réglages et hooks du dépôt ([détail](#resumed-by-hand)).
- **Claude Code 2.1.357 au moins**, et un **dépôt auquel la personne fait déjà confiance** dans Claude Code : sinon la
  carte dit quoi faire et rien ne démarre. Le lanceur lit cet enregistrement, il ne l'écrit jamais
  ([détail](#3-trust-dialog)).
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
- **Lancement Windows sans François : prouvé par MI-7** avec un petit lanceur natif (`server/native/hameau-launch.cs`,
  compilé sur la machine par le compilateur C# livré avec Windows : aucun binaire dans le dépôt) qui appelle
  `CreateProcessW` avec `CREATE_NEW_CONSOLE` et `SW_SHOWNORMAL`, le programme par chemin absolu, l'argv en vecteur
  et un environnement explicite. Depuis une vraie tâche planifiée du même type que le service (`conhost --headless`),
  13 lancements sur 13 : fenêtre visible, terminal, argv exact (`%VAR%`, sauts de ligne et les argv réels des deux
  cases compris : aucun hôte de console ne relit la ligne de commande), environnement exactement celui donné
  ([visible-launch.txt](../../conformance/traps/evidence/windows/visible-launch.txt)). Limite : prouvé avec
  Windows Terminal comme application de terminal par défaut ; avec l'hôte de console classique, non rejoué. Ce qu'en
  disait le spike (`conhost.exe <outil> <args>` : une fois sur deux, jamais visible, `%VAR%` développé) reste vrai
  et n'est plus utilisé.
- **Codex, forme du chemin** : l'entrée « untrusted » ne prend que la forme exacte du chemin (séparateurs natifs,
  lettre de lecteur majuscule, sans séparateur final) ; toute autre forme **échoue en ouvert** (la confiance reste).

**V1 : Windows, Claude Code seul ; Codex et Grok exclus, avec ou sans François** (décision d'Antoine). Codex est
refusé `unsupported` (son bac à sable lecture seule laisse lire le profil et joindre la boucle locale) ; le profil
`codex-v1` reste prouvé, pour une version ultérieure, et n'est pas lancé.
Le lanceur pose aussi `NoDefaultCurrentDirectoryInExePath=1` (Windows ne cherche plus un nom de programme nu dans le
dossier courant, le worktree) et `DISABLE_AUTOUPDATER=1` (la version qui tourne reste celle prouvée) dans chaque
session. Version prouvée de Claude Code avec ces pièges : **2.1.357** (pièges « shadow » et « during the session »).

**Git pendant la session** (décision d'Antoine, option 1) : les outils de la session et les hooks de la personne
lancent git eux-mêmes dans le worktree, et git exécutait ce que nomme la configuration du dépôt (fsmonitor, hooks de
husky). Chaque session reçoit désormais l'environnement git `git-session-v3` : sur la portée « commande » de git
(`GIT_CONFIG_COUNT`, prioritaire sur `.git/config` et ses inclusions), chaque réglage qui lance un programme est
coupé ou remis à la valeur par défaut de git ; `GIT_ATTR_SOURCE` vers l'arbre vide, un fichier d'attributs vide et
`GIT_ATTR_NOSYSTEM` font qu'aucun pilote (filtre, textconv, diff, merge) n'est choisi par un attribut ;
`GIT_PAGER=cat` ; les alias du dépôt sont vidés. Ce qu'aucun environnement ne peut couper sans casser une lecture, ou
qui dépend d'une condition, **refuse le dépôt** (`unsupported`) : `diff.external`, le pilote de diff `default` (sauf
`xfuncname`), tout pilote de fusion et `merge.default`, `hook.*`, `includeIf`, un `include.path` qui pointe dans un
arbre de travail du dépôt, `remote.<nom>.uploadpack`/`receivepack`/`vcs`, `protocol.<nom>.allow`, les programmes
des commandes lancées sur demande, une ligne d'attribut dans `.git/info/attributes`. Sont aussi refusés un arbre qui
contient un dossier en forme de dépôt git (ouvert par son nom, git lirait sa propre configuration ; vérifié aussi sur
le disque après l'extraction, dans les noms que garde le système de fichiers), un fichier ou un lien dont le contenu
commence par `gitdir:`, `core.unsetEnvVars` dans la configuration du dépôt, et un dépôt sha256. Chaque filtre défini
(y compris ceux de la personne) est vidé, car `git archive` lit les attributs de l'arbre archivé. Seuls http, https et
ssh restent permis comme transports (`protocol.file.allow=never`). C'est la seconde barrière, derrière l'accord de la
personne pour chaque commande et chaque modification de fichier ; ce qu'elle approuve s'exécute avec ses droits.
Inventaire complet et
preuve : [5](#5-git-without-execution). Prouvé avec git **2.51.2.windows.1** et Claude Code **2.1.357**
([session-git-config.txt](../../conformance/traps/evidence/windows/session-git-config.txt),
[shadow-session.txt](../../conformance/traps/evidence/windows/shadow-session.txt)) : `git status`, `diff`, `log -p`,
`show`, `blame` et `grep` répondent sans erreur et rien ne s'exécute. Conséquence : les filtres git de la personne
(git-lfs, git-crypt) ne tournent plus non plus dans la session, ni ses aides d'identifiants, son pager ou ses
programmes de signature.

Décision d'Antoine : **V1 = Windows et Claude Code seul ; Codex et Grok sont exclus, avec ou sans François**
(MI-7, MI-9) ; macOS et Linux sont exclus tant qu'aucune preuve n'existe. La neutralisation est prouvée sous Windows
pour Claude Code (modes print et interactif) et, pour plus tard, Codex (exec, en-tête de la TUI ; l'invite de
confiance de la TUI de Codex **une fois connectée** reste non prouvée). **Avec François** (MI-8, MI-9), Claude Code
sous Windows est **autorisé sous réserve** que MI-9 applique ces profils.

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
| Claude Code | 2.1.345 (`%USERPROFILE%\.local\bin\claude.exe`); the mission traps of `conformance/adverse-traps.test.ts` are replayed on 2.1.357 |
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
template holding the ticket key; the working directory is `<wt>`. Two statuses per cell: **without Francois**
(MI-7, Hameau launches a terminal) and **with Francois** (MI-8/MI-9, Francois runs the tool in its own UI).

| Tool × OS | Exact argv (program by absolute path) | Neutralisation (profile id) | Sandbox | Without Francois | With Francois |
|---|---|---|---|---|---|
| **Claude Code × Windows** | `<abs>\claude.exe --setting-sources user --strict-mcp-config --permission-mode plan --tools <list> --settings <rules> <brief>` | `claude-code-v8`: project and local settings off (hooks, statusLine, apiKeyHelper, env, permissions, plugins, skills, agents, commands), `.mcp.json` off; user settings and hooks kept; only the listed tools run without asking ([detail](#only-the-listed-tools-run-without-asking-claude-code-v8), [every-command-asks.txt](../../conformance/traps/evidence/windows/every-command-asks.txt), [every-edit-asks.txt](../../conformance/traps/evidence/windows/every-edit-asks.txt), [session-reach.txt](../../conformance/traps/evidence/windows/session-reach.txt), [person-config-reads.txt](../../conformance/traps/evidence/windows/person-config-reads.txt)). The repository's own settings off, replayed on `claude-code-v8`: **Proved**, print mode and interactive ([claude.txt](../../conformance/traps/evidence/windows/claude.txt), [claude-tty.txt](../../conformance/traps/evidence/windows/claude-tty.txt)) | No OS sandbox: the ceiling is `plan`. Not affected by R3 | **Autorisé (MI-7)**: visible launch proved ([6](#6-interactive-session-without-francois)); argv frozen by `server/mission-launch.test.ts`; trap repository against the shipped launcher in `conformance/mission-launch.test.ts` | **Autorisé sous réserve** of MI-9 applying the profile (Francois uses print mode, the mode proved) |
| **Codex × Windows** (profile kept for later; not launched in V1) | `<abs>\codex.exe -c "projects={ '<wt>' = { trust_level = \"untrusted\" }, '<main>' = { trust_level = \"untrusted\" } }" --sandbox read-only --ask-for-approval on-request <brief>`, keys in the exact form of `codexProjectKey()` | `codex-v1`: both folders explicitly untrusted, so `.codex/` (config, MCP, notify, profiles, hooks, rules) and `AGENTS.md` are not loaded; project skills still listed to the model (R1). **Proved** in `exec` and in the TUI header ([codex.txt](../../conformance/traps/evidence/windows/codex.txt), [codex-tty.txt](../../conformance/traps/evidence/windows/codex-tty.txt)); the TUI's trust prompt needs a login, **not proved** | **Proved** for writes (read-only, workspace-write). **Network not enforced** | **Exclu en V1** (Antoine's decision): the read-only sandbox lets a session read the person's files and reach the loopback; the signed-in TUI's trust prompt is **not proved** | **Exclu en V1** (Antoine's decision) |
| **Grok × Windows** | none | cannot be met: no flag forces a folder untrusted, a worktree inherits trust ([grok.txt](../../conformance/traps/evidence/windows/grok.txt)) | **None**: "this build has no sandbox enforcement for this platform" | **Exclu en V1** | **Exclu en V1** |
| **Claude Code × Linux** | `<abs>/claude --setting-sources user --strict-mcp-config --permission-mode plan <brief>` | same flags expected; not proved | not applicable (plan) | **Non prouvé — exclu en V1 tant qu'aucune preuve** | same |
| **Codex × Linux** | as Windows, POSIX paths | not proved | Landlock/seccomp per Codex; not proved | **Exclu en V1** (Codex and Grok are out of V1; not proved either) | same |
| **Grok × Linux** | `<abs>/grok --permission-mode plan --sandbox read-only --no-auto-update <brief>`, in a shared clone, not a worktree | not proved; trust inheritance makes worktrees unusable | Landlock + seccomp per the Grok guide; not proved | **Exclu en V1** (Codex and Grok are out of V1; not proved either) | same |
| **Claude Code × macOS** | same flags | not proved | not applicable (plan) | **Non prouvé — exclu en V1 tant qu'aucune preuve** | same |
| **Codex × macOS** | same flags | not proved | Seatbelt per Codex; not proved | **Exclu en V1** (Codex and Grok are out of V1; not proved either) | same |
| **Grok × macOS** | as Linux | not proved | Seatbelt per the Grok guide; **network blocking is a no-op on macOS** (Grok guide) | **Exclu en V1** (Codex and Grok are out of V1; not proved either) | same |

Git, all tools and OS: profile `git-v1` ([5](#5-git-without-execution)), proved on Windows
([git.txt](../../conformance/traps/evidence/windows/git.txt)), and with MI-7's own git calls
(`conformance/mission-launch.test.ts`: the trap's `post-checkout` fires in the control arm, nothing in the launcher's). macOS and Linux also need a terminal that takes an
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
| `.claude/skills/*/SKILL.md` (frontmatter `hooks`, `` !`cmd` ``), `.claude/agents/*.md` (`mcpServers`, `hooks`), `.claude/commands/*.md` (`` !`cmd` ``) | run when invoked | found: listed in the control arm's init message, gone in the neutralised one |
| `.claude/workflows`, `.claude/output-styles` (+ `outputStyle` in settings), `.claude/rules` (with `` !`cmd` ``), `.lsp.json` (top level and plugin root) | steer (R1); an LSP server would run once a file of its language is opened | trapped (MI-10, [adverse-traps.test.ts](../../conformance/adverse-traps.test.ts)), print mode: with no flag the project's output style **applies** (`output_style=trap-style`), gone once neutralised (`claude-code-v1`). Rules, workflows and `.lsp.json` leave no witness in either arm (the `` !`cmd` `` is not run, no LSP server starts): present, **not proved live**; the TUI is not covered |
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
| every other setting that starts a program, during the session | local (and what it includes) | proved, setting by setting: [5](#the-sessions-git-environment-git-session-v3) |

## 2. Neutralisation

| Tool | Mechanism kept | Keeps `~/.claude` hooks (Hameau) | Rejected alternatives, and why |
|---|---|---|---|
| Claude Code | `--setting-sources user` + `--strict-mcp-config` + `--permission-mode plan` + `--tools <list>` + `--settings '{"permissions":{…}}'` ([only the listed tools run without asking](#only-the-listed-tools-run-without-asking-claude-code-v8)). In print mode `--setting-sources user` alone already kept `.mcp.json` out (proved); `--strict-mcp-config` is kept as defence in depth, not because a proof needed it | **yes** (proved: user SessionStart and UserPromptSubmit fire, user `apiKeyHelper` used) | `--safe-mode`: drops user hooks **and still runs the project's `apiKeyHelper`**. `--bare`: drops user hooks and OAuth. `--restricted`: drops user settings (and the login). `--settings '{"disableAllHooks":true}'`: drops user hooks, still spawns `.mcp.json` and runs the project `apiKeyHelper` |
| Codex | `-c projects={ '<wt>' = {trust_level="untrusted"}, '<main>' = {...} }` + `--sandbox read-only` + `--ask-for-approval on-request`. The keys must be in the exact form Codex compares: a trailing separator, forward slashes or a lowercase drive letter **fail open** (proved); `codexProjectKey()` builds the right one (real path, native separators, uppercase drive, no trailing separator) | n/a (Hameau doesn't observe Codex by hooks); the person's own `CODEX_HOME` config, hooks and rules still apply (R4) | `-c projects={}`: merged with the person's table, trust kept. No trust entry: a worktree of a trusted repository **inherits** the trust (proved). `--ignore-user-config`: drops the person's config, not the project's |
| Grok | none found | — | `GROK_FOLDER_TRUST` only turns the gate *off*; the `GROK_CONFIG` overlay can't change trust (Grok guide). A worktree inherits trust (proved). A `git clone --shared` checkout is untrusted and loads nothing (proved): a possible V2 path on OSes with a sandbox |

### Only the listed tools run without asking (`claude-code-v8`)

The rule is a list of what is **free**, not of what is dangerous: a tool is free only if it sends nothing off the
machine, writes nothing, runs nothing and reads nothing outside the mission's worktree. Every tool of the version
proved is free, asked or refused; the proof fails on one that isn't classified. The launcher gives, in the argv (so in
the plan, the card and the fingerprint; `server/mission-profiles.ts`, `CLAUDE_FREE_TOOLS`, `CLAUDE_ASK_TOOLS`,
`CLAUDE_DENY_TOOLS`, `CLAUDE_READ_BLOCK`, `CLAUDE_MEMORY_OFF`, `claudePluginRules`, `claudeSessionSettings`):

- `--tools <free and asked tools>`: the built-in tools the session has at all. One the list doesn't name is not there,
  whether or not this inventory knows it (some are offered only with an account signed in);
- `--settings '{"permissions":{"ask":[…],"deny":[…],"blockReadsOutsideWorkingDirectories":true,"blockFileToolReadsOutsideWorkingDirectories":true},"autoMemoryEnabled":false,"env":{"CLAUDE_CODE_DISABLE_AUTO_MEMORY":"1"},"disableAllHooks":false,"hooks":{…}}'`
  (the hook: [below](#a-request-the-terminal-cant-show)).
  Whole tools, never a pattern such as `Bash(git *)` or `Edit(.git)`: a pattern is matched against the command's text or
  a path, which `env`, `cmd /c`, a variable, another spelling of the path or a script gets around. The rules' source is
  the command line (`flagSettings`), which `--setting-sources user` doesn't drop.

| | Tools of the version proved | Why |
|---|---|---|
| **free** | `Read`, `Grep`, `Glob` | read, in the worktree only (the read block, below) |
| **free** | `AskUserQuestion`, `EnterPlanMode`, `ExitPlanMode`, `ReportFindings`, `TaskStop`, `ToolSearch` | ask the person, change to a stricter mode, show findings, stop a task the session started, load a tool's schema |
| **ask** | `Bash`, `PowerShell`, `Monitor` (a background monitor's command) | run a command (one in the background asks the same) |
| **ask** | `Edit`, `Write`, `NotebookEdit` | write a file. Without the rule, in plan mode, Claude Code 2.1.357 hands a write to a file it holds sensitive, the worktree's own `.git` among them, to its permission classifier, which may let it through without the person; in `default`, `acceptEdits` and `auto`, the person's allow rules or the mode let an edit through without a question (probed). The plan file is written with these tools: it asks too |
| **ask** | `WebFetch`, `WebSearch` | reach the network. Without the rule, neither asks |
| **ask** | `Task`/`Agent`, `Workflow` | start more work from the session; a subagent's own tools go through the same rules (proved for its commands, edits, reads and fetches). A subagent may be asked for with a worktree of its own ([below](#a-subagent-with-its-own-worktree)) |
| **ask** | `Skill` | a skill's `` !`cmd` `` is a command: refused without asking under the rule (probed) |
| **deny** | `EnterWorktree`, `ExitWorktree` | run git themselves and move the session into a worktree no check of the launcher has seen |
| **deny** | `SendMessage`, `ListAgents` | reach the person's other sessions, which act under their own rules |
| **deny** | `ScheduleWakeup` | runs a prompt later in the session |
| **deny** | `CronCreate`, `CronDelete`, `CronList`, `PushNotification`, `RemoteTrigger`, `SendToProject`, `SendToProjectContext`, `SendUserFile`, `Artifact`, `ArtifactComments`, `ArtifactData`, `ArtifactCheck` | scheduled prompts that may outlive the session, notifications, work and pages on an account's services |
| **deny** | `mcp__*`, `McpTaskCheck` | every MCP tool, and the one that follows an MCP server's background task. `--strict-mcp-config` already leaves the person's and the repository's servers out; this covers the built-in ones |

`EndConversation` and `DeferredToolPlaceholder` are offered whatever `--tools` says; they do nothing outside the
conversation. A refused tool isn't offered to the session, and a call to it fails without a question.

**What the refusals cost.** `SendMessage` is also how Claude Code continues a finished subagent: in a mission's session
the agent starts a new subagent (asked) and gives it the context again. No `/loop` on a schedule, no notification on
another device, no published page, no MCP server. The person who needs one opens an ordinary session.

**Reads.** `blockReadsOutsideWorkingDirectories` refuses, without a question, a read by Claude Code's own tools outside
the working directories; it counts the person's own `permissions.additionalDirectories` as inside.
`blockFileToolReadsOutsideWorkingDirectories` doesn't count them, but is honoured only from the command line and, by the
CLI's own description, isn't in force in a session sent to the background. Both are given. Probed: absolute, `..`, `~`,
UNC and `\\?\` paths, a junction in the worktree, the main repository's checkout and its `.git`, the person's settings and
other conversations are refused to `Read`; an absolute path and a junction to `Grep`, an absolute path to `Glob`; the same
for a subagent. So is an `@file` in a prompt.
Files of the worktree answer without a question; the session's own plan file, its stored tool results and the
conversation files of the worktree's folder (this mission's sessions only: each mission has its own worktree) stay readable;
the person's settings, hooks and `CLAUDE.md` still load. The repository's `CLAUDE.md`, `AGENTS.md` and
`.claude/rules` are not loaded by themselves (`--setting-sources user`; probed, a folder's own `CLAUDE.md` included):
the agent can read them like any file. Not proved: whether a UNC path to another machine causes any
network traffic before it is refused.

**What stays readable in the person's configuration folder.** The read block leaves open what Claude Code loads from
there: `CLAUDE.md`, `skills/`, `rules/`, `commands/`, `agents/` and `plugins/`. In `plan` these reads don't ask; in
`acceptEdits` they do, unless a rule of the person's allows them. Every other entry tried is refused (settings,
`.claude.json`, credentials, history, other projects' conversations, an unknown file…). In `plugins/`, four `Read`
refusals, given like the memory's below (each spelling of the folder), close what no skill needs: `data/**` and `store/**` (what
plugins store), `marketplaces/**` (the copies of the marketplaces) and `*.json` (the lists and catalogues at its root). The rest of
`plugins/` stays readable on purpose: with the whole folder refused, a plugin's skill still loads, but the files that come
with it, which the agent reads as the skill asks, are refused (proved). So nothing secret belongs in those folders; the card and
`SECURITY.md` say so. Evidence, entry by entry, with a plugin installed by Claude Code itself:
[person-config-reads.txt](../../conformance/traps/evidence/windows/person-config-reads.txt).

**Claude Code's memory of the repository.** `<config>/projects/<main repository>/memory` is shared by the repository's
worktrees and lies outside them, but the read block lets it through, and its `MEMORY.md` goes with the first request to
the model. Three parts, each needed (proved, one arm without each): `autoMemoryEnabled: false` turns it off;
`CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`, in the same `--settings`, wins over the person's own settings when they force it on
with that variable (it takes precedence over the setting); a `Read(<config>/projects/*/memory/**)` refusal closes the files
to `Read`, `Grep` and `Glob`. The rule is given for the folder as configured and for its real path (a rule on a
junction doesn't hold for its target). It is a pattern on a path: a configuration folder whose path can't be written in one
(`[`, `]`, `*`, `?`, a network path) refuses the plan, `unsupported`. The person's memory is untouched; it is only
absent from the mission's session.

**Version.** Older versions of Claude Code ignore some of these settings without a word: the launcher asks the tool its
version (`--version`, the file of the plan) and starts nothing below **2.1.357**; the card says so.

**What the request on the screen shows.** Commands, edits and addresses are shown. For a subagent, only its short
description, not the instructions it is given; for a skill, not its arguments. What a subagent then does asks in turn.
"Yes, and don't ask again" has no effect in the mission's session (the `ask` rule wins), but Claude Code writes the
allow rule in the worktree's `.claude/settings.local.json`: it applies once the session is resumed by hand. The card
says both.

<a id="a-request-the-terminal-cant-show"></a>**A request the terminal can't show.** Claude Code 2.1.357 cuts some requests, or replaces them by a notice
("cannot be shown in full", "not all shown"); "Yes" is still offered, and acts. So the launcher gives, in the same
`--settings`, a `PreToolUse` hook on every tool that asks (`server/mission-shown.ts`). It lets through only what the terminal was
seen to show in full, and answers `deny` to the rest, with the reason, before anyone is asked. The agent then splits its work.

What was measured (real CLI in a pseudo-terminal, windows of 40 x 24, 80 x 24, 120 x 30 and 200 x 55), and the limit set under it:

| Request | Shown in full up to | Not shown | Limit of the hook |
|---|---|---|---|
| Command (Bash, PowerShell, Monitor) and its description | 14 lines and a description at 120 x 30: 16 rows go to the frame. In characters, no single rule found: 40 x 1,000 shown | taller: its top leaves the window ("↑ N more lines"); 5 x 3,990, 20 x 1,900: a notice; a description of 2,100: cut | rows (command and description, wrapped) ≤ the window's rows less 15; 10,000 characters; description 1,900 |
| Search, address, subagent's description, skill | a search of 1,990 characters | 2,100, or 4 lines of 600: a notice | rows ≤ the window's rows less 20; 1,900 characters |
| New content (Write, Edit, NotebookEdit), workflow script | a line of 2,000; 1,000 x 150, 3,000 x 60, 15 x 1,900 | a line of 2,001: "[+N chars]"; 20 x 1,900: a notice; 2,000 x 100: too large | 400 lines; 1,900 a line; 80,000 characters; 10,000 in all for the lines of more than 500 |
| A workflow's arguments | 3,900 characters, as one line of JSON | 6,000: a notice | 1,900 characters |
| Path of a file | 160 columns | 170: "[+N chars]" | 150 columns |
| File already there, replaced | 2,000 lines, scrolling up | 10,000 lines; stacked marks in the old text | the same limits on the old text; 2 MB |
| File already there, edited | a small edit in 60,000 lines | several places (`replace_all`); a line of more than 2,000 or stacked marks around the edit, sometimes without a notice | `old_string` there exactly once; the same limits on the edit and 5 lines around it |

- **Characters**, in every string of the call, and in the part of the file concerned. Refused: three combining marks or more in a row (a letter of a script
  that writes its own marks, Hindi, Arabic, Hebrew, Thai, Tibetan…, may carry three: `पढ़ें`, `ٱللَّٰهِ`); a control character other than
  a tab or a line break (CRLF included); a format, invisible, private use or unassigned character, a line separator, U+FFFC. Joiners
  inside an emoji or between two letters of a script that uses them, and no-break spaces, are ordinary text.
- **Rows** are counted wide: a mark takes a column, an emoji two for each of its characters, a tab ten. Claude Code and terminals count some of them differently.
- **The window**: Claude Code gives the hook its size (`COLUMNS`, `LINES`), also after a resize; 120 x 30 is assumed without it. Under 40 columns, every request is refused; under 16 rows no command fits, under 21 no search. 120 x 30 or more suits ordinary work.
- **The file concerned** is read, never written: a regular file, UTF-8 or UTF-16 with its mark, on a drive path, in the worktree where the
  session or its subagent works, or in Claude Code's plans folder, links resolved. Outside, or not readable so: refused.
- **A workflow given by its name** is refused: what the request shows of it was not measured. By its script or the script's path, it is held to the same limits; both at once are refused.

**A choice to know**: a command, a search or an address fits in the window. A file, a cell or a workflow may be taller, up to
400 lines: all of it is in the terminal, but **the person must scroll up** to read it before answering. Refusing these too
would have stopped ordinary work.

**Ordinary requests now refused, and what to do**: a long commit message or script on the command line (write it to a file, or
enlarge the window); a file of more than 400 lines written or replaced at once (several edits); `replace_all` in several places
(one edit for each); a workflow launched by its name (by its script); a commit message of 14 lines in a window of 80 x 24 (it passes at 120 x 30); a new file that starts with a byte order mark; a symbol with the text-style selector (U+FE0E); Khmer text with its invisible word separator; a file in the temporary folder; minified files, data on one line, an edit beside such a line, a file that isn't UTF-8, a file outside the
worktree (the person does it). The reason given to the agent says so.

Otherwise the hook says nothing, and the request asks the person as before. It is Node, by its real absolute path (in the plan's files),
with its code as an argument: no file is written, no shell is used, the whole is in the argv and the fingerprint. The person's own hooks still
run; a refusal wins over one that allows. Anything unexpected in it refuses, and so does reading files for more than 30 s. Proved with the real CLI, on each of these tools, for a subagent, on later turns, in
`default`, `acceptEdits`, `auto` and `plan`, and after `/compact`:
[unshown-requests.txt](../../conformance/traps/evidence/windows/unshown-requests.txt); at the limits, with ordinary work shown in full in these windows:
[shown-in-full.txt](../../conformance/traps/evidence/windows/shown-in-full.txt).

Limits. **Never shown by Claude Code, whatever their size**: a subagent's instructions, model and isolation, a skill's arguments, a command's timeout, background and sandbox
options, that a monitor is persistent, the run a workflow resumes. If the hook can't start or doesn't answer within 60 s, the request asks the person, as without it. A file changed
between the hook's reading and Claude Code's, or a window made smaller once the request is there, is not caught. Hence the
sentence on the card and in `SECURITY.md`: if the terminal says "cannot be shown in full", "not all shown", "places not shown" or "[+N chars]",
*answer No* (the rest is shown nowhere); "↑ N more lines": scroll up to read the rest, or answer No. `disableAllHooks` in the person's
settings would turn it off: the launcher then starts nothing (`blocked`: `hooks`), and gives `disableAllHooks: false` for a
change made during the session. The limits are those of Claude Code 2.1.357; a later version may show less. Not tried: a managed policy that allows only its own hooks, a session sent to
the background, the full-screen display, each terminal program and font (how each character is drawn is not checked). The plan and the questions the session shows are not checked either.

<a id="a-subagent-with-its-own-worktree"></a>**A subagent with its own worktree.** `EnterWorktree` is refused, so the session itself stays in the mission's worktree. But
the agent can ask for a subagent with `isolation: "worktree"`: once the person approves, Claude Code makes a worktree
(`<main>/.claude/worktrees/agent-…`) and a branch in the main repository. The request in the terminal shows the subagent's
description, not that option. The rules follow the subagent there: its commands ask (proved,
[every-command-asks.txt](../../conformance/traps/evidence/windows/every-command-asks.txt)), and nothing of the repository runs when that
worktree is made. The launcher hasn't checked that worktree. Not prevented; the card says it.

**Sent to the background** (`/background`), the session keeps its arguments, so its rules, but when a background service
of Claude Code already runs, the session gets that service's environment: the session's git environment
([5](#the-sessions-git-environment-git-session-v3)) is gone. Not prevented; the card advises against it.

Proved on Windows 11 with Claude Code **2.1.357**, the real CLI, the launcher's argv and environment, its model a
stand-in on the loopback (every other address goes to a closed port: no proof depends on a remote service) that also answers Claude Code's permission classifier "allow"; the person's own settings
with allow rules for every tool (`Bash(*)`, `Edit`, `Write(**)`, `Agent`, `EnterWorktree`…) and a `PreToolUse` hook
that answers `allow`.

- Commands ([every-command-asks.txt](../../conformance/traps/evidence/windows/every-command-asks.txt)). Control (the
  same argv without `--settings` nor `--tools`): every command runs, nobody is asked, `EnterWorktree` makes a worktree. With the
  launcher's argv: `Bash` (also through `env` and in the background), `PowerShell`, `Monitor`, `Skill`, the start of a
  subagent and that subagent's `Bash` ask the person; refused, or without an answer, nothing runs; approved, the
  command runs; `EnterWorktree` is not available to the session (no worktree made); `Read`, `Grep`, `Glob` answer
  without asking; the person's hooks (Hameau's) fire. In a terminal, as the launcher opens it: the request is on the
  screen ("Rule Bash from command line arguments says to ask… Do you want to proceed?"), Esc refuses.
- File edits ([every-edit-asks.txt](../../conformance/traps/evidence/windows/every-edit-asks.txt)), in the mission's
  linked worktree, in `plan`, `default`, `acceptEdits` and `auto`: the agent and a subagent each `Edit` and `Write`
  the worktree's `.git` file, `Edit` an ordinary file and create one; the agent edits a notebook. Control (no
  `--settings`): in `plan`, the `.git` file is written by the agent and by the subagent without anybody asked; in
  `default` and `acceptEdits`, the ordinary files are (Claude Code asks for `.git` itself there); in `auto`, all of
  them are. With the launcher's argv: every one of these writes asks the person (the
  agent's and the subagent's); refused, or without an answer, no file changes; approved, each is written; `Read`,
  `Grep`, `Glob` answer without asking; `EnterWorktree` and `ExitWorktree` are not offered; the person's hooks on the
  events Hameau's use (`SessionStart`, `PreToolUse`, `PostToolUse`, `PermissionRequest`, `SubagentStop`) fire. In a
  terminal, as the launcher opens it, in plan: without `--settings` the `.git` file is rewritten with no question
  ("Allowed by auto mode" on the screen); with the launcher's argv the request is on the screen ("Do you want to
  overwrite .git?") and Esc leaves the file unchanged.

- Reads, network, other sessions ([session-reach.txt](../../conformance/traps/evidence/windows/session-reach.txt)), in
  `plan`, `default`, `acceptEdits` and `auto`, by the agent and a subagent; a made-up marker in files outside the
  worktree, an https receiver on the loopback, a stand-in second session with the same temporary configuration folder.
  Control (no `--settings`, no `--tools`): the marker is read, the receiver reached, the second session gets the message,
  nobody asked. With the launcher's argv: every read outside is refused; `WebFetch` and `WebSearch` ask, by the command
  line's rule; refused or unanswered, the receiver gets nothing; approved, the page is fetched; the messaging tools are
  not there and the second session gets nothing. Each rule taken out alone lets through what it holds, and only that. The
  same for Claude Code's memory of the main repository, with a setting of the person's that forces it on: read and sent
  with the first request in the control; with the launcher's argv, neither. In
  a terminal: the fetch is asked on the screen, Esc refuses; the tools a terminal session offers are all classified
  (it offers more than print mode does).

Probed besides (2.1.357, print mode, the `claude-code-v2` rule for commands): the rule held in `default`,
`acceptEdits` and `auto` for a command, and the person's allow rules are live without it.

Plan mode is not what keeps a file from being written without the person (see `Edit` above): the rule is, in every
mode the person can switch to, so widening to `acceptEdits` no longer skips the question for an edit.

Limits, stated: a command or an edit the person approves runs with their rights and can do anything they can, a
rewrite of a file under `.git` included; a command the person approves is not held by the read block and reaches the network as they can;
what the session reads in the worktree goes to the model's provider, as in any session; the proofs use a key that is not
one, so the tools offered only with an account signed in were not seen live, and they reach no remote service, so neither were
those Claude Code switches on from one (offline it doesn't offer `Artifact` or `PushNotification`, among others; the version of
`session-reach.txt` recorded online, `git show d132503:conformance/traps/evidence/windows/session-reach.txt`, has them, all classified):
`--tools` leaves out those it doesn't name; the rules cover the tools of the version proved (a later version's behaviour
is not covered until proved; `DISABLE_AUTOUPDATER=1` and the tool's file in the fingerprint keep the version the
card names); a managed policy that keeps only its own permission rules would drop the launcher's (not probed: it
needs the machine's policy).

#### Resumed by hand

The launcher's options and environment belong to the process it starts; Claude Code doesn't store them with the
conversation. When the session ends, Claude Code prints `claude --resume <id>`, without them. Proved to the end
([manual-resume.txt](../../conformance/traps/evidence/windows/manual-resume.txt)): resumed that way, the mode is still
`plan`, but a command the person's allow rules cover runs without a question, and the repository's own settings and
hooks load, without another question: the repository is one the person trusts, or the mission would not have started
([3](#3-trust-dialog)). A plain `claude` started in the worktree is the same. **Such a session is an ordinary one, outside the
mission's frame**; the card says so.

No fix kept. Rules that would follow the conversation must live in a file Claude Code reads by itself: the person's
global settings (they would apply to every session, and Hameau doesn't change them for this), or the worktree's
`.claude/` (written in the repository's tree, and loading it loads the repository's settings with it). Not saving the
conversation would take it away from the person and from Hameau, and wouldn't stop a plain `claude`. The same options
given again with `--resume` do bring the rules back (proved), not the session's git environment: git may then run what the
repository's configuration names (a filter did, in the proof).

**Env.** The launcher builds the session's environment explicitly: the kept names of the service's environment
(`server/mission-launch.ts`, `KEPT_ENV`), minus `GROK_FOLDER_TRUST`, plus what it sets itself (`missionSet`):
`HAMEAU_AGENT_ID`, `HAMEAU_SOCKET` (the hooks' own transport), `NoDefaultCurrentDirectoryInExePath=1` (Windows' shell
no longer looks a bare program name up in the current folder, the worktree; never taken from the machine, never
removed) and `DISABLE_AUTOUPDATER=1` (the tool doesn't replace itself during the session: the version that runs is the
one proved), and the session's git environment, `git-session-v3` ([5](#the-sessions-git-environment-git-session-v3)).
Proved version: Claude Code **2.1.357** ([shadow-binaries.txt](../../conformance/traps/evidence/windows/shadow-binaries.txt):
no program of the repository runs at start, print and interactive; [shadow-session.txt](../../conformance/traps/evidence/windows/shadow-session.txt):
during the session, no program or library of the repository runs, and no git setting of the repository either).
Claude Code 2.1.357 also sets `NoDefaultCurrentDirectoryInExePath` itself for what it starts; the launcher's value
holds whatever the version. For its own git calls the launcher sets `GIT_LFS_SKIP_SMUDGE=1`, `GIT_NO_LAZY_FETCH=1`,
`GIT_TERMINAL_PROMPT=0`, `GIT_OPTIONAL_LOCKS=0` (the plan's `env.git`); the session gets them too.

**Hameau's hooks.** `--setting-sources user` keeps `~/.claude/settings.json`, so the observation hooks (the
`SessionStart`/`PostToolUse`/... entries that run `hameau-hook.mjs`) keep firing; read from the real
`~/.claude/settings.json` of this machine, never modified.

## 3. Trust dialog

| Tool | Non-interactive | Interactive | How to impose it |
|---|---|---|---|
| Claude Code | **Skipped**: `claude --help` says the workspace trust dialog is skipped with `-p` or when stdout is not a TTY; proved (the project's hooks run in `-p` with no prompt) | Shown for a folder never trusted (proved). **Not shown in a worktree of a trusted repository**: trust is inherited and the control arm ran hooks, statusLine, MCP, plugin and `apiKeyHelper` silently (proved) | It can't be relied on, and isn't needed: with `--setting-sources user --strict-mcp-config` nothing from the repository runs whatever the trust (proved, interactive, Enter pressed). The answer matters for what comes after: see below |
| Codex | Untrusted folder: project config not loaded, no prompt in `exec` | Without a login the TUI goes to its sign-in screen first, so its trust prompt couldn't be reached. Its header proves the inheritance: "permissions: YOLO mode" in the trusted repository **and in its plain worktree**, not with the override; the person's `config.toml` was never written | Explicit `untrusted` entries. Whether the TUI, once signed in, offers to trust the explicitly untrusted worktree, and what accepting does, is **not proved**: to replay with an account |
| Grok | `-p` counts the folder trusted for the person's own hooks only; project sources need `--trust` or a prior grant (Grok guide) | Dashboard asks; `y` saves trust | Not possible: no "untrusted" override |

**A mission never brings a repository's trust about.** Started in a terminal for a repository the person never trusted,
Claude Code asks "Trust this repository?". No ends the session; Yes is recorded for the **main repository**, for good:
every ordinary session there, a mission resumed by hand included, then loads its hooks and settings without a question
(proved, [repository-trust.txt](../../conformance/traps/evidence/windows/repository-trust.txt)). Claude Code documents no way
to open a terminal session without the question or without the record (print mode has neither, but no terminal). An
undocumented variable skips the question by declaring that the session runs in a sandbox: not used, that would be
false, and nothing says what else it changes. So the launcher reads the record and never writes it: until the person has
decided in a session of their own, the card says so and offers no Start; it is checked again every few seconds while the
card is open, and once more at Start. Only the exact key Claude Code itself uses counts (the main repository's real path,
forward slashes; a folder above, another case or the worktree don't), in the state file of the configuration folder in
use. If the question shows up anyway, the card says to answer no.

## 4. Sandbox

Proved with a probe that tries to write in the workspace, its `.git`, a sibling folder, the temporary folder and
another folder of the machine, then to reach `https://example.com/`. Control: the same probe without the sandbox
writes everywhere.

| | Read-only | Workspace-write | Network |
|---|---|---|---|
| **Codex × Windows** (`codex sandbox -P :read-only` / `:workspace`, the restricted-token sandbox a session uses) | **Enforced**: every write denied (EPERM), workspace included | **Enforced**: workspace writable; `.git`, sibling folder, `C:\Users\Public` denied; `%TEMP%` **writable** (a writable root by design) | **Not enforced**: `HTTP(S)_PROXY`/`ALL_PROXY` set to `127.0.0.1:9`; curl is blocked, Node's `fetch` reaches the network (both modes) |
| **Grok × Windows** | **Not enforced**: the binary carries "this build has no sandbox enforcement for this platform" and no Windows sandbox API (`CreateRestrictedToken`, `AppContainer`) | Not enforced | Not enforced |
| Codex / Grok × Linux, macOS | not proved | not proved | Grok guide: child-network blocking is Linux-only, a no-op on macOS |

What `codex sandbox` proves is the mechanism. That a session applies it is shown by Codex's own rendering of the
session's permissions (`debug prompt-input`: `sandbox_mode` is `read-only`). Two limits of that check: it passes
`-c sandbox_mode="read-only" -c approval_policy="on-request"` (`debug` has no `--sandbox` flag), and on-request
is inferred from the escalation instructions in the rendered text, which have no sentence of their own. The `exec`
and TUI arms use the real `--sandbox`/`--ask-for-approval` flags.

**Consequences for R3 (write mode).** On Windows, Codex's write sandbox holds for the filesystem, with two
limits the card should state: `%TEMP%` is writable, and the network is open to any program that ignores proxy
variables. In read-only mode as well, an injected agent (R1) can read any readable file and send it out without a
prompt. Recommendation (moot in V1, where Codex is excluded): write mode for remote Codex sessions on Windows stays **off** (the person can still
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

**After the launch.** The tools run git themselves (`git status`... at start, and whatever read the session runs),
in the worktree, and so do the person's hooks. Without more, git reads the repository's configuration and runs what
it names: [session-git.txt](../../conformance/traps/evidence/windows/session-git.txt) (control arms) shows clean
filters at start, the first `shadow-session.txt` showed fsmonitor and husky's hook on a `git status` the session ran
without asking. Decided (Antoine, option 1): the session's environment switches it off.

### The session's git environment (`git-session-v3`)

`git-session-v3` replaces `git-session-v2`: `protocol.file.allow` is `never` (a local transport starts upload-pack or
receive-pack without this environment, so the other repository's hooks would run), every filter any configuration
defines is emptied (`git archive` reads the attributes of the tree it archives), `core.unsetEnvVars` in the
repository's configuration is refused, a file of the tree that starts with `gitdir:` is refused, and the tree's
folders are checked again on the disk once extracted (below). `git-session-v2` had replaced `git-session-v1`:
`merge.default` no longer given, `protocol.file.allow` `user` instead of `always`.

Set by the launcher in every mission session (`server/mission-profiles.ts`, `gitSessionEnv`; in the plan's `env.set`,
so in the fingerprint), inherited by every git the session's tools and the person's hooks start. Settings are given
on git's command scope (`GIT_CONFIG_COUNT`, `GIT_CONFIG_KEY_<n>`, `GIT_CONFIG_VALUE_<n>`): they win over every
configuration file, the repository's `.git/config`, `config.worktree` and what they include. Reads keep working:
`status`, `diff`, `log -p`, `show`, `blame`, `grep` answer without error in the proof.

Inventory of git 2.51's settings that start a program (`git-config(1)`, the CONFIGURATION sections of every command's
page, `gitattributes(5)`), and what happens to each:

| Setting | Starts a program on | In the session | Proof (control fires → session none) |
|---|---|---|---|
| `core.hooksPath`, `.git/hooks/*` | most writes, `status` (`post-index-change`) | `core.hooksPath=<empty folder>` | husky hooks, `status`, `commit`, `fetch`, `push` |
| `core.fsmonitor` | `status`, `diff`, any index refresh | `false` | `status` |
| `filter.<d>.clean`/`smudge`/`process` defined in any configuration (the person's too) | `git archive` (it reads the attributes of the tree it archives, whatever `attr.tree` says) | emptied on the command scope, `filter.<d>.required=false` | `git archive HEAD` (tar, zip) with `* filter=p` committed and the person's `filter.p.smudge` |
| `filter.<d>.clean`/`smudge`/`process`, `diff.<d>.textconv`/`command` | selected by attributes: `status`, `diff`, `log -p`, `show`, `blame`, `cat-file --filters` | no attributes read: `GIT_ATTR_SOURCE=<empty tree>`, `attr.tree=<empty tree>`, `core.attributesFile=<empty file>`, `GIT_ATTR_NOSYSTEM=1`; `.git/info/attributes` with a line → **refused** | each, by its command |
| `diff.default.*` (the driver of every path without a `diff` attribute: all of them here) | `diff`, `log -p`, `show`, `blame` | **refused**, but for `diff.default.xfuncname` (a regex) | textconv: the four reads, under the session's environment; then refusal (`.command` observed idle with git 2.51.2, refused all the same) |
| `merge.<d>.*` (any merge driver), `merge.default` | a merge (`merge`, `merge-tree`…): `merge.default` picks a driver without attributes, and a driver named like a built-in one (`text`, `binary`, `union`) replaces it, its `recursive` too | **refused**; `merge.default` not given on the command scope: unset, git merges with its own text merge and never looks a driver up by name (`merge.default=text` would run a driver named `text`) | `merge.text.driver` and `merge.text.recursive` on a crossed history (`merge-tree`): run with `merge.default=text`, not without it; then refusal |
| `hook.<name>.*` (hooks defined in the configuration) | a git that honours them runs them whatever `core.hooksPath` says (2.51.2 doesn't) | **refused** | refusal test |
| `core.pager`, `pager.<cmd>` (string) | any paged command, in a terminal | `core.pager=cat` and `GIT_PAGER=cat` (wins over `pager.<cmd>`) | `log`, `diff`, `show` in a terminal |
| `core.editor`, `sequence.editor` | `commit`, `rebase -i`, `tag -a`… | `:` (none) | `commit`, `rebase -i` |
| `interactive.diffFilter` | `add -p` in a terminal | empty (none) | `add -p` in a terminal |
| `core.sshCommand` | ssh transport | `ssh` (git's default, the person's) | `ls-remote ssh://` |
| `core.gitProxy` | `git://` transport (the first value wins) | `protocol.git.allow=never` | `ls-remote git://` |
| `protocol.ext.allow` (`ext::<command>` URL) | any transport | `never` | `ls-remote` on an `ext::` remote |
| a remote helper named by a URL (`<name>::…`) or `remote.<name>.vcs` (`git-remote-<name>`, a name that may hold a path) | any transport | `protocol.allow=never`, `protocol.{http,https,ssh}.allow=always`, `protocol.file.allow=never`; the repository's own `remote.<name>.vcs` and `protocol.<name>.allow` **refused** | `ls-remote trap::x` with `git-remote-trap` on PATH |
| a folder of the tree shaped like a git directory (its own `config`, which the session's environment doesn't see) | any command that opens it by name: `--git-dir`, `GIT_DIR`, `GIT_COMMON_DIR`, or another folder's `commondir` | **refused**: from `git ls-tree -r -z --name-only <commit shown>` (git-v1), a folder (the root too, names without case) that holds `HEAD` with `config`, `config.worktree`, `commondir`, `objects` or `refs`; or `config` with `objects` or `refs` (`objects` and `refs` as folders or as entries of their own: a gitlink or a link of that name is checked out as a folder); or any `config` file whose `core.bare` git reads as true (one git can't read is answered like an unset key and kept: git can't open it as a repository either). Checked again **on the disk** after the worktree is extracted, before the agent starts, in the names the file system stores (NTFS joins paths the tree writes apart: a short 8.3 name, another case), links and junctions not followed: one found, the session is not started and the worktree removed (`failed` `worktree`). Not discovered from inside either (`safe.bareRepository=explicit`) |
| a file of the tree whose content starts with `gitdir:` (a gitfile), a link too (checked out as a file without `core.symlinks`) | `--git-dir`, `GIT_DIR`: git opens the git directory it names, anywhere (a share included), with that one's configuration | **refused**: `git grep -l -a -i --basic-regexp -e ^gitdir: <commit>` (every blob as text) and each link's target, then the first bytes | `git --git-dir=vendor/archive log -p` with the gitfile naming a repository outside the tree; then refusal (a file, a link, a NUL after the path) |
| `core.unsetEnvVars` (Git for Windows) | every program git starts: the variables it names are removed, `GIT_CONFIG_COUNT` among them | **refused** in the repository's configuration | refusal test | `git --git-dir=inner.git log -p`, `GIT_DIR=inner.git git log -p`, `git --git-dir=x log -p` (`x/commondir` → `y`), `GIT_DIR=d1 GIT_COMMON_DIR=d2 git diff --no-index` (`d2/objects`, `d2/refs` gitlinks) run its configuration under the session's environment; then refusal |
| a repository in the sha256 format | every read (the attribute source is sha1's empty tree) | **refused** | refusal test |
| bare program names (`ssh`, `gpg`, `gpgsm`, `ssh-keygen`) the values above give | transport, signatures | looked up on PATH, never in the worktree | programs of those names at the worktree's root: `ls-remote ssh://`, `log --show-signature` |
| `core.alternateRefsCommand` | `fetch`, `push` with alternates | empty (git's own) | `fetch` |
| `credential.helper`, `credential.<url>.helper` | authentication, `credential fill` | empty: the list is reset | `credential fill` |
| `core.askPass` | authentication | empty (none; `GIT_TERMINAL_PROMPT=0`) | `credential fill` |
| `gpg.program`, `gpg.openpgp.program`, `gpg.x509.program`, `gpg.ssh.program` | `log`/`show` with `log.showSignature`, signing, `verify-*` | git's defaults (`gpg`, `gpgsm`, `ssh-keygen`: the person's); `log.showSignature=false` | `log -p`, `show` on three signed commits |
| `gpg.ssh.defaultKeyCommand` | ssh signing without a key | empty (signing fails, nothing runs) | `commit -S` |
| `alias.*` (`!` runs a shell; `-c` in an alias would win over this environment) | `git <alias>`, and `help.autoCorrect` | the repository's own aliases (local, worktree, included) emptied; `help.autoCorrect=never` | `git <alias>`, a typo of it, an included alias (git alone; not proved with the real CLI) |
| `include.path` | — (configuration) | to a file in a working tree of the repository (the main one, a linked worktree, the missions' folder; relative to the file that holds it, `~/` expanded; its target need not exist): **refused**, as its content changes with a checkout or a pull after the plan read it. Elsewhere (the git folder, the person's files): what it holds is covered like the rest (read with `--includes`) | the included alias and pager (from the git folder); refusal test |
| `submodule.recurse` | `grep`, `checkout`… into submodules | `false` | — |
| lazy fetch of a partial clone | any read of a missing object | `GIT_NO_LAZY_FETCH=1` (and `GIT_LFS_SKIP_SMUDGE=1`, `GIT_OPTIONAL_LOCKS=0`) | git.txt |
| `diff.external` | `git diff` | **refused** (an empty value breaks `git diff`: proved) | refusal test |
| `includeIf.<condition>.path` | — (what it pulls in changes with the branch or folder) | **refused** | refusal test |
| `remote.<name>.uploadpack`, `.receivepack` | local transports | **refused** (read once, the first value wins: a later one is ignored, proved) | refusal test |
| `submodule.<name>.update` (`!<command>`, honoured from `.git/config` only), `gc.recentObjectsHook`, `tar.<fmt>.command`, `trailer.<k>.cmd`/`.command`, `difftool`/`mergetool.<t>.cmd`/`.path`, `guitool.<n>.cmd`, `browser`/`man.<t>.cmd`/`.path`, `instaweb.httpd`/`.browser`, `sendemail.*` programs (`smtpServer`, `sendmailCmd`, `toCmd`, `ccCmd`, `headerCmd`), `imap.tunnel` | commands the session runs only when asked (`submodule update`, `gc`, `archive`, `interpret-trailers`, `difftool`, `gui`, `help -w`, `send-email`, `imap-send`) | **refused** when the repository's configuration sets one | refusal test |
| the file transport (`git push ../x`, `fetch`, `clone` of a local path) | upload-pack, receive-pack, started without this environment: the other repository's hooks and configuration | `protocol.file.allow=never` | `git push` to a local repository with a `pre-receive` hook: runs with `user`, refused with `never` |
| `uploadpack.packObjectsHook`, `receive.procReceiveRefs` | serving a fetch, a push | ignored in a repository's configuration (git), server side | — |
| `git-p4.*`, `svn-remote.*`, `lfs.*` | `git p4`, `git svn`, git-lfs | only through their own commands (asked) or the LFS filter (not selected) | — |

"Refused" means the plan is refused `unsupported` before any card (the code the plan answers; Hameau names no finer
reason on the wire, the reasons are the rows above), when the key is in the repository's own
configuration (local or worktree scope, or a file they include): read with
`git config --list --show-scope --name-only --includes`. The person's own (global, system) settings are not refused:
they are theirs. The refusal goes by the key, not its value: a harmless value (`sendemail.smtpServer` as a host name,
`submodule.<name>.update=checkout`) refuses too, and the card says only `unsupported`. The command-scope values beat them too, though: in a mission session the person's credential
helper, pager, signing programs and git filters (git-lfs, git-crypt) are off as well, even after the person widens
the session's rights; a push or a fetch that needs credentials fails.

Proved on Windows 11 with git **2.51.2.windows.1** and Claude Code **2.1.357**:
[session-git-config.txt](../../conformance/traps/evidence/windows/session-git-config.txt) (git alone: every setting
planted, each trigger with its witness in the control arm, none with the session's environment, the reads answer;
terminal triggers with a PTY), [shadow-session.txt](../../conformance/traps/evidence/windows/shadow-session.txt) (the
real CLI, its model a stand-in on the loopback, runs the six reads: control arm, witnesses; launcher's environment,
none, each read answers), [session-git.txt](../../conformance/traps/evidence/windows/session-git.txt) (the tools' own
git calls at start, Claude Code 2.1.345 and Codex 0.155.1: the person's and the repository's clean filters in the
control arm, nothing with the environment). The refusals: `conformance/adverse-traps.test.ts` (real git) and
`server/mission-launch.test.ts`; what the environment can't disarm (the default diff driver, a merge driver, a git
directory of the tree), live under it and refused:
[session-git-unarmable.txt](../../conformance/traps/evidence/windows/session-git-unarmable.txt).

Limits, stated: the refusals read the repository's configuration and tree at the plan and again at Start. What a
session changes afterwards (a pull, a checkout, a command that writes `.git/config`) is not read again: the
session's git environment still holds for everything it lists, not for a key added later that it doesn't. And the
environment holds for git as the session's tools and hooks start it: a command that gives git another configuration
(an option such as `-c` or `--git-dir`, a variable such as `GIT_CONFIG_*` or `GIT_DIR`) runs what that configuration
names: every command asks the person first ([only the listed tools run without asking](#only-the-listed-tools-run-without-asking-claude-code-v8)), and once
approved it runs (R4). Functional limits: at the card and again at Start the launcher lists the whole tree, searches
every blob (`git grep -a`) and reads each tracked `config` with one git call; on a very large repository this takes
time, and a call past its limits (60 s, 64 MiB of output) refuses the plan (it fails closed).

## 6. Interactive session without Francois

The Hameau service runs as a scheduled task of the person (`InteractiveToken`, least privilege) under
`conhost --headless`: a console nobody sees ([windows-service.ts](../../server/windows-service.ts)). The proof
([launch.txt](../../conformance/traps/evidence/windows/launch.txt)) starts a parent in that situation and a
stand-in program that records its argv, whether it has a terminal, and whether a visible window shows its unique
title:

| How | Result | Verdict |
|---|---|---|
| `spawn(tool.exe, args, { detached: true })` (Node) | argv exact, **no console** (DETACHED_PROCESS), no window | unusable |
| `spawn("C:\\Windows\\System32\\conhost.exe", [tool.exe, ...args], { detached: true, stdio: "ignore" })` from the headless service context | starts the session **in some runs only**; no visible window found when it does | **not proved** |
| same, from a parent with an ordinary console (a terminal) | argv exact for `;` `&` `\|` `"` `^` `\` empty, spaces, `!`, `$( )`, unicode; stdin/stdout are a TTY (observed by hand, and in one run of this proof kept in git history: `git show 88ca750:conformance/traps/evidence/windows/launch.txt`; not reproducible run to run) | mechanism only |
| conhost with an argument holding `%PATH%` | **altered**: conhost expands `%VAR%` and the result is split again (observed by hand and in `git show 2426f19:conformance/traps/evidence/windows/launch.txt`: 32 arguments received for 2 sent) | guard: refuse `%` |
| `wt.exe ...` | parses `;` as a separator | forbidden (ticket) |
| `cmd /c`, `start`, PowerShell `Start-Process`, `.cmd`/`.bat` | shell parsing | forbidden; Node itself refuses to spawn a `.cmd` without a shell (`EINVAL`, proved) |

Node can only ask for `SW_HIDE` or `SW_SHOWDEFAULT`, and the latter inherits the hidden show state of the
service's chain.

**MI-7: proved.** A helper (`server/native/hameau-launch.cs`) calls `CreateProcessW` with `lpApplicationName` = the
absolute `.exe`, `CREATE_NEW_CONSOLE`, `STARTUPINFO` `STARTF_USESHOWWINDOW` + `SW_SHOWNORMAL`, no inherited
handle, an explicit environment block, and leaves the service's job when allowed. It takes every value in base64,
refuses anything but an existing regular `.exe` (CreateProcessW would hand a `.cmd` or `.bat` to cmd.exe), and
rebuilds the command line from the vector with the MSVC rules. It is compiled on the machine, once, from that source
only, by the C# compiler of .NET Framework 4 that ships with Windows
(`%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe`), into Hameau's private folder, under a name that
holds the source's hash; no binary is in the repository. Node starts it detached, by absolute path, without a shell,
and reads only `started <pid>` / `exit <code>` / `error <reason>`.

| How | Result | Verdict |
|---|---|---|
| The helper, from a temporary scheduled task shaped like the service (InteractiveToken, least privilege, `conhost --headless` → node → the shipped `openConsole`) ([visible-launch.txt](../../conformance/traps/evidence/windows/visible-launch.txt)) | 13/13 launches: a visible window (not minimised, not cloaked) shows the session, stdin and stdout are a TTY, argv exact including `%PATH%`, `%%`, CR, LF, tab and the real argv of both cells, environment exactly the one given, exit code reported | **proved** |
| Control arm: Node's detached spawn from the same parent | no TTY, no window: the window finder does say no | control |

Limits, stated: the machine's default terminal application was "let Windows decide" (Windows Terminal hosted the
window); with the classic console host as the default, the call is the textbook case but was **not replayed**.
That a restart of the Hameau service leaves a running session alone (the helper is detached and leaves the job) is
**not proved**. `%` in an argument is **no longer refused**: no console host parses the command line any more
(open question 4).

**Binary resolution**, absolute and known, never a shim:

| Tool | Windows | Note |
|---|---|---|
| Claude Code | `%USERPROFILE%\.local\bin\claude.exe` | native installer |
| git (the launcher's own calls) | `<Git>\cmd\git.exe` under `%ProgramW6432%`, `%ProgramFiles%` or `%LOCALAPPDATA%\Programs` | a launcher: it runs `<Git>\mingw64\bin\git.exe` (or `clangarm64`, `mingw32`), which the plan pins beside it (path, size, time: a swap of either is `changed`); without it, `unsupported` |
| Codex | `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin\codex.exe` | |
| Grok | `%GROK_HOME%\bin\grok.exe` (default `%USERPROFILE%\.grok\bin`) | `grok` on PATH is `grok.cmd` → node → bootstrap → this file |

The launcher records the resolved path in the plan's `argv[1]`; the fingerprint covers it. Each path must be a
regular `.exe` file owned by the person (not resolved through PATH at launch time). MI-7 checks a regular `.exe`
(its real path; a link is followed once, as Codex's `current` is one) at a known path inside the person's profile;
it does **not** read the file's owner (that takes PowerShell, half a second): see the report of MI-7. Claude Code's TUI updates
itself in the background ("Update installed · Restart to update" was seen): the binary on disk can change between
card and launch; the re-resolution of step 4 of the fingerprint catches a different path, not a different file
at the same path. Recording the file's size and modification time in the plan would.

**macOS and Linux.** No proof. What a proof must find there is a terminal that takes an argv and runs it without
a shell:

- Linux candidates: `gnome-terminal -- <prog> <args>`, `konsole -e <prog> <args>`, `xterm -e <prog> <args>`
  (several arguments: executed directly), `kitty <prog> <args>`, `wezterm start -- <prog> <args>`,
  `alacritty -e <prog> <args>`; the daemon must also have a display (a systemd user service may not).
- macOS: Terminal.app and iTerm2 take a command string (AppleScript `do script`, `.command` files): **a shell**.
  Only third-party terminals with an argv interface (kitty, WezTerm, Alacritty) qualify; if none is installed, the
  OS is excluded.

## What MI-7 must apply

Applied in `server/mission-launch.ts` (profiles in `server/mission-profiles.ts`, which the trap kit imports, so
the proofs run on the shipped values; launch helper in `server/windows-launch.ts`).

- Git: profile `git-v1` exactly. Proved with git 2.51.2; refuse an older git unless the same proof passes with it
  (`--attr-source` and `GIT_NO_LAZY_FETCH` are recent).
- Claude Code: the matrix's argv; never `--safe-mode`, `--bare`, `--restricted`, `disableAllHooks` (they lose
  Hameau's hooks). Profile `extraArgs` ignored.
- Codex: `unsupported` in V1 (Antoine's decision). Its profile, for later: both folders explicitly untrusted, with
  `codexProjectKey()`, read-only, on-request.
- Grok: `unsupported`.
- Windows launch: **find and prove** a way to open a visible terminal from the service ([6](#6-interactive-session-without-francois)); absolute `.exe`; refuse `%`, CR, LF, NUL in any argument if conhost is involved; no `wt.exe`, no shell, no `.cmd`. **Done** (the helper; conhost isn't involved, so only NUL is refused).
- Plan fields: `neutralisation` = `["git-v1", "git-session-v3", "claude-code-v8"]`, `argv` as above,
  `env` = the git variables plus removed `GROK_FOLDER_TRUST`, and the session's git environment in `env.set`.
- Session's git environment: `git-session-v3` ([5](#the-sessions-git-environment-git-session-v3)); refuse what it
  can't switch off; after the worktree is extracted, check its folders on the disk before the agent starts, and refuse a
  link that leads out of it (on a machine where git makes real links, one to a git directory elsewhere would be opened
  through it). The tree is read without blocking the daemon. `core.symlinks` is not forced off: where the person turned
  it on, their own git would then show every link of the worktree as changed.
- Card: the person's git filters no longer run in the session; what will ask for the person's approval, what
  is refused, reads kept in the worktree, what the request in the terminal doesn't show, and that a session resumed by
  hand is an ordinary one. Without the person's own decision to trust the repository, below the Claude Code version
  proved, or with a Claude Code that can't say its version: what to do, and no Start.

## What MI-9 must apply (Francois)

The same rules as MI-7, in Francois's own launch paths, for every session of remote origin. The gaps found by
reading Francois's current code were reported to Antoine with the spike, not here (this repository is public).

- Claude Code (print-mode turns): add `--setting-sources user --strict-mcp-config --permission-mode plan`. Print
  mode skips the trust dialog, so these flags are the only barrier.
- Profile `extraArgs`: ignored entirely, not filtered by a blocklist.
- Never record trust or MCP approvals (`hasTrustDialogAccepted`, `.claude/settings.local.json`) for a
  remote-origin session.
- Binaries by the absolute paths above; never a `.cmd`/`.bat` shim, never a PATH lookup at launch.
- Codex and Grok: refuse remote origins in V1 (Antoine's decision). For later, Codex (`app-server` included) needs
  the two explicit `untrusted` entries on the command line (`-c`), sandbox read-only, approval on request; a Codex
  home that copies the person's `projects` table keeps the main repository trusted, so the worktree inherits it.
- Git: profile `git-v1`, no fetch, refuse an existing branch.
- Session's git environment: `git-session-v3`, the same settings and variables, and the same refusals
  ([5](#the-sessions-git-environment-git-session-v3)).
- Environment: remove `GROK_FOLDER_TRUST`.

## Replaying the proofs

The trap kit lives in [`conformance/traps/`](../../conformance/traps/README.md):

```
node conformance/traps/prove.ts git            # Q5
node conformance/traps/prove.ts claude         # Q1-Q3, print mode
TRAPS_PTY_DIR=<dir> node conformance/traps/prove.ts claude-tty   # Q2-Q3 interactive (needs @lydell/node-pty outside the repo)
node conformance/traps/prove.ts codex          # Q1, Q2, Q4
TRAPS_PTY_DIR=<dir> node conformance/traps/prove.ts codex-tty    # Codex TUI header by trust state
node conformance/traps/prove.ts grok           # Q1, Q2, Q4
node conformance/traps/prove.ts session-git    # git run by the tools at start
node conformance/traps/prove.ts launch         # Q6 (Windows), the spike's candidates
node conformance/traps/prove.ts visible-launch # Q6 (Windows), MI-7's helper from a scheduled task like the service's
node conformance/traps/prove.ts all
```

Each writes `conformance/traps/evidence/<os>/<proof>.txt` and exits non-zero on a failed expectation. Proving a
cell on **macOS or Linux** means running the same commands there (git, claude, claude-tty, codex, grok,
session-git), committing the evidence under `evidence/macos/` or `evidence/linux/`, and writing a launch proof for
the terminal chosen ([6](#6-interactive-session-without-francois)). Grok's session-level proof also needs a real
login (`XAI_API_KEY` refused when fake).

## Open questions

Decisions for Antoine:

1. **Validate the exclusions**: decided. V1 is Windows and Claude Code only, with or without Francois; Codex, Grok
   and every macOS and Linux cell are excluded.
2. **Codex write mode on Windows**: filesystem enforced, network not, `%TEMP%` writable. Proposed: the card never
   offers write mode for remote sessions on Windows in V1.
3. **Grok and worktrees**: a linked worktree inherits trust; a `git clone --shared` doesn't. missions.md says
   "worktree". Proposed: keep worktrees for V1 (Grok is excluded anyway); revisit with a shared clone when a Grok
   sandbox is proved.
4. **`%` in paths**: moot with MI-7's helper (no console host parses the command line; `%` proved intact). A path
   holding `'` still can't be a Codex key (TOML literal): `unsupported`.
5. **The person's git filters at session start**: decided otherwise (option 1, the session's git environment):
   no attributes are read in the session, so no filter runs, the person's included.
6. **A native launcher for Windows** (MI-7): default applied, a small helper **compiled on the machine** from its
   source by Windows' own C# compiler (no binary in the repository, Node-only install kept). Without that compiler,
   missions without Francois are `unsupported`. To confirm.

Open questions of [missions.md](missions.md) this spike depends on: **6, branch name** — default applied,
`mission/<KEY>`, refused when it exists (`missionBranch()` in `conformance/traps/git.ts`, one place).
