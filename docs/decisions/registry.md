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
owner: hcstar
last_check: 2026-12-16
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
---

# 决策记录

> **答**：已经定下、并且会影响后续维护方式的选择，以及当时的理由和代价。
> **不答**：当前实现细节 → [architecture](../architecture.md)；安装步骤 → [reference](../reference.md)。
> **读我当**：想改发布方式、目录结构、文档语言或安装路径，先看有没有旧决策。
> **别读我当**：查一个函数/路由 → 看代码或 reference。
> **依据**：`package.json`、`README.md`、`docs/development.md`、`docs/releasing.md`、`docs/session-visibility.md`（最后核对 2026-12-16）。

本表是决策摘要，不是不可变的历史档案。**不要改写旧行**；要推翻或修正，新增一行，写清 `supersedes`，并把旧行状态改成 `superseded by D-xxx`。

| ID    | 日期       | 决策                                                                                                                                                                                          | 理由                                                                                                                                                    | 代价/风险                                                                                     | 状态                       |
| ----- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | -------------------------- |
| D-001 | 2026-12-02 | 单包（`src/host`、`src/client`、`src/shared`），不拆 `dsh-client`/`dsh-host`/`utils` monorepo                                                                                                 | 独立发布和日常维护成本最低；一个 npm 包、一个版本号；用户一次安装拿到完整面板                                                                           | 模块不能独立发版；Host/Client 只能靠 ESLint 边界和构建拆分，不能靠 package 边界               | decided                    |
| D-002 | 2026-12-02 | 默认 `README.md` 用中文，英文放 `README.en.md`                                                                                                                                                | 主要用户和演示环境是中文；中文放默认位置，英文仍可独立引用                                                                                              | 两份 README 要同步维护；英文开发者文档暂未单独成册                                            | decided                    |
| D-003 | 2026-12-02 | 同时支持 npm 与 GitHub 直接安装；GitHub 安装依赖 `prepare` 构建，并要求 profile 显式 `allowBuilds`                                                                                            | npm 给最终用户预构建包；GitHub 给想跟源码/固定 commit 的用户                                                                                            | GitHub 安装会执行仓库构建脚本，有供应链风险；必须固定 commit，且 pnpm 默认要人工放行          | superseded by D-007        |
| D-004 | 2026-12-02 | README 截图用 GitHub raw 绝对 URL，不把 `docs/assets/` 打进 npm 包                                                                                                                            | npm 页面能显示截图，tarball 不因图片膨胀                                                                                                                | 依赖 GitHub raw 可用；截图更新要同步 URL/路径                                                 | decided                    |
| D-005 | 2026-12-02 | 文档分层：README 只讲安装/使用；`AGENTS.md` + `docs/` 放开发文档                                                                                                                              | 普通用户不被架构/发布细节淹没；维护者有单一入口                                                                                                         | 文档要持续维护；改文档要同步索引和文档树                                                      | decided                    |
| D-006 | 2026-12-02 | `engines.dsh` 定为 `^0.2.3-alpha.2`                                                                                                                                                           | 只在当前运行版本上验证过；用运行版本作下界，避免声称未验证的兼容性                                                                                      | 0.2.3-alpha.2 之前的 0.2.x 会被拒绝；升级 DSH 后要重新验证并更新                              | superseded by D-011        |
| D-007 | 2026-12-02 | GitHub 安装改用仓库内提交的 `lib/`，移除 `prepare`/`prepack`；源码改动必须同步提交 `lib/`，CI 用 `git diff --exit-code -- lib` 校验                                                           | 直接仓库链接应无需 pnpm 构建授权；避免安装时执行构建脚本的供应链风险                                                                                    | 仓库多约 580KB 构建产物；每次改源码都要重建并提交                                             | superseded by D-008        |
| D-008 | 2026-12-02 | `lib/` 只在确定发布版本时构建并提交；日常开发不提交；`pnpm release:prepare` 负责校验/构建/暂存，Release 用 `pnpm release:check` 校验                                                          | 日常开发不被构建产物的 diff 干扰；发布时仍保证 GitHub 直装与 npm 包和源码一致                                                                           | `main` 上的 GitHub 直装可能落后最新源码；发版前必须走 `release:prepare`                       | decided (supersedes D-007) |
| D-009 | 2026-12-02 | 所有 `0.x` 发布使用 npm `next` + GitHub prerelease，不设 `latest`；`1.0.0` 起才发 `latest`                                                                                                    | 当前功能未稳定，避免默认安装到不成熟版本；想尝鲜的用户显式用 `@next`                                                                                    | 默认 `npm install` 不再有 `latest`；发布后要移除历史 `latest`，用户要加 `@next` 或固定版本    | superseded by D-010        |
| D-010 | 2026-12-03 | `0.x` 普通版本发 npm `latest` + 普通 GitHub Release；只有带 `-rc`/`-beta` 的预发布发 `next` + prerelease；`1.0.0` 只表示 API 稳定，不改变 tag 规则                                            | npm `latest` 是默认安装指针；把最新 patch 藏在 `next` 会让默认安装拿到旧版本，且与“最新发布”语义矛盾                                                    | 0.x 默认安装会拿到 API 仍可能变动的版本，需要在 README/发布说明继续强调 0.x 不稳定            | decided (supersedes D-009) |
| D-011 | 2026-12-15 | `engines.dsh` 改为 `>=0.2.3-alpha.2 <0.4.0`，同时兼容 DSH 0.2.x 与 0.3.x                                                                                                                      | 工具注册表 API 在 0.2.3-alpha.3 改为 `visible`/`names`/`getAll`；新增适配层同时支持两代，且已用隔离 profile 在 0.2.3-alpha.2 与 0.3.0-rc.2 复验工具路由 | 需要维护两代读取分支；0.4.0 前重新核对；0.2.2 及更早仍不支持                                  | decided (supersedes D-006) |
| D-012 | 2026-12-16 | 计划增加会话级工具解锁：按 sessionId 存附属文件、三层（全局/预设/会话）覆盖与保护名单链外硬覆盖；AI 侧用受保护的 `session_visibility_manage` 查询并解锁组或单工具；系统提示词只注入隐藏工具组 | 让 AI 能发现并临时补齐当前会话看不到的工具，同时不改动持久配置；解锁按会话隔离，保护名单始终优先                                                        | 尚未实现；工具动作名/参数、分组 description、截断阈值等细节仍待确认；会话文件清理需存在性对账 | superseded by D-013        |
| D-013 | 2026-12-16 | 落实 D-012：`session_visibility_manage` 解锁组/单工具，附属文件 + 启动对账，隐藏组提示（200/20/12/4000），保护名单 `serverTools`，组 description 上限 500                                     | 不改持久配置，特殊工具统一由保护名单承载                                                                                                                | 真实 DSH profile 端到端验证待补（G-018）                                                      | decided                    |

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
