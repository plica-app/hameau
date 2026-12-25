# Avec Francois

Francois est une application qui lance des sessions Claude Code et leur répond dans sa propre fenêtre. Hameau les montre dans le Bureau, à côté de toutes les autres. Les deux sont des projets séparés : chacun marche sans l'autre.

## Brancher les deux

1. Installe Hameau et ses hooks : [Démarrage rapide](quickstart.md). Sous Windows, le [service](service.md#windows) le garde en marche.
2. Lance une **nouvelle** session depuis Francois : une session ouverte avant les hooks ne les a pas.

Il n'y a rien à régler dans Hameau. Les hooks de Claude Code signalent chaque session, d'où qu'elle soit lancée, et Francois se fait reconnaître par une variable d'environnement, `HAMEAU_HOST=francois`.

## Ce que tu vois

- **La session reste là entre deux tours**, même si chaque tour est un processus à part : *terminée*, et « à relire » si elle a changé des fichiers. Elle disparaît après 30 minutes sans nouvelles, 12 heures si elle t'attend.
- **Le Bureau dit où répondre** : « dans francois ». Il montre la permission ou la question, mais c'est dans Francois que tu réponds.
- **Une seule notification** : Francois prévient, Hameau se tait pour ces sessions.
- **Rien de plus ne sort de la machine** : le nom de l'application n'est jamais publié à un serveur d'équipe. Une exception, si tu actives les [missions](team-server.md#missions) (pas encore publiées, désactivées par défaut) et autorises Francois pour un dossier : le serveur apprend alors si Francois accepte des missions sur cette machine.

## Un autre compte Claude dans Francois

Chaque compte ajouté à Francois a son propre dossier de configuration (`CLAUDE_CONFIG_DIR`). Sous Windows, il y copie `settings.json` une seule fois, à la création du compte : un compte créé **avant** les hooks de Hameau ne les a pas, et ses sessions n'apparaissent pas.

1. Trouve le dossier : dans une session de ce compte, demande à Claude d'afficher `CLAUDE_CONFIG_DIR`.
2. Depuis le dépôt de Hameau, installe les hooks dans ce dossier, puis lance une nouvelle session :

```powershell
npm run hooks:install -- "C:\chemin\du\compte"
```

Plusieurs dossiers peuvent se suivre. Seul leur `settings.json` change, jamais les identifiants. Un compte créé **après** les hooks n'a besoin de rien. Pour les retirer : voir [Plusieurs comptes Claude](cli.md#plusieurs-comptes-claude).

## Si quelque chose manque

- **Aucune session de Francois n'apparaît** : `npm run status` dit si le démon tourne et si les hooks sont installés. Si tu as changé `HAMEAU_HOME` ou `HAMEAU_SOCKET`, Francois doit avoir les mêmes valeurs dans son environnement. Sous Windows, mets-les dans les variables d'environnement de ton compte, puis rouvre Francois.
- **Seules les sessions d'un compte manquent** : ce compte n'a pas les hooks. Voir [Un autre compte Claude dans Francois](#un-autre-compte-claude-dans-francois).
- **Une session disparaît à la fin de chaque tour, ou Hameau notifie aussi** : cette version de Francois ne pose pas `HAMEAU_HOST`. Mets-la à jour.
- **Francois ne trouve pas la commande `hameau`** : `npm run hooks:install` dit quel dossier ajouter à ton `PATH`. Voir [Sous Windows](cli.md#sous-windows).

Pour voir le résultat sans Francois, lance une session à la main :

```powershell
$env:HAMEAU_HOST = "francois"; claude -p "Dis bonjour"; Remove-Item Env:HAMEAU_HOST
```

Une autre application peut faire la même chose avec son propre nom : voir [Ton application lance les sessions et leur répond](declare.md#ton-application-lance-les-sessions-et-leur-répond). Les règles exactes sont dans [la spec](../spec/declarations.md#sessions-with-a-host-application).
