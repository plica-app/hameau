# Démarrage rapide

Installe Hameau sur macOS ou Windows, branche-le à Claude Code et vois ta première session apparaître dans le Bureau. Compte cinq minutes.

## Prérequis

- **Node 24 ou plus** (le serveur tourne directement en TypeScript, sans compilation).
- **Claude Code**, avec ta connexion habituelle.
- **git**.
- **macOS ou Windows** : Hameau y tourne en service. Linux marche aussi, voir [Linux](#linux).
- Sous Windows, **Claude Code 2.1.139 ou plus récent** (`claude --version`).
- [herdr](https://herdr.dev), **facultatif**, sous macOS et Linux : voir [Avec herdr](#avec-herdr).

## Installer

```bash
git clone https://github.com/TheBidouilleAgency/hameau.git
cd hameau
npm install
npm run service:install   # build l'interface, installe le service sur 127.0.0.1:7420
npm run hooks:install     # ajoute le hook de Hameau à ~/.claude/settings.json
npm run open              # ouvre le Bureau dans le navigateur
```

Sous Windows, ces commandes sont les mêmes dans PowerShell, cmd ou Git Bash, dans un terminal ordinaire : rien ne demande les droits administrateur. Garde le dossier où il est, le service tourne depuis lui.

`npm run hooks:install` sauvegarde d'abord `~/.claude/settings.json` et garde tes autres hooks. Il installe aussi la commande `hameau`, liée depuis `~/.local/bin` si possible (voir [où sont copiés le hook et la commande](cli.md#où-sont-copiés-le-hook-et-la-commande)).

Tu peux aussi installer les hooks depuis le Bureau : **⚙ Réglages → Installer les hooks**, proposé au premier lancement.

## Voir ta première session

Lance une **nouvelle** session Claude Code, dans n'importe quel dossier :

```bash
claude
```

Elle arrive dans le Bureau avec un prénom. Les sessions déjà ouvertes avant l'installation des hooks ne les prennent qu'à leur prochain démarrage.

Pour vérifier que tout tourne (exemple de sortie) :

```bash
npm run status
```

```text
Hameau 0.6.0 (protocole 1.0) : en marche
  socket   ~/.config/hameau/hameau.sock
  Bureau   http://127.0.0.1:7420  (hameau open)
  herdr    absent : agents visibles par leurs hooks, en lecture seule (herdr permet de les piloter)
  hooks    installés
  agents   1 (au travail 1, en attente 0, en lecture seule 1)
  serveur  aucun (rien ne sort de la machine)
```

Une fois les hooks installés, `hameau status` affiche la même chose (`--json` pour un script).

## Sans le service

Pour essayer sans rien installer en service, lance le démon dans un terminal :

```bash
npm install
npm run build   # l'interface, dans dist/
npm start       # le démon, tant que ce terminal reste ouvert
```

Puis, dans un autre terminal :

```bash
npm run hooks:install
npm run open
```

## Depuis une archive de release

Chaque [release](https://github.com/TheBidouilleAgency/hameau/releases) a une archive, `hameau-<version>.tar.gz`,
avec le Bureau déjà construit et les avis de ce qu'il embarque (`THIRD_PARTY_NOTICES.txt`). Il suffit de Node 24 :
ni `npm install`, ni outils de build.

```bash
curl -LO https://github.com/TheBidouilleAgency/hameau/releases/download/v0.6.0/hameau-0.6.0.tar.gz
curl -LO https://github.com/TheBidouilleAgency/hameau/releases/download/v0.6.0/hameau-0.6.0.tar.gz.sha256
shasum -a 256 -c hameau-0.6.0.tar.gz.sha256
tar -xzf hameau-0.6.0.tar.gz && cd hameau-0.6.0
npm run service:install   # ou : npm start
npm run hooks:install
npm run open
```

Garde le dossier où il est : le service et les hooks tournent depuis lui. Pour mettre à jour, extrais la nouvelle
version à côté, puis relance les mêmes commandes depuis le nouveau dossier.

Sous Windows, dans PowerShell :

```powershell
curl.exe -LO https://github.com/TheBidouilleAgency/hameau/releases/download/v<version>/hameau-<version>.tar.gz
curl.exe -LO https://github.com/TheBidouilleAgency/hameau/releases/download/v<version>/hameau-<version>.tar.gz.sha256
(Get-FileHash hameau-<version>.tar.gz).Hash; Get-Content hameau-<version>.tar.gz.sha256   # la même valeur
tar -xzf hameau-<version>.tar.gz; cd hameau-<version>
```

puis les trois mêmes commandes `npm run`. Il faut une version plus récente que la 0.6.0, qui ne tourne pas sous Windows.

## Linux

Le démon marche sous Linux : `npm run build` puis `npm start`, à garder en marche avec l'outil de ton choix (tmux, une unité systemd écrite à la main…). `npm run service:install` ne sert que sous macOS et Windows : il n'existe pas encore d'unité systemd fournie. Voir [Hameau en service](service.md#linux).

## Avec herdr

**Pas sous Windows** : le pilotage par herdr n'y est pas pris en charge. Tes sessions s'y affichent en lecture seule, et tu leur réponds là où elles tournent.

Sans herdr, Hameau voit toutes tes sessions par leurs hooks : statut, activité, conversation, stagiaires, en **lecture seule**. herdr, l'hôte de terminal, ajoute ce qui demande la main sur le terminal :

- **piloter** un agent : lui répondre, l'interrompre, choisir une option ;
- **lire son écran** ;
- **embaucher** : lancer une nouvelle session Claude Code depuis le Bureau.

Installe herdr, puis relance `npm run service:install` : le service ajoute alors un second agent launchd qui garde le serveur herdr en marche. Seules les sessions lancées dans herdr sont pilotables ; les autres restent en lecture seule.

## Mettre à jour

```bash
git pull
npm install
npm run service:restart   # rebuild l'interface et relance le démon
npm run hooks:install     # seulement après le redémarrage du démon
```

**L'ordre compte.** Le script de hook ne parle qu'au socket du démon. Si tu installes un nouveau script avant de relancer le démon, il ne parle pas à l'ancien, et les événements sont perdus jusqu'au redémarrage. `npm run hooks:install` le rappelle quand rien ne répond sur le socket. Le démon remplace lui-même, à son démarrage, les copies du hook et de la commande installées par une ancienne version.

Si tu as changé de version de Node, relance `npm run service:install` : le chemin de `node` est figé à l'installation. Sans le service, arrête `npm start`, puis `npm run build` et `npm start`.

## Si rien n'apparaît

1. `npm run status`. « Hameau ne tourne pas » : le démon est arrêté. Regarde `npm run service:status` et le journal (`~/Library/Logs/hameau/hameau.log` sous macOS, `%LOCALAPPDATA%\hameau\logs\hameau.log` sous Windows), ou relance `npm start`.
2. « hooks non installés » : `npm run hooks:install`. « script ancien » : relance aussi `npm run hooks:install`, après `npm run service:restart`.
3. Lance une **nouvelle** session Claude Code : une session ouverte avant les hooks ne les a pas.
4. Si tu as changé `HAMEAU_HOME` ou `HAMEAU_SOCKET` pour le démon, donne la même valeur à l'environnement de tes sessions Claude Code : sinon le hook cherche le socket ailleurs (voir [variables d'environnement](cli.md#variables-denvironnement)).
5. Le navigateur affiche une page qui demande `hameau open` : ta session de navigateur a expiré (7 jours au plus) ou le jeton a changé. Relance `npm run open`.
