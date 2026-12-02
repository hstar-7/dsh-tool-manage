---
kind: environment
status: verified
answers:
  - 本地怎么构建和测试？
  - 怎么在 lab 环境验证界面？
  - 从 GitHub 安装为什么不需要 allowBuilds？
  - lib/ 什么时候提交？
owner: hcstar
last_check: 2026-12-02
sources:
  - package.json
  - scripts/check-client-bundle.mjs
  - scripts/check-docs.sh
  - scripts/release-prepare.sh
  - .github/workflows/ci.yml
---

# 开发与验证

> **答**：本机怎么装依赖、构建、跑测试、在 `/root/.dsh-lab` 看界面，以及 `lib/` 什么时候提交。
> **不答**：发版流程 → [releasing](releasing.md)；架构 → [architecture](architecture.md)。
> **读我当**：第一次改这个仓库，或 UI 改完要确认真的生效。
> **别读我当**：只是安装给最终用户 → 根目录 `README.md`。
> **依据**：`package.json`、`scripts/check-client-bundle.mjs`、`scripts/check-docs.sh`、`.github/workflows/ci.yml`（最后核对 2026-12-02）。

## 环境

| 工具 | 版本                                   |
| ---- | -------------------------------------- |
| Node | `>=24.9.0`（本机 26.x，CI 24.x）       |
| pnpm | `12.18.0`（`packageManager` 固定）     |
| DSH  | `0.2.3-alpha.2`，兼容 `^0.2.3-alpha.2` |
| 仓库 | `/code/dsh-plugins/dsh-tool-manage`    |

依赖：`pnpm install`。仓库根目录的 `pnpm-workspace.yaml` 只为 pnpm 12 的 `allowBuilds` 放行 `esbuild`，不代表这是 monorepo。

## 常用命令

```bash
pnpm build        # tsup → lib/index.js + lib/client.js
pnpm typecheck    # tsc --noEmit
pnpm test         # build + node:test + client bundle contract
pnpm verify       # build + typecheck + test + docs:check
pnpm lint         # eslint src test build scripts
pnpm format:check # prettier --check .
pnpm docs:check   # bash scripts/check-docs.sh
```

`lib/` 是生成物，不提交。`pnpm test` 会先构建；`pnpm verify` 是提交前和 CI 的完整门禁。

## 代码结构

| 路径          | 内容                                                   |
| ------------- | ------------------------------------------------------ |
| `src/host/`   | Cordis 插件、HTTP 路由、MCP 服务、Skills/变量/策略实现 |
| `src/client/` | 侧边栏面板、标签页、表单、i18n、CSS                    |
| `src/shared/` | HTTP/工具契约、路由基名、变量名规则、MCP 类型          |
| `build/`      | 从 dsh-workspace 复制并固定版本的 tsup 构建预设        |
| `scripts/`    | 客户端 bundle 契约检查、release notes、文档检查        |
| `test/`       | `node:test` 单元/集成测试（42 个）                     |

Host 与 Client 的边界由 ESLint 的 `no-restricted-imports` 强制：`shared` 不能 import Node/React/Host/Client，`client` 不能 import Node/Host，`host` 不能 import React/Client。改代码前先看 [architecture](architecture.md)。

## 在 lab 验证

生产 Web 是 3080，lab 是 3081。**不要在验证时改生产 profile**；lab 的 home 是 `/root/.dsh-lab`，profile 是 `lab`。

1. 构建并安装到 lab：

   ```bash
   cd /code/dsh-plugins/dsh-tool-manage
   pnpm build
   DSH_HOME=/root/.dsh-lab dsh plugin --profile lab add "file:$PWD"
   ```

   如果 lab 里已有旧的 `temp-dev` 链接，这一步会把它替换成当前仓库；这是 lab 自己的依赖，不影响生产。

2. 重启并确认：

   ```bash
   supervisorctl status | grep DSH-Lab
   supervisorctl restart 'DSH-Lab:*'
   ```

   如果 `supervisorctl` 不管理 lab，确认 3081 的 `dsh lab` 进程已用新 PID 重启，并等待端口能打开。

3. 打开 `http://127.0.0.1:3081/`，在左侧栏点 **工具管理**。需要远程访问时带 token（lab 启动日志里有带 token 的 URL）：

   ```bash
   TOKEN=$(grep -oE 'token=[A-Za-z0-9_-]+' /root/.dsh-lab/lab-web.log | tail -1 | cut -d= -f2)
   echo "http://127.0.0.1:3081/?token=$TOKEN"
   ```

4. 至少验证：面板能打开、四个标签页能切换、改一个表单能保存、窄屏（≤720px）布局不挤压标题、浏览器 console 无报错。

如果 lab 安装的是 `file:` 旧目录而不是当前仓库，`pnpm build` 不会自动同步；先按上面的 `add "file:$PWD"` 重新指向，或把 `lib/` 复制到旧目录后再重启。不要在生产 profile 上验证。

## 仓库内的 lib/（只在发版时提交）

`lib/` 是 `tsup` 的构建产物，提交在仓库里，供 GitHub 直装使用。它代表**最近一次发布版本**，不是 `main` 的最新源码。

- **日常开发不提交 `lib/`**：`pnpm build` / `pnpm verify` 会改写它，但提交时只 `git add` 你改的 `src/`、`test/`、文档等，不要 `git add -A`。
- **只有确定发布版本时才提交最新 `lib/`**：发版前运行 `pnpm release:prepare`。它会校验 `CHANGELOG.md` 有 `## [<version>]`，跑 `pnpm verify`，并且只把 `package.json`、`CHANGELOG.md`、`lib` 加入暂存区。
- `pnpm release:check`（`pnpm verify` + `git diff --exit-code -- lib`）用于 Release 工作流，确保 tag 里的 `lib/` 和源码一致；日常 CI 不做这个检查，避免因为 `lib/` 陈旧而阻塞开发。
- GitHub 直装拿到的是最近发布时的 `lib/`，可能落后 `main` 源码。要跟最新源码，用源码目录/`file:` 安装，先 `pnpm build`。
- 不要手改 `lib/`；从自己的 fork 发版也要走 `pnpm release:prepare`。固定 commit 安装，不要用浮动分支。

## 文档

文档分层：

- 根目录 `README.md`：用户安装与使用（中文默认）；`README.en.md`：英文版。
- `AGENTS.md`：AI/维护者的入口和问题索引。
- `docs/`：架构、参考、开发、发布、决策、缺口。

改完文档跑：

```bash
bash scripts/check-docs.sh
```

检查会验证 frontmatter、单篇 10KB 预算、总篇数、相对链接、索引表和文档树。新增/改名/删文档时，**同一次提交**更新 `AGENTS.md` 的问题索引和文档树。

## 提交前

```bash
pnpm verify
pnpm lint
pnpm format:check
git status --short
# lib/ 显示为 modified 是正常的；日常提交不要 git add lib
```

## 相关文档

- [发布流程](releasing.md)
- [架构](architecture.md)
- [参考](reference.md)
- [决策记录](decisions/registry.md)
