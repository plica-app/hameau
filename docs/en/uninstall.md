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

1. the launchd agents `local.hameau` and `local.herdr.server` (like `npm run service:uninstall`; a herdr server already running keeps running). On Windows, the scheduled task and what it started;
2. Hameau's hooks in `~/.claude/settings.json` (`CLAUDE_SETTINGS`) and in the [other accounts](cli.md#several-claude-accounts) you installed them in, leaving your other hooks, and the backups `settings.json.hameau-backup-*` made at each install;
3. the link `~/.local/bin/hameau`, only if it points to Hameau's copy (under Windows, the files `hameau.cmd` and `hameau` that take its place);
4. the data folder (`HAMEAU_HOME`, by default `~/.config/hameau`: token, socket, links to team servers, account, first names, declarations, copies of the hook and the command), and the files placed elsewhere by their own variable;
5. the attachments (`~/.cache/hameau`), the dev mode folder (`~/.config/hameau-dev`) and the logs (`~/Library/Logs/hameau`, or `%LOCALAPPDATA%\hameau` on Windows).

Each step runs on its own: if one fails, it is reported and the others still run. On Windows, if a daemon started by hand still runs once the service is gone, the uninstall stops there: close it (Ctrl+C in its terminal) and run the uninstall again. A folder you added to your `PATH` for the `hameau` command is yours to remove; the uninstall reminds you.

## What it never touches

The repository itself, herdr, and your Claude Code transcripts (`~/.claude/projects`, or another account's `projects` folder). If another application copied the hooks to a folder you didn't name, the uninstall says so and gives the command that removes them. Delete the repository yourself when you are done.

A machine linked to a team server stays listed there: remove it from the team server too. The uninstall calls no online service.

## By hand

It is the same list: run `npm run service:uninstall` and `npm run hooks:uninstall`, then delete the folders above.
