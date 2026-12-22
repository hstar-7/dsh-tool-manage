---
kind: registry
status: decided
answers:
  - 为什么是单包而不是 monorepo？
  - 为什么中文 README 是默认？
  - 为什么同时支持 npm 和 GitHub 安装？
  - 为什么仓库要提交 lib/？
  - lib 什么时候提交？
  - 0.x 发布到哪个 npm tag？
  - 描述如何 AI 一键生成、设置入口在哪？
  - 问题反馈页 UI 怎么重排？
owner: hcstar
last_check: 2026-12-22
sources:
  - package.json
  - README.md
  - docs/development.md
  - docs/releasing.md
  - .github/workflows/ci.yml
  - lib/index.js
  - scripts/release-prepare.sh
  - .github/workflows/release.yml
  - docs/session-visibility.md
  - src/host/tool-groups.ts
  - src/host/session-visibility.ts
  - src/client/ui/Page.tsx
---

# 决策记录

> **答**：已经定下、并且会影响后续维护方式的选择，以及当时的理由和代价。
> **不答**：当前实现细节 → [architecture](../architecture.md)；安装步骤 → [reference](../reference.md)。
> **读我当**：想改发布方式、目录结构、文档语言或安装路径，先看有没有旧决策。
> **别读我当**：查一个函数/路由 → 看代码或 reference。
> **依据**：`package.json`、`README.md`、`docs/development.md`、`docs/releasing.md`、`docs/session-visibility.md`（最后核对 2026-12-22）。

本表是决策摘要，不是不可变的历史档案。**不要改写旧行**；要推翻或修正，新增一行，写清 `supersedes`，并把旧行状态改成 `superseded by D-xxx`。

| ID    | 日期       | 决策                                                                                                                                                      | 理由                                                                                                                                                    | 代价/风险                                                                          | 状态                       |
| ----- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | -------------------------- |
| D-001 | 2026-12-02 | 单包（`src/host`、`src/client`、`src/shared`），不拆 `dsh-client`/`dsh-host`/`utils` monorepo                                                             | 独立发布和日常维护成本最低；一个 npm 包、一个版本号；用户一次安装拿到完整面板                                                                           | 模块不能独立发版；Host/Client 只能靠 ESLint 边界和构建拆分，不能靠 package 边界    | decided                    |
| D-002 | 2026-12-02 | 默认 `README.md` 用中文，英文放 `README.en.md`                                                                                                            | 主要用户和演示环境是中文；中文放默认位置，英文仍可独立引用                                                                                              | 两份 README 要同步维护；英文开发者文档暂未单独成册                                 | decided                    |
| D-004 | 2026-12-02 | README 截图用 GitHub raw 绝对 URL，不把 `docs/assets/` 打进 npm 包                                                                                        | npm 页面能显示截图，tarball 不因图片膨胀                                                                                                                | 依赖 GitHub raw 可用；截图更新要同步 URL/路径                                      | decided                    |
| D-005 | 2026-12-02 | 文档分层：README 只讲安装/使用；`AGENTS.md` + `docs/` 放开发文档                                                                                          | 普通用户不被架构/发布细节淹没；维护者有单一入口                                                                                                         | 文档要持续维护；改文档要同步索引和文档树                                           | decided                    |
| D-008 | 2026-12-02 | `lib/` 只在确定发布版本时构建并提交；日常开发不提交；`pnpm release:prepare` 负责校验/构建/暂存，Release 用 `pnpm release:check` 校验                      | 日常开发不被构建产物的 diff 干扰；发布时仍保证 GitHub 直装与 npm 包和源码一致                                                                           | `main` 上的 GitHub 直装可能落后最新源码；发版前必须走 `release:prepare`            | decided (supersedes D-007) |
| D-010 | 2026-12-03 | `0.x` 普通版本发 npm `latest` + 普通 GitHub Release；只有带 `-rc`/`-beta` 的预发布发 `next` + prerelease；`1.0.0` 只表示 API 稳定，不改变 tag 规则        | npm `latest` 是默认安装指针；把最新 patch 藏在 `next` 会让默认安装拿到旧版本，且与“最新发布”语义矛盾                                                    | 0.x 默认安装会拿到 API 仍可能变动的版本，需要在 README/发布说明继续强调 0.x 不稳定 | decided (supersedes D-009) |
| D-011 | 2026-12-15 | `engines.dsh` 改为 `>=0.2.3-alpha.2 <0.4.0`，同时兼容 DSH 0.2.x 与 0.3.x                                                                                  | 工具注册表 API 在 0.2.3-alpha.3 改为 `visible`/`names`/`getAll`；新增适配层同时支持两代，且已用隔离 profile 在 0.2.3-alpha.2 与 0.3.0-rc.2 复验工具路由 | 需要维护两代读取分支；0.4.0 前重新核对；0.2.2 及更早仍不支持                       | decided (supersedes D-006) |
| D-013 | 2026-12-16 | 落实 D-012：`session_visibility_manage` 解锁组/单工具，附属文件 + 启动对账，隐藏组提示（200/20/12/4000），保护名单 `serverTools`，组 description 上限 500 | 不改持久配置，特殊工具统一由保护名单承载                                                                                                                | 真实 DSH profile 端到端验证待补（G-018）                                           | decided                    |

