# 变更日志

本项目所有值得记录的变更都写在这里。

格式参考 [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)，版本号遵循
[语义化版本](https://semver.org/spec/v2.0.0.html)。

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
