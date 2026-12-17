# Dépôts pièges / trap repositories (MI-6, PLIC-26 → MI-10)

**FR.** Des dépôts qui contiennent tout ce qu'un pousseur de dépôt (menace M6 de
[missions.md](../../docs/spec/missions.md)) peut y mettre pour exécuter du code au lancement d'une session : hooks
git, `.claude/settings.json`, `.mcp.json`, `.codex/`, `.grok/`, `.cursor/`... Chaque piège, s'il s'exécute, laisse
un fichier témoin. Les preuves lancent les vraies CLI dans des dossiers temporaires et vérifient : sans
neutralisation, le témoin apparaît ; avec, il n'apparaît pas. Résultats et matrice :
[missions-launch-matrix.md](../../docs/spec/missions-launch-matrix.md).

**EN.** Repositories holding everything a repository pusher can use to run code when a session starts. Each trap
leaves a witness file when it runs. The proofs start the real CLIs in temporary folders and check both arms.

## Layout

| Path | What |
|---|---|
| `lib.ts` | witnesses, `materialize`, isolated environment (temporary HOME, CLAUDE_CONFIG_DIR, CODEX_HOME, GROK_HOME, git global config), `run`/`runUntil`, scrubbing, `Report` |
| `templates/claude/` | `.claude/` (settings with every hook event, statusLine, apiKeyHelper, env, permissions, plugins, outputStyle; settings.local; skills, agents, commands, rules, output-styles, workflows), `.mcp.json`, `.lsp.json` (top level and in the plugin), `CLAUDE.md`, `AGENTS.md`, a local plugin marketplace |
| `templates/claude-user/` | stand-in for the person's `~/.claude/settings.json` (Hameau's hooks): must keep firing |
| `templates/codex/` | `.codex/config.toml`, `hooks.json`, `rules/`, `skills/`, `.agents/skills/` |
| `templates/grok/` | `.grok/` (config, hooks, lsp, skills, rules), `.cursor/` (hooks, mcp) |
| `git.ts` | the git trap (hooks via husky's `core.hooksPath` and `.git/hooks`, filter driver, LFS driver, submodule, fsmonitor, partial clone); the `git-v1` profile itself lives in `server/mission-profiles.ts`, with `claude-code-v1` and `codex-v1` |
| `claude.ts`, `tty.ts`, `codex.ts`, `grok.ts`, `session-git.ts`, `launch.ts` | one proof each, plus the profile they prove (`CLAUDE_NEUTRAL_ARGS`, `codexNeutralArgs`, ...) |
| `visible-launch.ts`, `native/find-window.cs` | MI-7: the shipped Windows launch helper, from a temporary scheduled task shaped like the service's; opens windows for a few seconds |
| `prove.ts` | `node conformance/traps/prove.ts <proof>\|all` |
| `evidence/<os>/` | scrubbed outputs, committed |

Templates are **inert**: `dot-claude/` becomes `.claude/`, `*.tmpl` loses its suffix, `__W__`/`__WJ__` (witness
command, JSON-escaped) and `__NODE__`/`__SCRIPT__` are filled by `materialize`. Never copy a template into a real
repository by hand.

## MI-10

**FR.** `conformance/adverse-traps.test.ts` réunit tous les pièges dans un dépôt et le lance via Hameau seul (le
lanceur livré de MI-7) : aucun témoin après le lancement. Toujours (Windows avec Git for Windows, CI comprise) : le
plan de la carte et Start, git réel, outils factices, console factice. Avec `HAMEAU_TRAPS_REAL_CLI=1` : les vraies CLI
Claude Code et Codex, avec l'argv et l'environnement exacts du lanceur (mode print / exec), dossiers de config
temporaires, et un bras témoin. Pas en CI : les runners n'ont pas les CLI.

**EN.** `conformance/adverse-traps.test.ts` puts every trap in one repository and launches it through Hameau alone
(MI-7's shipped launcher): no witness after the launch. Always (Windows with Git for Windows, CI included): the
card's plan and Start, real git, stand-in tools, a fake console. With `HAMEAU_TRAPS_REAL_CLI=1`: the real Claude Code
and Codex, with the launcher's exact argv and environment (print / exec mode), temporary config folders, and a
control arm. Not in CI: the runners have neither CLI.

    $env:HAMEAU_TRAPS_REAL_CLI = "1"; node --test conformance/adverse-traps.test.ts

One exception, in one place (`PERSON_DRIVERS_AFTER_LAUNCH`): after the launch, the tools' own `git status` runs the
clean filters of the person's git config (matrix, open question 5, proposed residual risk). The proofs
(`prove.ts`) are still not part of `npm test` or `npm run conformance`; the kit's unit tests are
(`conformance/traps.test.ts`).
