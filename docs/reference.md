---
kind: domain
status: verified
answers:
  - 插件有哪些 HTTP 路由？
  - Agent 能用哪些 MCP 工具？
  - 数据写到哪里？
  - 支持哪些安装方式？
owner: hcstar
last_check: 2026-12-05
sources:
  - src/host/routes.ts
  - src/host/agent-tools.ts
  - src/host/variables.ts
  - src/host/issues.ts
  - src/shared/issues.ts
  - src/host/dev-targets.ts
  - src/host/dev-mode.ts
  - src/shared/dev.ts
  - src/host/state.ts
  - package.json
---

# 参考

> **答**：路由、MCP 工具、存储位置和安装方式的速查表。
> **不答**：为什么这样分层 → [architecture](architecture.md)；怎么构建/验证 → [development](development.md)。
> **读我当**：查一个接口、一个工具动作，或确认某个文件归谁管。
> **别读我当**：只需要安装步骤 → 根目录 `README.md` 的“安装”一节。
> **依据**：`src/host/routes.ts`、`src/host/agent-tools.ts`、`src/host/variables.ts`、`src/host/state.ts`、`package.json`（最后核对 2026-12-03）。

## 包与安装

npm 包 `@hcstar/dsh-tool-manage`；DSH `^0.2.3-alpha.2`，Node `>=24.9.0`。安装命令见根目录 README，发版规则见 [releasing](releasing.md)。

## HTTP 路由

所有路由的 `base` 是 `/dsh-tool-manage`，要求浏览器 token（`auth: 'required'`），返回 `application/json; charset=utf-8` 且 `cache-control: no-store`。请求体上限 4,000,000 字节；非 GET 路由只接受 `POST`（`policy` 例外，接受 `PUT`）。错误统一为 `{ "ok": false, "error": "..." }`，HTTP 400。

| 方法     | 路径                                  | 用途                                                                    |
| -------- | ------------------------------------- | ----------------------------------------------------------------------- |
| GET      | `/dsh-tool-manage/skills`             | 技能根目录、技能列表、非致命警告                                        |
| GET/POST | `/dsh-tool-manage/skill/roots`        | 读/整体替换自定义根目录（`directories`）                                |
| POST     | `/dsh-tool-manage/skill/resource`     | 读技能目录下的资源文件（`path`, `resource`）                            |
| POST     | `/dsh-tool-manage/skill/read`         | 读完整技能文档（`path`）                                                |
| POST     | `/dsh-tool-manage/skill/save`         | 表单或原文保存（`path` + `fields`/`body` 或 `content`）                 |
| POST     | `/dsh-tool-manage/skill/create`       | 在可写根目录创建技能（`rootKey`, `name`, `description`）                |
| POST     | `/dsh-tool-manage/skill/delete`       | 删除技能（`path`）                                                      |
| GET      | `/dsh-tool-manage/variables`          | 变量元数据、掩码、权限（人视角）                                        |
| POST     | `/dsh-tool-manage/variable/save`      | 新建/更新变量（`name`, `label`, `description`, `value`, `permissions`） |
| POST     | `/dsh-tool-manage/variable/delete`    | 删除变量及凭据（`name`）                                                |
| GET      | `/dsh-tool-manage/presets`            | Agent 预设列表与默认预设                                                |
| GET/PUT  | `/dsh-tool-manage/policy`             | 读/写注入策略（PUT body `{"policy": ...}`）                             |
| GET      | `/dsh-tool-manage/mcp/tools`          | 按服务分组的 MCP 工具元数据                                             |
| GET      | `/dsh-tool-manage/mcp/servers`        | 配置、插件注册、保留的 MCP 服务与工具名                                 |
| GET      | `/dsh-tool-manage/tools`              | 非 MCP 工具（插件、预设、核心）与警告                                   |
| GET      | `/dsh-tool-manage/issues`             | 问题列表、计数与警告                                                    |
| POST     | `/dsh-tool-manage/issue/status`       | 人改问题状态（`id`, `status`）                                          |
| POST     | `/dsh-tool-manage/issue/status/batch` | 批量改状态（`ids`, `status`），一次读写                                 |
| POST     | `/dsh-tool-manage/issue/severity`     | 人改问题级别（`id`, `severity`：suggestion/normal/severe/blocking）     |
| GET      | `/dsh-tool-manage/issue/counts`       | 只读状态计数，供面板角标使用                                            |
| GET/POST | `/dsh-tool-manage/issue/settings`     | 读/写提示词模板（`promptTemplate`，上限 20,000 字符）                   |
| GET      | `/dsh-tool-manage/dev-targets`        | 全部测试模式标记与警告                                                  |
| POST     | `/dsh-tool-manage/dev-target/set`     | 人改一条标记（`kind`/`name`/`enabled`）                                 |

路由实现：`src/host/routes.ts`；客户端调用：`src/client/api.ts`。

