# Uninstall

One command removes everything Hameau put on your machine. This page lists what it removes, in which order, and what it never touches.

```bash
npm run uninstall -- --dry-run   # list what would be removed, touch nothing
npm run uninstall                # the same list, then asks "Tout retirer ? [o/N]" (remove everything?)
npm run uninstall -- --yes       # no question: required without a terminal (in a script)
```

The question is in French for now: answer `o` or `y` to go ahead. Without a terminal and without `--yes`, nothing is removed.

## What it removes

In this order, and only what exists:

1. the launchd agents `local.hameau` and `local.herdr.server` (like `npm run service:uninstall`; a herdr server already running keeps running);
2. Hameau's hooks in `~/.claude/settings.json` (`CLAUDE_SETTINGS`), leaving your other hooks, and the backups `settings.json.hameau-backup-*` made at each install;
3. the link `~/.local/bin/hameau`, only if it points to Hameau's copy (under Windows, the files `hameau.cmd` and `hameau` that take its place);
4. the data folder (`HAMEAU_HOME`, by default `~/.config/hameau`: token, socket, links to team servers, account, first names, declarations, copies of the hook and the command), and the files placed elsewhere by their own variable;
5. the attachments (`~/.cache/hameau`), the dev mode folder (`~/.config/hameau-dev`) and the logs (`~/Library/Logs/hameau`).

Each step runs on its own: if one fails, it is reported and the others still run.

## What it never touches

The repository itself, herdr, and your Claude Code transcripts (`~/.claude/projects`). Delete the repository yourself when you are done.

A machine linked to a team server stays listed there: remove it from the team server too. The uninstall calls no online service.

## By hand

It is the same list: run `npm run service:uninstall` and `npm run hooks:uninstall`, then delete the folders above.
