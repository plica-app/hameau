# Hameau

*[English](README.md)*

**Toutes les sessions Claude Code de ta machine, en direct, dans un petit hameau en 3D.** Qui travaille, qui
t'attend, ce que fait chacun, ses stagiaires (sous-agents), ses missions. Et tu leur réponds depuis un seul
endroit.

![La vue 3D de Hameau : les agents à leur poste, les stagiaires au sous-sol, l'hôtesse à l'accueil](docs/assets/hameau.jpg)

Hameau est un petit démon local. Il écoute les hooks de Claude Code, donc il voit chaque session, d'où qu'elle
soit lancée. Il sert le **Bureau**, une interface web sur `127.0.0.1`, et un **protocole** versionné sur lequel
les orchestrateurs et d'autres outils se branchent. Rien ne quitte ta machine tant que tu ne la relies pas
toi-même à un serveur d'équipe.

- **Chaque session, en direct** : statut (au travail, attend une permission ou une décision, terminé), outil en
  cours, remplissage du contexte, conversation complète, stagiaires.
- **Agir depuis un seul endroit** : répondre, interrompre, choisir une option, lire le terminal, lancer une
  nouvelle session. Il faut pour cela l'hôte de terminal [herdr](https://herdr.dev), **facultatif** : sans lui, les
  sessions s'affichent en lecture seule.
- **Orchestrateurs et équipes** : un flux agentique déclare qui pilote qui (`HAMEAU_TEAM`, `hameau mission …`),
  et le Bureau le montre.
- **Un protocole, pas seulement une app** : [déclarations, API locale et publication](docs/spec/README.md), avec
  schémas JSON et suite de conformité.

## Prérequis

- macOS ou Windows (Linux marche avec `npm start`)
- [Node.js](https://nodejs.org) 24 ou plus, git
- [Claude Code](https://claude.com/claude-code)
- Facultatif, sous macOS et Linux : [herdr](https://herdr.dev), pour piloter les sessions et pas seulement les voir

## Démarrage rapide

```bash
git clone https://github.com/TheBidouilleAgency/hameau.git
cd hameau
npm install
npm run service:install   # construit le Bureau, garde le démon en marche (launchd, ou une tâche planifiée sous Windows)
npm run hooks:install     # Claude Code envoie ses événements à Hameau (settings.json est sauvegardé avant)
npm run open              # ouvre le Bureau dans le navigateur
```

Lance ensuite une nouvelle session Claude Code, n'importe où : elle entre dans le hameau. `npm run status` dit
ce qui tourne.

**Sans le service** (Linux, ou pour essayer) : `npm run build`, puis `npm start` dans un terminal, et
`npm run hooks:install` et `npm run open` dans un autre.

**Avec herdr** : installe-le, puis relance `npm run service:install`. Les sessions lancées dans herdr se pilotent
alors depuis le Bureau. Ce n'est pas pris en charge sous Windows : les sessions y sont en lecture seule.

## Documentation

| | |
|---|---|
| [Démarrage rapide](docs/fr/quickstart.md) | Installer, mettre à jour, dépanner |
| [Concepts](docs/fr/concepts.md) | Démon, Bureau, hooks et herdr, statuts, orchestrateurs, stagiaires |
| [Le Bureau](docs/fr/bureau.md) | La vue 3D, les conversations, le terminal, les notifications |
| [Brancher un flux agentique](docs/fr/declare.md) | Déclarer rôles, équipes et missions depuis n'importe quel orchestrateur |
| [Référence CLI](docs/fr/cli.md) | La commande `hameau`, les scripts npm, les variables d'environnement |
| [En service](docs/fr/service.md) | macOS, Windows, Linux, le dossier de données |
| [Avec Francois](docs/fr/francois.md) | Les sessions que Francois lance, dans le Bureau |
| [Serveur d'équipe](docs/fr/team-server.md) | Publication facultative vers un serveur que tu choisis |
| [Sécurité et vie privée](docs/fr/security.md) | Le socket, le jeton, ce qui quitte la machine |
| [Désinstaller](docs/fr/uninstall.md) · [FAQ](docs/fr/faq.md) · [Architecture](docs/fr/architecture.md) | |
| [Le protocole](docs/spec/README.md) | Déclarations, API locale, publication : specs et schémas (en anglais) |

La même documentation est sur [hameau.io/docs](https://hameau.io/docs), et en anglais dans [docs/en](docs/en/index.md).

## Contribuer

Les issues et les pull requests sont les bienvenues, en français ou en anglais : voir
[CONTRIBUTING.fr.md](CONTRIBUTING.fr.md) (commits signés, DCO) et le [code de conduite](CODE_OF_CONDUCT.md). Les
failles se signalent en privé : [SECURITY.md](SECURITY.md).

```bash
npm test && npm run typecheck && npm run build
npm run spec:check && npm run conformance
```

## Licence et marque

Le code de Hameau est sous licence [Apache-2.0](LICENSE), © 2026 Enzo Viry (TheBidouilleAgency). Les attributions
des tiers (polices sous OFL, modèles 3D CC0, herdr) sont dans [NOTICE](NOTICE).

Le nom et le logo « Hameau » ne sont pas sous licence libre : voir [TRADEMARKS.fr.md](TRADEMARKS.fr.md).
