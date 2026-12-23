---
kind: domain
status: verified
answers:
  - 会话级按需加载怎么工作？
  - 隐藏工具组会怎样提示 AI？catalog/browse/load/load_tool 返回什么？
  - 会话级解锁存在哪里、怎么清理，多 Agent、异常和保护怎么处理？
owner: hcstar
last_check: 2026-12-23
sources:
  - src/host/sessions/index.ts
  - src/host/sessions/service.ts
  - src/host/sessions/prompt.ts
  - src/host/sessions/cleanup.ts
  - src/host/groups/index.ts
  - src/host/session-store.ts
  - src/host/session-call-context.ts
  - src/host/state-schema.ts
  - src/shared/session-visibility.ts
  - src/host/policy/index.ts
  - src/host/protection.ts
  - src/host/agent-tools.ts
  - src/host/own-server.ts
  - src/client/ui/other/OtherTab.tsx
  - docs/decisions/registry.md
---

# 会话级按需加载与工具解锁

> **答**：AI 可在当前会话发现按需隐藏的工具组（含 `mcp:<server>`），浏览组内工具并 `load` 整组或 `load_tool` 单工具；解锁按 sessionId 存侧车，系统提示词只列按需隐藏组。
> **不答**：工具分组/保护的完整规则 → [tool-groups](tool-groups.md)；HTTP 路由与工具全表 → [routes](routes.md)；三态与 schema 迁移决策 → [tool-visibility-redesign](tool-visibility-redesign.md)。
> **读我当**：排查会话解锁不生效、理解 `session_visibility_manage`、改隐藏组提示、侧车清理或会话存储时。
> **别读我当**：只需要安装和使用步骤 → 根目录 `README.md`。
> **依据**：实现与单测（`test/session-visibility.test.ts`、`test/session-cleanup.test.ts` 等），最后核对 2026-12-23；2026-12-18 的隔离 DSH lab 端到端验证对应旧五动作，D-018 新动作/三态/清理未做新的 lab 端到端复验。

## 目标与范围

- 工具可见性为三态 `visible` / `on-demand` / `off`：`on-demand` 默认隐藏、可按需加载；`visible` 始终可见；`off` 完全不可见且不能被会话解锁。
- 除用户工具组外，每个 MCP 服务器也作为虚拟分组 `mcp:<server>` 参与会话级可见性；组加载或单工具加载都支持 MCP 工具。
- 不提供 AI 锁回动作；每个会话独立，子会话不继承父会话解锁，但会收到按自己会话计算的隐藏组提示并可自行解锁。

## 可见性模型与存储

- `policy.json`（version 7）承载全局/预设层三态规则；会话层只保存解锁项 `unlockedGroups` / `unlockedTools`。求值顺序：工具保护 → 分组保护 → 工具组规则（命中 `on-demand` 时看会话解锁，`off` 永远隐藏）→ MCP 规则（同理，会话解锁先于注入规则）；`unlockedGroups` 可存工具组 id 或 `mcp:<server>`，`unlockedTools` 可存工具 public name。
- `protection.always` / `protection.never` 在三层之外硬覆盖：`always` 始终可见，`never` 不能被层规则或会话解锁改变。
- 会话状态存成附属文件：`$DSH_HOME/dsh-tool-manage/sessions/<encodeURIComponent(sessionId)>.json`，权限 0600，原子临时文件 + rename；`version: 1`，单列表最多 200 条，启动时内存预载供同步提示词求值。
- 解锁在下一模型 step 生效：写入后 `policy.reapply()` 重算当前 Agent 的 `restrict({ deny })`；不写 `policy.json`，不改保护名单。
- 组删除或成员变化时按当前组成员实时计算；失效解锁条目忽略并在下次成功写入时清理；组按 id 解锁，改名不影响。
- 解锁失败（组不存在、`off`、受保护、存储不可写/损坏、保护配置不可用）返回明确错误且不部分写入；`load`/`load_tool` 对 `visible` 或保护 `always` 返回 `alreadyVisible: true` 而不写入。
- V1 面板不展示会话级解锁状态；状态通过提示词、AI 工具和侧车文件可见。

## 会话绑定与保护

- `session_visibility_manage` 是内置 MCP 工具，DSH 的 MCP 调用不携带 Agent/Session。插件用 DSH `tools/execute` 包装器只拦截该 public name：调用期间记录 `exec.agent.id`，全局串行化该工具调用；MCP server 执行时读取当前会话。直接由 DSH 调用时优先用 `exec.agent.id`；无活跃会话时返回 `context_unavailable`。
- `run_code`、`issue_manage`、`session_visibility_manage` 由保护名单承载，不作为代码硬编码特例；`issue_manage` 与 `session_visibility_manage` 在 `protection.json` 的 `serverTools` 中声明，启动后按实际注册的 MCP public name 展开到保护工具表，始终可见；预设规则与 MCP 规则藏不掉它们，只有预设根本不加载本插件/工具时才不存在。

## AI 工具面

`session_visibility_manage` 动作（所有动作支持可选 `format: "text" | "json"`，默认 `text`）：

