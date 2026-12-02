# AGENTS.md

This is the entry point for anyone (human or AI) changing this repository. Keep it short; put detail in `docs/` and link it from the problem index below.

## 最小上下文

- 仓库：`/code/dsh-plugins/dsh-tool-manage`，npm 包 `@hcstar/dsh-tool-manage`，当前 `0.1.1`。
- 单包结构：`src/host`（Cordis 插件/路由/MCP 服务）、`src/client`（侧边栏面板）、`src/shared`（契约）；不是 monorepo。
- 工具链：Node `>=24.9.0`、pnpm `12.18.0`、DSH `^0.2.3-alpha.2`（当前运行 `0.2.3-alpha.2`）。
- 提交前：`pnpm verify`（build + typecheck + test + docs check）；CI 另跑 `pnpm lint`、`pnpm format:check`。日常 CI 不校验 `lib/` 同步。
- `lib/` 只在**确定发布版本**时构建并提交；日常开发不提交 `lib/`。GitHub 直装用最近一次发布的构建。
- 验证环境：lab 在 `/root/.dsh-lab`（profile `lab`，端口 3081）；生产 Web 3080 只作参照，不要在验证时改生产 profile。
- 发布：annotated `vX.Y.Z` tag 驱动 `.github/workflows/release.yml`，OIDC 发 npm，不存长期 token。所有 `0.x` 只发 npm `next` + GitHub prerelease；`1.0.0` 起才发 `latest`。
- 文档：中文 `README.md` 是默认用户文档；英文 `README.en.md`；开发文档在 `docs/`。README 只讲使用，不塞架构/发布细节。
- 图片：`docs/assets/screenshots/` 是 lab 实拍；README 用 GitHub raw 绝对 URL，避免 npm tarball 膨胀。

## 问题索引

| 问题                                            | 看这里                                                   | 状态   | 最后核对   |
| ----------------------------------------------- | -------------------------------------------------------- | ------ | ---------- |
| 这个插件整体怎么工作？                          | [docs/architecture.md](docs/architecture.md)             | 已验证 | 2026-12-02 |
| HTTP 路由、Agent MCP 工具、数据写到哪里？       | [docs/reference.md](docs/reference.md)                   | 已验证 | 2026-12-02 |
| 本地怎么构建、测试、在 lab 看界面？             | [docs/development.md](docs/development.md)               | 已验证 | 2026-12-02 |
| GitHub 安装为什么能直接装、不用 `allowBuilds`？ | [docs/development.md](docs/development.md)               | 已验证 | 2026-12-02 |
| 日常开发要不要提交 `lib/`？                     | [docs/development.md](docs/development.md)               | 已验证 | 2026-12-02 |
| 怎么发版、OIDC、bootstrap？                     | [docs/releasing.md](docs/releasing.md)                   | 已验证 | 2026-12-02 |
| `0.x` 版本发到哪个 npm tag？                    | [docs/releasing.md](docs/releasing.md)                   | 已验证 | 2026-12-02 |
| 为什么单包、中文 README、双安装路径？           | [docs/decisions/registry.md](docs/decisions/registry.md) | 已定   | 2026-12-02 |
| 还有哪些没验证/没回答？                         | [docs/_gaps.md](docs/_gaps.md)                           | 有缺口 | 2026-12-02 |
| 源码入口在哪？                                  | `src/host/index.ts`、`src/client/index.tsx`              | —      | 2026-12-02 |
| 文档规范、预算、检查命令？                      | 本文件「文档规则」                                       | —      | 2026-12-02 |

## 文档树

- [docs/architecture.md](docs/architecture.md) — 两半一共享、数据流、MCP 服务、可见性策略、设计约束。
- [docs/reference.md](docs/reference.md) — 路由、MCP 工具、存储位置、策略形状、安装方式。
- [docs/development.md](docs/development.md) — 构建/测试、代码结构、`lib/` 发版策略、lab 验证。
- [docs/releasing.md](docs/releasing.md) — 版本规则、bootstrap、OIDC 发布、手动兜底。
- [docs/decisions/registry.md](docs/decisions/registry.md) — 已定决策及理由/代价，只追加不改写。
- [docs/_gaps.md](docs/_gaps.md) — 未验证/未决问题，只追加。

## 文档规则

- 每篇 `docs/**/*.md` 顶部有 frontmatter：`kind`、`status`、`answers`、`owner`、`last_check`、`sources`；`sources` 用相对仓库根的本机路径，必须存在。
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
