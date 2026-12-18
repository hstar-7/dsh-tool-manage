---
kind: domain
status: verified
answers:
  - 会话级工具解锁怎么工作？
  - 隐藏工具组会怎样提示 AI？解锁与查询工具面有哪些动作？
  - 会话级解锁存在哪里，多 Agent、异常和保护怎么处理？
owner: hcstar
last_check: 2026-12-18
sources:
  - src/host/session-visibility.ts
  - src/host/tool-groups.ts
  - src/host/session-store.ts
  - src/host/session-call-context.ts
  - src/shared/session-visibility.ts
  - src/host/policy.ts
  - src/host/protection.ts
  - src/host/agent-tools.ts
  - src/host/own-server.ts
  - src/client/ui/OtherTab.tsx
  - docs/decisions/registry.md
---

# 会话级工具解锁

> **答**：AI 可在当前会话发现隐藏的工具组（含 MCP 服务器虚拟组 `mcp:<server>`），查询组内工具，并临时解锁一个工具组或单个工具；解锁状态按 sessionId 存在附属文件里，系统提示词只注入隐藏的工具组。
> **不答**：工具分组/保护的完整规则 → [tool-groups](tool-groups.md)；HTTP 路由与工具全表 → [routes](routes.md)。
> **读我当**：排查会话解锁不生效、理解 `session_visibility_manage`、改隐藏组提示或会话存储时。
> **别读我当**：只需要安装和使用步骤 → 根目录 `README.md`。
> **依据**：实现、单测（`test/session-visibility.test.ts` 等）与隔离 DSH lab profile（`0.3.0-rc.2`）端到端验证（2026-12-18，见 [_gaps](_gaps.md) G-018）。

## 目标与范围

- AI 在当前会话发现看不到的工具组，查询组内工具，并临时解锁一个工具组或单个工具，使其在当前会话可见。
- 除用户工具组外，每个 MCP 服务器也作为虚拟分组 `mcp:<server>` 参与会话级可见性；组解锁或单工具解锁都支持 MCP 工具。
- 不提供 AI 锁回动作；临时状态只随会话生命周期存在。
- 每个会话独立；子会话不继承父会话解锁，但会收到按自己会话计算的隐藏组提示，并可自己解锁。

## 可见性模型与存储

- 每层决策值是 `true` / `false` / 空；空表示不表态、继承后续结果，最终仍为空时默认允许。
- 现有 `policy.json` 承载全局/预设层；会话层只保存解锁项（`unlockedGroups` / `unlockedTools`）。求值顺序：工具保护 → 非 MCP 组保护 → 工具组规则（命中隐藏时看会话解锁）→ MCP 规则（会话解锁先于注入规则）；`unlockedGroups` 可存工具组 id 或 `mcp:<server>`，`unlockedTools` 可存 MCP 工具 public name。
- 保护名单在三层之外硬覆盖；保护始终优先，不能被层规则或会话解锁改变。
- 会话状态存成插件附属文件：`$DSH_HOME/dsh-tool-manage/sessions/<encodeURIComponent(sessionId)>.json`，权限 0600，原子临时文件 + rename；单列表最多 200 条，启动时内存预载供同步提示词求值。
- DSH 0.3.0-rc.2 没有会话删除 API/事件；插件启动时若 `sessionQuery.listSessions()` 可用，用其结果加上 live Agent 集合对账清理孤儿文件；不可用或失败时保留文件。不依赖 `session/disposed` 做删除。
- 组删除或成员变化时按当前组成员实时计算；失效的解锁条目忽略并在下次成功写入时清理；组改名不影响解锁（按 id）。
- 解锁失败（组不存在、组受保护不可解锁、存储不可写/损坏）返回明确错误且不部分写入；损坏的会话文件隔离为 `.corrupt-*` 并按无解锁处理；无法隔离则禁止该会话写入。
- V1 不在面板展示会话级解锁状态；状态通过系统提示词、AI 查询工具和会话附属文件可见。

## 会话绑定与保护

- `session_visibility_manage` 是内置 MCP 工具，DSH 的 MCP 调用不携带 Agent/Session。插件用 DSH `tools/execute` 包装器只拦截该 public name：调用期间记录 `exec.agent.id`，全局串行化该工具调用；MCP server 执行时读取当前会话。直接由 DSH 调用时优先用 `exec.agent.id`；无活跃会话时返回 `context_unavailable`。
- `run_code`、`issue_manage`、`session_visibility_manage` 由保护名单承载，不作为代码硬编码特例；`issue_manage` 与 `session_visibility_manage` 在 `protection.json` 的 `serverTools` 中声明，启动后按实际注册的 MCP public name 展开到保护工具表，始终可见；预设规则与 MCP 规则藏不掉它们，只有预设根本不加载本插件/工具时才不存在。
- 解锁只改变当前 Agent 的运行时 `restrict({ deny })`；不写 `policy.json`，不改保护名单。

