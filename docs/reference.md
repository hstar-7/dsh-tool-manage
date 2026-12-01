---
kind: domain
status: verified
answers:
  - 插件有哪些 HTTP 路由？
  - Agent 能用哪些 MCP 工具？
  - 数据写到哪里？
  - 支持哪些安装方式？
owner: hcstar
last_check: 2026-12-02
sources:
  - src/host/routes.ts
  - src/host/agent-tools.ts
  - src/host/variables.ts
  - src/host/state.ts
  - package.json
---

# 参考

> **答**：路由、MCP 工具、存储位置和安装方式的速查表。
> **不答**：为什么这样分层 → [architecture](architecture.md)；怎么构建/验证 → [development](development.md)。
> **读我当**：查一个接口、一个工具动作，或确认某个文件归谁管。
> **别读我当**：只需要安装步骤 → 根目录 `README.md` 的“安装”一节。
> **依据**：`src/host/routes.ts`、`src/host/agent-tools.ts`、`src/host/variables.ts`、`src/host/state.ts`、`package.json`（最后核对 2026-12-02）。

## 包与安装

| 项       | 值                                                                        |
| -------- | ------------------------------------------------------------------------- |
| npm 包   | `@hcstar/dsh-tool-manage`                                                 |
| 当前版本 | `0.1.0`                                                                   |
| DSH 兼容 | `^0.2.3-alpha.2`（`engines.dsh`）                                         |
| Node     | `>=24.9.0`                                                                |
| 导出     | `.` → `lib/index.js`；`./client` → `lib/client.js`；`./icon` → `icon.svg` |

| 安装方式     | 命令                                                                              | 构建行为                                                                                                                 |
| ------------ | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| npm（推荐）  | `dsh plugin --profile web add @hcstar/dsh-tool-manage`                            | 用包内预构建的 `lib/`，不跑构建脚本                                                                                      |
| GitHub       | `dsh plugin --profile web add "github:hstar-7/dsh-tool-manage#<commit>"`          | pnpm 拉源码后跑 `prepare`（`tsup`），首次需要在该 profile 的 `pnpm-workspace.yaml` 允许 `'@hcstar/dsh-tool-manage'` 构建 |
| 本地 tarball | `pnpm pack`，再 `dsh plugin --profile web add ./hcstar-dsh-tool-manage-0.1.0.tgz` | 用 tarball 内的 `lib/`                                                                                                   |
| 源码目录     | `pnpm build` 后 `dsh plugin --profile web add file:/path/to/repo`                 | `file:` 依赖不保证跑 `prepare`，先本地构建                                                                               |

安装后执行 `dsh restart`。GitHub 方式请固定 commit，不要用浮动分支；`prepare` 会在安装时执行仓库里的构建脚本，这是供应链风险，只对信任的 commit 放行。

## HTTP 路由

所有路由的 `base` 是 `/dsh-tool-manage`，要求浏览器 token（`auth: 'required'`），返回 `application/json; charset=utf-8` 且 `cache-control: no-store`。请求体上限 4,000,000 字节；非 GET 路由只接受 `POST`（`policy` 例外，接受 `PUT`）。错误统一为 `{ "ok": false, "error": "..." }`，HTTP 400。

| 方法     | 路径                               | 用途                                                                    |
| -------- | ---------------------------------- | ----------------------------------------------------------------------- |
| GET      | `/dsh-tool-manage/skills`          | 技能根目录、技能列表、非致命警告                                        |
| GET/POST | `/dsh-tool-manage/skill/roots`     | 读根目录；`{"directories": [...]}` 整体替换自定义根目录                 |
| POST     | `/dsh-tool-manage/skill/resource`  | 读技能目录下的一个资源文件（`path`, `resource`）                        |
| POST     | `/dsh-tool-manage/skill/read`      | 读一个完整技能文档（`path`）                                            |
| POST     | `/dsh-tool-manage/skill/save`      | 表单字段或原文保存（`path` + `fields`/`body` 或 `content`）             |
| POST     | `/dsh-tool-manage/skill/create`    | 在可写根目录创建技能（`rootKey`, `name`, `description`）                |
| POST     | `/dsh-tool-manage/skill/delete`    | 删除技能（`path`）                                                      |
| GET      | `/dsh-tool-manage/variables`       | 变量元数据、掩码、权限（人视角）                                        |
| POST     | `/dsh-tool-manage/variable/save`   | 新建/更新变量（`name`, `label`, `description`, `value`, `permissions`） |
| POST     | `/dsh-tool-manage/variable/delete` | 删除变量及凭据（`name`）                                                |
| GET      | `/dsh-tool-manage/presets`         | Agent 预设列表与默认预设                                                |
| GET/PUT  | `/dsh-tool-manage/policy`          | 读/写注入策略（PUT body `{"policy": ...}`）                             |
| GET      | `/dsh-tool-manage/mcp/tools`       | 按服务分组的 MCP 工具元数据                                             |
| GET      | `/dsh-tool-manage/tools`           | 非 MCP 工具（插件、预设、核心）与警告                                   |

路由实现：`src/host/routes.ts`；客户端调用：`src/client/api.ts`。

## Agent 侧 MCP 工具

内置 MCP 服务名为 `dsh-tool-manage`，由插件在回环地址随机端口启动并注册进 `mcp-manager`。它暴露以下管理工具：

| 工具                | 动作                                                                                                     |
| ------------------- | -------------------------------------------------------------------------------------------------------- |
| `mcp_manage`        | `list` / `get` / `create` / `update` / `delete` / `test` / `restart` / `enable` / `disable` / `set_icon` |
| `skill_manage`      | `list` / `get` / `create` / `update` / `delete` / `read_resource`                                        |
| `skill_roots`       | `list` / `set`（`set` 整体替换自定义根目录，`[]` 清空）                                                  |
| `visibility_manage` | `get` / `set_mcp_injection` / `set_skill_injection` / `remove_injection`                                 |
| `catalog`           | `tools`（列全部非 MCP 工具）/ `tool`（读一个工具的 schema）/ `presets`（预设与当前预设）                 |
| `variable_manage`   | `list` / `get` / `create` / `update` / `delete`                                                          |

`delete` 类动作要求显式 `confirm: true`。变量值只有在调用方的读权限允许时才返回；写权限和删除权限按人/AI 分开记录。

## 存储位置

| 数据           | 位置                                                        | 所有者                                        |
| -------------- | ----------------------------------------------------------- | --------------------------------------------- |
| MCP 服务条目   | profile 的 `mcp-manager` 配置                               | `dsh-mcp-manager`；面板通过 settings 写同一份 |
| MCP 运行时状态 | `mcp-manager` 内存/服务状态                                 | `dsh-mcp-manager`；面板只读                   |
| Skills         | `$DSH_HOME/skills`、`$DSH_AGENTS_HOME/skills`、自定义根目录 | 文件系统；插件按根目录读写                    |
| 变量元数据     | `$DSH_HOME/dsh-tool-manage/variables.json`                  | 本插件；0600 由凭据库负责值                   |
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
- 资源文件按 UTF-8 读取；二进制内容标记 `binary: true` 且不返回文本。

## 相关文档

- [架构](architecture.md)
- [开发与验证](development.md)
- [发布](releasing.md)
- [决策记录](decisions/registry.md)
