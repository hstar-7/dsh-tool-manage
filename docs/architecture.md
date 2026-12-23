---
kind: domain
status: verified
answers:
  - 这个插件由哪些部分组成？
  - Host 和浏览器各自负责什么？
  - 面板改动的数据写到哪里？
owner: hcstar
last_check: 2026-12-23
sources:
  - src/host/index.ts
  - src/host/routes/index.ts
  - src/host/mcp-server.ts
  - src/client/index.tsx
  - src/shared/contracts.ts
  - src/host/groups/index.ts
  - src/host/policy/document.ts
  - src/host/state-schema.ts
  - src/host/state-documents.ts
  - src/host/sessions/cleanup.ts
  - src/shared/protection.ts
  - protection.json
---

# 架构

> **答**：一个 Cordis 插件分两半——Host 半负责文件、工具注册表和凭据，浏览器半负责界面；两半只通过 HTTP 路由和共享契约通信。
> **不答**：具体路由、MCP 工具和存储路径 → [reference](reference.md)；安装与构建 → [development](development.md)。
> **读我当**：要改 Host/Client 边界、排查“界面显示了但保存没生效”，或新增一个标签页/工具。
> **别读我当**：只想安装和使用 → 根目录 `README.md`。
> **依据**：`src/host/index.ts`、`src/host/routes/index.ts`、`src/client/index.tsx`、`src/shared/contracts.ts`（最后核对 2026-12-23）。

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

**读状态**：面板打开时并行拉 `skills`、`mcp/tools`、`variables`、`presets`、`policy`、`tools` 与 `state-documents`；MCP 连接状态由 `mcp-manager` 提供，面板只展示，不另建状态库；顶部 `state-documents` 显示异常文档横幅。问题页切到该页时才拉 `issues` 全量；未解决计数由 `issue-count-store` 共享：侧边栏徽标与问题标签同源，首次订阅、聚焦/可见及每 30 秒刷新 `issue/counts`，列表/状态更新写回并丢弃过期轮询。

**AI 问题闭环**：Agent → 内置 MCP 的 `issue_manage` → Host 按全局工具注册表与 live Agent scope 校验目标 → 写 `issues.json`。AI 与人操作对等（`report`/`list`/`get`/`update`/`resolve`/`delete`，见 [routes](routes.md)），唯一例外是归档（`archived` 仅人、仅从 `resolved` 进入）；`resolved`/`archived` 分开且可筛选，复报重开两者、保持 `dismissed`；级别四级只升不降，显式改过后不再覆盖；环境类用 `unbound`。勾选问题后「一键处理」渲染提示词（模板在设置里改），选工作区与预设、可加描述，先复制再经 `uiWorkspace.startSession` 打开草稿；只读目标/MCP/系统工具只要求诊断，默认模板要求修复后自行 `resolve`。

## 测试模式

人是唯一写方：面板直接写 `dev-targets.json`，MCP 工具没有写标记动作；标记分 `mcp-server`/`mcp-tool`/`skill`/`tool`/`tool-group`，server/group 标记覆盖当前与以后成员并遮蔽 tool 标记。

提醒走 `tools/post-execute`：委托 `next()` 后从实际执行的工具名和参数推导 target，插入 `source.kind='dsh-tool-manage-dev'`、`form:'notice'` 的 `additionalContexts` 用户消息，不改工具结果。`WeakMap<Agent, Set<markKey>>` 保证每个 live Agent 对每个生效标记只提醒一次；PTC 嵌套调用同样生效，被拒绝/取消的调用不提醒。`issue_manage` 公共名由注册成功时的 server 名解析，找不到或不可见时跳过。

## 内置 MCP 服务

插件启动时在回环地址随机端口起 MCP server 并注册进 `mcp-manager`，名字 `dsh-tool-manage`，暴露管理工具操作同一份数据。

- 由插件运行时注册，所以面板里配置/状态/工具列表**只读**；要隐藏其工具改注入策略，不要删服务。`issue_manage` 与 `session_visibility_manage` 由保护名单固定始终可见。
- 服务随插件启停，端口不固定、不写进配置；卸载或启动失败时面板显示“不可用/未连接”。

## 可见性策略

策略文件 `policy.json` 当前 `version: 7`，含 `mcp`（每服务一条 `default` + `presets` 三态规则）、`skillInjection`（每 Skill 一条布尔规则）、`toolGroups`（每组一条 `default` + `presets` 三态规则）、`icons`（可选图标）。三态为 `visible`/`on-demand`/`off`；`protection.always`/`never` 是最外层硬覆盖，`off` 完全不可见且不可被会话解锁，`on-demand` 可按需加载。v7 不再有“按预设的工具/Skill 掩码列表”；同名 Skill 按技能根目录优先级只保留一个，面板显示遮蔽来源。

