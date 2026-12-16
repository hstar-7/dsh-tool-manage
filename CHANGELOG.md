# 变更日志

本项目所有值得记录的变更都写在这里。

格式参考 [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)，版本号遵循
[语义化版本](https://semver.org/spec/v2.0.0.html)。

## [0.5.0] - 2026-12-17

### 新增

- 新增「帮助」页：以 Markdown 说明默认注入、测试模式、保护配置、变量、问题与存储边界等行为约定。
- 面板帮助与 Skill 文件支持 Markdown 渲染预览和标题目录导航；Skill 的 `SKILL.md` / `.md` 资源可在预览与原文之间切换，窄屏下列表与详情互斥，并支持文件全屏预览与折叠文件树。
- 问题页重做主从分栏：左侧列表集中搜索、状态/级别/类型筛选、全选、刷新与模板设置，右侧展示完整报告及级别/状态/复制/一键处理操作；窄屏下列表与详情互斥并提供返回。

### 变更

- 新增会话级工具解锁：AI 可在当前会话通过受保护的 `session_visibility_manage` 查询隐藏工具组，并临时解锁一个组或单个工具（含 MCP 服务器虚拟组 `mcp:<server>` 与单个 MCP 工具）；解锁状态按 sessionId 存在插件附属文件里，系统提示词只注入隐藏的可解锁组。工具组支持可选 `description`（上限 500 字符）。
- `issue_manage` 与 `session_visibility_manage` 由保护名单 `serverTools` 固定始终注入，MCP 注入规则都藏不掉它们；关闭内置服务的注入只会隐藏该服务的其他工具。测试模式提醒不再因注入规则隐藏 `issue_manage` 而静默失效。
- 合并重复的管理工具语义：`skill_roots` 并入 `skill_manage`（`list_roots` / `set_roots`），`catalog` 并入 `visibility_manage`（`tools` / `tool` / `presets`），MCP/Skill 注入规则写入合并为 `set_injection`（带 `kind`）。
- 精简管理工具与动作描述，保留非标准行为和约束；合并后为 5 个，新增会话解锁工具后共 6 个。
- 顶部标签合并为一条可横向滚动的标签栏，空间不足时保持当前激活标签可见，并移除原来的工具/功能两组底色分区。

### 修复

- 会话级可见性把 MCP 工具从 `default` 分组中拆出，按 MCP 服务器归为虚拟组 `mcp:<server>`；`session_visibility_manage` 的分组查询、单个/整组解锁与隐藏组提示均支持 MCP，修复 MCP 解锁不生效。
- 问题页在筛选或搜索排除当前选中项时给出提示并提供「清除筛选」；批量操作按钮标明作用范围，加载态补充计数占位与骨架屏，错误提示补充可操作建议。
- Skill 文件预览会剥离 YAML frontmatter，避免被 Markdown 误渲染为分隔线或标题。

## [0.4.0] - 2026-12-15

### 新增

- MCP 连接诊断：点状态标签查看本次 Host 启动以来的状态时间线、重试计划和最后一次错误；stdio 服务可点「启动日志」重跑已配置命令，抓取 stdout/stderr 并自动遮盖凭据与密钥形环境变量。
- 新增 `GET /mcp/status-log`、`POST /mcp/diagnose` 路由；状态时间线按服务保留在内存环形缓冲中，Host 重启即清空。

### 修复

- 兼容 DSH `0.2.3-alpha.2` 与 `0.3.x`：新增工具注册表两代 API 适配层，同时支持 `definitions`/`view` 与 `visible`/`names`/`getAll`；读取 Agent 作用域时改为传 Agent 本身。
- `engines.dsh` 改为 `>=0.2.3-alpha.2 <0.4.0`，明确覆盖 0.2.x 与 0.3.x。

## [0.2.0] - 2026-12-04

### 变更

- 0.2 的首个正式版，内容与 `0.2.0-alpha.1` 相同；预发布验证通过后转正，没有额外改动。

## [0.3.0] - 2026-12-08

### 新增

- 测试模式：MCP 服务、Skill、工具详情页可把目标标为 DEV；MCP 工具表格新增「测试」列，左侧服务与 Skill 列表显示高亮 DEV 标记。AI 实际调用后收到一次简短上报提醒。
- 面板标签拆成「工具」（MCP/Skills/其他）与「功能页面」（变量/问题）两组，使用不同底色和激活态。Skill 的测试开关移到调用权限开关下方，使用同一行式布局。
- 服务级标记覆盖该服务当前和以后新增的工具，并遮蔽其下单个工具标记；每个 live Agent 对每个生效标记只提醒一次。
- 新增 `GET /dev-targets`、`POST /dev-target/set`、`GET /mcp/servers`；标记存 `dev-targets.json`。
- 工具分组：非 MCP 工具可收进自定义分组，`default` 为内置虚拟兜底组；分组可改名、删除，工具可在分组间移动，删除分组时成员回到默认分组。
- 保护配置：包内 `protection.json` 固定 `run_code` 归默认分组且始终可见、默认分组不可改名/删除/组测试等不变量；配置缺失或损坏时明确报错并拒绝写入，不静默回退。
- 组级注入与测试：policy 升 v6 新增 `toolGroups` 注入规则；组级测试模式覆盖组内当前和以后新增的全部工具，`run_code` 永不进入 deny。
- 批量添加工具：组详情页与新建分组弹窗提供可搜索多选器，勾选后一次批量加入/移动工具；受保护工具自动排除在候选外。
- 失效/未知配置：MCP、Skill、其他三页新增「异常」入口，失效配置可批量删除，未知配置只读避免误删，未知工具归属可显式清除。
- 新增路由 `GET /tool-groups`、`POST /tool-group/save`、`/tool-group/delete`、`/tool-group/assign`（支持 `tools[]` 批量）、`POST /config-issue/delete`；文档新增 `docs/tool-groups.md`、`docs/routes.md`。

## [0.2.0-alpha.1] - 2026-12-04

### 新增

- AI 问题上报：内置 MCP 新增 `issue_manage`，Agent 可把 Skill、MCP 工具、系统工具或运行环境的问题写入 `issues.json`；同一目标 + 标题去重累加，已解决的问题再次上报会重开。
- 面板新增「问题」页：按状态/类型/级别筛选，查看详情与证据，单条或批量复制 Markdown，修改状态与级别。
- 问题分级：建议 / 一般 / 严重 / 阻塞；AI 上报可选级别，重复上报只升不降，人工改过级别后不再被上报覆盖。
- 未绑定目标：环境类问题可省略目标名；带名字但无法识别的目标显示为「未识别目标」，避免误当环境问题。
- 一键处理：勾选任意问题，选择工作区与 Agent 预设、补充额外描述，按可编辑模板生成提示词并请求打开新会话草稿；提示词先复制到剪贴板兜底。
- 提示词模板设置：问题页齿轮入口可修改/恢复默认模板，保存在 `issue-settings.json`，上限 20,000 字符。
- 面板挂载即读取 `issue/counts` 显示未处理数；新增批量状态路由 `/issue/status/batch`，一次读写。

### 变更

- 预发布规则支持 `-alpha`：带 `-alpha`/`-rc`/`-beta` 的 tag 发 npm `next` + GitHub prerelease。
- 问题页批量状态只支持已解决/忽略；重开仍走单条操作。

### 修复

- 提示词模板只替换模板占位符一次，问题标题/详情里的 `{{count}}`、`{{extra}}` 不会被误替换。
- 设置弹窗在模板加载完成前禁止保存，避免用默认模板覆盖自定义模板。
- 批量状态改为单次请求；存储不可写时批量与详情操作禁用。
- 工作区列表加载中/失败/为空都有提示；列表加载后角标不会被迟到的 counts 响应覆盖。

## [0.1.4] - 2026-12-03

### 变更

- 生产构建不再生成 `.js.map`；仓库删除 `lib/index.js.map`，并忽略 `lib/*.map`，npm 包与 GitHub 直装都不再携带 source map。

## [0.1.3] - 2026-12-03

### 变更

- 技能详情把 `SKILL.md` 路径、行数和大小移入「基本信息」卡片；长路径省略显示，统计始终可见。
- 发布策略修正：普通 `0.x` 版本发布到 npm `latest` 和普通 GitHub Release；只有 `-rc`/`-beta` 预发布使用 `next` + prerelease，`latest` 不再停在旧版本。
- 文档移除与本机开发环境绑定的描述，改为通用的隔离 profile 验证说明。

## [0.1.2] - 2026-12-02

### 修复

- MCP 读取路径统一补齐条目形状：手写、旧版本或其它来源写入的条目缺少 `reconnect`
  等字段时，面板不再整页崩溃；Agent 工具读到的条目也始终是完整表单。
- 注入策略文件解析失败时不再静默变成空策略：坏文件会被改名留证并在页面/工具输出里
  报告；无法隔离时拒绝保存，避免覆盖唯一副本。旧 server 名与新名同时存在时保留旧键，
  不再静默丢弃。
- Agent 工具写入 MCP 配置遇到宿主嵌套配置事务时返回可操作的错误，而不是
  `internal / HMR transactions cannot be nested`。
- 每个标签页各自包一层渲染错误边界，一个条目损坏不会让其余三个标签页一起不可用。
- 变量先写元数据再写凭据，避免凭据写入成功、元数据写入失败时留下面板无法管理的
  孤儿值；凭据读取失败在行上单独标记为「凭据不可读」，不再与「无值」混在一起。
- 插件注册的 MCP server 的启用状态改为读取运行时视图，不再恒显示为已启用。

## [0.1.1] - 2026-12-02

### 新增

- 中文优先的 README，包含桌面端和移动端的实际界面截图，另有英文
  `README.en.md`。
- `AGENTS.md` 与 `docs/` 知识层：架构、参考、开发、发布、决策和缺口，以及零依赖的
  `scripts/check-docs.sh` 预算/链接/索引检查。
- 提交 `lib/`，使 GitHub 直装无需 pnpm 构建授权；移除 `prepare`/`prepack` 生命周期脚本，
  并增加 `engines.dsh` 兼容范围。
- `lib/` 改为仅发布产物：`pnpm release:prepare` 负责校验、构建并暂存；`pnpm release:check`
  在 Release 工作流中校验。日常提交不得包含 `lib/`。

### 变更

- README 拆分为纯使用指南；开发与发布细节移入 `docs/`。
- 移动端布局：区块标题换行，不再被挤压；`<=720px` 时保存栏保持在正常文档流中。
- 所有 `0.x` 版本改为发布到 npm `next` 并标记 GitHub prerelease；`latest` 保留给
  `1.0.0`。

## [0.1.0] - 2026-12-02

### 新增

- 独立仓库结构（`src/host`、`src/client`、`src/shared`），内置 tsup 构建预设和客户端
  bundle 契约检查。
- 一个 **工具管理** 面板，覆盖 MCP 服务、Agent Skills、变量以及工具注册表的其余内容。
- 通过设置服务以表单方式编辑 `mcp-manager` 条目，支持实时状态、探测、重启、启用/停用，
  以及每个服务的图标。
- 在内置和自定义 skill roots 下发现、编辑、创建、删除 Agent Skill，读取资源，并支持
  自定义扫描根。
- 具名变量与 `{{name}}` 令牌、凭据存储值，以及人类/模型分离的权限。
- Host 内 MCP 服务，暴露 `mcp_manage`、`skill_manage`、`skill_roots`、
  `visibility_manage`、`catalog` 和 `variable_manage`。
- 可见性策略 v5，支持按服务和按 Skill 的 Agent 预设注入规则。
- 英文与简体中文文档、Keep-a-Changelog 发布历史和 MIT 许可证。
