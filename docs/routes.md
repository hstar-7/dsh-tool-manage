---
kind: domain
status: verified
answers:
  - 插件有哪些 HTTP 路由？
  - Agent 能用哪些管理工具？
  - 测试模式怎么触发？
owner: hcstar
last_check: 2026-12-23
sources:
  - src/host/routes/index.ts
  - src/host/description.ts
  - src/host/description-settings.ts
  - src/host/agent-tools.ts
  - src/shared/contracts.ts
  - src/host/dev-mode.ts
  - src/host/mcp-diagnose.ts
  - src/host/mcp-status-log.ts
  - src/host/routes/state-documents.ts
  - src/host/state-documents.ts
---

# 路由与管理工具

> **答**：HTTP 路由、内置 MCP 管理工具和测试模式触发方式。
> **不答**：为什么这样分层 → [architecture](architecture.md)；分组与保护 → [tool-groups](tool-groups.md)。
> **读我当**：查一个接口、一个 Agent 动作，或确认测试模式会提醒谁。
> **别读我当**：只需要存储位置 → [reference](reference.md)。
> **依据**：`src/host/routes/index.ts`、`src/host/agent-tools.ts`、`src/host/dev-mode.ts`（最后核对 2026-12-23）。

## HTTP 路由

所有路由 `base` 为 `/dsh-tool-manage`，需浏览器 token，返回 `application/json; charset=utf-8` 且 `cache-control: no-store`；请求体 ≤4,000,000 字节；非 GET 仅 `POST`（`policy` 例外 `PUT`）；错误统一 `{"ok": false, "error": "..."}`（HTTP 400）。

| 方法     | 路径（相对 base）        | 用途                                                                    |
| -------- | ------------------------ | ----------------------------------------------------------------------- |
| GET      | `/skills`                | 技能根目录、技能列表、非致命警告                                        |
| GET/POST | `/skill/roots`           | 读/整体替换自定义根目录（`directories`）                                |
| POST     | `/skill/resource`        | 读技能目录资源（`path`, `resource`）                                    |
| POST     | `/skill/read`            | 读技能文档（`path`；虚拟技能用 `name`）                                 |
| POST     | `/skill/save`            | 表单/原文保存（`path` + `fields`/`body` 或 `content`）                  |
| POST     | `/skill/create`          | 在可写根创建技能（`rootKey`, `name`, `description`）                    |
| POST     | `/skill/delete`          | 删除技能（`path`）                                                      |
| GET      | `/variables`             | 变量元数据、掩码、AI 权限                                               |
| POST     | `/variable/save`         | 新建/更新变量（`name`, `label`, `description`, `value`, `permissions`） |
| POST     | `/variable/delete`       | 删除变量及凭据（`name`）                                                |
| GET      | `/presets`               | Agent 预设列表与默认预设                                                |
| GET/PUT  | `/policy`                | 读/写注入策略（PUT body `{"policy": ...}`；v7 三态）                    |
| GET      | `/mcp/tools`             | 按服务分组的 MCP 工具元数据                                             |
| GET      | `/mcp/servers`           | 配置、插件注册、保留的 MCP 服务与工具名                                 |
| GET      | `/mcp/status-log`        | 本次 Host 的 MCP 状态时间线（按服务分组）                               |
| POST     | `/mcp/diagnose`          | 重跑配置的 stdio 命令抓取终端输出（`name`, `windowMs?`）                |
| POST     | `/mcp/description`       | 保存/清空 MCP 虚拟组描述（`name`, `description` ≤500）                  |
| GET/POST | `/description/settings`  | 读/写描述生成模板（`promptTemplate` ≤20,000）                           |
| POST     | `/description/generate`  | 生成描述（`kind: tool-group\|mcp`, `id`；返回 `text`, `truncated`）     |
| GET      | `/tools`                 | 非 MCP 工具、分组、保护状态、注入错误与失效配置                         |
| GET      | `/tool-groups`           | 分组、归属、原始数据与读写状态                                          |
| POST     | `/tool-group/save`       | 新建/改名分组或更新/清空描述（`id?`, `name?`, `description?`）          |
| POST     | `/tool-group/delete`     | 删除分组并回退成员（`id`）                                              |
| POST     | `/tool-group/assign`     | 批量移动工具（`tool` 或 `tools[]` + `group`；`default` 清除归属）       |
| POST     | `/config-issue/delete`   | 删除失效配置或清除未知归属（`source`, `items`）                         |
| GET      | `/issues`                | 问题列表、计数与警告                                                    |
| POST     | `/issue/status`          | 人改问题状态（`id`, `status`；archived 仅人从 resolved 进入）           |
| POST     | `/issue/status/batch`    | 批量改状态（`ids`, `status`），一次读写                                 |
| POST     | `/issue/severity`        | 人改级别（`id`, `severity`：suggestion/normal/severe/blocking）         |
| POST     | `/issue/kind`            | 人改类型（`id`, `kind`：mcp/skill/tool/unbound）                        |
| GET      | `/issue/counts`          | 只读状态计数，供面板角标使用                                            |
| GET/POST | `/issue/settings`        | 读/写问题设置（`promptTemplate`、`allowMcpDelete`）                     |
| GET      | `/dev-targets`           | 全部测试模式标记与警告                                                  |
| POST     | `/dev-target/set`        | 人改一条标记（`kind`/`name`/`enabled`；`kind` 含 `tool-group`）         |
| GET      | `/state-documents`       | 列出 8 个用户状态文档的 schema 状态与原始数据                           |
| POST     | `/state-document/export` | 导出单个文档（`file`；含 raw）                                          |
| POST     | `/state-document/reset`  | 备份后清空重建（`file`, `confirm: true`；否则 400）                     |

