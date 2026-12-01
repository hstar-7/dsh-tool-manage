# Releasing

Releases are driven by annotated Git tags. Pushing a tag that matches
`v<semver>` runs the **Release** workflow, which checks the tag against
`package.json`, verifies the tree, publishes to npm, and creates the GitHub
Release.

## Versioning rules

- The project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html):
  `MAJOR.MINOR.PATCH`.
- Tags are annotated and always named `vX.Y.Z` (for example `v0.1.0`). No
  `release-` prefix, no bare version, no spaces.
- A tag must point at a commit on `main` and must match `package.json`
  `version`. The workflow fails on a mismatch before publishing anything.
- Never move, delete, or reuse a published tag. Ship a new patch release
  instead.
- Prereleases use `vX.Y.Z-rc.N` (or `-beta.N`). They are published to npm
  under the `next` dist-tag and marked as a prerelease on GitHub; stable tags
  publish under `latest`.

| Tag           | npm dist-tag | GitHub Release |
| ------------- | ------------ | -------------- |
| `v0.1.0`      | `latest`     | normal         |
| `v0.2.0-rc.1` | `next`       | prerelease     |
| `v1.0.0`      | `latest`     | normal         |

## One-time repository setup

1. Push the repository to GitHub with `main` as the default branch.
2. Add an npm token as the repository secret `NPM_TOKEN`
   (Settings → Secrets and variables → Actions). The token needs publish
   rights for the `@hcstar` scope and 2FA bypass, because CI cannot answer a
   one-time password prompt.
3. Optional but recommended: add a tag protection rule for `v*`
   (Settings → Tags) so release tags cannot be moved or deleted.
4. Optional: require the **CI** workflow on `main` (Settings → Branches).
5. `package.json` already points `repository`, `homepage`, and `bugs` at
   `https://github.com/hstar-7/dsh-tool-manage`. Update those fields if the
   repository moves; they are what npm shows on the package page and a
   prerequisite for enabling npm provenance later.

## Release flow

1. In `CHANGELOG.md`, move the items under `## [Unreleased]` into a new
   `## [X.Y.Z] - YYYY-MM-DD` section.
2. Bump `version` in `package.json` to the same `X.Y.Z`.
3. Run `pnpm verify` locally. Optionally run `pnpm pack` and smoke-install the
   tarball into a throwaway DSH profile.
4. Commit the release preparation:

   ```bash
   git add CHANGELOG.md package.json
   git commit -m "chore(release): vX.Y.Z"
   ```

5. Create the annotated tag and push it with the commit:

   ```bash
   git tag -a vX.Y.Z -m "vX.Y.Z"
   git push origin main --follow-tags
   ```

6. The **Release** workflow now:
   - checks that the tag version equals `package.json` `version`;
   - runs lint, formatting, typecheck, build, and the test suite;
   - extracts the matching `CHANGELOG.md` section;
   - publishes with `pnpm publish --access public --tag <latest|next>`;
   - creates the GitHub Release with that section as its body.

7. Check the npm package page and the GitHub Release. If the workflow fails
   after publishing, do not reuse the tag: fix forward with a new patch
   version.

## Registry note

Local development uses the `.npmrc` mirror (`registry.npmmirror.com`) for
speed. Both GitHub workflows set `NPM_CONFIG_REGISTRY=https://registry.npmjs.org/`,
so CI installs and publishes against the official npm registry.

## Manual fallback

If Actions is unavailable, publish from a clean checkout of the tagged commit:

```bash
pnpm install --frozen-lockfile
pnpm verify
pnpm publish --access public --no-git-checks --tag latest \
  --registry https://registry.npmjs.org/
```

GitHub Release notes can be generated from the changelog with:

```bash
node scripts/release-notes.mjs vX.Y.Z
```
