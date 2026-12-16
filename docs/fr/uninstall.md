# Tout désinstaller

Une commande retire tout ce que Hameau a posé sur la machine. Elle montre d'abord la liste, puis demande confirmation.

```bash
npm run uninstall -- --dry-run   # la liste de ce qui serait retiré, sans rien toucher
npm run uninstall                # la même liste, puis « Tout retirer ? [o/N] »
npm run uninstall -- --yes       # sans question : obligatoire hors terminal (script)
```

## Ce qui est retiré

Dans l'ordre, et seulement ce qui existe :

1. les services launchd `local.hameau` et `local.herdr.server` (comme `npm run service:uninstall` ; le serveur herdr déjà lancé continue de tourner). Sous Windows, la tâche planifiée et ce qu'elle a lancé ;
2. les hooks de Hameau dans `~/.claude/settings.json` (`CLAUDE_SETTINGS`) et dans les [autres comptes](cli.md#plusieurs-comptes-claude) où tu les as installés, les autres hooks restent, et les sauvegardes `settings.json.hameau-backup-*` faites à chaque installation ;
3. le lien `~/.local/bin/hameau`, seulement s'il pointe vers la copie de Hameau (sous Windows, les fichiers `hameau.cmd` et `hameau` qui le remplacent) ;
4. le dossier de données (`HAMEAU_HOME`, par défaut `~/.config/hameau` : jeton, socket, liaisons aux serveurs d'équipe, prénoms, déclarations, `account.json`, copies du hook et de la commande) et les fichiers placés ailleurs par leur propre variable ;
5. les pièces jointes (`~/.cache/hameau`), le dossier du mode dev (`~/.config/hameau-dev`), les journaux (`~/Library/Logs/hameau`, ou `%LOCALAPPDATA%\hameau` sous Windows).

Une étape qui échoue est signalée ; les autres continuent. Sous Windows, si un démon lancé à la main tourne encore une fois le service retiré, la désinstallation s'arrête là : ferme-le (Ctrl+C dans son terminal) et relance-la. Un dossier que tu as ajouté à ton `PATH` pour la commande `hameau` reste à retirer toi-même ; elle te le rappelle.

## Ce qui reste

Jamais le dépôt lui-même, herdr, ni tes transcripts Claude Code (`~/.claude/projects`, ou le dossier `projects` d'un autre compte). Si une autre application a copié les hooks dans un dossier que tu n'as pas nommé, la commande le dit et donne celle qui les retire.

Une machine reliée à un serveur d'équipe y reste listée : retire-la depuis le serveur d'équipe. La désinstallation n'appelle aucun service en ligne.

## À la main

C'est la même liste :

```bash
npm run service:uninstall
npm run hooks:uninstall
```

puis supprime les dossiers ci-dessus. Le dépôt, enfin, se supprime comme n'importe quel dossier.
