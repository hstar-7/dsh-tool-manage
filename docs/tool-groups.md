---
kind: domain
status: verified
answers:
  - 非 MCP 工具怎么分组？
  - 默认分组和自定义分组各有什么限制？
  - 保护配置固定了哪些行为？
  - 组级注入、组级测试和失效配置怎么工作？
owner: hcstar
last_check: 2026-12-23
sources:
  - protection.json
  - src/shared/tool-groups.ts
  - src/host/groups/index.ts
  - src/host/groups/store.ts
  - src/host/policy/document.ts
  - src/host/state-schema.ts
  - src/host/description.ts
  - src/shared/description-prompt.ts
  - src/shared/protection.ts
  - src/host/protection.ts
  - src/host/config-health.ts
  - src/host/policy/index.ts
---

# 工具分组与保护配置

> **答**：非 MCP 工具按用户分组归属；`default` 是内置兜底组；`protection.json` 固定少数不可改的行为。
> **不答**：HTTP 路由全表 → [reference](reference.md)；面板交互细节 → 源码 `src/client/ui/other/OtherTab.tsx`。
> **读我当**：要改分组归属、组级注入/测试，或判断一条配置为什么显示失效/未知。
> **别读我当**：只需要安装和使用步骤 → 根目录 `README.md`。
> **依据**：`src/host/groups/index.ts`、`src/host/groups/store.ts`、`src/host/policy/document.ts`、`src/host/protection.ts`、`src/host/config-health.ts`、`protection.json`（最后核对 2026-12-23）。

## 分组模型

- 每个非 MCP 工具恰好属于一个分组：`assignments[工具名]` 有值就用它，否则归 `default`。
- `default` 是虚拟分组，不写入文件，不能改名或删除，组级测试固定受保护；它的注入规则可以配置。
- 自定义分组存在 `tool-groups.json`，可改名、删除、配置组级注入和组级测试。删除分组时成员回到 `default`，同时删除该组的注入规则和组级测试标记；工具自己的测试标记保留。
- 分组可带可选 `description`（上限 500 字符）向 AI 解释隐藏/按需组；自定义组存 `groups.<id>.description`，默认组存 `defaultDescription`。面板创建弹窗、详情和 `POST /tool-group/save` 都可设置/清空；编辑框里的“AI 一键生成”调用当前默认模型生成概述并回填草稿，不自动保存，超 500 字截断并提示。
- 组详情页和新建分组弹窗都提供“添加工具”多选器：搜索、勾选、一次写入；新建时可以先选工具再创建。
- `run_code` 固定在 `default`，不能换组、不能单独测、没有参数配置；它的注入固定为始终可见。
- MCP 工具不属于 `tool-groups.json` 里的用户工具分组；`mcp__*` 不会出现在面板分组里，但会话级可见性会把同一 MCP 服务器的工具归为虚拟组 `mcp:<server>`（见 [会话级工具解锁](session-visibility.md)）。该虚拟组的描述不读 MCP 原生 instructions，存 `tool-groups.json` 的 `mcpDescriptions.<server>`（最多 200 条、每条上限 500 字符）；面板 MCP 详情可编辑并 AI 生成，空串清除。

## 存储

| 数据           | 位置                                              | 说明                                                                                     |
| -------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| 分组与归属     | `$DSH_HOME/dsh-tool-manage/tool-groups.json`      | 本插件写；schema v1；不支持版本保留原文件并禁写；损坏隔离 `.corrupt-*`（无法隔离则禁写） |
| 组级注入规则   | `policy.json` 的 `toolGroups`                     | policy v7 三态规则（`visible`/`on-demand`/`off`），按分组 id 索引                        |
| 保护配置       | 包内 `protection.json`                            | 随包发布，用户不可在面板改                                                               |
| 组级测试标记   | `dev-targets.json` 中 `kind: "tool-group"`        | 执行时按当前成员解析                                                                     |
| 默认分组测试锁 | 包内 `protection.json` 的 `groups.default.locked` | 面板显示“组测试受保护”                                                                   |

`tool-groups.json` 结构：

```json
{
  "version": 1,
  "defaultDescription": "默认工具",
  "groups": {
    "ops": { "name": "运维", "description": "集群与发布", "createdAt": "...", "updatedAt": "..." }
  },
  "mcpDescriptions": { "my-server": "数据库查询与运维" },
  "assignments": { "acp_cache": "ops" }
}
```

分组 id 形如 `^[a-z0-9][a-z0-9_-]{0,63}$`，不能叫 `default`；名称 1–80 字符、大小写不敏感唯一；最多 50 个分组、1000 条归属、200 条 MCP 描述。`default` 不存进文件，归属到 `default` 时删除该条 assignment。

## 保护配置

`protection.json` 随包发布，缺文件或格式错误时 Host 报“保护配置不可用”，并拒绝分组/测试/注入写入；不会回退到内置默认值。默认内容：

```json
{
  "version": 1,
  "groups": {
    "default": { "locked": ["rename", "delete", "groupTest"], "injection": "configurable" }
  },
  "tools": {
    "run_code": { "group": "default", "locked": ["group", "toolTest", "config"], "injection": "always" }
  },
  "serverTools": {
    "issue_manage": { "group": "default", "locked": ["group", "toolTest", "config"], "injection": "always" },
    "session_visibility_manage": {
      "group": "default",
      "locked": ["group", "toolTest", "config"],
      "injection": "always"
    }
  }
}
```

`locked` 是可扩展的能力名列表；未知能力忽略，便于前向兼容。`injection` 取 `configurable` / `always` / `never`。`serverTools` 声明插件自有 MCP 工具的逻辑名，启动后按实际注册 server 名展开为 public name；两个字段都必须声明且 `injection: always`。

## 注入与测试

- 组级注入规则是三态 `visible` / `on-demand` / `off`，按 Agent 预设覆盖 `default`；缺省 `visible`。`on-demand` 默认隐藏但可由会话按需加载，`off` 完全不可见且不能被会话解锁；保护 `always` / `never` 是最外层硬覆盖。
- 注入通过 Agent 自己可 `restrict` 的工具名列表计算；`run_code` 与 `serverTools` 中的 `issue_manage`、`session_visibility_manage` 由保护名单固定始终可见（不进入 deny），不再有按名称写死的豁免；配置只隐藏该服务的其他工具。
- 面板 MCP/工具组注入卡片使用三态下拉，Skill 保持布尔开关。
- 组级测试标记覆盖该组当前和以后新增的工具，工具行的单测开关显示“随分组”并禁用；每个 Agent 对每个生效标记只提醒一次。
- 组级标记优先于 MCP 服务标记；同一工具不会因为两个标记收到两次提醒。

## 失效与未知

面板的“异常 N”是派生结果，不落盘：

- `invalid`：父级清单完整，但目标确实不存在（例如分组已删除、MCP 服务已移除、Skill 已删除）。
- `unknown`：清单暂时不可读或无法判断（分组文件损坏、MCP 服务重连/待授权、工具清单不完整）。`unknown` 默认只读，避免误删。
- 工具归属指向不存在的分组算 `invalid`；工具名不在当前清单里算 `unknown`，可以显式“清除分配”。
- 删除一条失效配置只删除该规则；删除分组规则会级联清掉它的子项规则。目标重新出现时，配置会自动重新绑定。
