# Sécurité et vie privée

Comment le démon protège ce qu'il expose sur ta machine, et ce qui en sort. En bref : nos outils passent par un socket que seul ton compte peut ouvrir, le navigateur reçoit une session courte sans jamais voir le jeton, et rien ne quitte la machine sans que tu le choisisses.

## Ce que le démon permet

Le démon écoute sur `127.0.0.1:7420` (et `[::1]:7420`) pour le navigateur, et sur un socket Unix pour nos propres outils. Ce qu'il permet n'est pas anodin : lire tes conversations et tes terminaux, taper dans tes sessions Claude Code (donc exécuter du code sous ton nom), en lancer de nouvelles dans le dossier de ton choix, relier la machine à un serveur d'équipe. Tout cela demande une preuve que la demande vient de toi.

## Le socket, pour nos outils

`~/.config/hameau/hameau.sock` (`HAMEAU_SOCKET`), en `0600`, dans un dossier en `0700` qui t'appartient : seul ton compte peut s'y connecter, c'est la preuve, et aucun secret n'y circule. Le script de hook, la commande `hameau`, `npm run open` et l'app de bureau passent par lui. Au démarrage, le démon :

- crée `~/.config/hameau` en `0700` ; un dossier à toi resté ouvert (`0755`, ou `0775` avec un umask de `002`, courant sous Linux) est resserré, et s'il était modifiable par d'autres le jeton est remplacé ; il refuse de démarrer seulement si le dossier appartient à un autre compte ou ne peut pas être resserré ;
- remet en `0600` les fichiers qui contiennent des secrets ou des données personnelles (`token`, `cloud.json` avec les jetons d'appareil, `roster.json`, `config.json`, `declarations.json`, `account.json`, `costs-sent.json`) ;
- réécrit ses copies du script de hook et de la commande `hameau` depuis la version du dépôt ;
- ne retire un ancien socket qu'après avoir vérifié que plus rien n'y répond (sinon : « une autre instance de Hameau répond déjà »), et refuse un chemin trop long pour un socket (104 octets sous macOS, 108 sous Linux) en conseillant `HAMEAU_SOCKET`.

**Pourquoi jamais le port TCP** : quand le démon est arrêté (redémarrage, Mac qui vient de démarrer, plantage, Hameau arrêté avec ses hooks encore installés), n'importe quel compte de la machine peut écouter sur `127.0.0.1:7420` et recevrait ce que les hooks envoient : un jeton, ou à défaut les événements eux-mêmes (session, et pour un outil ce qu'il reçoit : du code, des prompts). Nos outils ne parlent donc **qu'au socket**. Pas de socket, ou personne pour y répondre : le hook abandonne l'événement sans bruit et tout de suite, sans rien envoyer nulle part ; la commande `hameau` et `npm run open` disent « Hameau ne répond pas (socket …) : lancez-le ou mettez-le à jour ».

## Sous Windows : un pipe et une preuve mutuelle

*Le démon, le hook et la commande `hameau` suivent ces règles depuis la version qui suit la 0.6.0, laquelle ne tourne pas sous Windows.*

Node ne sait pas ouvrir de socket Unix sous Windows : le démon y écoute sur un named pipe. Aucun dossier ne protège le nom d'un pipe : n'importe quel compte peut le voir, et le prendre quand le démon est arrêté. Le démon et chaque outil **se prouvent donc l'un à l'autre qu'ils savent lire le même fichier privé**, avant d'envoyer quoi que ce soit d'autre :

