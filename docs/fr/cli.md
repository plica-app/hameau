# Référence

Tout ce qui se tape : la commande `hameau`, les scripts npm du dépôt, les variables d'environnement, et le mode dev. Chaque commande ici existe dans `hooks/hameau`, `server/cli.ts` ou `package.json`.

## La commande `hameau`

Installée avec les hooks (`npm run hooks:install`). Elle ne parle qu'au socket Unix du démon : aucun jeton ne circule, et rien ne part sur le port TCP. Si le démon ne répond pas, elle dit « Hameau ne répond pas (socket …) : lancez-le ou mettez-le à jour ».

| Sous-commande | Ce qu'elle fait |
|---|---|
| `hameau mission [options]` | Déclare ce que fait la session : voir les options plus bas |
| `hameau mission clear` | Oublie la mission de la session |
| `hameau forget` | Oublie tout ce que la session a déclaré |
| `hameau whoami` | Affiche l'identifiant de la session (`CLAUDE_CODE_SESSION_ID`) |
| `hameau open` | Ouvre le Bureau dans le navigateur, avec un code à usage unique |
| `hameau status [--json]` | Le démon tourne-t-il ? Voir plus bas |
| `hameau link <url> --include <dossier> …` | Relie la machine à un serveur d'équipe : voir plus bas |
| `hameau missions [status\|enable\|disable\|off\|resume]` | Missions acceptées ou non, par serveur relié, et interrupteur d'urgence : voir plus bas |
| `hameau` (sans argument) | Affiche l'aide |

### `hameau mission`

| Option | Clé déclarée |
|---|---|
| `--title <texte>` | titre de la mission |
| `--status <texte>` | statut de la mission, dans tes mots (« en recette ») |
| `--link <url>` | lien de la mission (ticket, pull request) |
| `--field "Clé=Valeur"` | un champ en plus ; répétable |
| `--role orchestrator` ou `--role agent` | rôle |
| `--team <nom>` | équipe |
| `--control piloted`, `observed` ou `free` | mode de contrôle |
| `--manager <id de session>` | l'orchestrateur qui pilote cette session |
| `--session <id>` | déclarer pour une autre session que la sienne |

Sans `CLAUDE_CODE_SESSION_ID` ni `--session`, la commande refuse : « pas de session : lance-le depuis Claude Code, ou passe `--session <id>` ». Voir [Brancher un flux agentique](declare.md).

### `hameau status`

Affiche le socket, les versions du démon et du protocole, le Bureau (son adresse, ou « coupé » en mode socket seul), herdr (connecté ou absent), les hooks (installés, absents ou script ancien), les agents par statut et les serveurs reliés.

