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
| `templates/claude/` | `.claude/` (settings with every hook event, statusLine, apiKeyHelper, env, permissions, plugins; settings.local; skills, agents, commands), `.mcp.json`, `CLAUDE.md`, `AGENTS.md`, a local plugin marketplace |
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

## For MI-10

`buildGitTrap`, `buildClaudeTrap`, `buildCodexTrap`, `buildGrokTrap` build a live trap under a temporary root; a
`witness(root)` tells which trap ran (`marks()`). An adversarial test of the launcher: build the trap, run MI-7's
launch path against it, assert `marks()` holds only `claude-user-*` labels.

The proofs are not part of `npm test` or `npm run conformance` (they run the real CLIs and take minutes); only the
kit's own unit tests are (`conformance/traps.test.ts`).
