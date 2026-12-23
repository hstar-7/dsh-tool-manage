# 维护指南（AGENTS.md）

这是任何人（人类或 AI）修改本仓库的入口。保持简短；细节放在 `docs/`，并在下面的问题索引里链接。

## 最小上下文

- 仓库：npm 包 `@hcstar/dsh-tool-manage`，单包，当前 `0.3.0`。
- 单包结构：`src/host`（Cordis 插件/路由/MCP 服务）、`src/client`（侧边栏面板）、`src/shared`（契约）；不是 monorepo。
- 工具链：Node `>=24.9.0`、pnpm `12.18.0`、DSH `>=0.2.3-alpha.2 <0.4.0`（当前运行 `0.3.0-rc.2`；另验证 `0.2.3-alpha.2`）。
- 提交前：`pnpm verify`（build + typecheck + test + docs check）；CI 另跑 `pnpm lint`、`pnpm format:check`。日常 CI 不校验 `lib/` 同步。
- `lib/` 只在**确定发布版本**时构建并提交；日常开发不提交 `lib/`。GitHub 直装用最近一次发布的构建。
- 验证：用隔离的 DSH profile 安装本仓库，不要在生产 profile 上验证；端口、profile 名和本机启动方式属于本机环境，不写入本仓库。
- 发布：annotated `vX.Y.Z` tag 驱动 `.github/workflows/release.yml`，OIDC 发 npm，不存长期 token。`0.x` 普通版本发 npm `latest` + 普通 GitHub Release；只有带 `-alpha`/`-rc`/`-beta` 的预发布发 `next` + prerelease。`1.0.0` 只表示 API 稳定，不改变 tag 规则。
- 文档：中文 `README.md` 是默认用户文档；英文 `README.en.md`；开发文档在 `docs/`。README 只讲使用，不塞架构/发布细节。
- 图片：`docs/assets/screenshots/` 是实际界面截图；README 用 GitHub raw 绝对 URL，避免 npm tarball 膨胀。

## 问题索引

| 问题                                            | 看这里                                                                   | 状态   | 最后核对   |
| ----------------------------------------------- | ------------------------------------------------------------------------ | ------ | ---------- |
| 这个插件整体怎么工作？                          | [docs/architecture.md](docs/architecture.md)                             | 已验证 | 2026-12-23 |
| HTTP 路由、Agent MCP 工具、数据写到哪里？       | [docs/reference.md](docs/reference.md)、[docs/routes.md](docs/routes.md) | 已验证 | 2026-12-23 |
| 非 MCP 工具怎么分组、保护配置固定了什么？       | [docs/tool-groups.md](docs/tool-groups.md)                               | 已验证 | 2026-12-23 |
| 会话级按需加载/隐藏工具组提示怎么工作？         | [docs/session-visibility.md](docs/session-visibility.md)                 | 已验证 | 2026-12-23 |
| 工具可见性三态、按需加载与数据升级怎么工作？    | [docs/tool-visibility-redesign.md](docs/tool-visibility-redesign.md)     | 已验证 | 2026-12-23 |
| 怎么把工具/Skill/分组标成测试模式？             | [docs/routes.md](docs/routes.md)                                         | 已验证 | 2026-12-16 |
| 本地怎么构建、测试、看界面？                    | [docs/development.md](docs/development.md)                               | 已验证 | 2026-12-23 |
| GitHub 安装为什么能直接装、不用 `allowBuilds`？ | [docs/development.md](docs/development.md)                               | 已验证 | 2026-12-02 |
| 日常开发要不要提交 `lib/`？                     | [docs/development.md](docs/development.md)                               | 已验证 | 2026-12-02 |
| 怎么发版、上架市场、OIDC、bootstrap？           | [docs/releasing.md](docs/releasing.md)                                   | 已验证 | 2026-12-17 |
| `0.x` 版本发到哪个 npm tag？                    | [docs/releasing.md](docs/releasing.md)                                   | 已验证 | 2026-12-03 |
| 为什么单包、中文 README、双安装路径？           | [docs/decisions/registry.md](docs/decisions/registry.md)                 | 已定   | 2026-12-23 |
| 还有哪些没验证/没回答？                         | [docs/_gaps.md](docs/_gaps.md)                                           | 有缺口 | 2026-12-23 |
| 源码入口在哪？                                  | `src/host/index.ts`、`src/client/index.tsx`                              | —      | 2026-12-02 |
| 文档规范、预算、检查命令？                      | 本文件「文档规则」                                                       | —      | 2026-12-02 |

## 文档树

- [docs/architecture.md](docs/architecture.md) — 两半一共享、数据流、MCP 服务、三态可见性、状态文档 schema 通道、工具分组与保护。
- [docs/reference.md](docs/reference.md) — 包、存储位置、策略形状（三态）、文档版本与弃读、输入边界。
- [docs/routes.md](docs/routes.md) — HTTP 路由（含状态文档）、Agent 管理工具、测试模式触发。
- [docs/tool-groups.md](docs/tool-groups.md) — 工具分组、三态注入、保护配置、组级测试、失效与未知。
- [docs/session-visibility.md](docs/session-visibility.md) — 会话级按需加载与隐藏组提示：catalog/browse/load/load_tool、存储、24h 侧车清理、保护、子会话、异常。
- [docs/tool-visibility-redesign.md](docs/tool-visibility-redesign.md) — 工具可见性三态、按组按需目录、会话侧车清理与数据 schema 升级通道（D-018，已实现 2026-12-23）。
- [docs/development.md](docs/development.md) — 构建/测试、代码结构、`lib/` 发版策略、本地验证。
- [docs/releasing.md](docs/releasing.md) — 版本规则、bootstrap、OIDC 发布、手动兜底。
- [docs/decisions/registry.md](docs/decisions/registry.md) — 已定决策及理由/代价，只追加不改写。
- [docs/_gaps.md](docs/_gaps.md) — 未验证/未决问题，只追加。

## 文档规则

- 每篇 `docs/**/*.md` 顶部有 frontmatter：`kind`、`status`、`answers`、`owner`、`last_check`、`sources`；`sources` 用相对仓库根的路径，必须存在。
- 每篇开头有 `> **答** / **不答** / **读我当** / **别读我当** / **依据**` 五段，让读者 30 秒内决定读不读。
- 单篇 ≤10KB，`docs/` 总数 ≤50；超了先合并/删减，不要继续加文件。
- 单一索引：问题先查本文件的索引；新增/改名/删文档，**同一次提交**更新「问题索引」和「文档树」。
- 相对链接必须能解析；不要留死链。
- 文档是给维护者省时间的，不是交付物；证不出价值的内容优先删，历史交给 git。

检查：

```bash
bash scripts/check-docs.sh
```

## 常用命令

```bash
pnpm install
pnpm verify
pnpm lint
pnpm format:check
bash scripts/check-docs.sh
pnpm release:check   # 只在发版/排查构建产物时跑
```
