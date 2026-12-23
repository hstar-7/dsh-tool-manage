/**
 * Help documents shown inside settings (Markdown, rendered by `MarkdownView`).
 *
 * Kept next to the client instead of `docs/`: the panel ships only `lib/`,
 * and these explain user-facing behavior and boundaries (default injection,
 * test mode) inside the surface where those controls live.
 */
export const helpMarkdown: { zh: string; en: string } = {
  zh: `# 工具管理帮助

这个面板集中管理当前 DSH profile 交给模型使用的资源：MCP 服务、Skills、非 MCP 工具分组、变量、注入策略与问题上报。面板不保存第二份配置——这里改的就是各系统原本使用的那一份。

## 面板定位与数据边界

- **单一事实来源**：MCP 条目就是 \`mcp-manager\` 的配置；Skills 就是磁盘上的文件；变量值保存在 Harness 凭据库。
- **只读内容**：插件注册的 MCP 服务、运行时 Skill、只读技能根目录只展示，不提供修改或删除。
- **破坏性操作**：删除 MCP 服务、Skill、变量都需要二次确认；AI 侧管理工具要求 \`confirm: true\`。
- **有界输入**：HTTP 请求体上限 4 MB；单个 Skill 文件/资源上限 1 MB；路径限制在已注册的技能根目录内。
- **运行时状态**：MCP 连接状态、Status 时间线只存在 Host 内存里，Host 重启后清空；面板不猜测状态。

## 设置

- 面板右上角的设置按钮打开全屏设置，左侧分为描述生成提示词（支持 \`{{name}}\` / \`{{tools}}\` / \`{{count}}\`，上限 20,000 字符）、问题设置（一键处理提示词与「允许 MCP 工具删除问题」开关，默认关闭）、技能扫描目录（最多 20 个）与帮助四个分组；右上角 X 或 Esc 关闭。
- 描述生成使用当前默认模型，结果只回填草稿，保存前请自行检查；超过 500 字会截断并提示。改完模板对下一次生成立即生效。

## 可见性三态

“默认可见性”决定 MCP 服务和工具分组对 Agent 预设的可见程度；Skill 仍使用独立的开关，不参与按需加载。

- **完全可见**：没有单独覆盖的预设都可以使用。
- **按需加载**：默认不进入工具列表，但会以组名、描述和工具数进入按需目录；AI 可在当前会话用 \`session_visibility_manage\` 的 \`catalog\` / \`browse\` / \`load\` / \`load_tool\` 查看并加载整组或单个工具。解锁状态保存在会话侧车文件里，只属于当前会话，不写回 \`policy.json\`。
- **完全不可见**：完全隐藏，不能被会话解锁；这不会停用 MCP 连接、删除 Skill 或修改磁盘文件。
- **预设覆盖**：每个 Agent 预设可单独设置三态（Skill 为开关），优先于默认值；卡片上的“已覆盖”标签表示该预设与默认值不同。
- **作用范围**：MCP 服务的规则影响该服务提供的全部工具；工具分组规则影响组内的非 MCP 工具；Skill 开关按 Skill 名生效。
- **受保护项**：\`run_code\`、\`issue_manage\`、\`session_visibility_manage\` 由 \`protection.json\` 固定为始终可见，任何三态规则或会话解锁都藏不掉；保护配置的 \`always\` / \`never\` 始终最优先。
- **按需目录**：系统提示词只列出仍有隐藏工具的按需组（组名、描述、工具数），不展开组内工具；完全不可见的组不会出现，旧的总字数与每组工具数裁剪限制已移除。
- **常见误解**：调整可见性不等于停用服务，它只改变 Agent 能看到的工具。

## 数据版本与状态文件

- 每个用户状态文件使用独立的整数 schema 版本（\`policy.json\` 当前写 v7，其余为 v1）；读取时按支持范围逐级迁移。
- **不支持的版本**（太旧或太新）：保留原文件并禁止写入，面板顶部显示原因与支持范围。
- 状态提示横幅提供两个出口：**复制原始数据**，或二次确认后**清空并重建**（先把原文件备份为 \`<file>.bak-<时间戳>\`，再写入当前版本的空文档）。
- 损坏的 JSON 会尽量隔离为 \`.corrupt-*\`，无法隔离时禁止写入。会话侧车文件每 24 小时最多清理一次：优先按 \`sessionQuery\` 删除孤儿侧车，否则按 30 天 TTL 与 500 个文件上限清理。

## 测试模式（DEV）

测试模式用于灰度验证新工具或 Skill：先标记，等 AI 真正调用时收集真实问题。

- **只能由人改**：测试模式只在面板里开关；AI 的管理工具不能自己标记。
- **标记对象**：MCP 服务、单个 MCP 工具、工具分组、Skill、系统工具。服务级标记覆盖该服务当前和以后新增的全部工具；分组标记覆盖该组当前和以后新增的成员，工具行会显示“随服务 / 随分组”。
- **优先级**：服务级和分组级标记会遮蔽成员自己的工具标记，同一个工具不会收到两次提醒。
- **不参与**：\`issue_manage\` 等受保护的流程上报工具不参与测试模式。
- **触发提醒**：AI 实际调用被标记目标后，会收到一条【测试模式】提醒；提醒只携带 target，通用上报规则见 \`issue_manage\` 的 description。没有真实问题不打扰。每个 live Agent 对每个生效标记只提醒一次；PTC 嵌套调用同样生效；被拒绝或取消的调用不提醒。
- **生命周期**：会话恢复或插件重载后会重新提醒一次。列表里的 DEV 徽标表示该目标处于测试模式。

## MCP 服务

- 列出 \`mcp-manager\` 配置的服务和插件注册的服务，显示实时连接状态、工具数量与来源。
- 表单编辑 stdio / streamable-http；支持测试连接、重启、启停、图标设置与按 Agent 预设设置可见性（完全可见 / 按需加载 / 完全不可见）。
- MCP 详情标题下方首先是描述（插件自有、上限 500 字、空串清除），再是 Agent 预设可见性、测试连接、重启等操作；编辑框内的“AI 一键生成”用当前默认模型生成概述回填草稿，不自动保存。
- 连接卡住时点状态标签看状态时间线；stdio 服务可点“启动日志”重跑命令抓取终端输出，密钥值会自动遮盖。
- 插件提供的 \`dsh-tool-manage\` 服务只读；要隐藏它的工具请改可见性规则，不要删除服务。
- 删除服务前会二次确认。

## Skills

- 扫描内置根目录和自定义根目录，支持目录包（\`<dir>/SKILL.md\`）和扁平 \`<name>.md\`；同名 Skill 只保留优先级最高的一个，并标出被遮蔽的来源。
- 表单编辑 \`name\` / \`description\` / \`whenToUse\` / 自动加载 / 手动调用；也可以切换到原文模式编辑整个文件。
- 文件区可预览 \`SKILL.md\` 与资源文件；Markdown 文件支持“预览 / 原文”切换和标题导航；窄屏可全屏预览，并可隐藏/显示左侧文件列表。
- 只读根目录与运行时 Skill 只展示，不提供改/删；删除前需确认。

## 其他工具与分组

- 非 MCP 工具按分组管理，每个工具恰好属于一个分组；\`default\` 是内置兜底组，不写入文件，不可改名/删除，组级测试受保护。
- 自定义分组可改名、删除、填写描述（也可用“AI 一键生成”回填草稿），描述会展示给 AI，帮助它理解被隐藏的组；并批量添加或移动工具。
- 分组按同样的三态设置可见性，标题下方展示描述；也可以整组开启测试模式，工具行可展开查看参数 schema 与所属分组。
- \`run_code\` 固定在 \`default\` 且始终可见；受保护配置不可在面板中修改。
- 异常列表区分“失效”（目标确实不存在）与“未知”（暂时读不到）；失效项可批量删除，未知项只读以避免误删。

## 变量

- 变量名是 POSIX 标识符；在 MCP 配置里用 \`{{name}}\` 引用，保存时落成 \`\${credential:NAME}\`，连接时由 MCP 客户端解析。
- 元数据存在插件状态目录，值存在 Harness 凭据库；面板只显示掩码。
- 人与 AI 的读 / 写 / 删权限分开设置；删除变量会同时移除凭据。

## 问题

- AI 通过内置 MCP 的 \`issue_manage\` 上报 Skill、MCP 工具、系统工具或运行环境的问题；使用 Skill / 工具 / MCP 时遇到问题并确认问题存在即可上报。重复上报累加次数且级别只升不降，人工改过级别后不再被覆盖，已解决的会重开。
- \`issue_manage\` 的 \`delete\` 默认不可用，需要在「设置 → 问题设置」开启「允许 MCP 工具删除问题」；即使开启也优先 \`resolve\` 或 \`dismiss\`，不建议直接删除。
- 人在问题页按状态、类型、级别筛选；详情里可改类型、级别并用底部下拉切换状态，也可复制 Markdown 或发起 AI 一键处理；批量勾选后仍可批量标记已解决或忽略。
- “AI 一键处理”把问题渲染成修复提示词（模板可在右上角设置里改），可修改工作区、Agent 预设并补充描述，然后打开新会话草稿。

## 文件与存储位置

| 数据 | 位置 |
| --- | --- |
| MCP 服务 | profile 的 \`mcp-manager\` 配置 |
| Skills | \`$DSH_HOME/skills\`、\`$DSH_AGENTS_HOME/skills\` 及自定义根目录 |
| 变量元数据 | \`$DSH_HOME/dsh-tool-manage/variables.json\` |
| 变量值 | \`$DSH_HOME/.credentials.yaml\` |
| 工具分组 | \`$DSH_HOME/dsh-tool-manage/tool-groups.json\` |
| 注入策略 | \`$DSH_HOME/dsh-tool-manage/policy.json\`（v7） |
| 问题 | \`$DSH_HOME/dsh-tool-manage/issues.json\` |
| 问题设置 | \`$DSH_HOME/dsh-tool-manage/issue-settings.json\` |
| 描述提示词 | \`$DSH_HOME/dsh-tool-manage/description-settings.json\` |
| Skill 扫描根 | \`$DSH_HOME/dsh-tool-manage/skill-roots.json\` |
| 测试标记 | \`$DSH_HOME/dsh-tool-manage/dev-targets.json\` |
| 会话解锁 | \`$DSH_HOME/dsh-tool-manage/sessions/<session>.json\` |
`,
  en: `# Tool manager help

This panel manages what the current DSH profile hands to the model: MCP servers, Skills, non-MCP tool groups, variables, injection policy, and issue reports. It does not keep a second copy of anything — edits here write the same configuration or files the rest of DSH uses.

## Scope and data boundaries

- **Single source of truth**: MCP entries are the \`mcp-manager\` configuration; Skills are files on disk; variable values live in the Harness credential store.
- **Read-only surfaces**: plugin-registered MCP servers, runtime Skills, and read-only skill roots are shown but cannot be edited or deleted here.
- **Destructive actions**: deleting an MCP server, Skill, or variable asks for confirmation; Agent-side management tools require \`confirm: true\`.
- **Bounded input**: HTTP bodies are capped at 4 MB; a single Skill file/resource is capped at 1 MB; paths must stay inside registered skill roots.
- **Runtime state**: MCP connection state and the status timeline live in Host memory and reset when Host restarts; the panel never guesses at disk or connection state.

## Settings

- The gear button at the panel's top-right opens full-screen settings, grouped on the left into the description-generation prompt (supports \`{{name}}\` / \`{{tools}}\` / \`{{count}}\`, up to 20,000 characters), Issue settings (the handling prompt and the off-by-default "Allow MCP tools to delete issues" switch), custom skill scan roots (up to 20), and Help. Close with the top-right X or Esc.
- Description generation uses the current default model, fills only the draft, and should be reviewed before saving; output over 500 characters is truncated with a notice. Template changes apply to the next generation.

## Three visibility states

"Default visibility" controls how visible an MCP server or tool group is to Agent presets; Skills keep their own boolean switch and do not use on-demand loading.

- **Fully visible**: presets without their own override may use it.
- **On demand**: hidden from the tool list by default, but listed in the on-demand catalog with its group name, description, and tool count. The AI can call \`session_visibility_manage\` (\`catalog\` / \`browse\` / \`load\` / \`load_tool\`) to inspect and load a whole group or one tool for the current session. Unlocks live in the session sidecar and never modify \`policy.json\`.
- **Hidden**: completely hidden and cannot be unlocked per session. This does not disable the MCP connection, delete Skills, or modify files.
- **Preset overrides**: each Agent preset can choose one of the three states (a boolean switch for Skills) that takes priority over the default; the "Override" tag marks a preset that differs from the default.
- **Scope**: the MCP rule covers all tools that server provides; a tool-group rule covers its non-MCP tools; Skill rules apply by Skill name.
- **Protected items**: \`run_code\`, \`issue_manage\`, and \`session_visibility_manage\` are fixed as always visible by \`protection.json\`; no visibility rule or session unlock can hide them, and the protection \`always\` / \`never\` settings always win.
- **On-demand catalog**: the system prompt lists only on-demand groups that still have hidden tools (name, description, tool count) without expanding their tools; hidden groups never appear, and the old total-size and per-group tool limits were removed.
- **Common misunderstanding**: changing visibility does not disable a server; it only changes what the Agent sees.

## Data versions and state files

- Every user state file has its own integer schema version (\`policy.json\` writes v7; the others write v1) and is migrated step by step within its supported range.
- **Unsupported versions** (too old or too new): the original file is kept and writes are disabled; a banner at the top of the panel explains the reason and supported range.
- The banner offers two ways out: **copy raw data**, or explicitly confirm **reset and rebuild** (the original is first backed up as \`<file>.bak-<timestamp>\`, then an empty current-version document is written).
- Corrupt JSON is quarantined as \`.corrupt-*\` when possible; if it cannot be moved, writes are disabled. Session sidecars are cleaned at most once every 24 hours: orphan sidecars are removed through \`sessionQuery\` when available, otherwise by a 30-day TTL and a 500-file cap.

## Test mode (DEV)

Test mode supports canary validation of a new tool or Skill: mark it first, then collect real issues when the AI actually calls it.

- **Human-only writes**: test mode is toggled in this panel only; Agent management tools cannot mark themselves.
- **Targets**: MCP servers, individual MCP tools, tool groups, Skills, and system tools. A server-level mark covers all current and future tools in that server; a group-level mark covers all current and future members, and rows show "Via server / Via group".
- **Precedence**: server and group marks shadow member tool marks, so one call never produces two reminders.
- **Not included**: protected reporting tools such as \`issue_manage\` do not participate in test mode.
- **Reminder**: after the AI actually calls a marked target, it gets one 【Test mode】 notice carrying only the target; the general reporting rules live in the \`issue_manage\` description. It is not nagged when nothing is wrong. Each live Agent gets one reminder per active mark; nested PTC calls count too; rejected or cancelled calls do not trigger it.
- **Lifetime**: session resume or plugin reload re-arms one reminder. A DEV badge in a list means that target is in test mode.

## MCP servers

- Lists servers configured in \`mcp-manager\` plus plugin-registered servers, with live connection state, tool count, and source.
- Form editing for stdio / streamable-http; supports test connection, restart, enable/disable, icon, and per-preset visibility (fully visible / on demand / hidden).
- The server description comes first below the title (plugin-owned, up to 500 characters, empty clears it), followed by preset visibility, test, restart, and other actions; "Generate with AI" uses the current default model to fill the draft and does not save automatically.
- For stuck connections, click the status tag for the status timeline; stdio servers also offer a startup log that re-runs the command and redacts secrets.
- The plugin's own \`dsh-tool-manage\` server is read-only; hide its tools through visibility rules instead of deleting the server.
- Deleting a server asks for confirmation.

## Skills

- Scans built-in and custom roots, supporting directory packages (\`<dir>/SKILL.md\`) and flat \`<name>.md\` files; duplicate names keep only the highest-priority root, and shadowed sources are noted.
- Form editing for \`name\` / \`description\` / \`whenToUse\` / auto-load / manual invocation; raw mode edits the entire file.
- The file area previews \`SKILL.md\` and resource files; Markdown files support a Preview / Source toggle and heading navigation; narrow screens support fullscreen preview with a hideable file list.
- Read-only roots and runtime Skills are display-only; deletion asks for confirmation.

## Other tools and groups

- Non-MCP tools are managed by group; every tool belongs to exactly one group. \`default\` is the built-in fallback group, is not stored in a file, cannot be renamed or deleted, and has protected group test mode.
- Custom groups can be renamed, deleted, given a description (or filled with AI), shown to the AI to explain hidden groups, and receive tools in bulk.
- Groups use the same three-state visibility per Agent preset and show their description under the title; they can also enable group-wide test mode, and tool rows expand to show the argument schema and group.
- \`run_code\` is fixed in \`default\` and always visible; protected configuration cannot be changed in the panel.
- The issues list distinguishes "invalid" (the target truly no longer exists) from "unknown" (temporarily unreadable); invalid entries can be batch-deleted, while unknown entries stay read-only to avoid deleting something that may come back.

## Variables

- Variable names are POSIX identifiers; reference them as \`{{name}}\` in MCP config, which saves as \`\${credential:NAME}\` and is resolved by the MCP client at connect time.
- Metadata lives in the plugin state directory; values live in the Harness credential store and are shown masked.
- Human and AI read / write / delete permissions are separate; deleting a variable also removes its credential.

## Issues

- The AI reports Skill, MCP tool, system tool, or runtime issues through the built-in \`issue_manage\` tool; when using a skill, tool, or MCP tool, a confirmed problem can be reported. Repeats increment the count and can raise severity, but a human-set severity is no longer overwritten, and resolved issues reopen on repeat.
- The \`issue_manage\` \`delete\` action is disabled by default and must be enabled under Settings → Issue settings; even when enabled, prefer \`resolve\` or \`dismiss\` and avoid deleting directly.
- The Issues page filters by status, kind, and severity, expands details, copies Markdown, and batch-resolves or dismisses; only humans change status and severity.
- "Handle with AI" renders a fix prompt (editable in the page's settings), lets you pick a workspace and preset and add context, then opens a new session draft.

## Files and storage

| Data | Location |
| --- | --- |
| MCP servers | the profile's \`mcp-manager\` configuration |
| Skills | \`$DSH_HOME/skills\`, \`$DSH_AGENTS_HOME/skills\`, and custom roots |
| Variable metadata | \`$DSH_HOME/dsh-tool-manage/variables.json\` |
| Variable values | \`$DSH_HOME/.credentials.yaml\` |
| Tool groups | \`$DSH_HOME/dsh-tool-manage/tool-groups.json\` |
| Injection policy | \`$DSH_HOME/dsh-tool-manage/policy.json\` (v7) |
| Issues | \`$DSH_HOME/dsh-tool-manage/issues.json\` |
| Issue settings | \`$DSH_HOME/dsh-tool-manage/issue-settings.json\` |
| Description prompt | \`$DSH_HOME/dsh-tool-manage/description-settings.json\` |
| Skill scan roots | \`$DSH_HOME/dsh-tool-manage/skill-roots.json\` |
| Test marks | \`$DSH_HOME/dsh-tool-manage/dev-targets.json\` |
| Session unlocks | \`$DSH_HOME/dsh-tool-manage/sessions/<session>.json\` |
`,
}