## Agent 侧 MCP 工具

内置 MCP 服务名为 `dsh-tool-manage`，由插件在回环地址随机端口启动并注册进 `mcp-manager`。它暴露以下管理工具：

| 工具                | 动作                                                                                                            |
| ------------------- | --------------------------------------------------------------------------------------------------------------- |
| `mcp_manage`        | `list` / `get` / `create` / `update` / `delete` / `test` / `restart` / `enable` / `disable` / `set_icon`        |
| `skill_manage`      | `list` / `get` / `create` / `update` / `delete` / `read_resource`                                               |
| `skill_roots`       | `list` / `set`（`set` 整体替换自定义根目录，`[]` 清空）                                                         |
| `visibility_manage` | `get` / `set_mcp_injection` / `set_skill_injection` / `remove_injection`                                        |
| `catalog`           | `tools`（列全部非 MCP 工具）/ `tool`（读一个工具的 schema）/ `presets`（预设与当前预设）                        |
| `variable_manage`   | `list` / `get` / `create` / `update` / `delete`                                                                 |
| `issue_manage`      | `report`（四类 target + title/detail/evidence/severity；环境类可不填 name）/ `list`；状态和级别只能由人在面板改 |

`delete` 类动作要求显式 `confirm: true`。变量值只有在调用方的读权限允许时才返回；写权限和删除权限按人/AI 分开记录。

### 测试模式（DEV）

可在各详情页标 DEV；MCP 工具表格有「测试」列，可直接标记单个工具。AI 调用后，Host 用 `tools/post-execute` 追加 notice，提醒用 `issue_manage` 上报。服务标记覆盖新工具并遮蔽工具标记；每个 Agent 对每个生效标记只提醒一次。

## 存储位置

| 数据           | 位置                                                        | 所有者                                        |
| -------------- | ----------------------------------------------------------- | --------------------------------------------- |
| MCP 服务条目   | profile 的 `mcp-manager` 配置                               | `dsh-mcp-manager`；面板通过 settings 写同一份 |
| MCP 运行时状态 | `mcp-manager` 内存/服务状态                                 | `dsh-mcp-manager`；面板只读                   |
| Skills         | `$DSH_HOME/skills`、`$DSH_AGENTS_HOME/skills`、自定义根目录 | 文件系统；插件按根目录读写                    |
| 问题上报       | `$DSH_HOME/dsh-tool-manage/issues.json`                     | 本插件（0600）                                |
| 提示词模板     | `$DSH_HOME/dsh-tool-manage/issue-settings.json`             | 本插件（0600；`{version:1,promptTemplate}`）  |
| DEV 标记       | `$DSH_HOME/dsh-tool-manage/dev-targets.json`                | 本插件（0600；上限 1000）                     |
| 变量元数据     | `$DSH_HOME/dsh-tool-manage/variables.json`                  | 本插件（0600；值由凭据库单独管理）            |
| 变量值         | `$DSH_HOME/.credentials.yaml`                               | Harness 凭据库（`ctx.credentials`）           |
| 注入策略       | `$DSH_HOME/dsh-tool-manage/policy.json`                     | 本插件                                        |
| 自定义技能根   | 上述 `variables.json` 同目录的状态文件                      | 本插件                                        |

插件首次读取状态时会把旧的 `$DSH_HOME/tool-manager/` 迁移到 `$DSH_HOME/dsh-tool-manage/`，保留策略、变量和扫描根。

## 策略文件

`policy.json` 由 Host 规范化后读写，当前 `version: 5`：

```json
{
  "version": 5,
  "mcp": {
    "my-server": { "default": true, "presets": { "standard": false } }
  },
  "skillInjection": {
    "my-skill": { "default": true, "presets": {} }
  },
  "icons": { "my-server": "M" }
}
```

- `default` 是该资源对所有预设的默认注入开关；`presets` 按预设 id 覆盖。
- `skillInjection` 按 Skill 名索引；同名 Skill 只保留优先级最高的那个。
- `icons` 是可选图标，缺省回退到服务名首字符。

## 文件与输入边界

- 技能文件可以是根目录下的扁平 `<name>.md`，或 `<dir>/SKILL.md`；单文件/单资源上限 1 MB。
- 技能路径必须落在已注册根目录内；越界路径被拒绝。
- HTTP body 上限 4 MB；JSON 解析失败、缺字段、方法不对都会得到明确错误。
- 问题上限：name/title ≤200、detail ≤4000、evidence ≤2000；超限拒绝，读侧逐条截断坏记录。
- DEV 标记：name ≤300、最多 1000 条；原子写，损坏隔离。
- 资源文件按 UTF-8 读取；二进制内容标记 `binary: true` 且不返回文本。

## 相关文档

- [架构](architecture.md)
- [开发与验证](development.md)
- [发布](releasing.md)
- [决策记录](decisions/registry.md)
