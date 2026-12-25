# Publier vers un serveur d'équipe

Facultatif. Une fois la machine reliée à un serveur d'équipe, le démon y publie un instantané réduit de son bâtiment, pour que l'équipe voie qui travaille et qui attend. Le format publié est la norme décrite dans [la spec de publication](../spec/publication.md) ; cette page dit ce que tu choisis et ce qui part.

## Aucun serveur par défaut

Hameau ne connaît **aucun serveur** : sans liaison, rien ne sort de la machine. Pour relier, il faut l'adresse `https://` que donne le serveur d'équipe. Le démon ne fait que publier : l'affichage du village, la page que l'équipe regarde, appartient au serveur d'équipe (par exemple Plica). Par défaut, rien ne revient vers la machine, le serveur ne donne pas d'ordre. La seule exception, les [missions](#missions), est éteinte tant que tu ne l'as pas activée, sur la machine.

## Relier une machine

Chaque liaison demande une adresse et **au moins un dossier**. Depuis le terminal :

```bash
hameau link https://equipe.example --include ~/dev/mon-projet [--exclude ~/dev/mon-projet/rh] [--name "Le grenier"]
npm run village:login -- https://equipe.example "Le grenier" --include ~/dev/mon-projet
```

Depuis le Bureau : **⚙ Réglages → Mes villages → Relier un village**. Le champ « Village » attend l'adresse `https://` donnée par ton serveur d'équipe ; tu choisis aussi le nom du bâtiment et les dossiers publiés.

Dans les deux cas, le démon affiche un code et ouvre (ou indique) la page du serveur où le saisir. Tu te connectes sur le serveur, tu entres le code, et la machine est reliée. Le jeton de l'appareil reste dans le démon : il ne passe jamais par ton terminal.

```bash
npm run village:status          # les liaisons : identifiant, adresse, nom, dossiers
npm run village:logout -- [id]  # une liaison, ou toutes
```

## Ce qui est publié

Pour chaque agent des dossiers choisis : son prénom, son statut, s'il est orchestrateur et son mode de contrôle, un mot d'activité (`read`, `test`, `git`…), le remplissage de son contexte, et les prénoms de ses stagiaires. Le nom du bâtiment accompagne l'instantané.

**Jamais** les titres de missions, chemins, dépôts, branches, messages, prompts ni sorties de terminal. Les identifiants sont remplacés par un HMAC dont le secret ne quitte pas la machine, différent pour chaque liaison ; le nom d'équipe aussi. La langue de l'interface n'est jamais envoyée.

Par défaut, le serveur ne renvoie rien qui pilote ta machine : il répond, et `GET /v1/me` dit ce qu'il accepte. La seule exception, les [missions](#missions), reste coupée tant que tu ne l'actives pas, sur la machine.

## Portée par dossiers

Une machine peut être reliée à plusieurs serveurs (celui de ta boîte, le tien…). Chacun ne reçoit que les agents qui travaillent dans **les dossiers que tu lui as donnés** : un dossier couvre ses sous-dossiers, on peut en exclure. Rien n'est publié tant qu'aucun dossier n'est choisi. Un worktree git compte comme son dépôt, où qu'il ait été créé : avec `~/dev/mon-projet`, les agents d'un worktree de ce dépôt ouvert dans `~/worktrees/mon-projet-feat` sont publiés aussi (exclure `~/worktrees` les garde dehors). La règle est dans [`shared/scope.ts`](../../shared/scope.ts), sans dépendance, pour être réutilisée ailleurs.

Sous Windows, écris un dossier `E:\projets`, `E:/projets` ou `~\dev` : la casse ne compte pas. Les dossiers réseau (`\\serveur\…`, `\\wsl$\…`), les chemins avec `..` et `E:dossier` sont refusés, et une session qui y travaille n'est jamais publiée. Comme sur macOS et Linux, les liens ne sont pas suivis : exclus aussi le chemin d'une jonction ou d'un lecteur `subst`.

Dans le Bureau, **Dossiers…** change la portée d'une liaison. Le Bureau local, lui, montre toujours tout.

## L'option « direct »

Par serveur, **désactivée par défaut**, à activer dans les réglages de la liaison. Le serveur reçoit en plus :

- la **clé du ticket** lue dans le nom de branche (`DEMO-137`), jamais la branche ;
- l'**attente** d'un humain (permission, décision, relecture) et depuis quand ;
- la **dernière activité**, arrondie à 5 minutes ;
- et, par ticket et par jour (UTC), quatre nombres sur ce que les agents ont consommé : un montant **équivalent API** en cents (le tarif public des tokens, même si tu as un abonnement), les tokens d'un modèle sans prix connu, le total de tokens et les **minutes actives**.

Jamais par session, jamais de nom de modèle. Seulement pour les préfixes de ticket (clés de projet Jira) que le serveur accepte, et, pour la consommation, vers un serveur qui annonce `costs` dans `/v1/me`. Une option activée avant cette version ne couvre pas la consommation tant que tu ne l'as pas confirmée dans les réglages (« Inclure la consommation »).

Les prix sont dans [`server/prices.ts`](../../server/prices.ts) (datés, source en commentaire), mode rapide compris pour les modèles dont la page donne le prix (Fable 5.2, Mythos 5.2, Opus 5.5, Opus 5) ; un modèle inconnu, ou une réponse en mode rapide d'un modèle sans prix rapide, garde ses tokens mais pas de montant.

Le temps actif est défini dans [`server/costs.ts`](../../server/costs.ts) : les moments où un agent travaillait (ses réponses et le retour de ses outils, 5 minutes au plus par silence), jamais l'attente d'une personne, y compris le travail des sous-agents (leurs propres transcripts). Deux agents en même temps sur un ticket comptent une fois sur une machine, et les machines s'additionnent.

Les clés déjà envoyées sont gardées dans `~/.config/hameau/costs-sent.json` (`0600`, clés et jours seulement) pour retirer, par des zéros, ce que le serveur ne doit plus garder : dossiers ou préfixes réduits, option coupée, liaison oubliée.

## Missions

**Spécifiées, pas encore publiées. Désactivées par défaut**, par serveur et par dossier, et toi seul peux les activer, sur ta machine. Le contrat est dans [la spec des missions](../spec/missions.md).

Missions activées, le serveur d'équipe peut demander à **ta propre machine** de démarrer une session d'agent sur un ticket Jira, avec ou sans Francois. **V1 : Windows, Claude Code seul ; Codex et Grok sont exclus, avec ou sans Francois.** Ce qu'il peut envoyer est fermé : une clé de ticket, un outil, l'identifiant d'un des dossiers que tu as autorisés, Francois oui ou non. Jamais de prompt, de chemin, de branche, de mode de permission ni d'argument. Hameau va chercher ces demandes lui-même : rien de nouveau n'écoute sur ta machine.

Rien ne démarre avant que tu confirmes, sur la machine, une carte qui montre le ticket, le dossier, le commit, l'outil, le compte et le mode, tous lus en local. Ce qui démarre est exactement ce que la carte a montré. La session démarre en lecture seule, avec les hooks git, les réglages, les hooks et les serveurs MCP du dépôt désactivés ; c'est toi qui élargis ensuite, dans la session.

Ce qui sort en plus de la machine : pour chaque dossier autorisé, un libellé que tu choisis (jamais son chemin ni son nom), les préfixes de tickets acceptés et les outils disponibles ; et pour chaque demande, un statut codé (reçue, refusée, démarrée…). La session elle-même est publiée comme les autres de ce dossier, puisque [son worktree compte comme son dépôt](#portée-par-dossiers), sans dire qu'elle vient d'une mission ; exclus `~/hameau-missions` pour garder ces sessions dehors.

Quand une demande arrive, Hameau la vérifie sur la machine avant tout : sa forme exacte, qu'elle vient de ton propre compte, son heure, le dossier, le préfixe du ticket et l'outil que tu y as autorisés. Une demande qui échoue à une vérification est refusée avec un code et n'affiche jamais de carte. Une demande qui passe affiche une carte dans le Bureau (ou dans Francois, si tu l'as choisi pour ce dossier), avec une notification au texte fixe (« Une session est demandée — à confirmer dans Hameau ») qui ne reprend jamais rien de ce que le serveur a envoyé. Une carte dure 10 minutes, une à la fois ; après 3 refus de suite, ou 3 demandes invalides en une journée, les missions se coupent pour ce serveur jusqu'à ce que tu les réactives, après avoir relu le journal de ce qui a été refusé. Chaque demande, son issue et sa raison sont gardées dans un journal privé sur la machine (`missions.log`, 30 jours), affiché dans Mes villages.

**Sans François, sous Windows seulement**, avec Claude Code seulement (Codex et Grok sont exclus en V1 ; macOS et
Linux le sont tant qu'aucune preuve n'existe), la carte du Bureau montre en plus ce qui sera exécuté, lu sur la machine :
le commit `HEAD` complet (son auteur, sa date et sa première ligne sont marqués comme texte venant du dépôt), la
branche créée (`mission/<CLÉ>`, refusée si elle existe déjà), le dossier de travail (`~/hameau-missions/…`, hors du
dépôt), le programme par son chemin, le dossier de configuration de l'outil (son compte), le mode effectif (lecture
seule), la commande exacte et le premier message (« Ticket ESP-123. Commence par lire le ticket et proposer un
plan. » : aucun texte du ticket, l'agent le lit avec tes propres outils). Elle dit aussi ce que la session te
demandera, ce qui lui est refusé, que ses outils de lecture restent dans le dossier de travail, que dans la session git ne lance aucun programme que nomme la configuration du dépôt (et tes filtres sont coupés). **Démarrer** ne fonctionne qu'au clic, une fois la carte visible depuis
2 secondes (compté à nouveau quand elle redevient visible), et seulement depuis le Bureau. Juste avant de lancer, Hameau refait tout le
calcul : si quoi que ce soit a changé (le commit, une branche apparue, un réglage, le programme mis à jour), rien
ne démarre et la demande échoue avec le code `changed`. La session s'ouvre dans une nouvelle fenêtre, sans shell,
et apparaît dans le hameau avec l'origine « mission ». Pour cela, Hameau compile une fois, sur ta machine, un petit
lanceur à partir de son code source (`server/native/hameau-launch.cs`), avec le compilateur C# fourni avec Windows.
Le dossier de la demande doit être la racine d'un dépôt git (pas un sous-dossier, pas un worktree lié). Une seule
session de ce type à la fois par défaut (réglable jusqu'à 4).

Démarrer un agent, c'est exécuter du code sur ta machine, et des risques demeurent :

- le texte du ticket et les fichiers `CLAUDE.md` ou `AGENTS.md` du dépôt peuvent orienter l'agent, dans ce que la lecture seule permet ;
- un serveur compromis peut proposer un lancement plausible : lis la carte avant de cliquer ;
- une session élargie à l'écriture fait ce que tu autorises (Codex et Grok, qui exécuteraient sans demander ce que leur bac à sable autorise, ne sont pas en V1) ;
- une commande que tu approuves fait tout ce que tu peux faire : tes propres règles « autoriser » de `~/.claude` ne lèvent pas ces demandes, mais tes autres réglages s'appliquent ;
- reprise à la main (`claude --resume`), la session est une session ordinaire : ces règles n'y sont plus.

Le détail est dans les [risques résiduels](../spec/missions.md#residual-risks) de la spec.

## Nom du bâtiment

Sans nom choisi, le bâtiment s'appelle « Atelier » suivi de quatre caractères tirés au hasard (« Atelier K7QM »), choisis une fois puis gardés dans `config.json` : jamais le nom de la machine ni celui du compte, qui disent souvent qui tu es. Une liaison faite par une ancienne version sans nom enregistré prend ce nom neutre.

Un nom enregistré n'est jamais changé sans toi, même s'il reprend le nom de la machine ou celui de ton compte : les réglages le signalent, et **Renommer** le change pour ce serveur.

## Adresse du serveur

- Seul `https://` est accepté : le jeton de l'appareil et les instantanés ne passent jamais en clair.
- `http://` ne l'est que pour un serveur développé sur la machine, et seulement sous les noms `localhost`, `127.0.0.1` ou `[::1]` (pas `*.localhost` ni `.test` : le système peut les confier à un DNS ordinaire).
- Une liaison en `http://` déjà enregistrée reste affichée (pour pouvoir la délier), mais plus rien n'y est envoyé.
- Les appels au serveur ne suivent **aucune redirection**, et la page de vérification qu'il renvoie n'est ouverte que si elle est en `https://` (ou en `http://` sur exactement la même origine, schéma, hôte et port, qu'un serveur local).

## Mon compte

Une fois reliée, la machine demande au serveur qui tu es (`GET /v1/me`), puis toutes les 10 minutes. Les réglages affichent **Mon compte** : ton login, un libellé et un lien « Voir mon compte », tels que le serveur les donne. Hameau ne verrouille rien et ne vend rien : il n'interprète aucune offre, aucune période d'essai ni aucune limite.

## Délier

**Délier** dans les réglages, ou `npm run village:logout -- <id>` (sans identifiant : toutes les liaisons). Avant d'oublier le jeton, le démon envoie des zéros pour les chiffres de consommation qu'il avait envoyés. La machine reste listée côté serveur : retire-la aussi depuis le serveur d'équipe.
