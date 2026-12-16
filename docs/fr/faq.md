# FAQ

Les questions qui reviennent : herdr, les systèmes pris en charge, l'abonnement Claude, ce qui part sur Internet, le choix d'un démon, les limites connues, et comment contribuer.

## C'est quoi, herdr ? Faut-il l'installer ?

[herdr](https://herdr.dev) est un hôte de terminal : il garde des terminaux en vie et expose un socket pour les lire et y écrire. Il est **facultatif**, et n'est pas pris en charge sous Windows.

Sans herdr, Hameau voit toutes tes sessions Claude Code par leurs hooks : statut, activité, conversation, stagiaires, en lecture seule. Avec herdr, et pour les sessions lancées dedans, tu peux en plus leur répondre, les interrompre, choisir une option, lire leur écran, et en embaucher de nouvelles depuis le Bureau. Voir [Avec herdr](quickstart.md#avec-herdr).

## Ça marche sous Windows ? Sous Linux ?

- **macOS** : oui, c'est la plateforme conseillée, avec le service launchd.
- **Linux** : le démon marche (`npm start`), les hooks et la commande `hameau` aussi. Il n'y a pas encore d'unité systemd fournie : garde le démon en marche avec l'outil de ton choix. Voir [Linux](service.md#linux).
- **Windows** : oui, avec un service qui démarre à l'ouverture de ta session, sans droits administrateur. Voir [Windows](service.md#windows). Tes sessions y sont en lecture seule : le **pilotage par herdr n'est pas pris en charge** sous Windows. WSL n'est pas testé.

## Ça marche avec un abonnement Claude ?

Oui. Hameau ne remplace pas Claude Code et ne touche pas à ta connexion : il écoute les hooks des sessions que tu lances, avec ton abonnement ou une clé d'API, peu importe. L'embauche lance le CLI interactif `claude`, avec ta connexion habituelle.

Les montants « équivalent API » de l'option « direct » sont calculés au tarif public des tokens, même si tu as un abonnement : voir [l'option « direct »](team-server.md#loption--direct-).

## Ça envoie quoi sur Internet ?

Rien, par défaut. Aucune télémétrie, aucun serveur par défaut. Deux exceptions, que tu choisis :

- la **météo réelle** dans le Bureau, si tu l'actives : des coordonnées arrondies à ~1 km vers Open-Meteo, toutes les 15 minutes ;
- la **publication vers un serveur d'équipe**, si tu relies la machine : un instantané réduit, seulement pour les dossiers choisis.

Le détail est dans [Ce qui quitte la machine](security.md#ce-qui-quitte-la-machine).

## Pourquoi un démon, et un socket ?

Les hooks de Claude Code sont des commandes brèves : il faut quelqu'un qui tienne l'état entre deux événements, lise les transcripts, donne les prénoms et serve le Bureau. C'est le démon.

Le socket Unix, lui, est la seule façon sûre pour nos outils de lui parler : seul ton compte peut s'y connecter, aucun secret n'y circule, et quand le démon est arrêté personne d'autre ne peut se faire passer pour lui, ce qui n'est pas vrai d'un port TCP. Voir [Le socket, pour nos outils](security.md#le-socket-pour-nos-outils).

C'est aussi ce qui permet à d'autres outils (un orchestrateur, une app native, un script) de se brancher par le même [protocole](../spec/README.md).

## Limites connues

- Le navigateur redemande la conversation ouverte toutes les 1,5 s, le démon rafraîchit l'état toutes les 2 s (`HAMEAU_POLL_MS`). C'est peu coûteux : seuls les octets ajoutés au transcript sont lus.
- Seules les sessions Claude Code ont un fil de messages. Les autres agents n'affichent que leur terminal.
- La sortie du terminal est relue toutes les 1,5 s, sans flux continu : herdr n'expose pas de flux brut du terminal sur son socket.
- Une pane de plus de 135 colonnes environ devient petite dans le panneau standard. Le bouton ⇤ aide ; en dessous de 8 px, un défilement horizontal prend le relais.
- Après un redémarrage de la machine, les sessions ne se rouvrent pas toutes seules : `claude --resume <id>`.

## Comment contribuer ?

Les issues et les pull requests sont les bienvenues, en français comme en anglais. Chaque commit est signé (DCO, `git commit -s`). Tout est dans [CONTRIBUTING.fr.md](../../CONTRIBUTING.fr.md) ; pour la structure du code et les tests, voir [Architecture](architecture.md).

## Et le nom « Hameau » ?

Le code est sous licence Apache-2.0, mais le nom et le logo « Hameau » ne sont pas sous licence libre : voir [TRADEMARKS.fr.md](../../TRADEMARKS.fr.md).
