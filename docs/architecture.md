---
kind: domain
status: verified
answers:
  - 这个插件由哪些部分组成？
  - Host 和浏览器各自负责什么？
  - 面板改动的数据写到哪里？
owner: hcstar
last_check: 2026-12-22
sources:
  - src/host/index.ts
  - src/host/routes.ts
  - src/host/mcp-server.ts
  - src/client/index.tsx
  - src/client/issue-count-store.ts
  - src/shared/contracts.ts
  - src/shared/issues.ts
  - src/host/issues.ts
  - src/shared/dev.ts
  - src/host/dev-targets.ts
  - src/host/dev-mode.ts
  - src/host/tool-groups.ts
  - src/shared/protection.ts
  - protection.json
---

# 架构

> **答**：一个 Cordis 插件分两半——Host 半负责文件、工具注册表和凭据，浏览器半负责界面；两半只通过 HTTP 路由和共享契约通信。
> **不答**：具体路由、MCP 工具和存储路径 → [reference](reference.md)；安装与构建 → [development](development.md)。
> **读我当**：要改 Host/Client 边界、排查“界面显示了但保存没生效”，或新增一个标签页/工具。
> **别读我当**：只想安装和使用 → 根目录 `README.md`。
> **依据**：`src/host/index.ts`、`src/host/routes.ts`、`src/client/index.tsx`、`src/shared/contracts.ts`（最后核对 2026-12-22）。

## 两半一共享

| 部分   | 入口                   | 职责                                                                          | 不能做什么              |
| ------ | ---------------------- | ----------------------------------------------------------------------------- | ----------------------- |
| Host   | `src/host/index.ts`    | 读写 mcp-manager、Skills 文件、变量元数据与凭据、策略；向 Agent 暴露 MCP 工具 | 不渲染界面              |
| Client | `src/client/index.tsx` | 侧边栏入口、面板、标签页、表单、i18n、样式                                    | 不直接碰文件系统        |
| Shared | `src/shared/`          | HTTP/工具契约、路由基名、变量名规则、MCP 配置类型                             | 不 import Node 或 React |

构建产物是 `lib/index.js`（Host 半）和 `lib/client.js`（浏览器 bundle）。`package.json` 的 `dsh.client` 告诉 DSH 在 Web 端立即加载客户端半；Host 半由 Cordis 插件加载。

## 数据流

**人改配置**：浏览器面板 → `POST /dsh-tool-manage/...` → Host 路由 → `settings` / `mcpManager` / `credentials` / Skills 文件。路由层只做参数校验和错误转 JSON，真正的写入在 Host 服务里。

**Agent 改配置**：Agent 调用插件注册的 MCP 工具（`mcp_manage`、`skill_manage` 等）→ 同一个 Host 进程里的工具实现 → 同一批服务。两条路径不各存一份配置。

**读状态**：面板打开时并行拉 `skills`、`mcp/tools`、`variables`、`presets`、`policy`、`tools`；MCP 连接状态由 `mcp-manager` 提供，面板只展示，不另建状态库。问题页切到该标签页时才拉 `issues` 全量记录；未解决计数由 `issue-count-store` 共享：侧边栏入口徽标与问题标签同源，首次订阅、窗口聚焦/可见及每 30 秒刷新 `issue/counts`，问题页列表/状态更新写回并丢弃过期轮询。

**AI 问题闭环**：Agent → 内置 MCP 的 `issue_manage` → Host 用全局工具注册表 + 每个 live Agent scope 校验目标 → 写 `issues.json`。AI 与人在问题上的操作对等：可 `report` / `list` / `get`、`update`、`resolve`（写修复说明并记录 `resolution` / `resolvedBy` / `resolvedAt`）、`delete`（`allowMcpDelete` 默认关闭）；唯一保留给人的操作是归档（`archived`），且只能把 `resolved` 归档（记录 `archivedAt`）作为最后审核。状态有 open/resolved/dismissed/archived，`resolved` 与 `archived` 分开且仍可筛选；重复上报会让 `resolved`/`archived` 重开，`dismissed` 保持忽略。问题带 suggestion/normal/severe/blocking 四级，重复上报只升不降；显式改过级别（人或 AI）后不再被覆盖；环境类用 `unbound`，不要求名字。勾选任意问题后「一键处理」渲染成提示词（模板可在右上角设置里改），选定工作区与 Agent 预设、可加额外描述，先复制提示词再经 `uiWorkspace.startSession` 打开新会话草稿；只读目标和 MCP/系统工具在提示词里只要求诊断记录，不要求改上游；默认模板要求 AI 修复后自行调用 `issue_manage` 的 `resolve`。

## 测试模式

人是唯一写方：面板在 MCP 服务、Skill、工具详情页直接写 `dev-targets.json`，MCP 工具没有写标记动作。标记分 `mcp-server` / `mcp-tool` / `skill` / `tool` / `tool-group` 五类；server 和 group 标记覆盖当前和以后新增的成员，并遮蔽其下 tool 标记。