- `--json` : la réponse brute de `GET /api/status` (voir [la spec](../spec/local-api.md#get-apistatus)).
- Code de sortie **1** si le démon ne répond pas ; avec `--json`, il écrit alors `{"hameau":false,"socket":"…"}`.

`npm run status` fait la même chose sans que la commande soit installée.

### `hameau link`

```bash
hameau link https://equipe.example --include ~/dev/mon-projet [--include ~/code/autre] [--exclude ~/dev/mon-projet/rh] [--name "Le grenier"]
```

L'adresse et au moins un `--include` sont obligatoires : Hameau ne connaît aucun serveur par défaut. La commande affiche un code et la page où le saisir, puis attend la confirmation (Ctrl-C arrête d'attendre ; la liaison continue dans le Bureau). Voir [Serveur d'équipe](team-server.md#relier-une-machine).

### `hameau missions`

Les [missions](../spec/missions.md) sont désactivées sur chaque serveur relié, ancien ou nouveau, tant que tu ne les acceptes pas sur cette machine. Aucune mission n'est encore récupérée ni lancée par cette version : seul le réglage local et l'annonce des dossiers existent.

| Commande | Ce qu'elle fait |
|---|---|
| `hameau missions` ou `hameau missions status` | L'interrupteur d'urgence, et pour chaque serveur relié : missions acceptées ou refusées |
| `hameau missions enable <serveur>` | Affiche ce qu'accepter implique (ce qui sort de la machine, ce qu'une demande peut faire, les risques R1 à R4) et attend que tu tapes « oui ». Seulement dans un terminal : sans terminal, la commande refuse. Jamais sur un serveur en `http://`, même local |
| `hameau missions disable <serveur>` | Ne plus accepter les missions de ce serveur : ce qui lui avait été annoncé est retiré |
| `hameau missions off` | Interrupteur d'urgence : missions coupées sur tous les serveurs d'un coup |
| `hameau missions resume` | Relâche l'interrupteur. Aucun serveur n'est rallumé : `enable`, un par un |

`<serveur>` est l'adresse que montre `hameau status`. Les dossiers autorisés (libellé, préfixes de tickets, outils) et les limites locales se règlent dans le Bureau : Réglages, Mes villages.

## Les scripts npm

À lancer depuis le dossier du dépôt.

| Script | Ce qu'il fait |
|---|---|
| `npm start` | Lance le démon au premier plan (sert `dist/`, à construire avant avec `npm run build`) |
| `npm run build` | Construit l'interface dans `dist/` |
| `npm run open` | Ouvre le Bureau ; `npm run open -- --print` affiche l'adresse à usage unique au lieu de l'ouvrir |
| `npm run status` | Comme `hameau status` |
| `npm run service:install` | Build, puis installe et lance le service : agents launchd sous macOS, tâche planifiée sous Windows (voir [Hameau en service](service.md)) |
| `npm run service:restart` | Rebuild et relance le démon |
| `npm run service:status` | État du service |
| `npm run service:uninstall` | Retire le service (le serveur herdr déjà lancé continue) |
| `npm run hooks:install` | Installe le hook dans `~/.claude/settings.json` (sauvegarde avant), et la commande `hameau` |
| `npm run hooks:uninstall` | Retire les hooks de Hameau, partout où cette commande les a installés, sans toucher aux autres |
| `npm run hooks:status` | Hooks installés ou non, dossier par dossier |
| `npm run hooks:install -- <dossier> …` | La même chose pour d'autres comptes Claude ; `hooks:uninstall` et `hooks:status` prennent aussi des dossiers. Voir [Plusieurs comptes Claude](#plusieurs-comptes-claude) |
| `npm run village:login -- <url> "nom" --include <dossier>` | Relie la machine à un serveur d'équipe (comme `hameau link`) |
| `npm run village:status` | Liste les liaisons : identifiant, adresse, nom du bâtiment, dossiers |
| `npm run village:logout -- [id]` | Retire une liaison, ou toutes sans identifiant |
| `npm run token:rotate` | Nouveau jeton local : déconnecte tous les navigateurs |
| `npm run uninstall` | Retire tout ce que Hameau a posé (voir [Tout désinstaller](uninstall.md)) |
| `npm run dev` | Mode dev, voir [plus bas](#le-mode-dev) |
| `npm test`, `npm run typecheck` | Tests et vérification des types |
| `npm run spec:gen`, `npm run spec:check` | Écrit ou vérifie les JSON Schema du protocole |
| `npm run conformance` | La suite de conformité du protocole |
| `npm run licenses` | Vérifie les licences des dépendances de production |

## Variables d'environnement

Toutes les données sont dans **un seul dossier**, `HAMEAU_HOME`. Chaque fichier en dérive, et garde sa propre variable pour le placer ailleurs. Les chemins sont décidés dans [`server/paths.ts`](../../server/paths.ts) (et, pour le socket, de la même façon dans `hooks/hameau-hook.sh` et `hooks/hameau`).

| Variable | Défaut |
|---|---|
| `HAMEAU_HOME` | `~/.config/hameau` (dossier de données, `0700`) |
| `HAMEAU_PORT` | `7420` |
| `HAMEAU_HTTP` | `on` ; `off` : socket seul, pas de port TCP ni de Bureau |
| `HERDR_SOCKET` | `~/.config/herdr/herdr.sock` |
| `HAMEAU_POLL_MS` | `2000` (rafraîchissement de l'état) |
| `CLAUDE_PROJECTS_DIR` | `~/.claude/projects` |
| `HAMEAU_CONFIG` | `$HAMEAU_HOME/config.json` (tableaux de missions, nom du bâtiment, langue) |
| `HAMEAU_MISSIONS` | aucun (tableau markdown de missions, sans fichier de config) |
| `HAMEAU_PIN_SPACE` | aucun (regex des spaces dont les agents sont épinglés) |
| `HAMEAU_HIRE_SPACE` | `Hameau` (espace herdr des agents embauchés) |
| `HAMEAU_CLOUD_FILE` | `$HAMEAU_HOME/cloud.json` (liaisons aux serveurs d'équipe, avec leurs jetons d'appareil) |
| `HAMEAU_STATE` | `$HAMEAU_HOME/roster.json` (prénoms) |
| `HAMEAU_TOKEN_FILE` | `$HAMEAU_HOME/token` (jeton local, `0600`) |
| `HAMEAU_SOCKET` | `$HAMEAU_HOME/hameau.sock` (socket Unix du démon, `0600`, dossier `0700`) |
| `HAMEAU_DECLARATIONS` | `$HAMEAU_HOME/declarations.json` |
| `HAMEAU_ACCOUNT_FILE` | `$HAMEAU_HOME/account.json` (compte décrit par le serveur relié) |
| `HAMEAU_COSTS_SENT_FILE` | `$HAMEAU_HOME/costs-sent.json` |
| `HAMEAU_UPLOADS` | `~/.cache/hameau/uploads` (pièces jointes) ; `$HAMEAU_HOME/uploads` si `HAMEAU_HOME` est donné |
| `CLAUDE_SETTINGS` | `~/.claude/settings.json` (où les hooks sont installés) |

Le démon, le script de hook et la commande `hameau` lisent `HAMEAU_SOCKET` (ou `HAMEAU_HOME`) : si tu le changes, change-le aussi dans l'environnement de tes sessions Claude Code.

`npm run service:install` reporte dans le service les variables `HAMEAU_HOME`, `HAMEAU_HTTP`, `HAMEAU_MISSIONS`, `HAMEAU_PIN_SPACE`, `HAMEAU_HIRE_SPACE`, `HAMEAU_CONFIG`, `HAMEAU_TOKEN_FILE`, `HAMEAU_SOCKET` et `HAMEAU_PORT` présentes au moment de l'installation. Sous Windows, `CLAUDE_SETTINGS` et `CLAUDE_PROJECTS_DIR` aussi.

Les variables de déclaration (`HAMEAU_ROLE`, `HAMEAU_TEAM`, `HAMEAU_CONTROL`, `HAMEAU_MANAGER`, `HAMEAU_MISSION`) se posent dans l'environnement d'une session : voir [Brancher un flux agentique](declare.md#au-lancement--les-variables-denvironnement). Une application qui lance des sessions et leur répond pose [`HAMEAU_HOST`](declare.md#ton-application-lance-les-sessions-et-leur-répond).

## Où sont copiés le hook et la commande

- Le script de hook : `$HAMEAU_HOME/hooks/hameau-hook.sh` (par défaut `~/.config/hameau/hooks/`), un emplacement stable même si le dépôt bouge.
- La commande : `$HAMEAU_HOME/bin/hameau`, liée depuis `~/.local/bin/hameau` si cette place est libre. Si un autre `hameau` y est déjà, il est laissé tel quel et la commande reste dans `~/.config/hameau/bin`.

Windows a ses propres fichiers, voir [Sous Windows](#sous-windows).

Réinstaller est sans risque : les entrées de Hameau dans `settings.json` sont remplacées, pas ajoutées une seconde fois. À son démarrage, le démon réécrit ses copies depuis la version du dépôt. Si `settings.json` lance encore un vieux script ailleurs, les réglages du Bureau le signalent et `npm run hooks:install` règle la question.

## Plusieurs comptes Claude

Claude Code range tout un compte dans un dossier de configuration : `~/.claude`, ou celui que donne `CLAUDE_CONFIG_DIR`. Chaque dossier a son propre `settings.json`, donc ses propres hooks. Donne le chemin complet d'un ou plusieurs dossiers :

```bash
npm run hooks:install -- "/chemin/du/compte" "/chemin/d/un/autre"
npm run hooks:status                              # ~/.claude et chaque dossier où ils ont été installés
npm run hooks:uninstall -- "/chemin/du/compte"    # ce dossier seulement
npm run hooks:uninstall                           # partout
```

- **Seuls les dossiers nommés sont modifiés.** Avec un dossier, `~/.claude` ne l'est pas ; sans dossier, l'installation ne concerne que `~/.claude`. Un dossier introuvable, ou qui n'est pas une configuration de Claude Code, arrête la commande avant toute modification.
- **Seul `settings.json` est modifié**, avec une sauvegarde à côté. Hameau ne lit ni ne modifie les identifiants du compte.
- **Conversations, sous-agents et consommation** : chaque session dit dans ses hooks où est sa conversation. Hameau vérifie ce chemin, puis retient le dossier `projects` du compte (`$HAMEAU_HOME/claude-projects.json`) et le lit comme `~/.claude/projects`, sans y suivre les liens. Les dossiers nommés à l'installation sont retenus dans `$HAMEAU_HOME/claude-dirs.json`.
- **Des hooks copiés** : une application peut avoir copié `settings.json`, hooks compris, dans un nouveau compte. Ils marchent. La désinstallation ne modifie pas ce dossier, que tu n'as pas nommé : elle te donne la commande à lancer.

## Sous Windows

Les mêmes sous-commandes, options et codes de sortie, par le [pipe](security.md#sous-windows--un-pipe-et-une-preuve-mutuelle) au lieu du socket. Ce qui change :

- **Claude Code 2.1.139 ou plus récent** est nécessaire : l'entrée de Hameau dans `settings.json` donne le chemin complet de Node, et celui du script dans `args`. Claude Code le lance donc sans shell, avec ou sans Git Bash, quels que soient les caractères du chemin. Si ce Node est déplacé ou retiré, le Bureau et `hameau status` signalent un script ancien : relance `npm run hooks:install`.
- **Les copies** : `$HAMEAU_HOME\hooks\hameau-hook.mjs`, et dans `$HAMEAU_HOME\bin`, `hameau.cmd` (cmd, PowerShell, autres programmes) et `hameau` (Git Bash, le shell qu'utilise Claude), qui lancent tous deux `hameau.mjs` avec le `node` de ton `PATH`.
- **Le `PATH`** : quand `~\.local\bin` y est (l'installeur de Claude Code s'y met lui-même) et ne contient pas d'autre `hameau`, deux petits fichiers y renvoient vers la commande. Sinon, l'installation affiche le dossier à ajouter à ton `PATH` : Paramètres Windows, « Modifier les variables d'environnement pour votre compte », `Path`. Hameau ne modifie jamais ton `PATH`. `where hameau` dit si la commande est trouvée.
- **Par `hameau.cmd`**, cmd lit la ligne d'abord : il remplace `%NOM%` par la variable et s'arrête à un saut de ligne. Un programme qui passe du texte libre devrait lancer `node %USERPROFILE%\.config\hameau\bin\hameau.mjs mission --title …` sans shell.
- **`hameau open`** écrit sa page à côté de `hameau.sock`, dans un dossier fermé aux autres comptes, et non dans le dossier temporaire.
- **`npm run uninstall`** arrête et retire le [service](service.md#windows) lui-même, mais refuse de continuer tant qu'un démon lancé à la main tourne : arrête-le d'abord.

## Le mode dev

```bash
npm run dev   # Vite HMR sur http://127.0.0.1:5173, API sur 7421
```

Le mode dev a son propre dossier : `HAMEAU_HOME=~/.config/hameau-dev` (sauf si tu en donnes un autre), donc ses propres prénoms, déclarations, jeton et socket, sans liaison à un serveur d'équipe. Il ne se bat pas avec le service pour les fichiers ni pour le socket (deux démons sur le même socket : le second refuse de démarrer).

Pour que les hooks d'une session aillent au démon de dev, lance-la avec `HAMEAU_HOME=~/.config/hameau-dev`.
