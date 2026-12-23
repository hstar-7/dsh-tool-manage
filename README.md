# @hcstar/dsh-tool-manage

[English](README.en.md) | **简体中文**

[![CI](https://github.com/hstar-7/dsh-tool-manage/actions/workflows/ci.yml/badge.svg)](https://github.com/hstar-7/dsh-tool-manage/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@hcstar/dsh-tool-manage.svg)](https://www.npmjs.com/package/@hcstar/dsh-tool-manage)
[![license](https://img.shields.io/npm/l/@hcstar/dsh-tool-manage.svg)](LICENSE)

一个侧边栏入口，统一管理 DSH profile 交给模型的一切：**MCP 服务、Agent Skills、命名变量、按资源可见性（完全可见 / 按需加载 / 完全不可见），以及工具注册表的其余部分**。不用改配置文件，也不用记 CLI。

这个插件是管理界面，不是应用市场：没有可浏览的目录、没有安装按钮，也不会保存第二份配置。MCP 条目就是 `mcp-manager` 的同一份配置；Skills 就是磁盘上的文件；变量值进 Harness 凭据库。

![工具管理主界面](https://raw.githubusercontent.com/hstar-7/dsh-tool-manage/main/docs/assets/screenshots/mcp-servers.png)

## 为什么用它

- **一个面板代替散落的配置**：MCP 服务、Skills、变量、注入策略和工具总览在同一个侧边栏里，按标签页切换。
- **表单编辑，不手写 JSON**：新建/修改 MCP 服务、测试连接、重启、启停、换图标，都在面板里完成。
- **Skills 直接读写文件**：浏览、编辑、创建、删除，改完按磁盘同步，不引入第二个技能库；文件区支持 Markdown 预览与标题导航。
- **变量与凭据分离**：元数据、显示名、描述和 AI 权限由插件管；真正的值留在 Harness 凭据库，人通过面板始终可读/写/删，只单独管理 AI 的读/写/删权限。
- **Agent 也能操作**：插件注册一个内置 MCP 服务，Agent 可以用同一套工具管理 MCP、Skills、变量和可见性规则；按需加载的隐藏工具组会以目录形式出现在系统提示词中。
- **描述 AI 一键生成**：工具组和 MCP 服务器的描述可在编辑框里一键生成；描述模板、问题处理模板与技能扫描目录集中在右上角设置面板。
- **问题由 AI 上报、人来定夺**：Agent 在使用中把 Skill / MCP / 工具或运行环境的缺陷记下来；问题页支持分级、筛选、标记状态，并把任意问题一键生成修复提示词。
- **状态一眼可见**：面板标题旁显示当前插件版本号；左侧 **工具管理** 入口在有未处理问题时显示待处理数量。
- **测试模式**：把某个工具、Skill 或整个 MCP 服务标为 DEV；AI 第一次真正调用时收到上报提醒，适合灰度验证新工具。
- **状态文件安全升级**：每个状态文件有独立的 schema 版本；遇到不支持的版本会保留原文件并禁止写入，面板提供原始数据复制或确认后清空重建。
- **窄屏可用**：手机或窄窗口下 Skills 列表与详情切换显示，文件预览可全屏并隐藏文件导航；保存栏不会压住内容。

## 功能

### MCP 服务

- 列出 `mcp-manager` 配置的服务和插件注册的服务，显示实时连接状态、工具数量和来源。
- 表单编辑 stdio / streamable-http 服务；支持测试连接、重启、启用/停用、设置单/双字符或 emoji 图标。
- 详情标题下方首先是可编辑描述（上限 500 字，空串清除）；编辑框的“AI 一键生成”使用当前默认模型生成概述并回填草稿，不自动保存。
- 按 Agent 预设控制每个服务的工具可见性：完全可见、默认隐藏但可按需加载、完全不可见；按需加载以组为单位进入 `session_visibility_manage` 的目录。插件自带的 `dsh-tool-manage` 服务只读展示，避免误删。
- 连接卡住时不再只有一句话：点状态标签看状态时间线、重试计划和最后一次错误；状态时间线保存在 Host 内存，重启后清空。stdio 服务还能点「启动日志」重跑命令、抓取真实终端输出（密钥值自动遮盖）。
- 删除前二次确认。

![MCP 服务](https://raw.githubusercontent.com/hstar-7/dsh-tool-manage/main/docs/assets/screenshots/mcp-servers.png)

### Skills

- 扫描内置根目录和自定义根目录，按来源分组显示；支持目录包（`<dir>/SKILL.md`）和扁平 `.md`。
- 表单编辑 `name` / `description` / `whenToUse` / 自动加载 / 手动调用；也可以切到原文模式改整个文件。
- 新建、删除、查看资源文件；只读根目录和运行时 Skill 只展示，不提供改/删。
- 文件预览区对 `SKILL.md` 与 `.md` 资源提供 Markdown 渲染、预览/原文切换和标题导航；窄屏可全屏预览并隐藏文件列表。
- 同名 Skill 只保留优先级最高的一个，面板会标出被遮蔽的来源。

![Skills](https://raw.githubusercontent.com/hstar-7/dsh-tool-manage/main/docs/assets/screenshots/skills.png)

### 问题

- Agent 通过内置 MCP 的 `issue_manage`（始终可见，可见性规则藏不掉它）上报 Skill、MCP 工具、系统工具或当前运行环境的问题；使用 Skill / 工具 / MCP 时遇到问题，确认问题存在即可上报。并按建议/一般/严重/阻塞分级；AI 与人对等处理问题——查看、改状态、改级别、改类型，修完后用 `resolve` 标记已解决并写明修复说明；`delete` 默认在设置中关闭，开启后 AI 才能删除问题。唯一保留给人的操作是把已解决的问题归档，作为最后一道审核。重复上报累加次数且只升不降，但显式改过级别（人或 AI）后不再被覆盖；已解决或已归档的会重开，已忽略的保持忽略。
- 问题页按状态/类型/级别筛选，支持单条或批量复制 Markdown、批量标记已解决/忽略；详情里可直接改类型、级别，并在底部用下拉切换状态。
- 勾选任意问题「一键处理」：可改工作区、Agent 预设并补充额外描述，生成修复提示词并请求打开新会话草稿；提示词模板可在面板右上角的设置里修改。MCP 与系统工具只诊断记录，不要求改上游。

![问题](https://raw.githubusercontent.com/hstar-7/dsh-tool-manage/main/docs/assets/screenshots/issues.png)

### 测试模式

- 在 MCP 服务、Skill 或工具详情页打开测试模式；MCP 服务详情里的工具表格有「测试」列，可直接给单个工具开关；左侧 MCP 服务与 Skill 列表会显示高亮 DEV 标记。服务级标记覆盖该服务当前和以后新增的工具。
- AI 实际调用被标记目标后，会收到一次 `【测试模式】` 提醒，要求发现真实问题就用 `issue_manage` 上报；没有真实问题不会打扰。
- 标记只由人在面板修改，AI 不能自标；每个 live Agent 对每个生效标记只提醒一次，PTC 嵌套调用同样生效。会话恢复或插件重载后会重新提醒一次。

### 变量

- 变量名是 POSIX 标识符，MCP 表单里用 `{{name}}` 引用，连接时由 MCP 客户端解析。
- 元数据（显示名、描述、AI 权限）存在插件状态目录；值存在 Harness 凭据库，面板只显示掩码。
- 只管理 AI 的读、写、删权限（默认不可读、可写、不可删），人通过面板始终可读、写、删；删除变量会同时移除凭据。

![变量](https://raw.githubusercontent.com/hstar-7/dsh-tool-manage/main/docs/assets/screenshots/variables.png)

### 其他工具

- 把 Host 注册的非 MCP 工具收进可自定义的分组：默认分组兜底；组详情和新建分组弹窗都能多选工具一次性加入或移动。
- 分组可填写描述（编辑框支持“AI 一键生成”），并展示在标题下方，用于告诉 AI 这些工具组的用途；MCP 服务器也作为分组（`mcp:<server>`）参与。
- 每个分组和 MCP 服务可按 Agent 预设设为完全可见、按需加载或完全不可见：按需隐藏的组只以组名/描述/工具数进入按需目录，AI 在当前会话用 `session_visibility_manage` 的 `catalog` / `browse` / `load` / `load_tool` 加载整组或单个工具，状态按会话隔离；完全不可见不可解锁。
- 面板可给整组打开测试模式；工具行展开可看参数 schema 并改所属分组。
- 各状态文件使用独立 schema 版本；遇到不支持的版本会保留原文件并禁止写入，面板提供原始数据复制与确认后清空重建。
- `run_code` 固定在默认分组、始终可见；受保护的分组能力不可改。
- 失效或暂时读不到的规则集中到“异常”列表，可批量删除；未知条目只读，避免误删。

![其他工具](https://raw.githubusercontent.com/hstar-7/dsh-tool-manage/main/docs/assets/screenshots/other-tools.png)

### 移动端

窄屏时面板切为单列：顶部五个标签合并为一条可横向滚动的标签栏，激活标签会自动滚入视野；列表限高、详情自然滚动，保存/删除按钮回到文档流，对话框变成底部抽屉；设置页保持全屏，左侧分组改为可横向滚动的分组条。Skills 在窄屏下列表与详情互斥显示，文件可全屏预览并隐藏左侧文件列表。下面两张是 390px 宽度的实际截图：

<p align="center">
  <img src="https://raw.githubusercontent.com/hstar-7/dsh-tool-manage/main/docs/assets/screenshots/mobile-mcp.png" width="320" alt="手机上的 MCP 服务列表与详情">
  <img src="https://raw.githubusercontent.com/hstar-7/dsh-tool-manage/main/docs/assets/screenshots/mobile-skills.png" width="320" alt="手机上的 Skills 编辑">
</p>

## 安装

要求：DSH `>=0.2.3-alpha.2 <0.4.0`（兼容 `0.2.x` 与 `0.3.x`）；从源码构建需要 Node `>=24.9`。安装后重启 Host，左侧栏会出现 **工具管理**。

### 从 npm（推荐）

```bash
dsh plugin --profile web add @hcstar/dsh-tool-manage
dsh restart
```

npm 包内已经带好 `lib/`，不会在安装时执行构建脚本。`0.x` 在语义化版本里仍是非稳定 API，但普通版本发布到 npm 的 `latest`；只有带 `-alpha`/`-rc`/`-beta` 的预发布在 `next`。

### 从 GitHub

仓库已经提交了最近一次发布构建的 `lib/`，可以直接从仓库装，不需要 `allowBuilds`，也不会触发 pnpm 的构建脚本审批。日常开发不会更新这份 `lib/`，所以直装拿到的是发布版本，可能落后 `main` 源码；要跟最新源码请用下面的“从源码目录”方式。

```bash
dsh plugin --profile web add "github:hstar-7/dsh-tool-manage#<commit>"
dsh restart
```

建议固定 commit，不要用浮动分支。想改源码再安装，用下面的“从源码目录”方式，改完先 `pnpm build` 再安装；日常改动不要提交 `lib/`，只有发版才提交。

### 本地 tarball

```bash
pnpm pack
dsh plugin --profile web add ./hcstar-dsh-tool-manage-0.9.0.tgz
dsh restart
```

### 从源码目录

```bash
pnpm install
pnpm build
dsh plugin --profile web add file:/path/to/dsh-tool-manage
dsh restart
```

`file:` 依赖直接使用仓库里的 `lib/`；改完源码先 `pnpm build` 再安装。开发/调试流程见 [开发与验证](docs/development.md)。

## 第一次使用

1. 打开左侧栏 **工具管理**；顶部是一条标签栏，依次为 MCP 服务、Skills、其他、变量、问题，空间不足时可横向滚动。右上角齿轮打开全屏设置，左侧分组包含描述生成提示词、一键处理提示词、技能扫描目录与帮助；不确定某个开关的行为边界时，先看设置里的 **帮助**。
2. 在 **MCP 服务** 点 **新建服务**，填命令或 URL，先 **测试连接** 再保存。
3. 在 **Skills** 选一个技能，改描述或正文，点 **保存更改**；只读技能会标出来。
4. 在 **变量** 新建变量，设置 AI 的读/写/删权限；在 MCP 表单里用 `{{name}}` 引用。
5. 在 **其他** 新建分组、把工具移进去，按组设置注入和测试；展开工具可确认参数 schema。
6. 在 **问题** 查看 AI 上报的问题，按状态、级别或类型筛选；在详情里改类型/级别或用底部下拉切换状态，并复制或一键生成修复提示词。

## 数据写到哪里

| 数据       | 位置                                                         |
| ---------- | ------------------------------------------------------------ |
| MCP 服务   | profile 的 `mcp-manager` 配置（与 settings 页面同一份）      |
| Skills     | `$DSH_HOME/skills`、`$DSH_AGENTS_HOME/skills` 及自定义根目录 |
| 变量元数据 | `$DSH_HOME/dsh-tool-manage/variables.json`                   |
| 变量值     | `$DSH_HOME/.credentials.yaml`（Harness 凭据库）              |
| 工具分组   | `$DSH_HOME/dsh-tool-manage/tool-groups.json`                 |
| 会话解锁   | `$DSH_HOME/dsh-tool-manage/sessions/<session>.json`          |
| 注入策略   | `$DSH_HOME/dsh-tool-manage/policy.json`                      |
| 问题       | `$DSH_HOME/dsh-tool-manage/issues.json`                      |
| 问题提示词 | `$DSH_HOME/dsh-tool-manage/issue-settings.json`              |
| 描述提示词 | `$DSH_HOME/dsh-tool-manage/description-settings.json`        |
| DEV 标记   | `$DSH_HOME/dsh-tool-manage/dev-targets.json`                 |
| 技能扫描根 | `$DSH_HOME/dsh-tool-manage/skill-roots.json`                 |

状态文件版本不受支持时，面板顶部会提示原因与支持范围；可复制原始数据，或确认后先备份再清空重建（`policy.json` 当前为 v7，其余文件为 v1）。完整路由、MCP 工具和策略字段见 [参考](docs/reference.md)。

## 安全边界

- 不会复制一份 MCP 配置；面板写的就是 `mcp-manager` 的配置。
- 插件注册的 MCP 服务、运行时 Skill、只读技能根目录，面板不提供改/删。
- 删除 MCP 服务、Skill、变量都需要确认；变量值只在 AI 读权限允许时返回给 AI。
- HTTP body 上限 4 MB，单个 Skill 文件/资源上限 1 MB，路径限制在已注册根目录内。

## 开发与文档

- [AGENTS.md](AGENTS.md)：维护者/AI 的入口、问题索引和文档规则。
- [架构](docs/architecture.md)：Host/Client 分工、数据流、内置 MCP 服务、可见性策略。
- [参考](docs/reference.md)：路由、Agent MCP 工具、存储位置、安装方式。
- [开发与验证](docs/development.md)：构建、测试、本地验证、`lib/` 与源码构建。
- [发布](docs/releasing.md)：版本规则、OIDC trusted publishing、bootstrap。
- [决策记录](docs/decisions/registry.md)：为什么单包、中文 README、双安装路径。
- [缺口](docs/_gaps.md)：还没验证或没回答的问题。

开发文档目前以中文为主；英文 README 覆盖使用说明。

## License

[MIT](LICENSE)
