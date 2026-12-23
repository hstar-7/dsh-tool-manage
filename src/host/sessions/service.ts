/**
 * Session-level visibility service.
 *
 * Owns the AI-facing catalog/browse/load operations, the on-demand group
 * prompt, and the synchronous state lookup the deny compiler reads. Every
 * calculation uses the current group membership, policy, protection, and
 * session state; nothing is cached across a group or policy change.
 */
import type { InjectionVisibility } from '../../shared/contracts.ts'
import type { ProtectionConfig } from '../../shared/protection.ts'
import type {
  SessionBrowseTool,
  SessionCatalogGroup,
  SessionCatalogResult,
  SessionGroupBrowseResult,
  SessionLoadGroupResult,
  SessionLoadToolResult,
  SessionVisibilityState,
} from '../../shared/session-visibility.ts'
import {
  isMcpGroupId,
  MAX_SESSION_TOOL_ENTRIES,
  mcpGroupId,
  MCP_GROUP_PREFIX,
} from '../../shared/session-visibility.ts'
import { DEFAULT_GROUP_ID } from '../../shared/tool-groups.ts'
import type { HostContext } from '../context.ts'
import { groupDescriptionOf, mcpDescriptionOf, type ToolGroupStore } from '../groups/index.ts'
import { configuredMcpServerNames } from '../mcp-config.ts'
import { MCP_TOOL_PREFIX, resolveMcpServer } from '../mcp-tools.ts'
import { collectOtherTools } from '../other-tools.ts'
import { sessionVisibilityPublicName } from '../own-server.ts'
import { compileToolDeny, ruleVisibility, type McpPolicyController } from '../policy/index.ts'
import type { SessionVisibilityStore } from '../session-store.ts'
import { restrictableToolNames, toolDefinitions, type ToolDefinitionLike } from '../tool-registry.ts'
import { ToolError } from '../tool-kit.ts'
import {
  MAX_COMPACT_DESCRIPTION,
  truncateDescription,
  type GroupRow,
  type ToolRecord,
  type VisibilityAgent,
} from './format.ts'

/** The visibility service interface used by the Host routes/tools. */
export interface SessionVisibilityOptions {
  /** Effective group for non-MCP tools; matches the policy compiler's resolver. */
  groupOf: (tool: string) => string | undefined
  /** Runtime protection document (resolved for the registered own-server name). */
  protection: () => ProtectionConfig | undefined
  /** Definitions observed before policy masks hid restricted tools. */
  observedTools?: () => readonly ToolDefinitionLike[]
  logger?: { warn(message: string): void }
}

export class SessionVisibilityService {
  constructor(
    private readonly host: HostContext,
    private readonly policy: McpPolicyController,
    private readonly groups: ToolGroupStore,
    private readonly store: SessionVisibilityStore,
    private readonly options: SessionVisibilityOptions,
  ) {}

  /** The state read by the deny compiler and tool actions. */
  stateOf(sessionId: string): SessionVisibilityState {
    return this.store.state(sessionId)
  }

  /** One Agent's preset with the same projection-first fallback as the policy controller. */
  private presetFor(agent: VisibilityAgent | undefined): string | undefined {
    if (agent !== undefined) {
      try {
        const presets = this.host.get('agentPresets') as
          { presetForSession?(session: unknown): string | null; defaultId?: string } | undefined
        const selected = presets?.presetForSession?.(agent.session)
        if (typeof selected === 'string' && selected !== '') return selected
      } catch {
        // Fall through to the durable header.
      }
      const header = agent.session?.header?.agentPreset
      if (typeof header === 'string' && header !== '') return header
    }
    try {
      const presets = this.host.get('agentPresets') as { defaultId?: string } | undefined
      return presets?.defaultId
    } catch {
      return undefined
    }
  }