已移出被取代的旧行（D-003、D-006、D-007、D-009、D-012），原文见 git 历史。

| D-014 | 2026-12-18 | 描述与设置面板：只做插件自有描述（不读 MCP 原生 instructions）；MCP 虚拟组 `mcp:<server>` 描述存 `tool-groups.json` 新字段 `mcpDescriptions`；工具组描述编辑框与 MCP 描述框内置 AI 按钮，host 路由用当前默认模型把组内工具「名称+描述」按可配置模板（`{{name}}`/`{{tools}}`/`{{count}}`）生成概述回填草稿（不自动保存，超 500 字截断提示，清空即无描述）；隐藏组提示词沿用现有机制带出 MCP 描述；新增右上角齿轮打开的统一设置面板（模态，不新增标签页），V1 迁入技能扫描目录与一键处理提示词模板并移除原齿轮 | 补上 MCP 隐藏组时 AI 不知用途的缺口，复用已有组描述机制；设置集中好找 | 生成内容需人工检查；统一设置面板会改动两处现有 UI/路由；依赖默认模型可用 | decided |

| D-015 | 2026-12-18 | 问题反馈页 UI 重设计（只改问题页）：统一三级按钮——每区唯一深色主按钮（AI 一键处理）、状态操作统一描边次按钮（标记已解决/忽略/重新打开）、刷新/设置/复制统一图标按钮带 tooltip，去掉内容区 ghost 文字按钮；布局重排为顶部工具栏（搜索+筛选同高同行）、批量栏（选中出现）、列表/详情双栏；列表头左「问题 N」+全选，右刷新/设置图标；详情拆标题标签、操作栏、元信息、正文；级别下拉移入元信息，首次/最近/ID/路径改为无边框可复制文本，去掉卡片嵌套 | 现问题页四套按钮混杂、布局层级失序 | 只改问题页，共用 Button 与其他 tab 不动，跨页仍可能不完全一致 | decided |

| D-016 | 2026-12-19 | 问题自闭环：`issue_manage` 增加 `get` / `resolve`（必填修复说明） / `update`（open/dismissed、级别、类型）；AI 与人对问题操作对等，唯一例外是归档（`archived` 仅人可做，且只能从 `resolved` 进入）；`resolved` 与 `archived` 分开存储/筛选/展示；记录 `resolution` / `resolvedBy` / `resolvedAt` / `archivedAt`；复报让 `resolved`/`archived` 重开、`dismissed` 保持忽略；显式改级别（人或 AI）记为 `severitySource=manual`，不再被复报覆盖 | AI 是一等公民，修完可自行闭环并留下复核说明；归档留给人作为最后审核，避免误关回归 | 旧客户端若只认 open/resolved/dismissed 会漏掉 archived（归档可筛、可恢复）；AI resolve 必须带说明，调用多一个参数；`dismissed` 仍保留为“忽略/不处理” | decided |

| D-017 | 2026-12-22 | `issue_manage` description 补充工具问题的上报条件与测试模式说明（提醒只带 target）；新增 `delete`，由 `issue-settings.json` 的 `allowMcpDelete` 控制（默认 false），拒绝时提示去设置开启；上报字段、闭环、去重与归档不变 | 让 AI 明确何时上报；删除能力完整但默认受权限保护 | 默认不可删，需人开启；description 需控制长度 | decided |

## 变更规则

- 新增决策：加一行，写日期、选择、理由、代价/风险。
- 推翻旧决策：新增一行，`supersedes: D-xxx`，旧行状态改 `superseded by D-xxx`；不要删旧行。
- 只影响一次发布的临时选择写进 `docs/_gaps.md` 或发布记录。
- 本表超过 10KB 时合并重复项或移出失效行。

## 相关文档

- [架构](../architecture.md)
- [参考](../reference.md)
- [开发](../development.md)
- [缺口与未决问题](../_gaps.md)
