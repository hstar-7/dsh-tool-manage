# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.1] - 2026-12-02

### Added

- Chinese-first README with real lab screenshots for desktop and mobile, plus an English
  `README.en.md`.
- `AGENTS.md` and a `docs/` knowledge layer: architecture, reference, development, release,
  decisions, and gaps, with a dependency-free `scripts/check-docs.sh` budget/link/index check.
- Committed `lib/` so direct GitHub installs work without pnpm build approval; removed the
  `prepare`/`prepack` lifecycle scripts and added an `engines.dsh` compatibility range.
- `lib/` is now a release-only artifact: `pnpm release:prepare` validates, builds, and stages it;
  `pnpm release:check` verifies it in the Release workflow. Daily commits must not include `lib/`.

### Changed

- README split into a usage-only guide; development and release details moved to `docs/`.
- Mobile layout: section headers wrap instead of squeezing their titles, and the save bar stays in
  normal document flow at `<=720px`.
- All `0.x` releases now publish under npm `next` and GitHub prereleases; `latest` is reserved for
  `1.0.0`.

## [0.1.0] - 2026-12-02

### Added

- Standalone repository layout (`src/host`, `src/client`, `src/shared`) with vendored tsup build
  presets and a client-bundle contract checker.
- A single **Tool manager** panel covering MCP servers, Agent Skills, variables, and the rest of
  the tool registry.
- Form-based editing of `mcp-manager` entries through the settings service, with live status,
  probe, restart, enable/disable, and per-server glyphs.
- On-disk Agent Skill discovery, editing, creation, deletion, custom scan roots, and resource
  reading under the built-in and custom skill roots.
- Named variables with `{{name}}` tokens, credential-store values, and separate human/model
  permissions.
- An in-Host MCP server exposing `mcp_manage`, `skill_manage`, `skill_roots`,
  `visibility_manage`, `catalog`, and `variable_manage`.
- Visibility policy v5 with per-server and per-skill Agent-preset injection rules.
- English and Simplified Chinese documentation, a Keep-a-Changelog release history, and an
  MIT license.
