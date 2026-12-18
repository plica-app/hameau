# Publier vers un serveur d'équipe

Facultatif. Une fois la machine reliée à un serveur d'équipe, le démon y publie un instantané réduit de son bâtiment, pour que l'équipe voie qui travaille et qui attend. Le format publié est la norme décrite dans [la spec de publication](../spec/publication.md) ; cette page dit ce que tu choisis et ce qui part.

## Aucun serveur par défaut

Hameau ne connaît **aucun serveur** : sans liaison, rien ne sort de la machine. Pour relier, il faut l'adresse `https://` que donne le serveur d'équipe. Le démon ne fait que publier : l'affichage du village, la page que l'équipe regarde, appartient au serveur d'équipe (par exemple Plica). Rien ne revient vers la machine, le serveur ne donne jamais d'ordre.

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
