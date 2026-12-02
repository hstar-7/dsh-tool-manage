#!/usr/bin/env bash
# Stage a release commit: validate the changelog, build, and stage lib/.
# Daily development must not run this; use `pnpm verify` instead.
set -euo pipefail

version="$(node -p "require('./package.json').version")"
if ! grep -Fq "## [$version]" CHANGELOG.md; then
  printf 'CHANGELOG.md has no "## [%s]" section; update it before releasing.\n' "$version" >&2
  exit 1
fi

# A release commit has exactly package.json, CHANGELOG.md, and lib/.
# Any other change must land as a normal commit first, so lib/ is built from
# the same source that ends up in the tag.
dirty="$(git status --porcelain=v1 --untracked-files=all | cut -c4- | grep -vE '^(package.json|CHANGELOG.md|lib/)' || true)"
if [ -n "$dirty" ]; then
  printf 'Working tree has changes outside the release surface:\n%s\n' "$dirty" >&2
  printf 'Commit those first (without lib/), then run release:prepare again.\n' >&2
  exit 1
fi

pnpm verify

# lib/ is release-only. Stage exactly the release surface, never `git add -A`.
git add -- package.json CHANGELOG.md lib

printf '\nStaged release files for %s:\n' "$version"
git status --short -- package.json CHANGELOG.md lib
printf '\nNext: review the diff, commit, tag, and push:\n'
printf '  git commit -m "chore(release): v%s"\n' "$version"
printf '  git tag -a v%s -m "v%s"\n' "$version" "$version"
printf '  git push origin main --follow-tags\n'