  /** The live Agent for a session, when one is still registered. */
  private liveAgent(sessionId: string): VisibilityAgent | undefined {
    try {
      const agents = this.host.get('agents') as { get?(id: string): unknown; list?(): readonly unknown[] } | undefined
      const direct = agents?.get?.(sessionId)
      if (direct !== undefined) return direct as VisibilityAgent
      return agents?.list?.().find((candidate) => (candidate as { id?: unknown })?.id === sessionId) as
        VisibilityAgent | undefined
    } catch {
      return undefined
    }
  }

  /** Server names this Host currently knows about, used to resolve MCP public names. */
  private knownMcpServers(): string[] {
    const names = new Set<string>(Object.keys(this.policy.current().mcp))
    try {
      for (const name of configuredMcpServerNames(this.host)) names.add(name)
    } catch {
      // Policy keys remain the usable set.
    }
    return [...names]
  }

  /**
   * All tools with their effective group. Non-MCP tools come from the
   * collector; MCP tools come from the global registry plus the observed
   * catalog, which retains metadata after an Agent's mask hides them.
   */
  private inventory(): ToolRecord[] {
    const knownServers = this.knownMcpServers()
    const map = new Map<string, ToolRecord>()
    const add = (name: string, description: string, parameters: Record<string, unknown>, mcp: boolean): void => {
      if (name === 'run_code' || map.has(name)) return
      if (mcp) {
        if (!name.startsWith(MCP_TOOL_PREFIX)) return
        const server = resolveMcpServer(name, knownServers)
        if (server === undefined) return
        map.set(name, { name, description, parameters, group: mcpGroupId(server) })
        return
      }
      map.set(name, {
        name,
        description,
        parameters,
        group: this.options.groupOf(name) ?? DEFAULT_GROUP_ID,
      })
    }
    const collected = collectOtherTools(this.host)
    for (const tool of collected.tools) add(tool.name, tool.description, tool.parameters, false)
    try {
      for (const tool of toolDefinitions(this.host.get('tools'))) {
        add(tool.name, tool.description, tool.parameters, tool.name.startsWith(MCP_TOOL_PREFIX))
      }
    } catch {
      // The global registry is optional; the collector and observed cache still ran.
    }
    try {
      for (const tool of this.options.observedTools?.() ?? []) {
        add(tool.name, tool.description, tool.parameters, tool.name.startsWith(MCP_TOOL_PREFIX))
      }
    } catch {
      // Keep whatever inventory was already collected.
    }
    return [...map.values()]
  }

  /**
   * Names the Agent can actually see or hide. When the registry does not expose
   * per-Agent restrictable names, treat every collected inventory name as
   * available (the same global fallback the deny compiler uses).
   */
  private availableFor(agent: VisibilityAgent | undefined): Set<string> | undefined {
    const tools = agent?.ctx?.tools
    if (tools === undefined) return undefined
    try {
      const restrictable = restrictableToolNames(tools, agent)
      if (restrictable === undefined) return undefined
      const names = new Set<string>(restrictable)
      for (const definition of toolDefinitions(tools, agent)) names.add(definition.name)
      return names
    } catch {
      return undefined
    }
  }

  private deniedFor(sessionId: string, agent: VisibilityAgent | undefined, names: readonly string[]): Set<string> {
    const knownServers = this.knownMcpServers()
    const denied = compileToolDeny(this.policy.current(), this.presetFor(agent), names, {
      groupOf: this.options.groupOf,
      protection: this.options.protection(),
      session: this.store.state(sessionId),
      mcpServerOf: (name) => resolveMcpServer(name, knownServers),
    })
    return new Set(denied)
  }

