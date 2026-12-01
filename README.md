# @hcstar/dsh-tool-manage

[English](README.en.md) | **简体中文**

[![CI](https://github.com/hstar-7/dsh-tool-manage/actions/workflows/ci.yml/badge.svg)](https://github.com/hstar-7/dsh-tool-manage/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@hcstar/dsh-tool-manage.svg)](https://www.npmjs.com/package/@hcstar/dsh-tool-manage)
[![license](https://img.shields.io/npm/l/@hcstar/dsh-tool-manage.svg)](LICENSE)

一个侧边栏入口，统一管理 DSH profile 交给模型的一切：**MCP 服务、Agent Skills、命名变量、按资源注入，以及工具注册表的其余部分**。不用改配置文件，也不用记 CLI。

这个插件是管理界面，不是应用市场：没有可浏览的目录、没有安装按钮，也不会保存第二份配置。MCP 条目就是 `mcp-manager` 的同一份配置；Skills 就是磁盘上的文件；变量值进 Harness 凭据库。

![工具管理主界面](https://raw.githubusercontent.com/hstar-7/dsh-tool-manage/main/docs/assets/screenshots/mcp-servers.png)

## 为什么用它

- **一个面板代替散落的配置**：MCP 服务、Skills、变量、注入策略和工具总览在同一个侧边栏里，按标签页切换。
- **表单编辑，不手写 JSON**：新建/修改 MCP 服务、测试连接、重启、启停、换图标，都在面板里完成。
- **Skills 直接读写文件**：浏览、编辑、创建、删除，改完按磁盘同步，不引入第二个技能库。
- **变量与凭据分离**：元数据、显示名、描述和权限由插件管；真正的值留在 Harness 凭据库，人和 AI 的读/写/删权限分开。
- **Agent 也能操作**：插件注册一个内置 MCP 服务，Agent 可以用同一套工具管理 MCP、Skills、变量和注入策略。
- **窄屏可用**：手机或窄窗口下自动切成单列，列表限高、详情自然滚动，保存栏不会压住内容。

## 功能

### MCP 服务

- 列出 `mcp-manager` 配置的服务和插件注册的服务，显示实时连接状态、工具数量和来源。
- 表单编辑 stdio / streamable-http 服务；支持测试连接、重启、启用/停用、设置单/双字符或 emoji 图标。
- 按 Agent 预设控制每个服务的工具注入；插件自带的 `dsh-tool-manage` 服务只读展示，避免误删。
- 删除前二次确认。

![MCP 服务](https://raw.githubusercontent.com/hstar-7/dsh-tool-manage/main/docs/assets/screenshots/mcp-servers.png)

### Skills

- 扫描内置根目录和自定义根目录，按来源分组显示；支持目录包（`<dir>/SKILL.md`）和扁平 `.md`。
- 表单编辑 `name` / `description` / `whenToUse` / 自动加载 / 手动调用；也可以切到原文模式改整个文件。
- 新建、删除、查看资源文件；只读根目录和运行时 Skill 只展示，不提供改/删。
- 同名 Skill 只保留优先级最高的一个，面板会标出被遮蔽的来源。

![Skills](https://raw.githubusercontent.com/hstar-7/dsh-tool-manage/main/docs/assets/screenshots/skills.png)

### 变量

- 变量名是 POSIX 标识符，MCP 表单里用 `{{name}}` 引用，连接时由 MCP 客户端解析。
- 元数据（显示名、描述、权限）存在插件状态目录；值存在 Harness 凭据库，面板只显示掩码。
- 人和 AI 的读、写、删权限分开设置；删除变量会同时移除凭据。

![变量](https://raw.githubusercontent.com/hstar-7/dsh-tool-manage/main/docs/assets/screenshots/variables.png)

### 其他工具

- 只读列出 Host 注册的非 MCP 工具：核心工具、插件工具、预设相关工具。
- 按来源/预设分组，展开可看完整参数 schema；这里的工具由 Host 或插件注册，不能在此修改或停用。

![其他工具](https://raw.githubusercontent.com/hstar-7/dsh-tool-manage/main/docs/assets/screenshots/other-tools.png)

### 移动端

低于 720px 时切换为单列：列表限高、详情自然滚动，保存/删除按钮回到文档流，对话框变成底部抽屉。下面两张是 390px 宽度的实际截图：

<p align="center">
  <img src="https://raw.githubusercontent.com/hstar-7/dsh-tool-manage/main/docs/assets/screenshots/mobile-mcp.png" width="320" alt="手机上的 MCP 服务列表与详情">
  <img src="https://raw.githubusercontent.com/hstar-7/dsh-tool-manage/main/docs/assets/screenshots/mobile-skills.png" width="320" alt="手机上的 Skills 编辑">
</p>

## 安装

要求：DSH `0.2.3-alpha.2` 或更高的 `0.2.x`；从源码构建需要 Node `>=24.9`。安装后重启 Host，左侧栏会出现 **工具管理**。

### 从 npm（推荐）

```bash
dsh plugin --profile web add @hcstar/dsh-tool-manage
dsh restart
```

npm 包内已经带好 `lib/`，不会在安装时执行构建脚本。

### 从 GitHub

想跟源码或固定某个提交时：

```bash
dsh plugin --profile web add "github:hstar-7/dsh-tool-manage#<commit>"
```

第一次安装会被 pnpm 的构建脚本策略拦下，因为 GitHub 安装要在本地跑 `prepare`（`tsup`）。在该 profile 的 `pnpm-workspace.yaml` 里放行：

```yaml
allowBuilds:
  '@hcstar/dsh-tool-manage': true
```

然后重试上面的命令并 `dsh restart`。**请固定 commit，不要用浮动分支**；`prepare` 会执行仓库里的构建脚本，只对信任的提交放行。细节见 [开发与验证](docs/development.md)。

### 本地 tarball

```bash
pnpm pack
dsh plugin --profile web add ./hcstar-dsh-tool-manage-0.1.0.tgz
dsh restart
```

### 从源码目录

```bash
pnpm install
pnpm build
dsh plugin --profile web add file:/path/to/dsh-tool-manage
dsh restart
```

`file:` 依赖不保证执行 `prepare`，所以先本地构建。开发/调试流程见 [开发与验证](docs/development.md)。

## 第一次使用

1. 打开左侧栏 **工具管理**；顶部四个标签是 MCP 服务、Skills、变量、其他。
2. 在 **MCP 服务** 点 **新建服务**，填命令或 URL，先 **测试连接** 再保存。
3. 在 **Skills** 选一个技能，改描述或正文，点 **保存更改**；只读技能会标出来。
4. 在 **变量** 新建变量，设置人和 AI 的读/写/删权限；在 MCP 表单里用 `{{name}}` 引用。
5. 在 **其他** 搜索或展开工具，确认参数 schema；这里只读。

## 数据写到哪里

| 数据       | 位置                                                         |
| ---------- | ------------------------------------------------------------ |
| MCP 服务   | profile 的 `mcp-manager` 配置（与 settings 页面同一份）      |
| Skills     | `$DSH_HOME/skills`、`$DSH_AGENTS_HOME/skills` 及自定义根目录 |
| 变量元数据 | `$DSH_HOME/dsh-tool-manage/variables.json`                   |
| 变量值     | `$DSH_HOME/.credentials.yaml`（Harness 凭据库）              |
| 注入策略   | `$DSH_HOME/dsh-tool-manage/policy.json`                      |

完整路由、MCP 工具和策略字段见 [参考](docs/reference.md)。

## 安全边界

- 不会复制一份 MCP 配置；面板写的就是 `mcp-manager` 的配置。
- 插件注册的 MCP 服务、运行时 Skill、只读技能根目录，面板不提供改/删。
- 删除 MCP 服务、Skill、变量都需要确认；变量值只在读权限允许时返回。
- HTTP body 上限 4 MB，单个 Skill 文件/资源上限 1 MB，路径限制在已注册根目录内。

## 开发与文档

- [AGENTS.md](AGENTS.md)：维护者/AI 的入口、问题索引和文档规则。
- [架构](docs/architecture.md)：Host/Client 分工、数据流、内置 MCP 服务、可见性策略。
- [参考](docs/reference.md)：路由、Agent MCP 工具、存储位置、安装方式。
- [开发与验证](docs/development.md)：构建、测试、lab 环境、GitHub 安装的构建授权。
- [发布](docs/releasing.md)：版本规则、OIDC trusted publishing、bootstrap。
- [决策记录](docs/decisions/registry.md)：为什么单包、中文 README、双安装路径。
- [缺口](docs/_gaps.md)：还没验证或没回答的问题。

开发文档目前以中文为主；英文 README 覆盖使用说明。

## License

[MIT](LICENSE)
