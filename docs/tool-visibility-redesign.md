---
kind: decision
status: verified
answers:
  - 工具可见性为什么要重设计？三态与按需加载怎么定？
  - 插件状态文件怎么做 schema 版本升级与弃读？
  - 会话侧车文件怎么清理？
  - 状态文档怎么查看、导出和重置？
owner: hcstar
last_check: 2026-12-23
sources:
  - docs/decisions/registry.md
  - src/shared/contracts/visibility.ts
  - src/shared/session-visibility.ts
  - src/host/policy/document.ts
  - src/host/policy/controller.ts
  - src/host/sessions/service.ts
  - src/host/sessions/cleanup.ts
  - src/host/session-store.ts
  - src/host/state-schema.ts
  - src/host/state-documents.ts
  - src/host/routes/state-documents.ts
  - src/host/groups/store.ts
  - src/host/issues/store.ts
  - src/host/dev-targets.ts
  - src/host/prompt-settings.ts
  - src/host/variables.ts
  - src/host/skill-roots.ts
  - src/client/ui/StateDocumentBanner.tsx
  - src/client/ui/AgentInjectionCard.tsx
---

# 工具可见性与数据升级重设计（D-018）

> **答**：工具可见性已改为三态（`visible` / `on-demand` / `off`），隐藏工具按组进入按需目录并加载；所有用户状态文档走统一 schema 版本与逐级迁移通道，不可读版本保留原文件并禁止写入；会话侧车保留并每 24 小时最多清理一次。V1 已实现（2026-12-23）。
> **不答**：当前动作/存储细节 → [session-visibility](session-visibility.md)、[tool-groups](tool-groups.md)；HTTP 路由 → [routes](routes.md)；策略与文件版本速查 → [reference](reference.md)。
> **读我当**：要改工具隐藏/解锁、注入策略、状态文件 schema 或会话侧车清理时。
> **别读我当**：只需要当前行为说明或安装步骤。
> **依据**：2026-12-23 设计讨论结论与 V1 实现；实现见 `src/host/policy/document.ts`、`src/host/sessions/service.ts`、`src/host/sessions/cleanup.ts`、`src/host/state-schema.ts`、`src/host/state-documents.ts`。

## 背景：要解决什么

旧实现把「隐藏」同时当成不可见、可发现、可解锁，逐步补出 observed 工具缓存、提示词工具展开、查询工具、会话侧车与解锁后重算 mask 五层（原先在 `src/host/session-visibility.ts`、`src/host/policy.ts`）。分组存在的目的本身就是按组隐藏以节省上下文，旧提示词却会展开组内工具并增加 4000 字总预算与每组 12 个工具上限等裁剪补丁。数据文件也各自用零散版本判断，缺少统一升级与弃读通道。

## 决策与理由

1. **三态**：`InjectionVisibility = 'visible' | 'on-demand' | 'off'`，只作用于工具侧（用户工具组、MCP 服务及其虚拟组 `mcp:<server>`）；Skill 仍用 boolean，不纳入按需加载。
   - `visible`：始终可见；`on-demand`：默认隐藏，可按需加载；`off`：完全不可见，不可被会话解锁。
   - `protection` 的 `always` / `never` 仍是三层之外的最外层硬覆盖；`always` 永远可见，`never` 不可解锁。
   - 理由：把「不在上下文」与「可以按需取回」分开；按组按需比单工具列表更能省上下文，也减少旧五动作的重复面。
2. **按组按需目录**：目录默认以组为单位，只列组名、描述与工具数，不展开组内工具；`session_visibility_manage` 收敛为 `catalog` / `browse` / `load` / `load_tool`，其中 `load(groupId)` 为主、`load_tool` 为次级能力；目录与提示词通过 `systemPrompt.context` 每个模型 step 重新求值，解锁后下一步生效。
3. **会话侧车保留并清理**：解锁状态每会话持久化，冷恢复后保持；用会话目录下的标记文件记录上次清理时间，启动与每 24 小时检查，过期才真正清理，优先 `sessionQuery.listSessions()` 对账删除孤儿侧车。
4. **通用 schema 升级通道**：每个用户状态文档使用独立整数 `version`（与插件版本解耦），代码声明 `minVersion`、`currentVersion`、逐级迁移链与 normalize；读取统一解析 → 版本校验 → 逐级迁移 → normalize，写入统一打当前版本。不支持的版本保留原文件并禁止写入，面板/接口报出原因与支持范围；用户显式确认「清空并重建」才写入（先备份）。
5. **理由与代价**：统一通道收拢散落的 `if version === ...` 分支，避免新版本静默覆盖旧数据；代价是每个文档类型要维护迁移链与最小支持版本，清空是不可逆操作需要二次确认与备份。

## V1 实现（2026-12-23，verified）

### 三态与 policy v7

- `policy.json` 当前 `version: 7`；`mcp` 与 `toolGroups` 规则 `default`/`presets` 为三态，`skillInjection` 保持布尔；缺省 `default` 分别为 `visible` / `true`。
- 迁移链 `minVersion = 1`、`currentVersion = 7`：缺失 `version` 按 6 处理；v1/v3 丢弃旧注入映射（`mcp`/`skillInjection`/`icons` 置空）；v4/v5 无 `toolGroups`，v5→v6 补空 `toolGroups`；v6→v7 为 `true → visible`、`false → on-demand`（`skillInjection` 不变）。
- 不支持版本（`< 1` 或 `> 7`）：保留原文件、内存策略为空、禁止写入；损坏 JSON 隔离为 `.corrupt-*`，无法隔离时才禁止写入。