  private groupRows(agent: VisibilityAgent | undefined, inventory: readonly ToolRecord[]): GroupRow[] {
    const document = this.groups.current()
    const available = this.availableFor(agent)
    const membersOf = (id: string): string[] =>
      inventory
        .filter((tool) => tool.group === id && (available === undefined || available.has(tool.name)))
        .map((tool) => tool.name)
        .sort((left, right) => left.localeCompare(right))
    const rows: GroupRow[] = []
    const defaultDescription = groupDescriptionOf(document, DEFAULT_GROUP_ID)
    rows.push({
      id: DEFAULT_GROUP_ID,
      name: DEFAULT_GROUP_ID,
      ...(defaultDescription === undefined ? {} : { description: defaultDescription }),
      builtin: true,
      members: membersOf(DEFAULT_GROUP_ID),
      mcp: false,
    })
    const custom = Object.entries(document.groups).sort((left, right) => left[1].name.localeCompare(right[1].name))
    for (const [id, record] of custom) {
      rows.push({
        id,
        name: record.name,
        ...(record.description === undefined ? {} : { description: record.description }),
        builtin: false,
        members: membersOf(id),
        mcp: false,
      })
    }
    const mcpMembers = new Map<string, string[]>()
    for (const tool of inventory) {
      if (!isMcpGroupId(tool.group)) continue
      const members = mcpMembers.get(tool.group) ?? []
      if (available === undefined || available.has(tool.name)) members.push(tool.name)
      mcpMembers.set(tool.group, members)
    }
    for (const [id, members] of [...mcpMembers.entries()].sort((left, right) => left[0].localeCompare(right[0]))) {
      const server = id.slice(MCP_GROUP_PREFIX.length)
      const description = mcpDescriptionOf(document, server)
      rows.push({
        id,
        name: server,
        ...(description === undefined ? {} : { description }),
        builtin: false,
        members: members.sort((left, right) => left.localeCompare(right)),
        mcp: true,
      })
    }
    return rows
  }

  /** Tool-side visibility of one group for the Agent's preset. */
  private visibilityOf(row: GroupRow, agent: VisibilityAgent | undefined): InjectionVisibility {
    const preset = this.presetFor(agent)
    if (row.mcp) {
      const server = row.id.slice(MCP_GROUP_PREFIX.length)
      return ruleVisibility(this.policy.current().mcp[server], preset)
    }
    return ruleVisibility(this.policy.current().toolGroups[row.id], preset)
  }

  private isNeverProtected(tool: string, group: string): boolean {
    const protection = this.options.protection()
    if (protection?.tools[tool]?.injection === 'never') return true
    return protection?.groups[group]?.injection === 'never'
  }

  private isAlwaysProtected(tool: string, group: string): boolean {
    const protection = this.options.protection()
    if (protection?.tools[tool]?.injection === 'always') return true
    return protection?.groups[group]?.injection === 'always'
  }

  private cleanState(sessionId: string, state: SessionVisibilityState): SessionVisibilityState {
    const document = this.groups.current()
    const inventory = this.inventory()
    const validGroups = new Set([DEFAULT_GROUP_ID, ...Object.keys(document.groups)])
    for (const tool of inventory) {
      if (isMcpGroupId(tool.group)) validGroups.add(tool.group)
    }
    const validTools = new Set(inventory.map((tool) => tool.name))
    const unlockedGroups = [...new Set(state.unlockedGroups)].filter((id) => validGroups.has(id)).sort()
    const unlockedTools = [...new Set(state.unlockedTools)].filter((name) => validTools.has(name)).sort()
    if (unlockedGroups.length > MAX_SESSION_TOOL_ENTRIES || unlockedTools.length > MAX_SESSION_TOOL_ENTRIES) {
      throw new ToolError('limit', `每个会话最多解锁 ${String(MAX_SESSION_TOOL_ENTRIES)} 个组和工具`)
    }
    return { version: 1, unlockedGroups, unlockedTools }
  }

  private async persist(sessionId: string, state: SessionVisibilityState): Promise<void> {
    try {
      await this.store.set(sessionId, state)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new ToolError('read_only', message)
    }
    this.policy.reapply()
  }

