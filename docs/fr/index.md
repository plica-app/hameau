# Hameau

Hameau montre tes sessions Claude Code dans un petit bureau en 3D. C'est un démon local, open source (Apache-2.0), qui voit toutes les sessions d'une personne sur une machine, les affiche dans une interface web, le Bureau, et expose un protocole versionné pour que d'autres outils s'y branchent.

Le démon tourne sur ta machine. Il apprend ce que fait chaque session par les **hooks Claude Code** : début de session, message, outil lancé, permission demandée, fin de tour. Il lit les transcripts pour afficher les vraies conversations, donne un prénom à chaque agent et suit ses stagiaires (les subagents).

Avec [herdr](https://herdr.dev), un hôte de terminal facultatif, Hameau peut aussi **piloter** les sessions qui y tournent : leur répondre, les interrompre, choisir une option, lire leur écran, en embaucher de nouvelles. Sans herdr, tout est visible, en lecture seule.

Rien ne quitte la machine. Si tu le choisis, le démon peut publier un instantané réduit vers un serveur d'équipe dont tu donnes l'adresse. Il n'en connaît aucun par défaut.

```text
claude (ton abonnement) ── hooks ──▶ démon Hameau ◀── socket ──▶ herdr (facultatif)
                                         │  transcripts, stagiaires, prénoms, missions
                                         ├── SSE / POST ──▶ le Bureau (navigateur, 127.0.0.1:7420)
                                         ├── socket Unix ──▶ la commande hameau, tes scripts, une app native
                                         └── publication seule ──▶ un serveur d'équipe (facultatif)
```

## Les pages

| Page | Pour |
|---|---|
| [Démarrage rapide](quickstart.md) | Installer Hameau et voir ta première session |
| [Concepts](concepts.md) | Le démon, le Bureau, les sources, les statuts, les équipes, les stagiaires |
| [Le Bureau](bureau.md) | La vue 3D, la messagerie, le terminal, les notifications, l'embauche |
| [Brancher un flux agentique](declare.md) | Dire à Hameau ce que fait une session : rôle, équipe, mission |
| [Référence](cli.md) | La commande `hameau`, les scripts npm, les variables d'environnement |
| [Hameau en service](service.md) | macOS, Windows, Linux, le dossier de données |
| [Avec Francois](francois.md) | Les sessions que Francois lance, dans le Bureau |
| [Serveur d'équipe](team-server.md) | Publier vers un serveur d'équipe, si tu le veux |
| [Sécurité et vie privée](security.md) | Le socket, le jeton, le navigateur, ce qui sort de la machine |
| [Tout désinstaller](uninstall.md) | Retirer tout ce que Hameau a posé |
| [FAQ](faq.md) | herdr, Windows et Linux, abonnement, limites connues |
| [Architecture](architecture.md) | La structure du code, les tests, pour contribuer |

Le protocole lui-même est décrit, en anglais, dans [la spécification](../spec/README.md) : [déclarations](../spec/declarations.md), [API locale](../spec/local-api.md) et [publication](../spec/publication.md).
