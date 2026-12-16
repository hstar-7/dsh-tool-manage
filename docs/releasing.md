---
kind: environment
status: verified
answers:
  - 怎么发布新版本？
  - 为什么用 OIDC 而不是 npm token？
  - 第一次发布/重新发布怎么做？
  - 怎么上架 DSH 插件市场？
owner: hcstar
last_check: 2026-12-17
sources:
  - .github/workflows/release.yml
  - .github/workflows/ci.yml
  - scripts/release-prepare.sh
  - scripts/release-notes.mjs
  - package.json
  - screenshots.json
---

# 发布

> **答**：打一个 annotated `vX.Y.Z` tag，Release 工作流校验版本、跑 `pnpm release:check`、用 OIDC 发 npm、建 GitHub Release。
> **不答**：日常构建/测试 → [development](development.md)；包内字段 → [reference](reference.md)。
> **读我当**：要发版、第一次发布、或 Release 失败要判断能不能重跑。
> **别读我当**：只是安装 → 根目录 `README.md`。
> **依据**：`.github/workflows/release.yml`、`.github/workflows/ci.yml`、`scripts/release-notes.mjs`、`package.json`（最后核对 2026-12-17）。

发布完全由 annotated Git tag 驱动。推一个匹配 `v<semver>` 的 tag 会触发 **Release** 工作流：校验 tag 与 `package.json` 版本一致、跑 `pnpm release:check`、用 **OIDC trusted publishing** 发 npm、再用 CHANGELOG 建 GitHub Release。

仓库里不存长期 npm token。工作流申请短期 OIDC token（`id-token: write`），npm 用它换一个只绑定本仓库和 `release.yml` 的发布凭据。

## 版本规则

