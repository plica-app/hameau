# Le Bureau

Le Bureau est l'interface de Hameau : une petite usine à agents en 3D, et une messagerie où chaque mission est un contact. Un clic sur quelqu'un ouvre un dialogue dans la scène ; la conversation complète s'ouvre à droite, et la liste de toutes les conversations (✉, en haut à gauche) à gauche, où l'orchestrateur est épinglé. Thème **Solarized Autumn** : une base Solarized Light avec des accents orange, rouille et ocre.

Ouvre-le avec `npm run open` ou `hameau open` (voir [Sécurité et vie privée](security.md#le-navigateur) pour savoir pourquoi il faut passer par là).

## Vue Bureau

Une petite usine à agents sur une île flottante, en **3D** (three.js). Si WebGL ou les modèles échouent, l'écran l'indique et garde la liste des conversations.

### Les lieux

- **Rez-de-chaussée** : le hall d'accueil (porte sur le jardin), l'open space des sessions autonomes, une salle de repos (cuisine, café, coin repas, canapés). L'open space et le plateau piloté de l'étage sont toujours meublés : des îlots de quatre postes (deux côte à côte, face à deux autres) sur des tapis ; les sessions occupent les premiers postes (celles d'un même space au même îlot) et passent par les allées entre les îlots ; les autres postes restent libres, écran éteint.
- **Étage** : la direction (l'orchestrateur, son tableau blanc des missions en cours) et, à côté, les sessions qu'il pilote ou observe, plus une terrasse en plein air derrière une baie vitrée (rambarde, parasol).
- **Accueil** : Paulette, l'hôtesse (pas un agent), assise derrière son comptoir. Elle ne parle que lorsqu'un stagiaire arrive (bienvenue) ou repart (au revoir), ou quand on clique sur elle (une blague différente à chaque fois). Être à l'étage, avec ◆ devant le prénom, c'est être piloté.
- **Sous-sol** : une fosse ouverte sur le bord de l'île, comme une maquette en coupe, toujours meublée (îlots de six petits bureaux avec portables, casiers, distributeur, ping-pong, poufs). Les stagiaires (subagents) y travaillent, une salle par session, marquée par des cloisons basses autour d'un îlot, qui s'ouvre à l'arrivée du premier et se referme après le départ du dernier. Ils sortent de **la Traverse**, le portail magique au fond du jardin, suivent l'allée, traversent le hall et descendent l'escalier ; une fois leur travail fini, ils y retournent et disparaissent.
- **Jardin** : fontaine, bancs, arbres, lampadaires.

**Le décor** : des panneaux pour chaque lieu (enseignes lumineuses le soir, panneau en bois au jardin), des horloges à l'heure réelle, des affiches, un tableau de liège, un néon, le long de l'open space de grandes fenêtres encastrées dans un mur épaissi, animées, sur des mondes improbables (jurassique, piscine intérieure, aquarium, chocolaterie) et, au sous-sol, d'autres plus loufoques encore (grotte aux champignons lumineux, centre de la Terre, fourmilière, salle des serveurs hantée).

### La vie du bureau

- Les sessions au travail sont assises à leur poste ; leur écran affiche leur dernière commande, et une icône au-dessus de la tête dit ce qu'elles font (📖 lecture, 🔍 recherche, ✏️ écriture, 🧪 tests, 📦 git, 🔧 build, 🌐 web, 🧑‍🎓 délégation, 🔌 MCP, 💬 rédaction). Celles qui t'attendent se lèvent (❓).
- **Contexte** : la tasse de café sur chaque bureau se vide à mesure que le contexte se remplit, et l'écran affiche une barre « ctx ». Après une compaction, l'agent se lève et s'étire quelques secondes.
- Une jauge de contexte sous chaque prénom (♻ après une compaction ; maximum estimé : 200k, ou 1M au-delà de 200k).
- **Les stagiaires rendent leur rapport** : une fois leur travail fini, ils montent voir l'agent qui les a envoyés, feuille à la main, avant de repartir par la Traverse.
- **Étiquettes lisibles** : quand plusieurs agents (au rez-de-chaussée) ou plusieurs stagiaires (au sous-sol) se retrouvent au même endroit à l'écran, une seule étiquette reste, avec « +N » (les prénoms cachés sont dans son infobulle) ; les autres réapparaissent dès qu'on s'approche. Passent devant : l'agent survolé ou ouvert et ses stagiaires, puis les agents qui t'attendent. Une bulle de phrase masque le temps qu'elle dure les étiquettes qu'elle recouvre.
- **L'orchestrateur fait sa tournée** : quand une session pilotée se remet au travail, il descend jusqu'à son poste pour la briefer, puis revient.
- **Fêtes** : une mission passée à terminée (ou une longue tâche d'une session autonome) déclenche des confettis, et les voisins applaudissent.
- Les sessions inactives vont flâner au hasard (salle de repos, coin café, jardin, terrasse) et changent d'endroit de temps en temps ; l'orchestrateur reste à la direction, entre son bureau et son tableau blanc.
- Une session pilotée qui a terminé est montrée inactive : c'est son orchestrateur qui lit son résultat.
- De petites phrases s'affichent de temps en temps au-dessus de chacun, stagiaires compris : purement décoratives.
- Les liens « qui pilote qui » et « session → salle de ses stagiaires » ne s'affichent qu'au survol ou à la sélection.

### Parler aux agents

- Seuls l'orchestrateur et les sessions autonomes te sollicitent : une petite bulle « ! » quand ils attendent une réponse, « 💬 » quand ils t'ont écrit. Le bandeau en haut liste ceux qui t'attendent.
- Un clic sur un agent ouvre un **dialogue façon RPG** : la caméra descend face à lui, il se tourne vers toi, et une boîte en bas affiche son dernier message (lettre à lettre, clic ou Entrée pour tout afficher), un menu (options de sa question, réponses suggérées, Terminal, Conversation ; ↑ ↓ Entrée) et une ligne de réponse. Échap referme.
- Une session pilotée ne prend pas de réponse : son menu propose « ◆ Passer par » son orchestrateur, qui ouvre le dialogue de l'orchestrateur avec « À propos de … : » déjà écrit.

### Ciel, météo et saisons

**Le ciel suit l'heure réelle** : dégradé du ciel, soleil qui traverse puis lune, nuages, étoiles la nuit, ombres qui tournent, lumières intérieures et lampadaires le soir, et une horloge en haut. `?hour=21.5` fixe une heure, `?timelapse=1` fait défiler une journée en deux minutes.

**La météo réelle** (opt-in, bouton « 📍 météo » à côté de l'horloge) : la position est demandée une fois, au clic seulement (jamais au démarrage), arrondie à ~1 km et gardée dans le navigateur ; dans l'app de bureau, c'est l'app qui la demande à macOS (le WebView n'a pas de géolocalisation). Refusée ou introuvable, la météo reste éteinte sans message d'erreur : la pastille affiche « 📍 sans position » et son infobulle dit comment l'autoriser. Seules ces coordonnées arrondies partent vers [Open-Meteo](https://open-meteo.com) (gratuit, sans clé), toutes les 15 minutes. Le ciel se couvre, il pleut, il neige (et la neige tient sur l'île), le brouillard monte, l'orage éclaire, et le lever et le coucher du soleil suivent les vrais horaires. Un nouveau clic coupe la météo et oublie la position. `?weather=clear|cloudy|rain|storm|snow|fog` force un temps.

**Les saisons** : en décembre (jusqu'à l'Épiphanie), sapin et cadeaux dans le hall, guirlandes aux balcons, bonnet pour Paulette, et la neige la nuit si la météo réelle n'est pas activée. `?season=xmas|none` force ou coupe.

### Outils

- `/` (ou ⌕) : **aller à quelqu'un** par son prénom ou sa mission ; Entrée y emmène la caméra, ⇧ Entrée ouvre le dialogue.
- Clic sur un **écran** (ou une tasse) : les dernières lignes du terminal de l'agent, en lecture seule, rafraîchies toutes les 2 s.
- Clic sur le **registre** posé sur le comptoir de l'accueil : les arrivées, départs, rapports, questions, compactions et missions terminées du jour.
- 🔇 / 🔊 : des **sons** discrets, coupés par défaut (la Traverse, question en attente, fanfare et applaudissements, page tournée, murmure de bureau), synthétisés dans le navigateur.

### Le rendu

Arêtes adoucies (boîtes arrondies), sols vernis, verre et écrans qui reflètent un éclairage de studio (environnement PMREM), feuillages lisses. Pour rester fluide : le décor fixe est fusionné en un mesh par matériau (≈ 300 draw calls au lieu de 1 600), les matériaux identiques sont partagés, une douzaine de lumières au plus (éteintes = retirées du calcul), ombres redessinées 8 fois par seconde, résolution plafonnée à 1,5× et abaissée à 1× si la machine peine.

Modèles CC0 dans `web/public/office/` (voir `CREDITS.txt`) : KayKit Furniture Bits (Kay Lousberg) et Universal Animation Library (Quaternius), réduite à 7 animations ; le reste (arbres, fontaine, bancs…) est construit dans le code. three.js est chargé après le reste de la page.

**Enseigne et style** (⚙ Réglages) : le nom sur l'enseigne (vide : le nom de ton bâtiment) et le style du hameau, « Hameau (villageois) » ou « Classique (mannequins) ». `?pack=cosy|classic` impose un style depuis l'adresse.

### Mode TV et caméra

**Mode TV** (bouton TV) : le bureau occupe toute la fenêtre (et l'écran si le navigateur l'accepte), la caméra tourne lentement. Échap en sort.

Glisser pour tourner, clic droit pour déplacer, molette pour zoomer, ⌂ pour recentrer.

## Messagerie

- **Conversations** : les vrais messages lus dans le transcript Claude Code de chaque agent (`~/.claude/projects/*/<session>.jsonl`). L'identifiant de session vient des hooks, ou de herdr (`agent_session`).
  - Tes messages s'affichent à droite, ceux de l'agent à gauche, en markdown GFM (tableaux compris).
  - Le fil ne contient que les messages. Les commandes, lectures, éditions et tâches de fond sont rattachées à la réponse qu'elles ont préparée : un « ⚙ n » discret s'affiche à côté de l'heure. Un clic sur la bulle, ou sur ce « ⚙ », affiche leur liste dans la barre de droite, erreurs en rouge. Un nouveau clic, ou ‹, revient à la fiche.
  - Pendant que l'agent travaille, l'indicateur de saisie résume ce qu'il est en train de faire (« 3 commandes »). Un clic dessus affiche dans la barre de droite son activité en cours, mise à jour en direct.
- **Épinglé** : l'orchestrateur. Sans déclaration, c'est l'agent herdr nommé `orchestrator` et tous les agents des spaces dont le libellé correspond à `HAMEAU_PIN_SPACE`. S'il y en a plusieurs, ils sont tous épinglés, nommés par leur tab, avec un avertissement : ils partagent le même tableau de missions.
- **Réponses suggérées** : quand le dernier message de l'agent se termine par une liste numérotée qui répond à une question (« 1. **Je l'interromps** … »), chaque option devient un bouton qui envoie son numéro. Une question de merge sans options affiche « Ok pour le merge » et « Attends ». Les boutons disparaissent dès que tu réponds ou que l'agent repart.
- **Liste des missions** :
  - les conversations bloquées passent en tête, les autres sont triées par dernier message ;
  - chaque ligne affiche un aperçu, l'heure, des points animés quand l'agent travaille, un badge ● pour un message non lu et un badge ! pour un agent bloqué ;
  - un message est « non lu » quand la réponse de l'agent est plus récente que ta dernière visite, mémorisée dans le navigateur.
- **Réponses rapides** : quand un agent est bloqué, les options numérotées de son dialogue (permission, question) sont lues à l'écran et proposées en boutons, avec Esc. Une option n'est détectée que si un curseur `❯` est visible.
- **Envoi** : Entrée pour envoyer, Maj+Entrée pour aller à la ligne. Le message apparaît tout de suite, puis il est remplacé par sa version du transcript.
- **Pièces jointes** : enregistrées dans `~/.cache/hameau/uploads` (`HAMEAU_UPLOADS`), en `0600`. Le démon efface celles de plus de 30 jours, puis les plus anciennes si le dossier dépasse 500 Mo, mais jamais une pièce jointe qu'une conversation affichée cite encore, ni une de moins d'une heure, ni un fichier qu'il n'a pas nommé lui-même.
- **Fiche contact** (ⓘ) :
  - la mission : ce que la session a déclaré, ou sa ligne dans le tableau de missions, rattachée par l'identifiant de session, avec toutes ses colonnes (statut, branche, suite…) ;
  - les infos du terminal ;
  - « Voir le terminal », qui ouvre la sortie ANSI en grand.
- Un agent sans transcript (pas Claude) affiche directement son terminal.

## Prénoms et sessions vues

- Chaque agent reçoit un **prénom**, attribué par le démon et enregistré dans `roster.json` : il est le même dans tous les navigateurs et survit aux redémarrages.
  - La clé est l'identifiant de session Claude : un agent repris avec `claude --resume` garde son prénom. Un agent sans session est suivi par sa pane.
  - Deux agents présents n'ont jamais le même prénom. Les prénoms des agents absents depuis 30 jours sont oubliés.
  - On le change avec ✎, dans l'en-tête d'une conversation, la fiche contact ou le panneau du Bureau.
- herdr ne fait passer une session de « terminé » à « inactif » que quand on la focalise dans son client. Ouvrir une session terminée dans Hameau, onglet visible, la marque comme vue : elle s'affiche inactive dans Hameau jusqu'à son prochain changement d'état. Hameau ne vole pas le focus de herdr, qui continue de l'afficher terminée.
- Les subagents sont lus dans `~/.claude/projects/<projet>/<session>/subagents/` et reçoivent un prénom comme les sessions (oublié après 2 jours) : un subagent est actif tant que sa méta n'a pas `finished` et que son transcript a bougé depuis moins de 20 min. Un subagent fini reste affiché 45 s.
- Les missions du tableau `HAMEAU_MISSIONS` sont rattachées par identifiant de session ou, à défaut, par nom d'agent herdr (colonne `Agent`).

## Terminal, notifications, liens

- Bouton **Terminal** de la conversation, ou clic sur l'écran d'un agent : sortie **en couleur** de la pane, lue avec `pane.read` au format `ansi` et rejouée dans xterm.js avec **le nombre de colonnes réel de la pane** (`pane.layout`). Il faut herdr.
- Lien profond `#agent=<id>` pour ouvrir directement une conversation (les anciens liens `#pane=<pane_id>` restent acceptés).
- Une session que Hameau ne pilote pas (suivie seulement par les hooks) s'affiche en lecture seule : pas de champ de réponse, ni de touches, ni de terminal.
- Une session lancée par une application qui lui répond ([`HAMEAU_HOST`](declare.md#ton-application-lance-les-sessions-et-leur-répond)) dit où répondre, par exemple « dans francois ». Elle ne déclenche ni notification, ni message, ni son : c'est l'application qui prévient.
- **Notifications** du navigateur quand un agent passe en *bloqué* ou finit, et nombre d'agents bloqués affiché dans le titre de l'onglet. Le bouton du bandeau suit l'autorisation : « Activer les notifications » (demande l'autorisation, puis envoie une notification d'essai), « Notifications activées » (un clic en renvoie une d'essai), « Notifications coupées » (un clic explique comment les autoriser).
- Dans l'app de bureau, c'est l'app qui demande l'autorisation à macOS et envoie les notifications (`web/src/desktopApp.ts`) : pendant que la bannière de macOS attend une réponse, le bouton dit « En attente de ta réponse… » et un encart montre où cliquer (« Options » → « Autoriser ») ; refusées, l'encart propose « Ouvrir les Réglages ».

## Embaucher

Le bouton **＋ Embaucher** lance Claude Code (le CLI interactif, avec ta connexion habituelle) dans un onglet de l'espace herdr « Hameau » (`HAMEAU_HIRE_SPACE`), dans le dossier choisi, avec un nom et un premier message facultatifs. La nouvelle recrue arrive par la Traverse.

L'embauche demande herdr : sans hôte de terminal joignable, elle échoue.

## Langue de l'interface

FR ou EN, dans **⚙ Réglages**. Le choix vaut pour **toutes les fenêtres de la machine** : chaque navigateur et l'app de bureau ont leur propre stockage, donc c'est le démon qui le retient (`"lang"` dans `config.json`).

- Ordre, pour le Bureau : `?lang=fr|en` dans l'adresse, puis le choix retenu par le démon, puis celui de ce navigateur (`localStorage`), puis le cookie `hameau_lang`, puis la langue du système.
- Le démon écrit son choix sur la page qu'il sert (un attribut `data-hameau-lang` sur la balise `html`) : la page s'affiche tout de suite dans la bonne langue, sans passer par une autre. Un attribut, pas un script : la CSP reste la même.
- Choisir une langue l'enregistre dans ce navigateur, et l'envoie au démon (action `set_lang`) ; les autres fenêtres ouvertes changent aussitôt, sauf celles dont l'adresse porte `?lang=`.
- Un navigateur où une langue avait déjà été choisie la transmet une fois au démon tant qu'il n'en retient aucune.
- `config.json` est ton fichier (tu y écris tes tableaux de missions) : s'il existe mais n'est pas un objet JSON valide (une virgule oubliée…), Hameau ne le remplace jamais. La langue, le nom de l'enseigne et le nom de bâtiment par défaut ne sont alors pas enregistrés (l'action répond 400, code `configUnreadable`), la page garde sa langue pour elle, et le journal le signale une fois par version du fichier. Une fois le fichier corrigé, tout repart.
- La langue reste sur la machine : elle n'est jamais envoyée à un serveur d'équipe.