  /** Hidden-loadable members of an on-demand group that are still denied. */
  private hiddenLoadable(sessionId: string, agent: VisibilityAgent | undefined, row: GroupRow): string[] {
    if (row.members.length === 0) return []
    const denied = this.deniedFor(sessionId, agent, row.members)
    return row.members.filter((name) => denied.has(name) && !this.isNeverProtected(name, row.id))
  }

  /** List on-demand hidden groups as a group-level catalog (no tool expansion). */
  catalog(sessionId: string, agent?: VisibilityAgent): SessionCatalogResult {
    const resolvedAgent = agent ?? this.liveAgent(sessionId)
    const inventory = this.inventory()
    const rows = this.groupRows(resolvedAgent, inventory)
    const state = this.store.state(sessionId)
    const groups: SessionCatalogGroup[] = []
    for (const row of rows) {
      if (this.visibilityOf(row, resolvedAgent) !== 'on-demand') continue
      if (state.unlockedGroups.includes(row.id)) continue
      const hidden = this.hiddenLoadable(sessionId, resolvedAgent, row)
      if (hidden.length === 0) continue
      groups.push({
        id: row.id,
        name: row.name,
        ...(row.description === undefined ? {} : { description: row.description }),
        toolCount: hidden.length,
      })
    }
    return { groups }
  }

  /** Browse one group's tool names plus compact descriptions. */
  browse(sessionId: string, groupIdInput: string, agent?: VisibilityAgent): SessionGroupBrowseResult {
    const groupId = groupIdInput.trim()
    const resolvedAgent = agent ?? this.liveAgent(sessionId)
    const inventory = this.inventory()
    const row = this.groupRows(resolvedAgent, inventory).find((candidate) => candidate.id === groupId)
    if (row === undefined) throw new ToolError('not_found', `unknown tool group "${groupId}"`)
    const visibility = this.visibilityOf(row, resolvedAgent)
    if (visibility === 'off') throw new ToolError('not_found', `unknown tool group "${groupId}"`)
    const denied = this.deniedFor(sessionId, resolvedAgent, row.members)
    const byName = new Map(inventory.map((tool) => [tool.name, tool]))
    const tools: SessionBrowseTool[] = row.members.map((name) => {
      const description = byName.get(name)?.description ?? ''
      const truncated = truncateDescription(description)
      return {
        name,
        description: truncated.text,
        ...(truncated.truncated ? { descriptionTruncated: true } : {}),
        visible: !denied.has(name),
      }
    })
    return {
      groupId: row.id,
      name: row.name,
      ...(row.description === undefined ? {} : { description: row.description }),
      visibility,
      tools,
    }
  }

  /** Load one on-demand group for this session. */
  async load(sessionId: string, groupIdInput: string, agent?: VisibilityAgent): Promise<SessionLoadGroupResult> {
    const groupId = groupIdInput.trim()
    if (this.options.protection() === undefined) {
      throw new ToolError('read_only', '保护配置不可用，不能写入会话解锁')
    }
    const resolvedAgent = agent ?? this.liveAgent(sessionId)
    const inventory = this.inventory()
    const row = this.groupRows(resolvedAgent, inventory).find((candidate) => candidate.id === groupId)
    if (row === undefined) throw new ToolError('not_found', `unknown tool group "${groupId}"`)
    const visibility = this.visibilityOf(row, resolvedAgent)
    if (visibility === 'off') throw new ToolError('not_found', `unknown tool group "${groupId}"`)
    const current = this.store.state(sessionId)
    if (visibility === 'visible') {
      return { groupId, unlockedGroups: current.unlockedGroups, alreadyVisible: true }
    }
    if (this.options.protection()?.groups[groupId]?.injection === 'never') {
      throw new ToolError('protected', `工具组 "${groupId}" 受保护，不能解锁`)
    }
    const next = this.cleanState(sessionId, {
      version: 1,
      unlockedGroups: [...current.unlockedGroups, groupId],
      unlockedTools: current.unlockedTools,
    })
    await this.persist(sessionId, next)
    return { groupId, unlockedGroups: next.unlockedGroups }
  }

