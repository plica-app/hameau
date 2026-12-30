# Contributing to Hameau

*[Français](CONTRIBUTING.fr.md)*

Thanks! Issues and pull requests are welcome, in English or in French. Please report a security problem privately,
never in an issue: see [SECURITY.md](SECURITY.md). Everyone follows the [code of conduct](CODE_OF_CONDUCT.md).

## Before you send

- Node 24 or later, then `npm install`.
- `npm test`, `npm run typecheck` and `npm run build` pass. The CI also runs `npm run spec:check`,
  `npm run conformance`, gitleaks and the license check.
- One change per pull request, with a test when possible.
- Interface texts exist in French and English (`web/src/i18n.ts`).
- A change to `shared/protocol.ts` comes with `npm run spec:gen`, the spec updated in `docs/spec/`, and a version
  number that follows the rule in `docs/spec/README.md`.
- A new production dependency must be under a license of the allow-list in `scripts/licenses.ts`.

## License and DCO

Hameau is under the Apache-2.0 license (`LICENSE`). By contributing, you agree that your contribution is published
under that license.

Every commit carries a `Signed-off-by` line, which certifies the
[Developer Certificate of Origin 1.1](https://developercertificate.org/): you have the right to send this code under
the project's license. The CI checks it.

```sh
git commit -s -m "Your message"
```

adds the line from your `user.name` and `user.email`:

```
Signed-off-by: First Last <you@example.com>
```

Forgot one? `git commit --amend -s` fixes the last commit, `git rebase --signoff main` the whole branch.

## Releasing

A pull request that raises `version` in `package.json` (`npm version X.Y.Z --no-git-tag-version`) and turns
`## [Unreleased]` in `CHANGELOG.md` into `## [X.Y.Z] - YYYY-MM-DD` is a release: once merged on `main` and the CI
green, the CI creates the tag `vX.Y.Z` and the GitHub release (archive, SHA-256, the CHANGELOG section as notes). Don't
push the tag yourself. Any other merge releases nothing. macOS is informational: read its run before you merge.

## Trademark

The name and the logo "Hameau" are not covered by the code's license: see [TRADEMARKS.md](TRADEMARKS.md).