- à chaque démarrage, le démon tire un nouveau nom de pipe et une nouvelle clé de 32 octets, et les écrit dans `hameau.sock`, dans son dossier de données (un fichier ordinaire sous Windows). `HAMEAU_HOME` et `HAMEAU_SOCKET` le déplacent, comme ailleurs ;
- le hook envoie un nombre aléatoire. Le démon doit répondre par une signature faite avec la clé ; alors seulement le hook fait sa propre preuve et envoie son événement. Un programme qui a pris le nom ne sait pas signer : il reçoit un nombre aléatoire, jamais un prompt ni du code. Enregistrer l'échange, ou le relayer au vrai démon, ne l'aide pas non plus ;
- pas de fichier, personne pour répondre, une mauvaise signature ou une attente trop longue : le hook abandonne l'événement sans bruit, et ne se rabat jamais sur TCP.

**Ce que « privé » veut dire ici.** Windows n'a ni `0700` ni `0600`. Le dossier de données n'hérite plus des droits de ton profil et ne laisse entrer que ton compte, `SYSTEM` et les administrateurs ; ses fichiers suivent. Le démon le vérifie à chaque démarrage, resserre ce qui est ouvert, remplace le jeton si d'autres pouvaient le lire, et refuse de démarrer s'il n'y arrive pas (un disque en FAT, par exemple). Être dans ton profil ne suffit pas : un profil peut être ouvert à un autre compte.