## 会话级工具解锁

会话级按需加载是 `policy.json` 之上的临时层：AI 通过受保护的 `session_visibility_manage` 用 `catalog`/`browse`/`load`/`load_tool` 查看按需隐藏组并加载整组或单工具；MCP 服务器作为虚拟组 `mcp:<server>` 一并支持，状态按 sessionId 存侧车文件，只影响当前会话，不改 `policy.json`。`protection.always` 永远可见，`never` 与 `off` 不可解锁。系统提示词经 `systemPrompt.context` 只列按需隐藏组（组名/描述/工具数），不展开工具；侧车每 24h 最多清理一次（标记 `.last-cleanup`，优先 `sessionQuery.listSessions()` 对账，退回 TTL 30 天/最多 500 个）。动作、存储与边界见 [会话级按需加载](session-visibility.md)。

## 工具分组与保护

非 MCP 工具按用户分组：每个工具恰好属于一组，未分配归 `default`。`default` 不落盘、不可改名/删除、组级测试受保护；自定义分组存 `tool-groups.json`，可改名/删除/配置组级注入与测试。MCP 服务器不写进 `tool-groups.json`，只在会话级可见性中作为虚拟组 `mcp:<server>` 出现。组/MCP 描述上限 500 字符，分别存 `groups.<id>.description`/`defaultDescription` 与 `mcpDescriptions.<server>`。

`protection.json` 是包内不可被面板修改的配置：锁定 `default` 能力、`run_code` 归属/单测/始终可见，以及 `serverTools` 中 `issue_manage`、`session_visibility_manage` 的始终可见；`serverTools` 启动后按实际 MCP public name 展开，无按名写死豁免。缺文件或格式错误时 Host 报“保护配置不可用”，拒绝分组/测试/注入写入，不回退默认值。注入 deny 由每个 Agent 可 `restrict` 的工具名列表计算，`run_code` 不进入 deny。

配置失效是派生状态：清单完整但目标不存在为 `invalid`；清单暂时不可读（分组文件损坏、MCP 重连/待授权、工具注册表不完整）为 `unknown`。详见 [工具分组与保护配置](tool-groups.md)。

## 状态文档 schema 通道

用户状态文档统一走 `src/host/state-schema.ts` 的 `VersionedCodec`：解析 → 校验 `version` 在 `[minVersion, currentVersion]` → 逐级迁移 → normalize，写入统一当前版本。已接入 `policy.json`（1~7）、`tool-groups`/`issues`/`issue-settings`/`description-settings`/`dev-targets`/`variables`/`skill-roots`.json 与会话侧车（均 1；`variables`/`skill-roots` 缺 version 按 1）；`protection.json` 不迁移。不支持版本保留原文件并禁写；损坏 JSON 按文档隔离 `.corrupt-*` 或保留禁写（见 [reference](reference.md)）。`src/host/state-documents.ts` 与路由提供 8 个文档的探测/导出/确认重置（先备份再写空当前版本；policy/groups/dev 同步重载内存）；顶部 `StateDocumentBanner` 展示非 `ok` 文档的原因/支持范围，提供复制原始数据与二次确认重置。

## 设计约束

- **单一事实来源**：MCP 条目就是 `mcp-manager` 的配置；Skills 就是磁盘文件；变量元数据在 `$DSH_HOME/dsh-tool-manage/variables.json`，值在 Harness 凭据库。不要新增第二份配置。
- **只读边界**：插件注册的 MCP 服务、运行时 Skill、只读技能根目录，面板只展示，不提供改/删。
- **破坏性操作要确认**：删除 MCP 服务、删除 Skill、删除变量都要求显式确认（UI 二次确认，MCP 工具要求 `confirm: true`）。
- **有界输入**：HTTP body 上限 4 MB；单个 Skill 文件/资源上限 1 MB；路径必须落在已注册的技能根目录内。

## 扩展点

- 新增一个管理动作：先在 `src/shared/contracts.ts` 加类型，再在 `src/host/agent-tools.ts` 注册工具，最后在 `src/client/` 加入口。
- 新增界面文案：改 `src/client/locales/`，中文是默认语言，英文走同一套 key。
- 新增标签页：在 `src/client/ui/Page.tsx` 的标签栏和面板里加一项，并在 `src/client/style.css` 检查标签栏横向滚动与窄屏布局。

## 相关文档

- [HTTP 路由与 Agent 工具](routes.md)
- [工具分组与保护配置](tool-groups.md)
- [会话级按需加载与工具解锁](session-visibility.md)
- [存储与策略速查](reference.md)
- [本地开发与验证](development.md)
- [发布流程](releasing.md)
- [关键决策](decisions/registry.md)
