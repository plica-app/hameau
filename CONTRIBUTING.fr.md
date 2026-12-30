# Contribuer à Hameau

*[English](CONTRIBUTING.md)*

Merci ! Les issues et les pull requests sont les bienvenues, en français comme en anglais. Une faille de sécurité ne
se signale pas dans une issue : voir [SECURITY.md](SECURITY.md). Tout le monde respecte le
[code de conduite](CODE_OF_CONDUCT.md).

## Avant d'envoyer

- Node 24 ou plus, puis `npm install`.
- `npm test`, `npm run typecheck` et `npm run build` passent ; la CI lance aussi `npm run spec:check`,
  `npm run conformance`, gitleaks et le contrôle des licences.
- Un changement par pull request, avec un test quand c'est possible.
- Les textes de l'interface existent en français et en anglais (`web/src/i18n.ts`).
- Un changement de `shared/protocol.ts` s'accompagne de `npm run spec:gen`, de la spec à jour dans `docs/spec/`, et
  d'un numéro de version qui suit la règle de `docs/spec/README.md`.
- Une nouvelle dépendance de production doit être sous une licence de la liste de `scripts/licenses.ts`.

## Licence et DCO

Hameau est sous licence Apache-2.0 (`LICENSE`). En contribuant, tu acceptes que ta contribution soit publiée sous
cette licence.

Chaque commit porte une ligne `Signed-off-by`, qui atteste le [Developer Certificate of Origin 1.1](https://developercertificate.org/) :
tu as le droit d'envoyer ce code sous la licence du projet.

```sh
git commit -s -m "Ton message"
```

ajoute la ligne à partir de ton `user.name` et `user.email` :

```
Signed-off-by: Prénom Nom <toi@example.com>
```

Un commit oublié se corrige avec `git commit --amend -s`, ou `git rebase --signoff main` pour toute la branche.

## Publier une version

Une pull request qui monte `version` dans `package.json` (`npm version X.Y.Z --no-git-tag-version`) et change
`## [Unreleased]` en `## [X.Y.Z] - AAAA-MM-JJ` dans `CHANGELOG.md` est une release : une fois fusionnée sur `main` et la
CI verte, la CI crée le tag `vX.Y.Z` et la release GitHub (archive, SHA-256, section du CHANGELOG en notes). Ne pousse
pas le tag toi-même. Les autres merges ne publient rien. macOS est informatif : lis son résultat avant de fusionner.

## Marque

Le nom et le logo « Hameau » ne sont pas couverts par la licence du code : voir [TRADEMARKS.fr.md](TRADEMARKS.fr.md).