### 按组按需目录

- 动作（均支持可选 `format: "text" | "json"`，默认 `text`）：
  - `catalog`：只列当前预设为 `on-demand`、未被整组解锁、仍有可加载隐藏工具的组，返回 `{ groups: [{ id, name, description?, toolCount }] }`；`toolCount` 是剩余可加载隐藏工具数，`visible`/`off` 不列出。
  - `browse({ groupId })`：返回 `{ groupId, name, description?, visibility, tools: [{ name, description, descriptionTruncated?, visible }] }`；`off` 组抛 `not_found`。
  - `load({ groupId })`：`on-demand` 组持久化解锁并重新应用 mask；`visible` 返回 `alreadyVisible: true`；`off` 抛 `not_found`；组保护 `never` 抛 `protected`；保护不可用返回 `read_only`。
  - `load_tool({ tool })`：`on-demand` 工具解锁；已可见或保护 `always` 返回 `alreadyVisible: true`；`off` 组工具抛 `not_found`；保护 `never` 抛 `protected`。
- 会话侧车仍持久化在 `$DSH_HOME/dsh-tool-manage/sessions/<encodeURIComponent(sessionId)>.json`（`version: 1`，`unlockedGroups`/`unlockedTools` 每列表 ≤200）；解锁在下一模型 step 生效。
- 系统提示词（`systemPrompt.context`，name `dsh-tool-manage:hidden-tool-groups`，order 300）只列 `on-demand` 隐藏组（组名/描述/工具数），不展开组内工具；旧总预算、每组工具上限与截断汇总已移除；无隐藏组返回空串。组描述仍按 200 code points 截断。
- 面板 `AgentInjectionCard` 对 MCP/工具组用三态下拉，Skill 保持开关；`locales/common.ts` 增加 `injection.visibility.*` 与 `stateDocs.*` 文案。

### 会话侧车 24h 清理

- 标记文件 `$DSH_HOME/dsh-tool-manage/sessions/.last-cleanup`，内容 `{ "lastCleanupAt": "ISO" }`；启动检查一次 + 24h `unref` 定时器；距上次清理 > 24h 才执行；单飞；失败只记日志。
- 优先用 `sessionQuery.listSessions()`（并合并 `sessions`/`agents` 列表）对账删除孤儿侧车；同时删除空状态侧车、过期 `.corrupt-*`（30 天）与 `.tmp`（1 小时）。
- `listSessions()` 不可用/出错时退回 TTL 30 天 + 最多保留 500 个侧车（按 mtime）；`unsupported`/损坏侧车保留不删；删除的同步清理内存。

### 通用 schema 通道与状态文档

- 新增 `src/host/state-schema.ts`：`VersionedCodec`（`minVersion`/`currentVersion`/`versionOf`/`steps`/`normalize`）；读取解析 → 版本校验 → 逐级迁移 → normalize；写入统一当前版本；不支持版本保留原文件并拒绝写入。
- 已接入：`policy.json`（1~7，缺失按 6）、`tool-groups.json`（1）、`issues.json`（1）、`issue-settings.json`（1）、`description-settings.json`（1）、`dev-targets.json`（1）、`variables.json`（1，缺失按 1）、`skill-roots.json`（1，缺失按 1）、`sessions/*.json`（1，缺失视为不支持）。`tool-groups`/`issues`/`issue-settings`/`description-settings`/`dev-targets`/会话侧车缺 `version` 视为不支持。
- `protection.json` 仍是包内随包发布配置，不纳入用户状态文档迁移，现状保持不变。
- 损坏 JSON：`policy`/`tool-groups`/`issues`/`issue-settings`/`description-settings`/`dev-targets`/会话侧车按原有行为隔离为 `.corrupt-*`（无法隔离则禁写）；`variables`/`skill-roots` 保留原文件并禁止写入。
- 状态文档接口（`src/host/state-documents.ts`、`src/host/routes/state-documents.ts`）：
  - `GET /dsh-tool-manage/state-documents` → `{ ok: true, documents: StateDocumentInfo[] }`（8 个文档：policy/tool-groups/issues/issue-settings/description-settings/dev-targets/variables/skill-roots；字段 `id,file,currentVersion,minVersion,status:'ok'|'unsupported'|'corrupt',foundVersion?,reason?,raw?`）。
  - `POST /dsh-tool-manage/state-document/export`（`{file}`）→ `{ ok: true, document }`（含 `raw`）。
  - `POST /dsh-tool-manage/state-document/reset`（`{file, confirm:true}`）→ 备份 `<file>.bak-<timestamp>` 后写空且当前版本文档（policy 由 controller 备份并写空 v7；groups/dev 重载内存）；`confirm !== true` 返回 400。
- 面板顶部 `StateDocumentBanner` 对所有非 `ok` 文档显示原因与支持范围，提供「复制原始数据」与「清空并重建」（`window.confirm` 二次确认）。

## 风险与边界

- 「清空并重建」是破坏性操作，必须有二次确认与备份；多文档同时不可读时要区分局部功能不可用与整体状态提示。
- 每个文档类型各自维护迁移链与最小支持版本，长期要随发布节奏调整 `min`。
- V1 的 Skill 仍走 boolean；`protection.json` 仍随包发布。
- D-018 新动作与三态行为由 `test/state-schema.test.ts`、`test/session-cleanup.test.ts`、`test/state-documents.test.ts`、`test/session-visibility.test.ts` 等单测覆盖；2026-12-18 的隔离 lab 端到端验证对应旧五动作，新行为未做 lab 复验。
