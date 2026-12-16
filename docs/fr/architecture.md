# Architecture

Pour contribuer : comment le code est rangé, et comment lancer les vérifications que la CI lance. Les règles de contribution (DCO, langues, dépendances) sont dans [CONTRIBUTING.fr.md](../../CONTRIBUTING.fr.md).

## Les grandes lignes

- **TypeScript partout.** Le serveur tourne directement avec Node 24 ou plus (types retirés nativement), sans étape de compilation. React 19 et Vite pour le front, three.js pour la 3D, xterm.js pour la sortie ANSI.
- **Sources** (`server/sources/`) : herdr fournit les terminaux qu'on peut piloter (écrire, lire l'écran, lancer Claude Code) ; les hooks Claude Code donnent le statut et l'activité en direct, y compris pour les sessions lancées hors de herdr, affichées alors en lecture seule.
- **Protocole neutre** ([`shared/protocol.ts`](../../shared/protocol.ts)) : le front ne connaît que des `Agent` (prénom, statut, mission, stagiaires, capacités), jamais les panes de herdr. Ces types sont la source des JSON Schema de [la spec](../spec/README.md).

## Structure

```text
server/index.ts        démon : démarrage et arrêt (dossier privé, jeton, écoutes TCP et socket, minuteries)
server/routes.ts       table des routes : méthode, chemin, preuve demandée, type et taille du corps
server/router.ts       chaque requête : garde (auth.ts), table des routes, erreurs -> codes HTTP
server/http.ts         réponses JSON, corps bornés, paramètres
server/live.ts         état en direct : sources -> agents, rafraîchissement
server/actions.ts      liste blanche des actions (POST /api/action)
server/declare.ts      déclarations des sessions (POST /api/declare)
server/sse.ts          flux /api/events
server/static.ts       fichiers de l'interface (dist/) et leur CSP
server/uploads.ts      pièces jointes : enregistrement, relecture
server/auth.ts         jeton local, sessions du navigateur, garde de chaque requête
server/socket.ts       socket Unix du démon, ou son pipe sous Windows
server/pipe.ts         Windows : le named pipe, son fichier d'adresse, la preuve avant tout HTTP
server/private.ts      Windows : fichiers et dossiers privés, par listes d'accès au lieu de 0700 et 0600
server/mode.ts         HAMEAU_HTTP=off : socket seul, sans port TCP ni Bureau
server/version.ts      version du démon (lue dans package.json), donnée par /api/health et hameau status
server/paths.ts        tous les chemins, dérivés de HAMEAU_HOME
server/files.ts        écriture atomique, dossier privé, lecture en cache des petits fichiers
server/uninstall.ts    npm run uninstall
server/herdr.ts        client socket herdr (requête/réponse + abonnement avec reconnexion)
server/sources/        herdr.ts (hôte de terminal), hooks.ts (hooks Claude Code), install.ts (installation des hooks)
server/agents.ts       agents neutres : prénoms, missions, orchestrateurs, stagiaires
server/transcripts.ts  lecture incrémentale des transcripts Claude -> éléments de conversation
server/missions.ts     lecture du tableau de missions facultatif (markdown)
server/choices.ts      détection des options d'un dialogue bloquant
server/claude-dirs.ts  dossiers de configuration des comptes Claude : contrôle de transcript_path, dossiers retenus
server/subagents.ts    subagents actifs de chaque session (stagiaires)
server/roster.ts       prénoms des agents et sessions terminées déjà vues (roster.json)
server/config.ts       config.json : lecture, et écriture qui ne remplace jamais un fichier illisible
server/lang.ts         langue de l'interface choisie sur la machine (config.json), commune à toutes les fenêtres
server/publish.ts      publication vers un serveur d'équipe et liaison de la machine
server/village-url.ts  adresses de serveur acceptées (https://, ou http:// en local)
server/building.ts     nom du bâtiment publié (neutre par défaut)
server/account.ts      le compte tel que le serveur relié le décrit (GET /v1/me), sans rien verrouiller
server/costs.ts        consommation et temps actif par ticket et par jour (lus dans les transcripts), envoi au serveur
server/prices.ts       grille de prix des modèles Claude (un seul fichier, datée et sourcée)
server/cli.ts          npm run hooks:*, village:*, open, token:rotate, uninstall
server/sources/windows-install.ts  Windows : l'entrée du hook, les copies installées, la commande dans le PATH
server/windows-service.ts  Windows : le service (tâche planifiée, relance du démon, journal)
hooks/hameau-hook.sh   le hook appelé par Claude Code
hooks/hameau-hook.mjs  Windows : le même hook
hooks/pipe-client.mjs  Windows : joindre le démon depuis un outil (sans dépendance, types dans pipe-client.d.mts)
hooks/hameau           la commande hameau (mission, forget, whoami, open, status, link)
hooks/hameau.mjs       Windows : la même commande (lancée par hameau.cmd, ou hameau-gitbash dans Git Bash)
hooks/open-page.mjs    Windows : ouvre le Bureau par une page privée
scripts/service.ts     npm run service:* : service.sh sous macOS, windows-service.ts sous Windows
scripts/windows-service-run.ts  ce que lance la tâche planifiée de Windows
scripts/dev.ts         npm run dev
scripts/service.sh     installation des agents launchd (herdr-server.sh, hameau.sh)
scripts/spec.ts        JSON Schema générés depuis shared/protocol.ts (spec:gen, spec:check)
scripts/licenses.ts    licences autorisées pour les dépendances de production
shared/protocol.ts     protocole neutre (agents, état, actions, publication)
shared/scope.ts        portée par dossiers d'une liaison
shared/ticket.ts       clés de ticket lues dans un nom de branche
shared/herdr.ts        types de l'API herdr, pour la source herdr seulement
web/src/theme.ts       palette Solarized Autumn (CSS + xterm)
web/src/contacts.ts    aides d'affichage des agents (construits par le serveur)
web/src/thread.ts      éléments de transcript -> bulles + activité de chaque message
web/src/replies.ts     réponses suggérées
web/src/i18n.ts        textes FR / EN et choix de la langue
web/src/langSync.ts    langue du Bureau tenue en accord avec celle que le démon retient
web/src/desktopApp.ts  pont avec l'app de bureau (notifications, position)
web/src/hooks/         useHameauState (SSE), useConversation, useUnread, useStatusNotifications, useLangSync
web/src/components/    ConversationList, ChatView, InfoPanel, TerminalModal, SetupPanel, HirePanel, TopBar…
web/src/office3d/      vue Bureau 3D : world.ts (plan, trajets, ciel), engine.ts (scène three.js),
                       hamlet.ts (plusieurs bâtiments sur une île), Office3D.tsx,
                       Dialogue.tsx (dialogue RPG), Bubbles.tsx + chatter.ts (bulles), weather.ts (météo)
web/public/office/     modèles 3D (CC0)
conformance/           suite de conformité du protocole et faux serveur d'équipe
docs/spec/             la norme : déclarations, API locale, publication, et leurs JSON Schema
docs/fr/, docs/en/     cette documentation
```

