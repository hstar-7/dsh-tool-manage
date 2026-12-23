# @hcstar/dsh-tool-manage

**English** | [简体中文](README.md)

[![CI](https://github.com/hstar-7/dsh-tool-manage/actions/workflows/ci.yml/badge.svg)](https://github.com/hstar-7/dsh-tool-manage/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@hcstar/dsh-tool-manage.svg)](https://www.npmjs.com/package/@hcstar/dsh-tool-manage)
[![license](https://img.shields.io/npm/l/@hcstar/dsh-tool-manage.svg)](LICENSE)

One sidebar entry for everything a DSH profile hands to the model: **MCP servers, Agent Skills, named variables, per-resource visibility (fully visible / on demand / hidden), and the rest of the tool registry** — without editing config files or memorising CLI commands.

This plugin is a management surface, not a marketplace. There is no catalog, no install button, and no second copy of your configuration: MCP entries are the same `mcp-manager` config the settings page writes, Skills are the files on disk, and variable values stay in the Harness credential store.

![Tool manager](https://raw.githubusercontent.com/hstar-7/dsh-tool-manage/main/docs/assets/screenshots/mcp-servers.png)

## Why use it

- **One panel instead of scattered config**: MCP servers, Skills, variables, injection policy, and a tool registry overview live in one sidebar, split into tabs.
- **Forms, not hand-written JSON**: create/edit MCP servers, test connections, restart, enable/disable, and set icons from the panel.
- **Skills are files**: browse, edit, create, and delete them in place; changes are synced to disk, with no second skill library. The file area renders Markdown with heading navigation.
- **Variables are separate from secrets**: the plugin owns metadata, labels, descriptions, and model permissions; values stay in the Harness credential store. The panel always has full read/write/delete access, and only the model's read/write/delete rights are configurable.
- **The Agent can operate too**: a built-in MCP server exposes the same management actions to the Agent; on-demand groups appear as a catalog in the system prompt.
- **AI-assisted descriptions**: generate tool-group and MCP server descriptions in place; description templates, issue-handling templates, and skill scan roots live in the top-right Settings panel.
- **The Agent reports, the human decides**: the Agent records defects in Skills, MCP tools, core tools, or the runtime; the Issues tab filters and grades them, and turns any report into a repair prompt.
- **Status at a glance**: the panel header shows the plugin version, and the **Tool manager** sidebar row shows the open issue count when there are pending issues.
- **Help in settings**: a Markdown help section explains default injection, test mode, group protection, and each feature's boundaries, with a heading outline.
- **Test mode**: mark a tool, Skill, or whole MCP server as DEV; the first real call from the AI gets a reminder to report defects, handy for gradual validation.
- **Safer state files**: every state file has its own schema version; an unsupported version keeps the original file and disables writes, and the panel offers raw-data copy or an explicitly confirmed reset.
- **Works on narrow screens**: on phones and tablets Skills switches between list and detail, file preview can go fullscreen with a hideable file list, and the save bar stays in normal flow.

## Features

### MCP servers

- Lists servers from `mcp-manager` plus plugin-provided servers, with live status, tool count, and source.
- Form editing for stdio / streamable-http entries; test, restart, enable/disable, and set a one/two-character or emoji icon.
- The server description comes first below the title (up to 500 characters, empty clears it); "Generate with AI" uses the current default model to fill the draft and does not save automatically.
- Per-server Agent-preset visibility: fully visible, hidden but loadable on demand, or fully hidden. On-demand groups enter the `session_visibility_manage` catalog by group. The built-in `dsh-tool-manage` server is read-only here, so it cannot be deleted by accident.
- A stuck connection is explainable: the status tag opens the state timeline, retry plan, and last error; the timeline is kept in Host memory and clears on restart. For stdio servers, **Startup log** re-runs the command and shows the real terminal output, with secret values redacted.
- Destructive actions ask for confirmation.

![MCP servers](https://raw.githubusercontent.com/hstar-7/dsh-tool-manage/main/docs/assets/screenshots/mcp-servers.png)

### Skills

- Scans built-in and custom roots, grouped by source; supports directory bundles (`<dir>/SKILL.md`) and flat `.md` files.
- Form editing for `name` / `description` / `whenToUse` / model invocation / user invocation, or raw-file editing.
- Create, delete, and read resource files; read-only roots and runtime Skills are display-only.
- The file viewer renders `SKILL.md` and `.md` resources as Markdown with a Preview / Source toggle and heading navigation; on narrow screens it can go fullscreen and hide the file list.
- A duplicate Skill name keeps only the highest-priority copy, and the panel shows which source was shadowed.

![Skills](https://raw.githubusercontent.com/hstar-7/dsh-tool-manage/main/docs/assets/screenshots/skills.png)

### Issues

- The Agent reports through the built-in `issue_manage` tool (always visible; visibility rules cannot hide it): when using a Skill, tool, or MCP tool, a confirmed problem can be reported. Issues target a Skill, MCP tool, core tool, or the current runtime, with severity suggestion / normal / severe / blocking. The Agent has the same issue actions as a person — list/get, reopen, dismiss, change severity/kind, and mark an issue resolved with `resolve` plus a fix note; `delete` is off by default and must be enabled in settings before the Agent can delete issues. Only a person archives a resolved issue as the final review. Repeats increment the count and raise severity only until severity is explicitly set (by a person or the Agent); resolved or archived issues reopen on a repeat report, while dismissed issues stay dismissed.
- Filter by status, kind, and severity; copy one or many reports as Markdown; bulk mark resolved or dismissed. In the detail pane, edit kind and severity directly and switch status from the bottom dropdown.
- Select any report and choose Handle: pick a workspace and Agent preset, add extra instructions, render the repair prompt, and request a new session draft. The prompt template is editable in the top-right Settings panel. MCP and core-tool reports are diagnosed and recorded, not edited upstream.

![Issues](https://raw.githubusercontent.com/hstar-7/dsh-tool-manage/main/docs/assets/screenshots/issues.png)

### Test mode

- Turn on test mode from an MCP server, Skill, or tool detail; the tool table on an MCP server page has a **Test** column for individual tools, and the MCP/Skill lists show a highlighted DEV badge. A server-level mark covers that server's current and future tools.
- When the Agent actually calls a marked target, it receives a one-time `【测试模式】` reminder to report real defects through `issue_manage`; it is not disturbed when there is nothing real to report.
- Only a human can change marks in the panel; the Agent cannot mark itself. Each live Agent is reminded once per effective mark, including nested PTC calls. Resuming a session or reloading the plugin reminds it again.

### Variables

- Names are POSIX identifiers; MCP forms reference them as `{{name}}`, resolved by the MCP client at connect time.
- Metadata (label, description, model permissions) lives in the plugin state directory; values live in the Harness credential store and are masked in the panel.
- Only the model's read/write/delete permissions are configurable (default: no read, write allowed, no delete); the panel always has full read/write/delete access. Deleting a variable also removes its credential.

![Variables](https://raw.githubusercontent.com/hstar-7/dsh-tool-manage/main/docs/assets/screenshots/variables.png)

### Other tools

- Collect Host-registered non-MCP tools into custom groups, with the default group as the fallback.
- Groups can carry a description (with AI generation in the editor) shown under the title; MCP servers also appear as groups (`mcp:<server>`).
- Each group and MCP server can be set per Agent preset to fully visible, on demand, or fully hidden: on-demand groups enter the AI catalog by name, description, and tool count, and the AI loads a group or one tool for the current session through `session_visibility_manage` (`catalog` / `browse` / `load` / `load_tool`), with state isolated per session; fully hidden groups cannot be loaded.
- Add or move tools in bulk from a group page or while creating a group; each group can enable test mode, and a row expands for its parameter schema or group selector.
- Every state file has its own schema version; an unsupported version keeps the original file and disables writes, and the panel offers raw-data copy plus an explicitly confirmed reset.
- `run_code` stays in the default group and is always visible; protected group capabilities cannot be changed.
- Invalid or temporarily unreadable rules collect under "Anomalies" for batch deletion; unknown rows stay read-only to avoid accidental deletion.

![Other tools](https://raw.githubusercontent.com/hstar-7/dsh-tool-manage/main/docs/assets/screenshots/other-tools.png)

### Mobile

On narrow screens the panel switches to one column: the five tabs merge into a single horizontally scrollable strip that keeps the active tab in view, the list is capped, detail scrolls naturally, save/delete actions return to document flow, and dialogs become bottom sheets. Settings stays full-screen, with its left navigation turning into a horizontally scrollable strip. On narrow screens Skills alternates between the list and detail, and file preview opens a fullscreen overlay with a hideable file list. These are real 390px-wide captures:

<p align="center">
  <img src="https://raw.githubusercontent.com/hstar-7/dsh-tool-manage/main/docs/assets/screenshots/mobile-mcp.png" width="320" alt="MCP servers on a phone">
  <img src="https://raw.githubusercontent.com/hstar-7/dsh-tool-manage/main/docs/assets/screenshots/mobile-skills.png" width="320" alt="Skills editor on a phone">
</p>

## Install

Requirements: DSH `>=0.2.3-alpha.2 <0.4.0` (`0.2.x` and `0.3.x`); building from source needs Node `>=24.9`. Restart the Host after installing; **Tool manager** appears in the left sidebar.

### From npm (recommended)

```bash
dsh plugin --profile web add @hcstar/dsh-tool-manage
dsh restart
```

The npm package ships a prebuilt `lib/`, so no install-time build script runs. A `0.x` API is still unstable, but plain releases go to npm `latest`; only `-alpha`/`-rc`/`-beta` pre-releases use `next`.

### From GitHub

The repository ships the `lib/` built for the latest release, so a GitHub install works directly: no `allowBuilds`, no pnpm build-script approval, no local build. Daily development does not refresh that `lib/`, so a repo install is the last release build and may lag `main`; use the source-checkout flow for the latest code.

```bash
dsh plugin --profile web add "github:hstar-7/dsh-tool-manage#<commit>"
dsh restart
```

Pin a commit rather than a floating branch. If you change the source and install from your own fork, run `pnpm build` before installing (or use the source-checkout flow below). Do not commit `lib/` for daily changes; it is release-only.

### Local tarball

```bash
pnpm pack
dsh plugin --profile web add ./hcstar-dsh-tool-manage-0.9.0.tgz
dsh restart
```

### From a source checkout

```bash
pnpm install
pnpm build
dsh plugin --profile web add file:/path/to/dsh-tool-manage
dsh restart
```

A `file:` dependency reads the repository's `lib/` directly, so run `pnpm build` after source changes. See [Development](docs/development.md) for the local loop.

## First run

1. Open **Tool manager** in the left sidebar. A single tab strip lists MCP servers, Skills, Other, Variables, and Issues in that order; scroll it horizontally when space is tight. The top-right gear opens full-screen settings with description prompt, issue-handling prompt, skill scan directories, and Help in the left navigation; read **Help** there if a switch's boundaries are unclear.
2. In **MCP servers**, click **New server**, fill in the command or URL, and use **Test** before saving.
3. In **Skills**, pick a skill, edit its description or body, then click **Save changes**. Read-only skills are marked.
4. In **Variables**, create a variable and set the model's read/write/delete permissions; reference it as `{{name}}` in an MCP form.
5. In **Other**, create a group and move tools into it; configure injection and test mode per group, and expand a tool to inspect its parameter schema.
6. In **Issues**, review reports from the Agent, filter by status, severity, or kind; edit kind/severity or switch status from the bottom dropdown in the detail pane, and copy or generate a repair prompt.

## Where data lives

| Data               | Location                                                                   |
| ------------------ | -------------------------------------------------------------------------- |
| MCP servers        | The profile's `mcp-manager` config (the same one the settings page writes) |
| Skills             | `$DSH_HOME/skills`, `$DSH_AGENTS_HOME/skills`, and custom roots            |
| Variable metadata  | `$DSH_HOME/dsh-tool-manage/variables.json`                                 |
| Variable values    | `$DSH_HOME/.credentials.yaml` (Harness credential store)                   |
| Tool groups        | `$DSH_HOME/dsh-tool-manage/tool-groups.json`                               |
| Session unlock     | `$DSH_HOME/dsh-tool-manage/sessions/<session>.json`                        |
| Injection policy   | `$DSH_HOME/dsh-tool-manage/policy.json`                                    |
| Issues             | `$DSH_HOME/dsh-tool-manage/issues.json`                                    |
| Issue prompt       | `$DSH_HOME/dsh-tool-manage/issue-settings.json`                            |
| Description prompt | `$DSH_HOME/dsh-tool-manage/description-settings.json`                      |
| DEV marks          | `$DSH_HOME/dsh-tool-manage/dev-targets.json`                               |
| Skill scan roots   | `$DSH_HOME/dsh-tool-manage/skill-roots.json`                               |

When a state file version is unsupported, a banner at the top of the panel explains the reason and supported range; you can copy the raw data, or confirm a backup-and-reset (the original is backed up before an empty current-version document is written; `policy.json` is v7 and the other files are v1). For the full route list, Agent-side MCP tools, and policy shape, see [Reference](docs/reference.md).

## Safety boundaries

- No second copy of the MCP config: the panel writes the `mcp-manager` entries.
- Plugin-provided MCP servers, runtime Skills, and read-only skill roots cannot be changed or deleted here.
- Deleting an MCP server, Skill, or variable asks for confirmation; variable values are returned to the model only when its read permission allows it.
- HTTP bodies are capped at 4 MB, skill files/resources at 1 MB, and paths must stay inside a registered skill root.

## Development and docs

- [AGENTS.md](AGENTS.md): maintainer/AI entry, problem index, and documentation rules.
- [Architecture](docs/architecture.md): Host/Client split, data flow, built-in MCP server, visibility policy.
- [Reference](docs/reference.md): routes, Agent MCP tools, storage, install modes.
- [Development](docs/development.md): build, test, local verification, `lib/` and source builds.
- [Releasing](docs/releasing.md): version rules, OIDC trusted publishing, bootstrap.
- [Decisions](docs/decisions/registry.md): why a single package, Chinese-first README, and two install paths.
- [Gaps](docs/_gaps.md): what is not verified yet.

The developer docs are currently in Chinese; this README covers English usage.

## License

[MIT](LICENSE)
