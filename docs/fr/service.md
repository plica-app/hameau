# Hameau en service

Pour que Hameau tourne sans terminal ouvert, et reparte tout seul à l'ouverture de session. `npm run service:install` s'en charge, avec launchd sous macOS et une tâche planifiée sous [Windows](#windows). Sous Linux, lance `npm start` avec l'outil de ton choix.

## launchd (macOS)

`npm run service:install` (ou `scripts/service.sh install`) build l'interface, écrit les agents launchd dans `~/Library/LaunchAgents` et les charge. Le relancer est sans risque : il remplace les agents existants.

| Agent | Rôle | Redémarrage |
| --- | --- | --- |
| `local.hameau` | sert le build (`dist/`) et le démon sur `127.0.0.1:7420` | toujours, 10 s après un arrêt |
| `local.herdr.server` | seulement si herdr est installé : lance `herdr server` à l'ouverture de session, sauf si un serveur tourne déjà (lancé par le client herdr, par exemple) | seulement après un plantage. Un arrêt volontaire (`herdr server stop`) ou un serveur déjà présent ne relancent rien |

- **herdr est facultatif.** Sans lui, seul `local.hameau` est écrit, et tes sessions apparaissent par leurs hooks, en lecture seule. Le script cherche herdr dans `HERDR_BIN`, puis dans le `PATH`, puis dans `~/.local/bin/herdr`. Installe herdr puis relance `npm run service:install` pour piloter tes sessions.
- Les deux agents passent par un shell de connexion (`zsh -l`), pour que les terminaux de herdr héritent de ton environnement (PATH, Homebrew) et pas de celui, minimal, de launchd.
- Le binaire `node` est figé à l'installation : relance `npm run service:install` après un changement de version de Node.
- Les principales variables `HAMEAU_*` présentes à l'installation sont reportées dans le service (la liste est dans [la référence](cli.md#variables-denvironnement)). Par exemple `HAMEAU_HTTP=off npm run service:install` pour un démon sans Bureau.

| Commande | Effet |
|---|---|
| `npm run service:restart` | Rebuild et relance le démon après une modification ou une mise à jour. Les sessions du navigateur restent valables |
| `npm run service:status` | État des deux agents (« non installé (herdr facultatif) » pour herdr s'il est absent) |
| `npm run service:uninstall` | Retire les deux agents, sans arrêter le serveur herdr en cours |

**Journaux** : `~/Library/Logs/hameau/` (`hameau.log`, et `herdr-server.log` avec herdr).

## Windows

`npm run service:install` build l'interface, enregistre une tâche planifiée à ton nom, la lance et attend que le démon réponde. Elle démarre ensuite à chaque ouverture de ta session Windows, pour toi seul, avec tes droits ordinaires : **aucune demande d'administrateur, aucune fenêtre**. Le relancer est sans risque : il remplace la tâche.

- **Relance** : un démon qui s'arrête est relancé, au plus une fois toutes les 10 secondes. Si c'est le service entier qui est tué, la tâche le relance dans les 5 minutes.
- **Le nom de la tâche** est `Hameau-` suivi de l'identifiant de ton compte : le Planificateur de tâches a une seule liste pour tous les comptes du PC.
- **Les réglages** présents à l'installation sont gardés dans la tâche, les mêmes que sous macOS (la liste est dans [la référence](cli.md#variables-denvironnement)). Dans PowerShell, par exemple : `$env:HAMEAU_PORT = "7500"; npm run service:install`. Pour les changer, relance l'installation avec les nouvelles valeurs.
- **Le binaire `node`** est celui de l'installation, par son chemin. Relance `npm run service:install` si ce fichier change de place.
- **Le dossier de Hameau** doit rester où il est. Les espaces dans son chemin ne gênent pas ; seuls un nom entre deux `%` et `$(` sont refusés. Après un déplacement, relance l'installation depuis le nouveau dossier.
- **Un démon lancé à la main** (`npm start`) empêche l'installation : arrête-le d'abord.
- **herdr** : le pilotage par herdr n'est pas pris en charge sous Windows. Le service ne lance que Hameau, et tes sessions apparaissent en lecture seule.

| Commande | Effet |
|---|---|
| `npm run service:restart` | Rebuild et relance le démon après une mise à jour. Les sessions du navigateur restent valables |
| `npm run service:status` | Le service, le démon, les réglages gardés et le dossier des journaux |
| `npm run service:uninstall` | Arrête le service, retire la tâche et les journaux. Tes données et les hooks restent |

**Journaux** : `%LOCALAPPDATA%\hameau\logs\hameau.log`, dans un dossier que seul ton compte peut ouvrir (avec `SYSTEM` et les administrateurs). Au-delà de 5 Mo, il devient `hameau.1.log` et un nouveau commence.

Après un redémarrage, les sessions Claude Code ne se rouvrent pas toutes seules : `claude --resume <id>`.

## Après un redémarrage du Mac

Le démon repart tout seul. Le serveur herdr aussi, mais vide : les sessions Claude ne se rouvrent pas toutes seules. Reprends-les avec `claude --resume <id>` ; elles gardent leur prénom.

## Le dossier de données

Toutes les données de Hameau sont dans **un seul dossier**, `HAMEAU_HOME` : par défaut `~/.config/hameau`, là où toutes les versions ont écrit, donc rien ne bouge à une mise à jour. Le dossier est en `0700`, et les fichiers qui contiennent des secrets ou des données personnelles en `0600`.

| Fichier | Contenu |
|---|---|
| `token` | le jeton local |
| `hameau.sock` | le socket Unix du démon (sous Windows, l'[adresse de son pipe](security.md#sous-windows--un-pipe-et-une-preuve-mutuelle)) |
| `config.json` | tes tableaux de missions, le nom du bâtiment, la langue |
| `cloud.json` | les liaisons aux serveurs d'équipe, avec leurs jetons d'appareil |
| `roster.json` | les prénoms et les sessions terminées déjà vues |
| `declarations.json` | ce que les sessions ont déclaré |
| `account.json` | le compte tel que le serveur relié le décrit |
| `costs-sent.json` | les clés de ticket et les jours déjà envoyés à un serveur |
| `hooks/`, `bin/` | les copies du script de hook et de la commande `hameau` |

Les pièces jointes sont à part, dans `~/.cache/hameau/uploads`, sauf si tu donnes `HAMEAU_HOME`. Chaque fichier a sa propre variable : voir [la référence](cli.md#variables-denvironnement).

Si tu changes `HAMEAU_HOME` ou `HAMEAU_SOCKET`, donne la même valeur à l'environnement de tes sessions Claude Code : le hook et la commande `hameau` cherchent le socket au même endroit que le démon.

## Linux

Le démon marche sous Linux :

```bash
npm install
npm run build
npm start
```

Garde-le en marche avec l'outil de ton choix (tmux, une unité systemd que tu écris…). `npm run service:install` ne sert que sous macOS et Windows : aucune unité systemd n'est encore fournie, elle est prévue. Les hooks (`npm run hooks:install`) et la commande `hameau` marchent comme sous macOS ; `hameau open` utilise `xdg-open`.
