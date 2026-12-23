---
kind: domain
status: verified
answers:
  - 插件有哪些 HTTP 路由？
  - Agent 能用哪些 MCP 工具？
  - 数据写到哪里？
  - 支持哪些安装方式？
owner: hcstar
last_check: 2026-12-23
sources:
  - src/host/routes/index.ts
  - src/host/agent-tools.ts
  - src/host/variables.ts
  - src/host/issues/index.ts
  - src/shared/issues.ts
  - src/host/description-settings.ts
  - src/host/description.ts
  - src/host/skill-roots.ts
  - src/shared/description-prompt.ts
  - src/host/dev-targets.ts
  - src/host/dev-mode.ts
  - src/shared/dev.ts
  - src/host/state.ts
  - src/host/state-schema.ts
  - src/host/state-documents.ts
  - src/host/routes/state-documents.ts
  - src/host/policy/document.ts
  - src/host/sessions/cleanup.ts
  - src/host/groups/index.ts
  - src/shared/tool-groups.ts
  - src/shared/protection.ts
  - protection.json
  - package.json
---

# 参考

> **答**：包、存储位置、策略字段和输入边界的速查表。
> **不答**：路由与 Agent 工具 → [routes](routes.md)；为什么这样分层 → [architecture](architecture.md)。
> **读我当**：确认一个文件归谁管、策略长什么样、输入上限是多少。
> **别读我当**：只需要安装步骤 → 根目录 `README.md` 的“安装”一节。
> **依据**：`src/host/routes/index.ts`、`src/host/agent-tools.ts`、`src/host/variables.ts`、`src/host/state.ts`、`src/host/state-schema.ts`、`package.json`（最后核对 2026-12-23）。

## 包与安装

npm 包 `@hcstar/dsh-tool-manage`；DSH `>=0.2.3-alpha.2 <0.4.0`，Node `>=24.9.0`。安装命令见根目录 README，发版规则见 [releasing](releasing.md)。

## 存储位置

| 数据           | 位置                                                          | 所有者                                                                    |
| -------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------- |
| MCP 服务条目   | profile 的 `mcp-manager` 配置                                 | `dsh-mcp-manager`；面板通过 settings 写同一份                             |
| MCP 运行时状态 | `mcp-manager` 内存/服务状态                                   | `dsh-mcp-manager`；面板只读                                               |
| Skills         | `$DSH_HOME/skills`、`$DSH_AGENTS_HOME/skills`、自定义根目录   | 文件系统；插件按根目录读写                                                |
| 问题上报       | `$DSH_HOME/dsh-tool-manage/issues.json`                       | 本插件（0600）                                                            |
| 问题设置       | `$DSH_HOME/dsh-tool-manage/issue-settings.json`               | 本插件（0600；`{version:1,promptTemplate,allowMcpDelete}`，删除默认关闭） |
| 描述生成模板   | `$DSH_HOME/dsh-tool-manage/description-settings.json`         | 本插件（0600；`{version:1,promptTemplate}`）                              |
| DEV 标记       | `$DSH_HOME/dsh-tool-manage/dev-targets.json`                  | 本插件（0600；上限 1000）                                                 |
| 变量元数据     | `$DSH_HOME/dsh-tool-manage/variables.json`                    | 本插件（0600；只存 AI 的读/写/删权限，值由凭据库单独管理）                |
| 变量值         | `$DSH_HOME/.credentials.yaml`                                 | Harness 凭据库（`ctx.credentials`）                                       |
| 工具分组       | `$DSH_HOME/dsh-tool-manage/tool-groups.json`                  | 本插件（0600；schema v1；上限 50 组/1000 归属）                           |
| 会话级解锁状态 | `$DSH_HOME/dsh-tool-manage/sessions/<encoded-sessionId>.json` | 本插件（0600；version 1；单会话最多 200 组/200 工具；每 24h 清理）        |
| 保护配置       | 包内 `protection.json`                                        | 本插件随包发布；用户不可改；不纳入用户文档迁移                            |
| 注入策略       | `$DSH_HOME/dsh-tool-manage/policy.json`                       | 本插件（当前 v7；`mcp`/`toolGroups` 三态；版本 1~7 可读）                 |
| 自定义技能根   | `$DSH_HOME/dsh-tool-manage/skill-roots.json`                  | 本插件（0600；最多 20 个绝对路径）                                        |

插件首次读取状态时会把旧的 `$DSH_HOME/tool-manager/` 迁移到 `$DSH_HOME/dsh-tool-manage/`，保留策略、变量和扫描根。

## 策略文件

`policy.json` 由 Host 规范化后读写，当前 `version: 7`：

```json
{
  "version": 7,
  "mcp": { "my-server": { "default": "visible", "presets": { "standard": "on-demand" } } },
  "skillInjection": { "my-skill": { "default": true, "presets": {} } },
  "toolGroups": { "ops": { "default": "on-demand", "presets": {} } },
  "icons": { "my-server": "M" }
}
```

