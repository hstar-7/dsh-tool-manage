# @hcstar/dsh-tool-manage

[English](./README.md) | **简体中文**

[![CI](https://github.com/hstar-7/dsh-tool-manage/actions/workflows/ci.yml/badge.svg)](https://github.com/hstar-7/dsh-tool-manage/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@hcstar/dsh-tool-manage.svg)](https://www.npmjs.com/package/@hcstar/dsh-tool-manage)

左侧栏中的一个入口——**工具管理**——打开一个面板，集中管理 Harness profile 能交给模型的一切：
MCP 服务、Agent Skills、命名变量、按资源注入，以及工具注册表的其余部分。

这个插件是管理界面，不是应用市场。没有可浏览的目录、没有安装按钮，也不会保存第二份配置：
MCP 条目以表单形式编辑 settings 页面写入的同一份 `mcp-manager` 配置；Skills 则直接读写全局
技能根目录中的文件。

## 面板能力

**MCP 服务**

- 列出 `mcp-manager` 行中配置的每个服务，以及插件注册的每个服务。
- 显示实时连接状态、工具数量，以及每个服务的 **测试连接** 操作。
- 每行和详情标题都带一个文本图标：默认是服务名的首字符，也可以在详情标题中设置短标签或
  emoji。图标保存在 `policy.json` 的 `icons` 中，Agent 可通过 `mcp_manage` 的 `set_icon`
  编辑。
- 以表单编辑传输方式（`stdio` 或 HTTP）、命令、参数、工作目录、环境变量、URL、请求头、超时
  和重连策略；保存时会清空另一种传输方式不使用的字段。
- 标题栏提供 **测试连接**、**重启** 和 **删除**；启用/禁用保留在列表开关上。禁用会关闭连接并
  注销其工具；启用会重建连接。编辑操作（重置/保存）只在内容变化后出现，并位于常驻操作左侧。
  保存经过共享的设置队列，因此 Host 会校验条目并重建连接，无需重启。插件提供的条目只读，
  不能在此禁用。
- 列出每个已连接服务贡献的工具（`mcp__<server>__<tool>`），可按需查看参数 schema。
- 任何条目字符串都可以携带 `{{name}}` 占位符：命令/参数/工作目录/URL 字段，以及每一行环境
  变量或请求头，都有一个位于输入框内的 **▾** 选择器，在文本光标处插入变量；菜单宽度与输入框
  一致。保存时，凡是变量存在的 token 都会改写成 `${credential:NAME}`，因此设置文件永远不会
  保存明文密钥；未知 token 保持为字面文本。

**Skills**

- 按根目录分组：`DSH 全局`（`$DSH_HOME/skills`，默认 `~/.dsh/skills`）和 `共享 Agent`
  （`$DSH_AGENTS_HOME/skills`，默认 `~/.agents/skills`），以及通过 **新建技能** 旁齿轮按钮
  添加的自定义绝对根目录（保存在 `$DSH_HOME/dsh-tool-manage/skill-roots.json`）。分组可折叠；
  运行时技能和内置技能保持只读。
- 顶部显示 **基本信息**，底部显示紧凑的 **文件目录** 停靠栏；停靠栏的全屏按钮会用完整目录树
  和文件查看器填满标题下方的详情区域。`SKILL.md` 可以直接编辑原始文本；其他资源保持只读。
- 保存基本信息只改写本插件拥有的字段（未知 frontmatter 键会保留）；保存原始文本会重写整个
  `SKILL.md`。删除按钮位于右上角操作区，与重置/保存并列；路径页脚已移除。
- 可在任意可写根目录中创建技能；设置面板可就地编辑自定义扫描目录。

**变量**

- 列出配置中可通过 `{{name}}` 引用的命名字符串。每个变量有标签、描述、来源（`plugin`、
  `manual` 或 `ai`），以及两套独立权限——一套给面板前的人，一套给 Agent。
- 值**不**保存在这里：它们进入 Harness 凭据存储（`$DSH_HOME/.credentials.yaml`，权限 0600）。
  人类可读的值以明文显示在多行输入框中（值可能很长或跨行）；不可读的值只返回提供方的掩码，
  输入框把掩码作为占位符显示。
- 对每个角色，**read** 决定值是否返回，**write** 决定值和元数据是否可改，**delete** 决定是否
  可删除。默认：人类三项皆可；Agent 可写、不可读、不可删——因此它可以轮换密钥而看不到密钥。
- 删除变量不会移除已经保存的 `${credential:NAME}` 引用；对应服务随后会以
  “credential not configured” 明确失败，而不是静默使用空值。
- 变量名是 POSIX 标识符，因为名字同时充当凭据引用；说明性文字请放进标签。

**其他工具**

- 列出 Host 注册表暴露的每个非 MCP 工具：基础组合内置的工具，以及已安装插件注册的工具。
  工具无需声明就会出现。
- 显示模型可见的名称、描述、参数 JSON Schema，以及当前哪些活跃预设能看到它。
- 设计上只读：定义属于其插件或预设组合，因此面板不编辑它。

## MCP 服务器

插件本身就是一个 MCP 服务器。启动时它在随机回环端口上以 Streamable HTTP 传输监听，并把该 URL
注册到 `mcpManager`，因此面板的 **MCP 服务** 标签页会把它列在已配置服务旁边，带实时状态、
**插件提供** 标记、工具列表、**测试连接** 和 **重启**。插件提供的服务在这里只读：生命周期和
配置由插件自己拥有。

它的工具按**资源域**划分，而不是按 CRUD 动词。每个工具接收一个 `action`，调用形式为
`mcp__dsh-tool-manage__<tool>`；每个 action 在输入 schema 中声明自己的必填字段：

| 工具                                      | Actions                                                                                |
| ----------------------------------------- | -------------------------------------------------------------------------------------- |
| `mcp__dsh-tool-manage__mcp_manage`        | `list` `get` `create` `update` `delete` `test` `restart` `enable` `disable` `set_icon` |
| `mcp__dsh-tool-manage__skill_manage`      | `list` `get` `create` `update` `delete` `read_resource`                                |
| `mcp__dsh-tool-manage__skill_roots`       | `list` `set`                                                                           |
| `mcp__dsh-tool-manage__visibility_manage` | `get` `set_mcp_injection` `set_skill_injection` `remove_injection`                     |
| `mcp__dsh-tool-manage__catalog`           | `tools` `tool` `presets`                                                               |
| `mcp__dsh-tool-manage__variable_manage`   | `list` `get` `create` `update` `delete`                                                |

边界是刻意设计的：`mcp_manage` 是唯一的服务配置写入者；`skill_manage` 管理文件，不处理扫描根
配置；`skill_roots` 只管理扫描目录；`visibility_manage` 一次只修改一片策略，且从不编辑注册表
定义；`catalog` 严格只读；`variable_manage` 以 `ai` 角色把值写入凭据存储、把元数据写入
`variables.json`。破坏性操作（`mcp_manage delete`、`skill_manage delete`、
`variable_manage delete`）要求 `confirm: true`。

这些工具与面板读写同一份存储：Skills 通过配置的技能根目录下同一组文件函数；MCP 条目通过
`mcp-manager` 设置行（管理器校验条目并重建连接，无需重启）；可见性策略通过同一个
`policy.json` 控制器。没有任何复制，因此任一调用方的写入都会立即被另一方看到。插件注册的
MCP 服务、运行时技能和工具定义保持只读。

读取是有界的：`catalog tools` 返回名称、描述和可见预设；`catalog tool` 额外返回一份 schema。
`mcp_manage list` 返回状态和工具名；`mcp_manage get` 额外返回已存条目和每个工具的 schema。
`skill_manage get` 返回完整文档，因为编辑需要它；`read_resource` 是读取非 `SKILL.md` 文件的
唯一方式。

MCP 和 Skills 详情各带一张 **Agent 预设注入** 卡片（同一个组件）。它的总开关是默认规则；每个
预设行可以覆盖。注入关闭的 MCP 预设会得到一条拒绝掩码，覆盖 `mcp__<server>__` 下的所有工具；
注入关闭的技能会在该预设中按名称被遮蔽。这是仅存的收窄机制：按预设的工具/技能掩码已被移除
（决策 D-013，记录在上游仓库）。MCP 规则位于 `policy.json` 的 `mcp` 段，技能规则位于
`skillInjection`（策略 v5），因此 Agent 可以通过 `visibility_manage` 的 `get` / `set_*` 读取和
修改；`mcp_manage set_icon` 保存 MCP 图标。没有第二个端点或存储（决策 D-011）。

服务器运行在 Host 内部，而不是作为 stdio 子进程，因此可以使用 `ctx.settings`、
`ctx.mcpManager` 和实时注册表。端点是仅回环的，并带随机路径 token。工具一旦被 MCP 客户端发布，
就是普通全局工具，因此预设的可见性策略同样作用于它们：遮蔽
`mcp__dsh-tool-manage__visibility_manage` 就会从该预设移除这个管理入口（决策 D-010）。

## 数据存放位置

| 数据面         | 所有者                                         | 写入方式                                                      |
| -------------- | ---------------------------------------------- | ------------------------------------------------------------- |
| MCP 服务       | `mcp-manager` 行配置                           | 设置服务（`configForms`），带版本校验                         |
| Skills         | `<root>/<name>/SKILL.md` 或 `<root>/<name>.md` | 本插件的 Host 路由，直接写盘                                  |
| 技能根目录     | `$DSH_HOME/dsh-tool-manage/skill-roots.json`   | 本插件的 Host 路由，直接写盘                                  |
| 其他工具       | Host/插件工具注册表（只读）                    | 无；面板从不写定义                                            |
| 变量（元数据） | `$DSH_HOME/dsh-tool-manage/variables.json`     | 面板 `/dsh-tool-manage/variable/*`；Agent `variable_manage`   |
| 变量值         | Harness 凭据存储（`~/.dsh/.credentials.yaml`） | `ctx.credentials`，经由同一组路由/工具                        |
| 策略           | `$DSH_HOME/dsh-tool-manage/policy.json`（v5）  | 面板 `PUT /dsh-tool-manage/policy`；Agent `visibility_manage` |

Host 暴露一小组 JSON 路由，全部以 `auth: 'required'` 注册，因此 Web 服务器会在任何处理函数
运行前完成准入：

| 路由                               | 方法     | 用途                           |
| ---------------------------------- | -------- | ------------------------------ |
| `/dsh-tool-manage/skills`          | GET      | 列出根目录、技能和警告         |
| `/dsh-tool-manage/skill/read`      | POST     | 读取一个 `SKILL.md` 及其资源   |
| `/dsh-tool-manage/skill/save`      | POST     | 改写字段、正文或整个文件       |
| `/dsh-tool-manage/skill/create`    | POST     | 在可写根目录中创建技能         |
| `/dsh-tool-manage/skill/delete`    | POST     | 删除一个技能或扁平技能文件     |
| `/dsh-tool-manage/skill/roots`     | GET/POST | 列出或替换自定义扫描目录       |
| `/dsh-tool-manage/skill/resource`  | POST     | 读取技能目录下的一个资源       |
| `/dsh-tool-manage/mcp/tools`       | GET      | 按服务分组可见的 `mcp__*` 工具 |
| `/dsh-tool-manage/tools`           | GET      | 列出每个非 MCP 工具及其 schema |
| `/dsh-tool-manage/presets`         | GET      | 列出 Agent 预设和默认预设      |
| `/dsh-tool-manage/variables`       | GET      | 列出变量及其值或提供方掩码     |
| `/dsh-tool-manage/variable/save`   | POST     | 保存元数据、值，或两者         |
| `/dsh-tool-manage/variable/delete` | POST     | 删除元数据和值                 |
| `/dsh-tool-manage/policy`          | GET/PUT  | 读取或替换可见性文档           |

写入被限制在配置的技能根目录（内置和自定义）内。只有满足以下条件的路径才会被接受：它是根目录
内的技能文档，解析后的真实路径仍在根目录内，且文件不超过 1 MB。运行时技能和内置技能永远不可写。

## 从源码构建

本仓库是自包含的：它内置了两套 tsup 构建预设（`build/`）、TypeScript 配置
（`tsconfig.json`）和客户端 bundle 校验器（`scripts/check-client-bundle.mjs`）：

```bash
pnpm install
pnpm build          # 写出 lib/index.js 和 lib/client.js
dsh plugin --profile web add link:$PWD
```

`pnpm test` 会针对刚构建好的 `lib/` 运行 Node 测试，然后校验客户端 bundle 契约（模块 id、
`apply` 导出、仅平台模块 require、注入的 style 标签）。

## 安装

```bash
# 从本地 checkout
dsh plugin --profile web add link:/path/to/dsh-tool-manage

# 从打包好的 tarball（任何运行 DSH 0.2.x 的机器）
dsh plugin --profile web add /path/to/hcstar-dsh-tool-manage-0.1.0.tgz
dsh restart

# 从 npm 安装
dsh plugin --profile web add @hcstar/dsh-tool-manage
```

tarball 已包含构建好的 `lib/` 两半（Host 的 `index.js` 和浏览器的 `client.js`），以及
`cordis.patch.yml` 和 `icon.svg`；目标机器上无需构建步骤。插件需要 profile 的 `settings` 和
`mcp-manager` 行（普通 Web profile 都具备）；Skills 标签页无需额外行即可工作。安装后重启 Host
一次以加载新的 Host 行，然后在左侧栏打开 **工具管理**。

## 主题与小屏

面板只使用 `--dsw-alias-*` 主题 token，因此能跟随亮色主题、暗色主题（`body[data-ds-dark-theme]`）
和自定义强调色。按钮文字始终搭配自己的表面 token，而不是固定白色——暗色模式下主填充接近白色，
硬编码的白色文字会消失。

低于 720px 时，面板切换为单列滚动：主列表最高 38vh，详情正文自然增长，保存栏回到正常文档流而
不是浮在表单上，标题栏新增显式关闭按钮（`layout.selectPanel(null)`）。创建和删除对话框变成
底部抽屉，带抓手、固定的关闭按钮，并支持点击背景关闭。

## 仓库结构

```text
src/host/      Host 半边：Cordis 插件、HTTP 路由、技能文件、MCP 配置、
               变量、可见性策略和面向模型的工具
src/client/    浏览器半边：侧栏入口、管理面板、语言包
src/shared/    两侧共用的纯契约与规则
build/         Host（ESM）和浏览器（module-loader）两半的 tsup 预设
scripts/       client bundle 契约校验器
test/          针对构建产物 lib/ 的 Node 测试
```

## 开发

```bash
pnpm build       # tsup -> lib/index.js + lib/client.js
pnpm typecheck   # tsc --noEmit
pnpm test        # 构建，然后运行 Node 测试和 bundle 契约校验
pnpm verify      # build + typecheck + test
```

浏览器 profile 会在重新构建后热重载 `lib/client.js`；Host 侧的改动需要重启。

## 更新日志

发布历史见 [CHANGELOG.md](./CHANGELOG.md)。项目遵循
[语义化版本](https://semver.org/lang/zh-CN/)。

## 发布

发布由 tag 驱动：推送带注释的 `vX.Y.Z` tag 会触发 **Release** 工作流，校验代码、通过 OIDC
Trusted Publishing 发布到 npm（不保存长期 token），并创建 GitHub Release。

1. 把 `CHANGELOG.md` 中 `## [Unreleased]` 的内容移到 `## [X.Y.Z] - YYYY-MM-DD` 下。
2. 更新 `package.json` 的 `version`，然后运行 `pnpm verify`。
3. 提交后创建 tag 并推送：

   ```bash
   git tag -a vX.Y.Z -m "vX.Y.Z"
   git push origin main --follow-tags
   ```

tag 命名规则、Trusted Publishing 的一次性引导和预发布（`next`）流程见
[docs/releasing.md](./docs/releasing.md)。

## 可见性策略

MCP 服务器在 Host 上只连接一次，所有会话共享该连接。按 Agent 预设变化的是**模型能看到什么**，
唯一的收窄机制是按资源注入（按预设的工具/技能掩码已被移除——见决策 D-013）：

- **MCP**：每个服务器有 `{ default, presets }`。当某个预设关闭该服务器时，Host 会用
  `agent.ctx.tools.restrict({ deny })` 拒绝该 Agent 中所有当前 `mcp__<server>__*` 工具。拒绝
  列表会在 Agent 创建、`agent-preset/selected`（会话中切换）、`tools/change` 和保存时根据实时
  注册表重新计算，因此永远不会包含未知名称或 `run_code`。
- **Skills**：不存在 deny API。Host 会在 Agent 自己的作用域内注册一个同名遮蔽，设置
  `modelInvocable: false` 和 `userInvocable: false`；最近一层生效，因此该技能会离开该 Agent 的
  模型目录，其正文也不会进入上下文。
- 规则位于 `$DSH_HOME/dsh-tool-manage/policy.json`（策略 v5；v1/v3/v4 读取时会归一化，旧的
  `presets` 掩码段会被丢弃）。注入节省的是上下文和调用面，不是进程：连接保持打开。“永远不要
  为该预设启动这个服务器”是组合行的问题，不是策略规则。

## 许可证

以 [MIT 许可证](./LICENSE) 发布。
