---
kind: index
status: verified
answers:
  - 还有哪些没验证、没回答的问题？
owner: hcstar
last_check: 2026-12-16
sources:
  - AGENTS.md
  - docs/development.md
---

# 缺口与未决问题

> **答**：已知但还没做/没验证的问题，以及下一步动作；只追加，不删历史。
> **不答**：已定方案 → [决策记录](decisions/registry.md)；当前实现 → [参考](reference.md)。
> **读我当**：接手维护、准备发版，或想找“下一件该做什么”。
> **别读我当**：找安装命令或架构说明。
> **依据**：AGENTS.md、docs/development.md、docs/session-visibility.md（最后核对 2026-12-16）。

| #     | 问题                                                                                                                                     | 来源                          | 日期       | 下一步                                                                                                                                                                                                    |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G-001 | MCP 截图展示的是插件自带的只读服务，没有“新建/编辑服务表单”的截图                                                                        | 文档整理时发现（README 截图） | 2026-12-02 | 在隔离的 DSH 实例新建一个演示服务，截图表单 + 测试连接，再替换/补充 `docs/assets/screenshots/mcp-servers.png`                                                                                             |
| G-002 | 未验证 DSH 0.2.2 及更早 0.2.x；`engines.dsh` 只声明 `^0.2.3-alpha.2`（已解决 2026-12-15：下界保持 `0.2.3-alpha.2`，另兼容 0.3.x）        | D-006                         | 2026-12-02 | 已复验 0.2.3-alpha.2 与 0.3.0-rc.2；0.2.2 及更早仍不支持                                                                                                                                                  |
| G-003 | npm 页面是否渲染 README 的绝对 raw 图片尚未确认                                                                                          | D-004                         | 2026-12-02 | 下一次发布后打开 npmjs 包页面检查；失败就改打包图片或改链接                                                                                                                                               |
| G-004 | 只截了 390px 手机宽度，320/360px 极窄屏未验证                                                                                            | 移动端适配                    | 2026-12-02 | 用 320px/360px 再跑一遍四页，确认标签栏、保存栏、底部抽屉不溢出                                                                                                                                           |
| G-005 | 英文只有 `README.en.md`，`AGENTS.md`/`docs/` 仍是中文                                                                                    | D-002                         | 2026-12-02 | 若海外用户增多，再评估是否加 `docs/en/`；不要为了“齐全”先写空壳                                                                                                                                           |
| G-006 | npm 上仍有 `bootstrap` dist-tag（0.0.0），且早期 bootstrap token 未撤销                                                                  | 发布收尾                      | 2026-12-02 | 用有 dist-tag 权限的账号执行 `npm dist-tag rm @hcstar/dsh-tool-manage bootstrap`；撤销不用的 token，开启“禁止 token 发布”                                                                                 |
| G-007 | GitHub 直装尚未在可访问 GitHub 的网络中实测，目前只用 `git+file://` 做过等价验证                                                         | 直装改造                      | 2026-12-02 | 在能访问 GitHub 的环境执行一次 `dsh plugin ... add "github:hstar-7/dsh-tool-manage#<commit>"`，确认不再出现 allowBuilds 提示                                                                              |
| G-009 | Agent 工具写 MCP 配置在桌面端可能撞上宿主 HMR 嵌套事务；当前 Linux 环境未复现，现返回明确的 `unavailable` 错误并引导到面板               | issue #1                      | 2026-12-02 | 在 Windows 桌面版复现并确认是否可绕过；若宿主提供脱离事务的写入 API，再让工具侧真正可写                                                                                                                   |
| G-010 | npm `next` 仍指向 0.2.0-alpha.1（预发布），比 `latest` 0.2.0 旧；清理需要 npm 登录/2FA                                                   | 0.1.3 发布收尾                | 2026-12-03 | 有 npm 权限时执行 `npm dist-tag rm @hcstar/dsh-tool-manage next`（或在下一个预发布时把 `next` 指过去），确认默认安装只走 `latest`                                                                         |
| G-011 | `issues.json` 与 `issue-settings.json` 只做进程内串行写，按 DSH 单 Host 假设；多 Host 共用同一 `DSH_HOME` 时未验证                       | issue 上报设计                | 2026-12-04 | 若出现共用场景，加跨进程文件锁，或在文档里明确不支持                                                                                                                                                      |
| G-012 | `GET /issues` 一次返回全量记录；500 条上限、单条 detail 4KB 时最坏约 2MB，未拆摘要/详情                                                  | G1 评审建议                   | 2026-12-04 | 列表明显变慢时改成摘要列表 + 按 id 取详情，再给面板加按需加载                                                                                                                                             |
| G-013 | 一键处理依赖 `ctx.get('workspaces').list.getSnapshot().items`；该快照形状只在 lab 浏览器实测过，未在窄屏/无工作区场景复验                | Phase 2 设计                  | 2026-12-04 | 在无工作区与手机宽度各跑一次；失败就退回「当前工作区」并隐藏下拉                                                                                                                                          |
| G-014 | `uiWorkspace.startSession` 的 `agentPreset` 选项来自 dsh-doc 的 API 记载，尚未验证传错 id 时的行为                                       | Phase 2 设计                  | 2026-12-04 | lab E2E 选一个非默认预设创建会话，确认落库的 preset；传错 id 时确认是否回退默认                                                                                                                           |
| G-015 | DEV 测试模式的「每个会话只提醒一次」实际是 live Agent 级 `WeakMap`；会话 resume 或插件重载后会重新提醒一次                               | DEV 测试模式设计              | 2026-12-05 | 若必须跨 resume 严格一次，需把已提醒 key 持久化到会话事件；否则保持现状并在文档写明                                                                                                                       |
| G-016 | 会话级解锁的 AI 工具面未最终拍板：动作名/参数、查询动作是否复用 `visibility_manage` 的只读查询动作、批量上限与描述截断阈值               | 会话级解锁讨论                | 2026-12-16 | 已解决 2026-12-16：固定为 `session_visibility_manage` 的 5 个动作；批量 20，隐藏描述截断 200 code points；已同步文档与测试                                                                                |
| G-017 | 工具组 `description` 的存储形状、长度上限、HTTP 路由与面板编辑入口未定                                                                   | 会话级解锁讨论                | 2026-12-16 | 已解决 2026-12-16：上限 500 字符，`groups.<id>.description`/`defaultDescription`，已加路由与面板编辑入口                                                                                                  |
| G-018 | 会话级解锁已实现单测，但 `systemPrompt.context` 动态注入、`tools/execute` 会话绑定与会话存在性对账的 DSH 接口未在隔离 profile 端到端验证 | 会话级解锁实现                | 2026-12-16 | 已解决 2026-12-16：隔离 DSH lab profile（0.3.0-rc.2，standard 预设）验证隐藏组提示、解锁后 glob 可见且提示消失、会话工具绑定、会话隔离、冷恢复保留解锁与启动孤儿对账；细节回填 docs/session-visibility.md |

## 规则

- 只追加；问题解决后把该行标记 `已解决 YYYY-MM-DD`，不删除。
- 新问题要写清“来源/日期/下一步”，没有下一步的只记事实，不要伪装成待办。
- 本文件超过 10KB 时，把已解决的行移到文末“历史”区，保留原文。

## 相关文档

- [决策记录](decisions/registry.md)
- [开发与验证](development.md)
- [发布](releasing.md)