- `mcp` 与 `toolGroups` 规则的 `default`/`presets` 是工具三态 `visible` / `on-demand` / `off`；缺省 `default` 为 `visible`。`off` 完全不可见且不能被会话解锁，`on-demand` 默认隐藏但可由会话加载。
- `skillInjection` 按 Skill 名索引，仍为布尔开关（缺省 `true`）；同名 Skill 只保留优先级最高的那个。
- `protection.always` / `never` 是工具/组之外的最外层硬覆盖；`issue_manage` 与 `session_visibility_manage` 由保护名单固定始终注入，任何注入规则都藏不掉它们。
- `toolGroups` 按分组 id 索引；组级保护与 `run_code` 规则见 [工具分组与保护配置](tool-groups.md)。会话层解锁独立于 `policy.json`，只保存解锁项（工具组或 `mcp:<server>`），见 [会话级按需加载](session-visibility.md)。
- `icons` 是可选图标，缺省回退到服务名首字符。

### 版本、迁移与弃读

- `policy.json`：`minVersion = 1`、`currentVersion = 7`；版本 1/3/4/5/6 可读，缺 `version` 按 6；v1/v3 丢弃旧注入映射，v4/v5 无 `toolGroups`（v5→v6 补空），v6→v7 将布尔规则转为 `true → visible`、`false → on-demand`（`skillInjection` 不变）。
- 其他用户状态文档（`src/host/state-schema.ts` 的 `VersionedCodec` 读取解析 → 版本校验 → 逐级迁移 → normalize，写入统一当前版本）：`tool-groups.json`、`issues.json`、`issue-settings.json`、`description-settings.json`、`dev-targets.json`、`variables.json`、`skill-roots.json` 当前/最低均为 1；`sessions/*.json` 当前/最低均为 1。`variables.json` 与 `skill-roots.json` 缺 `version` 按 1；其余文档缺 `version` 视为不支持。
- 不支持版本（低于 min 或高于 current）：保留原文件并禁止写入；损坏 JSON：`policy`/`tool-groups`/`issues`/`issue-settings`/`description-settings`/`dev-targets`/会话侧车隔离为 `.corrupt-*`（无法隔离则禁写），`variables`/`skill-roots` 保留原文件并禁止写入。`protection.json` 是包内随包配置，不纳入用户状态文档迁移。
- 状态文档接口：`GET /dsh-tool-manage/state-documents` 返回 8 个文档的 `id`/`file`/`currentVersion`/`minVersion`/`status`（`ok`/`unsupported`/`corrupt`）与可选 `foundVersion`/`reason`/`raw`；`POST /dsh-tool-manage/state-document/export`（`{file}`）返回含 `raw` 的 `document`；`POST /dsh-tool-manage/state-document/reset`（`{file, confirm:true}`，否则 400）先备份 `<file>.bak-<timestamp>` 再写空且当前版本文档（policy 由 controller 备份并写空 v7，groups/dev 重载内存）。面板顶部 `StateDocumentBanner` 对非 `ok` 文档显示原因与支持范围，提供复制原始数据与二次确认重置。

## 文件与输入边界

- 技能文件可以是根目录下的扁平 `<name>.md`，或 `<dir>/SKILL.md`；单文件/单资源上限 1 MB。
- 技能路径必须落在已注册根目录内；越界路径被拒绝。
- 运行时技能（含插件用 `ctx.skills.register()` 注册的无路径虚拟技能）只读展示；虚拟技能按名称读取正文，没有可浏览的资源目录。
- HTTP body 上限 4 MB；JSON 解析失败、缺字段、方法不对都会得到明确错误。
- 问题上限：name/title ≤200、detail ≤4000、evidence ≤2000；超限拒绝，读侧逐条截断坏记录。
- DEV 标记：name ≤300、最多 1000 条；原子写，损坏隔离。
- 工具组描述：自定义组 `description`、默认组 `defaultDescription`，均上限 500 字符；空串清除。MCP 虚拟组描述存 `mcpDescriptions.<server>`，最多 200 条、每条上限 500 字符。
- 描述生成提示词模板上限 20,000 字符，支持 `{{name}}`、`{{tools}}`、`{{count}}`；生成时最多带 200 个工具、单工具描述截 1000 code points，模型输出按 500 字符上限安全截断。
- 资源文件按 UTF-8 读取；二进制内容标记 `binary: true` 且不返回文本。

## 相关文档

- [架构](architecture.md)
- [路由与管理工具](routes.md)
- [工具分组与保护配置](tool-groups.md)
- [会话级工具解锁](session-visibility.md)
- [开发与验证](development.md)
- [发布](releasing.md)
- [决策记录](decisions/registry.md)