路由实现 `src/host/routes/index.ts`，客户端调用 `src/client/api.ts`。状态文档重置先备份 `<file>.bak-<timestamp>` 再写空当前版本文档；policy 写空 v7，groups/dev 重载内存。

描述生成用默认模型与模板；最多 200 工具、单工具描述截 1000 code points，输出按 500 字符截断并标 `truncated`；90 秒超时，连接关闭即取消。

### MCP 连接可观测性

MCP 的 stdio 传输把子进程 stderr `inherit` 给 Host 进程，面板拿不到正在运行的子进程输出；`mcp-manager/status` 也只发布当前状态、不带时间戳。因此面板分两层解释连接：

- `GET /mcp/status-log`：订阅 `mcp-manager/status`，按服务记状态、attempt 与 `lastError`，最多 40 条/服务、64 个服务，仅内存；用于区分慢启动与反复失败。
- `POST /mcp/diagnose`：用 `ctx.subprocess` 重跑 stdio 命令，stdout/stderr 各截 64KB、默认 5s（上限 20s）后终止进程组；`${credential:NAME}` 经 `ctx.credentials` 展开，密钥形状值替换为 `[redacted]`；插件注册与 HTTP 服务直接拒绝。

## Agent 侧 MCP 工具

内置 MCP 服务名为 `dsh-tool-manage`，由插件在回环地址随机端口启动并注册进 `mcp-manager`。它暴露以下管理工具：

| 工具                        | 动作                                                                                                                                                 |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mcp_manage`                | `list` / `get` / `create` / `update` / `delete` / `test` / `restart` / `enable` / `disable` / `set_icon`                                             |
| `skill_manage`              | `list` / `get` / `create` / `update` / `delete` / `read_resource` / `list_roots` / `set_roots`（整体替换自定义根目录，绝对路径、最多 20，`[]` 清空） |
| `visibility_manage`         | `get` / `set_injection` / `remove_injection` / `tools` / `tool` / `presets`；`kind` 含 `tool-group`，三态见 [工具分组](tool-groups.md)               |
| `session_visibility_manage` | `catalog` / `browse` / `load` / `load_tool`；详见 [会话级按需加载](session-visibility.md)                                                            |
| `variable_manage`           | `list` / `get` / `create` / `update` / `delete`                                                                                                      |
| `issue_manage`              | `report` / `list` / `get` / `resolve` / `update` / `delete`；归档仅人且仅从 resolved                                                                 |

`mcp_manage` / `skill_manage` 的 `delete` 需 `confirm: true`；`issue_manage` 的 `delete` 由 `allowMcpDelete` 控制（默认关闭）。权限只存 AI 读/写/删，人始终全权限且只有人能改（`variable_manage` 无 `permissions`）；AI 读权限决定值是否返回。`issue_manage` 与 `session_visibility_manage` 由保护名单固定始终注入：注入规则藏不掉它们，只会隐藏 `dsh-tool-manage` 服务的其他工具。`session_visibility_manage` 可选 `format: text|json`（默认 text），语义与返回见 [会话级按需加载](session-visibility.md)。

### 测试模式（DEV）

可在各详情页标 DEV；MCP 工具表格和工具分组有「测试」开关。AI 调用后，Host 用 `tools/post-execute` 追加 notice，提醒用 `issue_manage` 上报。服务/分组标记覆盖新工具并遮蔽工具标记；每个 Agent 对每个生效标记只提醒一次。

## 相关文档

- [参考速查](reference.md)
- [工具分组与保护配置](tool-groups.md)
- [会话级工具解锁](session-visibility.md)
- [架构](architecture.md)