| 动作        | 参数          | 返回                                                                                                                |
| ----------- | ------------- | ------------------------------------------------------------------------------------------------------------------- |
| `catalog`   | 无            | `{ groups: [{ id, name, description?, toolCount }] }`；只列当前预设 `on-demand`、未按组解锁、仍有可加载隐藏工具的组 |
| `browse`    | `{ groupId }` | `{ groupId, name, description?, visibility, tools: [{ name, description, descriptionTruncated?, visible }] }`       |
| `load`      | `{ groupId }` | `{ groupId, unlockedGroups, alreadyVisible? }`；`on-demand` 持久化解锁并重算，`visible` 返回 `alreadyVisible: true` |
| `load_tool` | `{ tool }`    | `{ tool, unlockedTools, alreadyVisible? }`；已可见或保护 `always` 返回 `alreadyVisible: true`                       |

- `catalog` 的 `toolCount` 是该组剩余可加载隐藏工具数；`visible`/`off` 组不列出。
- `browse` 对每组成员返回是否可见（`visible` 布尔）；工具描述截断阈值 200 code points（含省略号），`descriptionTruncated` 标记是否截断；`off` 组抛 `not_found`。
- 错误码：`off` 组/工具 `not_found`；保护 `never` 抛 `protected`；保护配置不可用 `read_only`；无活跃会话 `context_unavailable`。
- 工具组 id 可为 `default`、自定义组或 `mcp:<server>`；MCP 虚拟组描述存 `tool-groups.json` 的 `mcpDescriptions.<server>`（不读 MCP 原生 instructions）。组描述上限 500 字符，自定义组存 `groups.<id>.description`，默认组存 `defaultDescription`，可经 `/tool-group/save`、`/mcp/description` 或面板/AI 生成入口编辑。

## 系统提示词与多 Agent

- 只注入当前预设为 `on-demand`、未整组解锁且仍有可加载隐藏工具的组（含 `mcp:<server>`），不注入 `visible`/`off` 组。
- 提示只列组名、`description`（有则带，按 200 code points 截断）和剩余隐藏工具数，不展开工具；旧总预算、每组工具上限与剩余组数汇总已移除；无隐藏组返回空串。
- 通过 `systemPrompt.context` 注册（name `dsh-tool-manage:hidden-tool-groups`，order 300，`interpolate: false`，`required: true`）；未解锁/策略变化后下个模型请求刷新上下文并接受提示词缓存失效。
- `restrict` 会把隐藏工具从注册表可见列表与 `get()` 中移除，插件在应用 mask 前缓存观察到的工具定义（`McpPolicyController.observedToolDefinitions()`）补齐组内隐藏工具清单；`promptText` 必须向内层工具作用域传原始 Agent 对象（DSH 按对象身份索引作用域）。子会话使用自己的 sessionId 与附属文件。

## 侧车清理（24h）

- 标记文件：`$DSH_HOME/dsh-tool-manage/sessions/.last-cleanup`，内容 `{ "lastCleanupAt": "ISO" }`。
- 启动检查一次 + 24 小时 `unref` 定时器；距上次清理超过 24 小时（`CLEANUP_INTERVAL_MS`）才真正执行；单飞（同一时刻只跑一次）；失败只记日志。
- 优先用 `sessionQuery.listSessions()`（合并 `sessions`/`agents` 列表）对账删除孤儿侧车；同时删除空状态侧车、过期 `.corrupt-*`（30 天）与 `.tmp`（1 小时）。
- `listSessions()` 不可用/出错时退回 TTL 30 天 + 最多 500 个侧车（按 mtime）；`unsupported`/损坏侧车保留不删；删除的同步清理内存。

## Schema 与损坏行为

- 会话侧车 `version: 1`，读取走统一版本通道（`src/host/state-schema.ts`）；缺 `version` 视为不支持。
- 不支持版本保留原文件、按无解锁处理、禁止该会话写入；损坏 JSON 隔离为 `.corrupt-*`，无法隔离则禁写；清理不删除不可读/版本不支持的侧车。

## 边界与验证

- 2026-12-18 隔离 DSH lab profile（`0.3.0-rc.2`，`standard` 预设）端到端验证的是旧五动作（`list`/`group_tools`/`tools`/`unlock_group`/`unlock_tool`）下的隐藏组提示、解锁后 `glob` 可见且提示消失、冷恢复与孤儿对账（G-018）。
- D-018 新行为（三态、四动作、按组提示、24h 清理、schema 弃读/禁写、状态文档重置）当前由单测覆盖；未做新的隔离 lab 端到端复验，不要声称已验证。
- `tools/execute` 时序、`systemPrompt.context` 逐步骤刷新和 `sessionQuery.listSessions()` 仍未跨 DSH 版本验证；升级后按上述场景复验。

## 相关文档

- [工具分组与保护配置](tool-groups.md)
- [路由与管理工具](routes.md)
- [工具可见性与数据升级重设计](tool-visibility-redesign.md)
- [决策记录](decisions/registry.md)
- [缺口与未决问题](_gaps.md)