## Lancer les vérifications

```bash
npm install
npm test              # tests unitaires (node --test)
npm run typecheck     # tsc, sans émettre
npm run build         # l'interface, dans dist/
npm run spec:check    # les JSON Schema correspondent à shared/protocol.ts
npm run conformance   # la suite de conformité, contre le démon de ce dépôt
npm run licenses      # licences des dépendances de production
```

La CI lance les vérifications sur Ubuntu, macOS et Windows, plus le contrôle des licences et gitleaks sur l'historique.

- Un test qui ne vaut que pour macOS et Linux se déclare avec `posixOnly("raison")` (`server/testkit.ts`) : la raison dit où la même garantie est vérifiée sous Windows. Pour « privé », utilise `assertPrivate`, qui lit les modes ou les listes d'accès selon le système.
- Le service Windows est testé sans toucher au Planificateur de tâches. `HAMEAU_TEST_SERVICE=1` ajoute un essai qui enregistre une vraie tâche, sous un nom à elle et dans un profil temporaire, puis la retire : il faut une session Windows ouverte.
- Les fins de ligne sont fixées par `.gitattributes`. Une copie de travail plus ancienne sous Windows garde les siennes : `git rm -rq --cached .` puis `git reset --hard`, sans travail en cours.

- Un changement de [`shared/protocol.ts`](../../shared/protocol.ts) s'accompagne de `npm run spec:gen`, de la spec à jour dans `docs/spec/`, et d'un numéro de version qui suit [les règles de versions](../spec/README.md#versions).
- La suite de conformité peut viser un autre démon : `HAMEAU_CONFORMANCE_SOCKET=/chemin/vers/hameau.sock npm run conformance`. Sous Windows, donne le fichier d'adresse que le démon écrit (`…\hameau.sock`), pas le nom du pipe. Le faux serveur d'équipe tourne aussi seul : `node conformance/fake-server.ts 8787`. Voir [Conformance](../spec/README.md#conformance).
- Pour développer l'interface : `npm run dev` (voir [le mode dev](cli.md#le-mode-dev)).
- Les textes de l'interface existent en français et en anglais (`web/src/i18n.ts`).