## AI 工具面

`session_visibility_manage` 的动作（所有动作支持可选 `format: "text" | "json"`，默认 `text`）：

| 动作           | 参数                       | 返回                                                                                             |
| -------------- | -------------------------- | ------------------------------------------------------------------------------------------------ |
| `list`         | 无                         | 组摘要 `{ id, name, description?, toolCount, unlocked }`（全部组，含 `default`）                 |
| `group_tools`  | `{ groupId }`              | 可见工具只返回 `{ name }`；隐藏工具返回 `{ name, description, descriptionTruncated? }`，描述截断 |
| `tools`        | `{ names: string[] }` 批量 | 每个工具的完整信息（完整描述与参数 schema 等）；不存在的名字放 `missing`；名字最多 20 个         |
| `unlock_group` | `{ groupId }`              | `{ groupId, unlockedGroups }`                                                                    |
| `unlock_tool`  | `{ tool }`                 | `{ tool, unlockedTools }`                                                                        |

- `group_tools` 对已可见工具只给名字（上下文里已有工具完整信息）；只有隐藏工具才带描述，截断阈值 200 code points（含省略号）；`descriptionTruncated` 标记是否截断。
- 解锁单工具后，该工具从隐藏提示中消失；组本身是否隐藏按组内剩余隐藏工具判断。
- 工具组 id 可以是 `default`、自定义组或 MCP 虚拟组 `mcp:<server>`；MCP 虚拟组不会出现在面板的非 MCP 分组里，其描述存 `tool-groups.json` 的 `mcpDescriptions.<server>`（不读 MCP 原生 instructions）。
- 工具组（含 MCP 虚拟组）可带可选 `description`（上限 500 字符）：自定义组存 `groups.<id>.description`，默认组存 `defaultDescription`；`POST /tool-group/save` 或 `POST /mcp/description` 可创建/更新/清空，面板分组详情、MCP 详情与“AI 一键生成”入口同步支持。

## 系统提示词与多 Agent

- 系统提示词只注入当前被隐藏且仍有可解锁工具的组（包括隐藏的 MCP 服务器组 `mcp:<server>`），不注入已可见的组，也不处理未隐藏的组。
- 被隐藏组提示包含：组名、组或 MCP 虚拟组的 `description`（有则带）、隐藏工具名及工具注册的 `description`；组/工具描述截断 200 code points，每组最多 12 个工具，总长度上限 4000 code points，超出用剩余组数汇总；排除保护 `never` 工具。
- 通过 `systemPrompt.context` 注册（name `dsh-tool-manage:hidden-tool-groups`，order 300，`interpolate: false`，`required: true`）；provider 同步读取会话状态。解锁或策略变化后，下个模型请求会刷新上下文并接受由此触发的提示词缓存失效。
- DSH 的 `restrict` 会把被隐藏工具从注册表的可见列表与 `get()` 中移除，因此仅靠当前可见工具无法知道隐藏组的成员和描述。插件在应用 mask 前缓存观察到的工具定义（`McpPolicyController.observedToolDefinitions()`），会话服务用这份缓存补齐组内隐藏工具的名称、描述与参数；`promptText` 也必须向内层工具作用域传入原始 Agent 对象（DSH 按对象身份索引 Agent 作用域，复制对象会读到错误的空作用域）。
- 子会话使用自己的 sessionId 与附属文件；不读取父会话解锁，也不会反向影响父会话。

## 边界与未验证

- 已在隔离 DSH lab profile（端口 3082，`0.3.0-rc.2`，`standard` 预设）端到端验证：隐藏组提示包含组名/描述/隐藏工具描述；`session_visibility_manage` 五个动作经 `tools/execute` 绑定当前会话；`unlock_group` 后在下一模型步骤 `glob` 可用而提示词区块消失；新会话初始仍隐藏、已解锁会话冷恢复后保持解锁；启动对账能删除无对应会话的孤儿侧车文件（G-018 已解决）。MCP 分组也在此环境验证：`mcp:dsh-tool-manage` 出现在隐藏组列表与 `group_tools`，`unlock_group` 写入 `unlockedGroups` 后隐藏提示在下一轮消失，受保护的 MCP 工具始终可见。
- 仍未跨 DSH 版本验证：`tools/execute` 事件时序、`systemPrompt.context` 的逐步骤刷新和 `sessionQuery.listSessions()` 属于本版本接线；升级 DSH 后按本页 G-018 场景复验，不要把接口细节当作跨版本保证。

## 相关文档

- [工具分组与保护配置](tool-groups.md)
- [路由与管理工具](routes.md)
- [决策记录](decisions/registry.md)
- [缺口与未决问题](_gaps.md)