提醒走 `tools/post-execute`：监听器委托 `next()` 后，从**实际执行的工具名和参数**推导上报 target，插入一条 `source.kind='dsh-tool-manage-dev'`、`form:'notice'` 的 `additionalContexts` 用户消息，不修改工具结果。提醒只带 target；通用规则见 `issue_manage` 描述。`WeakMap<Agent, Set<markKey>>` 保证每个 live Agent 对每个生效标记只提醒一次；PTC 嵌套调用同样生效（不加 `parent` 过滤），被拒绝/取消的调用不提醒。`issue_manage` 的公共名由注册成功时的 server 名解析，找不到或对当前 Agent 不可见时跳过，不硬编码。

## 内置 MCP 服务

插件启动时在回环地址上起一个随机端口的 MCP server，并把它注册进 `mcp-manager`，名字是 `dsh-tool-manage`。这个服务暴露管理工具，让 Agent 能操作同一份数据。

- 它由插件在运行时注册，所以面板里的配置、状态和工具列表是**只读**的；要隐藏它的工具，改注入策略，不要删服务。`issue_manage` 与 `session_visibility_manage` 由保护名单固定为始终可见，注入规则关不掉。
- 服务随插件生命周期启动/停止；端口不固定，不写进配置。
- 插件卸载或启动失败时，面板会显示“不可用/未连接”，不会假装连上。

## 可见性策略

策略文件是 `policy.json`，当前 `version: 6`，包含：

- `mcp`：每个 MCP 服务一条规则，`default` 加按 Agent 预设的 `presets` 覆盖；
- `skillInjection`：每个 Skill 一条同样的规则，按 Skill 名索引；
- `toolGroups`：每个工具分组一条规则，`default` 加预设覆盖；
- `icons`：可选的单/双字符或 emoji 图标。

v6 不再有“按预设的工具/Skill 掩码列表”；每个资源自己带注入规则。同名 Skill 按技能根目录的优先级只保留一个，后面的被遮蔽，面板会显示遮蔽来源。

## 会话级工具解锁

会话级解锁是现有可见性策略之上的临时层：AI 通过受保护的 `session_visibility_manage` 查询隐藏工具组并解锁一个组或单个工具；MCP 服务器作为虚拟组 `mcp:<server>` 一并支持，状态按 sessionId 存在附属文件里，只影响当前会话，不改 `policy.json`。会话解锁不能覆盖保护 `never`，保护 `always` 永远可见。隐藏工具组会通过动态 `systemPrompt.context` 提示 AI；会话绑定、存储对账、动作与边界见 [会话级工具解锁](session-visibility.md)。

## 工具分组与保护

非 MCP 工具按用户分组管理：每个工具恰好属于一个组，未分配就归 `default`。`default` 不落盘、不可改名/删除、组级测试固定受保护；自定义分组存在 `tool-groups.json`，可改名、删除、配置组级注入和组级测试。组级测试标记覆盖当前和以后新增的成员，并遮蔽工具自己的测试标记。MCP 服务器不写进 `tool-groups.json`，只在会话级可见性中作为虚拟分组 `mcp:<server>` 出现。

工具组可带可选 `description`（上限 500 字符），用于向 AI 解释被隐藏的组；自定义组存在 `tool-groups.json`，默认组存在 `defaultDescription`。

`protection.json` 是包内不可被面板修改的配置，固定少数不变量：`default` 的锁定能力、`run_code` 的归属/单测开关/始终可见，以及 `serverTools` 中 `issue_manage`、`session_visibility_manage` 的始终可见。`serverTools` 在启动后按实际注册的 MCP public name 展开；不再有按名称写死的特殊工具豁免。缺文件或格式错误时 Host 报“保护配置不可用”，拒绝分组/测试/注入写入，不回退默认值。注入 deny 由每个 Agent 自己可 `restrict` 的工具名列表计算；`run_code` 不进入 deny。

配置失效是派生状态：清单完整但目标不存在才算 `invalid`；清单暂时不可读（分组文件损坏、MCP 重连/待授权、工具注册表不完整）算 `unknown`。详见 [工具分组与保护配置](tool-groups.md)。

## 设计约束

- **单一事实来源**：MCP 条目就是 `mcp-manager` 的配置；Skills 就是磁盘文件；变量元数据在 `$DSH_HOME/dsh-tool-manage/variables.json`，值在 Harness 凭据库。不要新增第二份配置。
- **只读边界**：插件注册的 MCP 服务、运行时 Skill、只读技能根目录，面板只展示，不提供改/删。
- **破坏性操作要确认**：删除 MCP 服务、删除 Skill、删除变量都要求显式确认（UI 二次确认，MCP 工具要求 `confirm: true`）。
- **有界输入**：HTTP body 上限 4 MB；单个 Skill 文件/资源上限 1 MB；路径必须落在已注册的技能根目录内。

## 扩展点

- 新增一个管理动作：先在 `src/shared/contracts.ts` 加类型，再在 `src/host/agent-tools.ts` 注册工具，最后在 `src/client/` 加入口。
- 新增界面文案：改 `src/client/locales.ts`，中文是默认语言，英文走同一套 key。
- 新增标签页：在 `src/client/ui/Page.tsx` 的标签栏和面板里加一项，并在 `src/client/style.css` 检查标签栏横向滚动与窄屏布局。

## 相关文档

- [HTTP 路由与 Agent 工具](routes.md)
- [工具分组与保护配置](tool-groups.md)
- [会话级工具解锁](session-visibility.md)
- [存储与策略速查](reference.md)
- [本地开发与验证](development.md)
- [发布流程](releasing.md)
- [关键决策](decisions/registry.md)