- 遵循 [Semantic Versioning](https://semver.org/spec/v2.0.0.html)：`MAJOR.MINOR.PATCH`。
- tag 必须是 annotated，命名 `vX.Y.Z`（例如 `v0.1.0`）；不要 `release-` 前缀、不要裸版本号、不要空格。
- tag 必须指向 `main` 上的提交，且与 `package.json` 的 `version` 完全一致；不一致时工作流在发布前失败。
- 已发布的 tag 不要移动、删除或复用；需要修复就发新的 patch。
- **`0.x` 的 API 仍是非稳定版**，但普通 `0.x` 版本发 npm `latest` + 普通 GitHub Release；带 `-alpha`/`-rc`/`-beta` 的预发布发 `next` + prerelease。
- `latest` 应始终指向最新的普通版本；历史 `latest` 偏旧时用 `npm dist-tag add @hcstar/dsh-tool-manage@X.Y.Z latest` 修正（需要 npm 登录/2FA）。
- 预发布用 `vX.Y.Z-alpha.N`、`vX.Y.Z-rc.N` 或 `vX.Y.Z-beta.N`，走 `next` + prerelease。

| tag              | npm dist-tag       | GitHub Release |
| ---------------- | ------------------ | -------------- |
| `v0.1.1`         | `next`（历史规则） | prerelease     |
| `v0.1.2`         | `latest`（历史）   | 普通           |
| `v0.1.3`         | `latest`（历史）   | 普通           |
| `v0.1.4`         | `latest`           | 普通           |
| `v0.2.0-alpha.1` | `next`             | prerelease     |
| `v0.2.0`         | `latest`           | 普通           |
| `v1.0.0`         | `latest`           | 普通           |

## 首次发布（bootstrap）

npm 不允许新包的**第一次**发布走 OIDC：包必须先存在，才能配置 trusted publisher（[npm/cli#8544](https://github.com/npm/cli/issues/8544)）。所以新包要先用交互式 2FA 发一个 `0.0.0`，再配置信任。

**当前包已完成这一步**：`@hcstar/dsh-tool-manage` 已有 `0.0.0`（`bootstrap` tag）、`0.1.0`（历史版本）、`0.1.1`（历史 `next`）、`0.1.2`（历史 `latest`）、`0.1.3`（历史 `latest`）和 `0.1.4`（历史 `latest`）和 `0.2.0`（`latest`、普通 Release）。下面保留给未来新包或重建场景。

1. 用能发布 `@hcstar` scope 的账号登录（保存短期 session，不是长期 automation token）：

   ```bash
   export NPM_CONFIG_REGISTRY=https://registry.npmjs.org/
   npm login --auth-type=web
   npm whoami
   ```

2. 发 `0.0.0` 到非默认的 `bootstrap` tag，然后恢复真实版本：

   ```bash
   npm version 0.0.0 --no-git-tag-version
   npm publish --access public --tag bootstrap
   git checkout -- package.json
   npm logout
   ```

3. 配置 trusted publisher。CLI（需要 npm ≥11.5.1，且账号支持）：

   ```bash
   npm login --auth-type=web
   npm trust github @hcstar/dsh-tool-manage \
     --file release.yml \
     --repo hstar-7/dsh-tool-manage \
     --allow-publish
   npm logout
   ```

   `--allow-publish` 必须加；不加只允许 `npm stage publish`，Release 会报权限错误。等价的网页配置：npmjs.com → 包 → **Settings** → **Trusted publishing** → GitHub Actions，user `hstar-7`、repository `dsh-tool-manage`、workflow `release.yml`、勾选 **Allow npm publish**。

4. 新信任关系必须在 **2 天**内完成一次真实 OIDC 发布，否则过期；配好后尽快走下面的发布流程。

5. 可选加固：npmjs.com → 包 → **Settings** → **Publishing access** → 要求 2FA 并禁止 token；删除不用的 token。`bootstrap` dist-tag 已于 2026-12-17 清理；后续如再出现，可用有 dist-tag 权限的账号删除：

   ```bash
   npm dist-tag rm @hcstar/dsh-tool-manage bootstrap
   ```

## 发布流程

**日常开发不提交 `lib/`。** 先把本轮源码改动作为普通提交推上 `main`（不要带 `lib/`），再发版；否则 `lib/` 会从脏工作区构建，和 tag 里的源码对不上。

1. 在 `CHANGELOG.md` 把 `## [未发布]` 的内容移到新的 `## [X.Y.Z] - YYYY-MM-DD`。
2. 把 `package.json` 的 `version` 改成同一个 `X.Y.Z`。
3. 运行 `pnpm release:prepare`。它会：
   - 校验 `CHANGELOG.md` 有 `## [X.Y.Z]`；
   - 拒绝 release 表面之外的未提交改动（源码/文档先作为普通提交落盘）；
   - 跑 `pnpm verify` 重建 `lib/`；
   - 只把 `package.json`、`CHANGELOG.md`、`lib` 加入暂存区。
4. 检查 `git status`，确认只暂存了发布文件，然后提交：

   ```bash
   git commit -m "chore(release): vX.Y.Z"
   ```

5. 建 annotated tag 并连同提交推送：

   ```bash
   git tag -a vX.Y.Z -m "vX.Y.Z"
   git push origin main --follow-tags
   ```

6. **Release** 工作流会：
   - 校验 tag 版本等于 `package.json` 的 `version`；
   - 跑 `pnpm release:check`（`pnpm verify` + `git diff --exit-code -- lib`，确保 tag 里的构建产物与源码一致）；
   - 从 `CHANGELOG.md` 抽对应段落；
   - `npm publish --access public --tag <latest|next>`，用 OIDC；普通版本用 `latest`，带 `-alpha`/`-rc`/`-beta` 的预发布用 `next`，该版本已存在则跳过发布；
   - 用该段落建 GitHub Release。
7. 检查 npm 页面和 GitHub Release。`npm dist-tag ls @hcstar/dsh-tool-manage` 的 `latest` 应指向刚发布的普通版本；`next` 只留给预发布（2026-12-17 已清理历史 `next` 与 `bootstrap`，当前只剩 `latest: 0.5.0`；后续清理需要 npm 登录/2FA，见 G-010）。GitHub 上只有预发布 tag 应为 prerelease。发布后工作流失败也不要复用 tag；发新的 patch 向前修。**npm 注册表可见性可能滞后**：工作流成功但 `npm view` 仍 404 时先等几分钟再复查（v0.5.0 实测约 3 分钟后才出现），不要据此重发或删 tag。

## 上架插件市场

DSH 的社区目录是 [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)；`dshmarket` 和宿主发现页都读它的 `plugins.json`。上架不是再发一次 npm，而是向这个仓库提一个 YAML 条目的 PR。

1. 确认仓库满足门槛：`package.json` 声明 `dsh.bundle`；仓库创建满 1 天；有 `dsh-plugin` topic；能安装运行。
2. 新增 `data/plugins/<owner>__<repo>.yml`，只改这一个文件：

   ```yaml
   url: https://github.com/owner/repo
   name: owner/repo
   category: tools
   description:
     en: One line ending with a period.
     zh: 一句话描述，以句号结尾。
   icon: https://raw.githubusercontent.com/owner/repo/main/assets/icon-180.png
   ```

3. 提 PR。CI 校验文件名、`url`、`category`、`description.en`、`icon`；合并后目录与市场按天刷新。
4. 市场安装优先用目录生成的 npm 映射（读 `dist-tags.latest`），所以上架前先把最新正式版发到 `latest`，否则用户会装到旧版本。
5. 截图放在仓库自己的 `screenshots.json`（1–8 张，相对路径），改图不用再提 PR。

## 要求

- npm CLI ≥11.5.1、Node ≥22.14 才支持 OIDC；工作流用 Node 24，自带 npm 满足。
- GitHub-hosted runner（trusted publishing 尚不支持 self-hosted runner）。
- 公开仓库才有自动 provenance；本仓库是 public。

## Registry 说明

仓库 `.npmrc` 为安装速度固定了镜像，但 `@hcstar/*` 仍走 npmjs：

```ini
registry=https://registry.npmmirror.com/
@hcstar:registry=https://registry.npmjs.org/
```

CI 和 Release 都设置 `NPM_CONFIG_REGISTRY=https://registry.npmjs.org/`，忽略镜像。本仓库的 `.npmrc` 默认走镜像，因此登录/发布/trust 要显式指向 npmjs：

```bash
export NPM_CONFIG_REGISTRY=https://registry.npmjs.org/
npm login --auth-type=web
npm whoami
npm publish --access public --tag <tag>
npm trust github ...
```

## 手动兜底

Actions 不可用时，在 tag 对应的干净 checkout 里用交互登录发布：

```bash
npm login --registry https://registry.npmjs.org/
pnpm install --frozen-lockfile
pnpm verify
npm publish --access public --tag latest   # 预发布改用 next
npm logout
```

GitHub Release notes 可以由 CHANGELOG 生成：

```bash
node scripts/release-notes.mjs vX.Y.Z
```

## 相关文档

- [开发与验证](development.md)
- [参考](reference.md)
- [决策记录](decisions/registry.md)