  /** Load one on-demand tool (including one MCP tool) for this session. */
  async loadTool(sessionId: string, toolInput: string, agent?: VisibilityAgent): Promise<SessionLoadToolResult> {
    const tool = toolInput.trim()
    if (this.options.protection() === undefined) {
      throw new ToolError('read_only', '保护配置不可用，不能写入会话解锁')
    }
    const resolvedAgent = agent ?? this.liveAgent(sessionId)
    const inventory = this.inventory()
    const record = inventory.find((candidate) => candidate.name === tool)
    if (record === undefined) throw new ToolError('not_found', `unknown tool "${tool}"`)
    const row = this.groupRows(resolvedAgent, inventory).find((candidate) => candidate.id === record.group)
    const visibility: InjectionVisibility = row === undefined ? 'visible' : this.visibilityOf(row, resolvedAgent)
    if (visibility === 'off') throw new ToolError('not_found', `unknown tool "${tool}"`)
    const current = this.store.state(sessionId)
    if (visibility === 'visible' || this.isAlwaysProtected(tool, record.group)) {
      return { tool, unlockedTools: current.unlockedTools, alreadyVisible: true }
    }
    if (this.isNeverProtected(tool, record.group)) {
      throw new ToolError('protected', `工具 "${tool}" 受保护，不能解锁`)
    }
    const next = this.cleanState(sessionId, {
      version: 1,
      unlockedGroups: current.unlockedGroups,
      unlockedTools: [...current.unlockedTools, tool],
    })
    await this.persist(sessionId, next)
    return { tool, unlockedTools: next.unlockedTools }
  }

  /** Build the dynamic system-prompt context: only on-demand hidden groups. */
  promptText(agent?: VisibilityAgent): string {
    const sessionId = agent?.id
    if (sessionId === undefined) return ''
    if (this.options.protection() === undefined) return ''
    const toolName = sessionVisibilityPublicName()
    if (toolName === undefined) return ''
    const catalog = this.catalog(sessionId, agent).groups
    if (catalog.length === 0) return ''
    const header = `## 当前会话按需工具组\n` + `以下隐藏工具组可通过 ${toolName} 按需加载（仅对本会话有效）：`
    const blocks = catalog.map((group) => {
      const description =
        group.description === undefined || group.description === ''
          ? ''
          : `：${truncateDescription(group.description, MAX_COMPACT_DESCRIPTION).text}`
      return `- ${group.name}${group.name === group.id ? '' : `（${group.id}）`}${description}（${String(group.toolCount)} 个工具）`
    })
    const footer =
      `使用 ${toolName} 的 browse 查看组内工具，load 加载整个组，load_tool 加载单个工具；` +
      `已可见或完全不可见的组不会列在这里。`
    return [header, ...blocks, footer].join('\n')
  }

  /** Reconcile sidecars with all known sessions when the Host exposes the query service. */
  async reconcileSessions(): Promise<void> {
    const query = this.host.get('sessionQuery') as
      { listSessions?(signal?: AbortSignal): Promise<readonly { header?: { id?: unknown } }[]> } | undefined
    if (query?.listSessions === undefined) return
    const records = await query.listSessions()
    const existing = new Set<string>()
    for (const record of records) {
      if (typeof record.header?.id === 'string' && record.header.id !== '') existing.add(record.header.id)
    }
    const sessions = this.host.get('sessions') as { list?(): readonly { id?: unknown }[] } | undefined
    for (const session of sessions?.list?.() ?? []) {
      if (typeof session.id === 'string') existing.add(session.id)
    }
    const agents = this.host.get('agents') as { list?(): readonly { id?: unknown }[] } | undefined
    for (const agent of agents?.list?.() ?? []) {
      if (typeof agent.id === 'string') existing.add(agent.id)
    }
    await this.store.reconcile(existing)
  }
}
