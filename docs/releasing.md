# Releasing

Releases are driven by annotated Git tags. Pushing a tag that matches
`v<semver>` runs the **Release** workflow, which checks the tag against
`package.json`, verifies the tree, publishes to npm with **OIDC trusted
publishing**, and creates the GitHub Release.

No long-lived npm token is stored in the repository. The workflow requests a
short-lived OIDC token (`id-token: write`) that npm exchanges for a publish
credential bound to this repository and `release.yml`.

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

## One-time bootstrap (required before the first OIDC release)

npm does not allow the **first** publish of a package to use OIDC: the
package must already exist before a trusted publisher can be configured
([npm/cli#8544](https://github.com/npm/cli/issues/8544)). Bootstrap it once
with interactive 2FA, then remove the bootstrap tag.

1. Log in with an account that can publish the `@hcstar` scope. This stores a
   short-lived session, not a long-lived automation token:

   ```bash
   npm login --registry https://registry.npmjs.org/
   ```

2. Publish a `0.0.0` stub under the non-default `bootstrap` tag, then restore
   the real version:

   ```bash
   npm version 0.0.0 --no-git-tag-version
   npm publish --access public --tag bootstrap
   git checkout -- package.json
   npm logout
   ```

3. Create the trusted relationship for this repository and workflow:

   ```bash
   npm login --registry https://registry.npmjs.org/
   npm trust github @hcstar/dsh-tool-manage \
     --file release.yml \
     --repo hstar-7/dsh-tool-manage \
     --allow-publish
   npm logout
   ```

   `--allow-publish` is required. Without it, the trust only allows
   `npm stage publish`, and the Release workflow fails with a permissions
   error. The equivalent web UI is npmjs.com → package → **Settings** →
   **Trusted publishing** → GitHub Actions, with user `hstar-7`, repository
   `dsh-tool-manage`, workflow `release.yml`, and **Allow npm publish**
   checked.

4. The new trust must complete a real OIDC publish within **2 days** or it
   expires. Continue with the release flow below promptly; the `v0.1.0` tag
   below is that first publish.

5. Optional hardening after the first OIDC publish succeeds: npmjs.com →
   package → **Settings** → **Publishing access** → require 2FA and disallow
   tokens. Remove any unused tokens. `npm dist-tag rm @hcstar/dsh-tool-manage
bootstrap` also removes the bootstrap tag (this needs the dist-tag
   permission or an interactive login).

The workflow's publish step also skips a version that is already on npm, so a
re-run of a tag or the bootstrap stub never fails the release.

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
   - publishes with `npm publish --access public --tag <latest|next>` using
     OIDC, skipping the publish when that version already exists;
   - creates the GitHub Release with that section as its body.

7. Check the npm package page and the GitHub Release. If the workflow fails
   after publishing, do not reuse the tag: fix forward with a new patch
   version.

## Requirements

- npm CLI 11.5.1 or later and Node 22.14.0 or later for OIDC. The workflow
  uses Node 24, whose bundled npm satisfies this.
- GitHub-hosted runners (trusted publishing does not support self-hosted
  runners yet).
- A public repository for automatic provenance attestations. This repository
  is public.

## Registry note

The repository pins `registry=https://registry.npmmirror.com/` in `.npmrc`
for faster installs in mainland China, while `@hcstar/*` stays on npmjs:

```ini
registry=https://registry.npmmirror.com/
@hcstar:registry=https://registry.npmjs.org/
```

Both GitHub workflows set `NPM_CONFIG_REGISTRY=https://registry.npmjs.org/`,
so CI ignores the mirror. Because the default registry is the mirror, point
npm auth/publish/trust commands at npmjs explicitly:

```bash
export NPM_CONFIG_REGISTRY=https://registry.npmjs.org/
npm login --auth-type=web
npm whoami
npm publish --access public --tag <tag>
npm trust github ...
```

## Manual fallback

If Actions is unavailable, publish from a clean checkout of the tagged commit
with an interactive login instead of OIDC:

```bash
npm login --registry https://registry.npmjs.org/
pnpm install --frozen-lockfile
pnpm verify
npm publish --access public --tag latest
npm logout
```

GitHub Release notes can be generated from the changelog with:

```bash
node scripts/release-notes.mjs vX.Y.Z
```