**Ce que cela ne couvre pas**, en plus [des limites générales](#contre-quoi-cela-ne-protège-pas) :

- un autre compte peut faire perdre des événements en occupant les connexions, et voir qu'un hook s'est connecté, mais pas ce qu'il transporte ;
- après un plantage, un programme qui a le privilège Windows d'emprunter l'identité de ses clients (les services et les administrateurs, pas les comptes ordinaires) pourrait prendre l'ancien nom et agir à ta place quand un hook se connecte. Un nouveau nom à chaque démarrage et la vérification que le démon est vivant réduisent cette fenêtre sans la fermer. Un module natif la fermerait, au prix d'un binaire à livrer et auquel se fier ;
- tes hooks risquent de ne pas joindre un démon lancé en administrateur : lance-le normalement. Le [service](service.md#windows), lui, tourne toujours avec tes droits ordinaires.

**Le service** est une tâche planifiée à ton nom : ni mot de passe enregistré, ni droits administrateur. Ses réglages sont dans la tâche elle-même, que les comptes ordinaires autres que le tien ne peuvent pas modifier, et son dossier de journaux est fermé comme le dossier de données.

L'échange exact, les délais et les cas limites sont dans [la spec de l'API locale](../spec/local-api.md#the-windows-transport).

## Le jeton local

Un secret aléatoire (32 octets) dans `~/.config/hameau/token`, en `0600`, créé au premier démarrage. Il signe les sessions du navigateur et les codes d'ouverture. Il ne figure dans aucun journal, aucune adresse, aucune ligne de commande, et il n'est jamais envoyé à un serveur d'équipe. Un fichier lisible par d'autres comptes, abîmé ou supprimé est remplacé ; un disque plein ou en lecture seule ne fait pas tomber le démon (le jeton reste en mémoire et il réessaie).

Il reste accepté en TCP dans l'en-tête `x-hameau-token`, pour tes propres scripts, pour lire et pour quelques actions sans conséquence (noms, focus) : c'est moins sûr que le socket (le même risque qu'au-dessus si le démon est arrêté), préfère `curl --unix-socket`. Tout ce qui peut lire le fichier détient le jeton : en TCP, il ne lance ni ne pilote aucune session, ne touche ni aux hooks, ni aux liaisons, ni à ce qui est publié, ni à aucun réglage des missions, et n'ouvre pas le Bureau ([quelle action demande quelle preuve](../spec/local-api.md#proofs-of-actions)).

## Le navigateur

Le navigateur ne voit jamais le jeton. `hameau open` (ou `npm run open`, ou l'app) demande au démon, par le socket, un code à usage unique valable 60 secondes et ouvre `http://127.0.0.1:7420/#open=<code>` par une petite page privée (le code n'apparaît pas dans `ps`). La page retire aussitôt le code de l'adresse et l'échange contre une session, gardée dans le `localStorage` de ce navigateur et envoyée dans un en-tête à chaque appel.

Une session dure **7 jours au plus** (la date est dans ce qui est signé), et prend fin quand le démon redémarre : elle est signée avec une clé que le démon garde en mémoire seulement, le fichier du jeton ne suffit donc pas à en fabriquer une. `hameau open` ou l'app en ouvre une nouvelle. Dans **⚙ Réglages → Sécurité** : « Se déconnecter » oublie la session de ce navigateur, « Déconnecter tous les navigateurs » change le jeton.

Taper `http://127.0.0.1:7420` à la main marche ensuite dans ce navigateur ; sinon la page explique `hameau open`. Elle ne demande jamais de coller le jeton : une fausse page sur un autre port de `127.0.0.1` pourrait l'imiter pour le récupérer.

## Pas de cookie

Les cookies ne sont pas séparés par port : un cookie de `127.0.0.1` partirait aussi vers n'importe quel autre serveur local que le navigateur visite, y compris celui d'un autre compte. Le `localStorage`, lui, est propre à `http://127.0.0.1:7420`.

## Régénérer le jeton

`npm run token:rotate`, « Déconnecter tous les navigateurs », ou supprimer le fichier. Le démon le voit en quelques secondes, sans redémarrer ; toutes les sessions, les flux ouverts et les codes en attente meurent avec l'ancien. Les hooks et la commande `hameau` n'en dépendent pas.

## Ce qui reste ouvert sans preuve

- les fichiers de l'interface (`dist/`, rien de personnel dedans) ;
- `GET` et `HEAD /api/health`, qui répond seulement si c'est Hameau, la version du protocole, celle du démon et si le Bureau est servi : `{"hameau":true,"protocol":"1.0","version":"0.6.0","http":true}`. Rien de privé ;
- l'échange d'un code à usage unique contre une session.

## Les autres protections, sur chaque requête TCP

- `Host` doit être `127.0.0.1:PORT`, ou `localhost:PORT` / `[::1]:PORT` si le démon tient aussi `[::1]:PORT` (sans IPv6, ou si quelqu'un d'autre l'occupe, seul `127.0.0.1` est accepté) : contre le DNS rebinding, et pour qu'un autre compte ne puisse pas écouter sur `[::1]` ce que le navigateur envoie à `localhost` ;
- un `Origin` présent doit être celui du démon (`null` refusé), et une requête marquée `Sec-Fetch-Site` `cross-site` ou `same-site` (un autre port de `127.0.0.1`) n'atteint pas l'API ; sur le socket, toute requête qui porte un `Origin` est refusée (aucun navigateur ne peut l'atteindre) ;
- aucun en-tête CORS, nulle part : `OPTIONS` est refusé, donc une page tierce ne peut jamais envoyer l'en-tête du jeton ou de la session ; les routes qui lisent du JSON exigent exactement `application/json` ;
- le démon ne sert pas de WebSocket (l'état en direct passe par `/api/events`) : une demande d'upgrade est refusée ;
- l'interface est servie avec une CSP stricte : `default-src 'self'`, `script-src 'self' 'wasm-unsafe-eval'` (les modèles 3D sont décodés en WebAssembly), `connect-src 'self' blob: data:` plus la météo (`https://api.open-meteo.com`), `object-src 'none'`, `base-uri 'none'`, `form-action 'self'`, `frame-ancestors 'none'` (la liste complète est dans [`server/static.ts`](../../server/static.ts)) ;
- le démon n'est **pas** un proxy générique : seules les actions de sa liste blanche passent jusqu'à herdr ;
- React échappe tout le texte venant de herdr ; le markdown est rendu sans HTML brut ; xterm.js n'interprète que des séquences de terminal ; les transcripts ne sont lus que pour des identifiants au format UUID. Le chemin qu'une session donne (`transcript_path`) n'est suivi que s'il mène à un fichier `.jsonl` à son nom, dans le dossier `projects` d'une configuration de Claude Code, sans `..` ni lien ; sous Windows, jamais vers un partage réseau.

Avec `HAMEAU_HTTP=off`, il n'y a pas de port TCP du tout : rien de cette section ne s'applique, seul le socket existe.

## Contre quoi cela protège

Une page web que tu visites (requêtes vers `127.0.0.1`, DNS rebinding, formulaires cachés, cadres, scripts injectés) ; **un autre compte de la machine** (Mac partagé, compte de service), y compris quand le démon est arrêté et qu'il écoute à sa place sur le port ; un programme mis à l'écart qui a le réseau local mais pas tes fichiers.

## Contre quoi cela ne protège pas

Un programme malveillant qui tourne **sous ton compte** (il peut se connecter au socket ou lire le jeton, comme il lirait tes clés SSH ou ton `~/.claude`) ; root ; quelqu'un qui a ta session ouverte devant lui ; une extension de navigateur qui lit les pages de `127.0.0.1`. Les titres de mission et les autres valeurs ne passent pas sur la ligne de commande de `curl` : `ps` ne les montre pas.

## Ce qui quitte la machine

- **Rien, sans liaison.** Hameau ne connaît aucun serveur par défaut. Une fois relié à un serveur d'équipe que tu choisis, il publie un instantané réduit, seulement pour les dossiers que tu as donnés : voir [Serveur d'équipe](team-server.md#ce-qui-est-publié).
- **Si tu actives les missions** (spécifiées, pas encore publiées, désactivées par défaut) : pour chaque dossier autorisé, un libellé que tu choisis, des préfixes de tickets et des outils, et un statut codé pour chaque demande. Voir [Missions](#missions).
- **La météo, si tu l'actives.** Au clic sur « 📍 météo », des coordonnées arrondies à ~1 km partent vers [Open-Meteo](https://open-meteo.com), toutes les 15 minutes. Rien d'autre. Un nouveau clic coupe et oublie la position.
- **Aucune télémétrie.** Hameau n'envoie ni statistiques, ni rapports de plantage, ni rien sur son usage.

## Missions

Spécifiées dans [la spec des missions](../spec/missions.md), pas encore publiées, et désactivées par défaut. Missions activées, un serveur d'équipe peut demander à ta propre machine de démarrer une session d'agent sur un ticket Jira. Hameau va chercher ces demandes en HTTPS ; rien de nouveau n'écoute. Une demande ne porte ni texte, ni chemin, ni mode, ni argument, et rien ne démarre avant que tu confirmes, sur la machine, une carte construite à partir de données locales ; ce qui démarre est exactement ce que la carte a montré, en lecture seule, avec les hooks, réglages et serveurs MCP du dépôt désactivés.

- **V1 : Windows, Claude Code seul**, en mode plan. **Codex et Grok sont exclus, avec ou sans Francois.** Linux et macOS sont refusés tant qu'il n'y a pas de preuve. (Sous Windows, le bac à sable lecture seule de Codex ne bloque pas le réseau, ni la lecture de tes fichiers.)
- **Start appartient au Bureau.** Il ne marche qu'une fois la carte visible depuis 2 secondes, compté par le démon. Start, les dossiers et les limites des missions demandent une session du Bureau ; le jeton en TCP ne change rien aux missions. `hameau missions enable` te demande de confirmer dans un terminal, mais le démon ne distingue pas toi d'un autre programme de ton compte sur son socket.
- **Une session du Bureau protège contre la fabrication, pas contre le vol.** Le fichier du jeton ne permet pas d'en fabriquer une (sa clé ne vit que dans la mémoire du démon), mais un programme de ton compte peut en obtenir une : par le socket (un code d'ouverture), ou en lisant la session vivante dans le stockage du navigateur. Une session de mission Claude Code n'a pas de bac à sable système : elle n'exécute un tel programme que par une commande que tu approuves (chaque commande, chaque modification de fichier et chaque accès au web te demande ton accord, quoi que disent tes propres règles « autoriser »), et cette commande pourrait déjà faire tout ce que tu peux faire. Réactiver un outil dont le bac à sable lit ton profil et joint la boucle locale exigerait une capacité de Start jamais enregistrée (gardée dans la mémoire de la page seulement, remise à l'échange du code d'ouverture), et le socket fermé à cet outil.

Démarrer un agent, c'est exécuter du code sur ta machine, et cela n'élimine pas tous les risques :

- le texte d'un ticket et les fichiers `CLAUDE.md` ou `AGENTS.md` du dépôt peuvent encore orienter l'agent ;
- un serveur compromis peut proposer un lancement plausible que tu acceptes ;
- chaque commande de la session (Bash, PowerShell, une tâche de fond, la commande d'un sous-agent), chaque modification de fichier, chaque accès au web (WebFetch, WebSearch), chaque sous-agent et chaque skill te demande d'abord ton accord, dans la fenêtre de la session, même si tes propres règles « autoriser » ou tes hooks l'autoriseraient : aucune ne part sans ta réponse (les outils de la version prouvée). Les outils de lecture de Claude Code (Read, Grep, Glob) restent dans le worktree de la mission, sauf pour ce que Claude Code charge depuis ton `~/.claude` : ton `CLAUDE.md` et les dossiers `skills`, `rules`, `commands`, `agents` et `plugins` (dans `plugins`, tout sauf `data`, `store`, `marketplaces` et les fichiers `.json` à sa racine) restent lisibles sans question, n'y laisse donc aucun secret. Un sous-agent que tu approuves peut recevoir son propre worktree et sa branche dans ton dépôt principal, ce que la demande ne montre pas. Joindre tes autres sessions, déplacer la session dans un autre worktree, planifier, notifier, publier et les outils MCP sont refusés. Ce que la session lit dans le worktree part vers le fournisseur du modèle, comme dans toute session. Une fois approuvée, une commande ou une modification s'exécute avec tes droits et peut faire tout ce que tu peux faire : lis-la avant d'approuver. Un outil qu'ajouterait une version ultérieure de Claude Code, ou une politique gérée qui ne garde que ses propres règles de permission, n'est pas couvert tant que ce n'est pas prouvé ;
- dans la session, git ne lance aucun programme que nomme la configuration du dépôt, et tes filtres, aides d'identifiants, pager et programmes de signature sont coupés aussi (les autres réglages de ta propre configuration git s'appliquent encore) ; un dépôt dont la configuration nomme un programme impossible à couper, dont l'arbre contient un dossier en forme de dépôt git (vérifié de nouveau sur le disque après l'extraction) ou un fichier qui en désigne un (`gitdir:`), est refusé. C'est la seconde barrière, derrière ton accord. Le dépôt est lu quand la carte est construite et de nouveau au Start, pas après : ce que la session apporte ensuite (un pull, un checkout) n'est pas relu, et une commande qui donne à git une autre configuration (une option, une variable) lance ce qu'elle nomme une fois que tu l'approuves ;
- reprise à la main, avec le `claude --resume` que Claude Code affiche en se fermant ou un `claude` lancé dans le worktree, la session est une session ordinaire, hors du cadre de la mission : tes règles « autoriser » s'appliquent, les réglages et hooks du dépôt se chargent ;
- une session que tu élargis à l'écriture fait ce que tu autorises.

Voir les [risques résiduels](../spec/missions.md#residual-risks) de la spec.

## Pour une app native

Le contrat d'un client natif (app de bureau, cockpit) est dans [la spec de l'API locale](../spec/local-api.md#contract-for-a-native-client) : passer par le socket seulement, ouvrir le Bureau avec `POST /api/open`, vérifier la version du protocole dans `GET /api/health`, suivre `/api/events`.

## Signaler une faille

Pas dans une issue publique : voir [SECURITY.md](../../SECURITY.md).
