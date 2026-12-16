# Brancher un flux agentique

Hameau ne devine pas ce que fait une session : un orchestrateur (un plugin, Cohorte, un script) le **déclare**. Cette page montre les trois façons de le faire, et les tableaux de missions pour les flux qui ne déclarent rien. La norme, avec chaque clé et ses limites, est dans [la spec des déclarations](../spec/declarations.md).

Les déclarations l'emportent sur le tableau de missions et sur toute déduction. Elles restent sur la machine, gardées une semaine après leur dernier changement dans `~/.config/hameau/declarations.json` (`HAMEAU_DECLARATIONS`).

## Ce qu'on peut déclarer

| Clé | Valeurs | Sens |
|---|---|---|
| `role` | `orchestrator` ou `agent` | Un orchestrateur est épinglé et s'installe à la direction |
| `team` | texte | L'équipe : un orchestrateur et les sessions qu'il pilote ou observe (`acme`, `cohorte`…) |
| `control` | `piloted`, `observed` ou `free` | Comment l'orchestrateur suit cette session |
| `manager` | un identifiant de session | L'orchestrateur qui la pilote, s'il n'y a pas d'équipe |
| `title`, `status`, `link` | texte, texte, adresse | La mission : titre, statut, lien (ticket, pull request) |
| `fields` | paires clé, valeur | Des faits en plus, affichés avec la mission |

Une valeur vide efface la clé. Une clé inconnue ou une valeur invalide est ignorée, jamais une erreur. Les orthographes françaises sont acceptées : `orchestrateur`, `pilotée`, `observée`, `autonome`.

## Au lancement : les variables d'environnement

Le hook lit ces variables à chaque événement de la session :

| Variable | Sens |
|---|---|
| `HAMEAU_ROLE` | `orchestrator` (épinglé, à la direction) ou `agent` |
| `HAMEAU_TEAM` | l'équipe |
| `HAMEAU_CONTROL` | `piloted`, `observed` ou `free` |
| `HAMEAU_MANAGER` | l'identifiant de session de l'orchestrateur qui la pilote (s'il n'y a pas d'équipe) |
| `HAMEAU_MISSION` | le titre de la mission |

```bash
HAMEAU_ROLE=orchestrator HAMEAU_TEAM=acme claude
HAMEAU_TEAM=acme HAMEAU_CONTROL=piloted HAMEAU_MISSION="Recette 1.1" claude
```

## Ton application lance les sessions et leur répond

Si ton application montre des sessions Claude Code dans sa propre fenêtre et leur répond là, pose une variable de plus, `HAMEAU_HOST`, avec son nom court :

```bash
HAMEAU_HOST=francois claude -p "Corrige le test de connexion"
```

- La session reste visible entre deux tours, même si chaque tour est un processus à part : *terminée*, et « à relire » si des fichiers ont changé. Elle disparaît après 30 minutes sans nouvelles, 12 heures si elle t'attend.
- Le Bureau dit où répondre (« dans francois »). Il n'écrit pas à la session, même dans herdr.
- Hameau ne notifie pas pour elle : ton application le fait.

Ce n'est pas une déclaration : seul l'environnement la donne, chaque événement la redit, et elle ne quitte jamais la machine. Les règles exactes sont dans [la spec](../spec/declarations.md#sessions-with-a-host-application).

## En cours de route : la commande `hameau`

Depuis la session elle-même : la commande lit `CLAUDE_CODE_SESSION_ID`, que Claude Code donne à chaque session. Elle est installée avec les hooks (voir [la commande hameau](cli.md#la-commande-hameau)).

```bash
hameau mission --title "Recette 1.1" --status "en recette" --link https://tickets.example/DEMO-137 --field "Branche=feat/x"
hameau mission --role orchestrator --team acme
hameau mission --team acme --control piloted
hameau mission clear      # oublie la mission
hameau forget             # oublie tout ce que la session a déclaré
hameau whoami             # affiche l'identifiant de cette session
```

`--session <id>` déclare pour une autre session : un orchestrateur qui déclare pour les sessions qu'il lance. Les valeurs ne passent jamais sur une ligne de commande : la commande les envoie au démon sur l'entrée standard, par le socket.

## Depuis n'importe quel programme : `POST /api/declare`

La même chose par le socket du démon, en JSON ou en formulaire :

```bash
SOCK="${HAMEAU_SOCKET:-${HAMEAU_HOME:-$HOME/.config/hameau}/hameau.sock}"
curl -s --unix-socket "$SOCK" -X POST http://localhost/api/declare \
  -H 'content-type: application/json' \
  -d '{"session":"'"$CLAUDE_CODE_SESSION_ID"'","title":"Recette 1.1","team":"acme","control":"piloted","fields":{"Branche":"feat/x"}}'
# {"ok":true,"changed":true}
```

`session` est obligatoire. `clear_mission: true` oublie la mission, `forget: true` oublie tout. Le détail est dans [la spec](../spec/declarations.md#3-post-apideclare-for-any-program).

## Tableaux de missions

Pour les flux qui ne déclarent rien : un ou plusieurs tableaux markdown, chacun avec son vocabulaire, dans `~/.config/hameau/config.json` (`HAMEAU_CONFIG`) :

```json
{ "boards": [{
    "path": "~/runs/index.md",
    "team": "mon-equipe",
    "columns": { "title": 0, "status": "Statut", "agent": "Agent" },
    "control": { "piloted": "^\\s*pilot", "observed": "^\\s*observ" },
    "done": "termin|fermée|abandon",
    "orchestrator": { "agent": "orchestrator", "space": "^Mon - Orchestrator$" }
}] }
```

Les lignes sont rattachées aux sessions par un identifiant de session présent dans la ligne, sinon par le nom de l'agent. Avec `team`, l'orchestrateur du tableau et ses sessions forment une équipe, avec leur propre bâtiment.

Sans fichier de config, `HAMEAU_MISSIONS` (chemin) et `HAMEAU_PIN_SPACE` (regex du space) décrivent un seul tableau, avec le vocabulaire par défaut.

`config.json` est ton fichier : s'il n'est pas un objet JSON valide, Hameau ne le remplace jamais (voir [Langue de l'interface](bureau.md#langue-de-linterface)).

## Plusieurs orchestrateurs

Chacun déclare son équipe ; chaque session rejoint la sienne, par `HAMEAU_TEAM` ou `HAMEAU_MANAGER`. Une session d'une équipe qui a un orchestrateur est pilotée par défaut. Les missions déclarées vont sur le tableau blanc de leur équipe.

Sans déclaration, les anciennes règles s'appliquent : agent herdr nommé `orchestrator`, `HAMEAU_PIN_SPACE`, tableau `HAMEAU_MISSIONS`.
