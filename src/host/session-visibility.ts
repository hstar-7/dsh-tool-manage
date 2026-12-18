/**
 * Session-level visibility service.
 *
 * Owns the AI-facing list/query/unlock operations, the hidden-group prompt,
 * and the synchronous state lookup the deny compiler reads. Every calculation
 * uses the current group membership, policy, protection, and session state;
 * nothing is cached across a group or policy change.
 */
import type { ProtectionConfig } from '../shared/protection.js'
import type {
  SessionGroupSummary,
  SessionGroupToolsResult,
  SessionToolDetail,
  SessionToolsResult,
  SessionVisibilityState,
} from '../shared/session-visibility.js'
import { isMcpGroupId, MAX_SESSION_TOOL_ENTRIES, mcpGroupId, MCP_GROUP_PREFIX } from '../shared/session-visibility.js'
import { DEFAULT_GROUP_ID } from '../shared/tool-groups.js'
import type { HostContext } from './context.js'
import { configuredMcpServerNames } from './mcp-config.js'
import { MCP_TOOL_PREFIX, resolveMcpServer } from './mcp-tools.js'
import { collectOtherTools } from './other-tools.js'
import { compileToolDeny, type McpPolicyController } from './policy.js'
import { sessionVisibilityPublicName } from './own-server.js'
import type { SessionVisibilityStore } from './session-store.js'
import { groupDescriptionOf, mcpDescriptionOf, type ToolGroupStore } from './tool-groups.js'
import { restrictableToolNames, toolDefinitions, type ToolDefinitionLike } from './tool-registry.js'
import { ToolError } from './tool-kit.js'

/** How many hidden tools one group may list in the system prompt. */
export const MAX_PROMPT_GROUP_TOOLS = 12
/** Total code-point budget for the hidden-group system prompt. */
export const MAX_PROMPT_TEXT = 4000
/** Code points kept from a tool or group description in compact output. */
export const MAX_COMPACT_DESCRIPTION = 200
/** Batch limit for the `tools` action. */
export const MAX_TOOL_LOOKUP = 20

/** The Agent shape visibility calculations need. */
export interface VisibilityAgent {
  id: string
  session?: { header?: { agentPreset?: string } }
  ctx?: { tools?: unknown }
}

interface ToolRecord {
  name: string
  description: string
  parameters: Record<string, unknown>
  group: string
}

interface GroupRow {
  id: string
  name: string
  description?: string
  builtin: boolean
  members: string[]
  unlocked: boolean
}

/** Truncate text to a code-point budget, adding an ellipsis when shortened. */
export function truncateDescription(text: string, max = MAX_COMPACT_DESCRIPTION): { text: string; truncated: boolean } {
  const chars = Array.from(text)
  if (chars.length <= max) return { text, truncated: false }
  return { text: `${chars.slice(0, Math.max(0, max - 1)).join('')}…`, truncated: true }
}

function codePointLength(text: string): number {
  return Array.from(text).length
}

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

  private groupRows(
    sessionId: string,
    agent: VisibilityAgent | undefined,
    inventory: readonly ToolRecord[],
  ): GroupRow[] {
    const document = this.groups.current()
    const available = this.availableFor(agent)
    const state = this.store.state(sessionId)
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
      unlocked: state.unlockedGroups.includes(DEFAULT_GROUP_ID),
    })
    const custom = Object.entries(document.groups).sort((left, right) => left[1].name.localeCompare(right[1].name))
    for (const [id, record] of custom) {
      rows.push({
        id,
        name: record.name,
        ...(record.description === undefined ? {} : { description: record.description }),
        builtin: false,
        members: membersOf(id),
        unlocked: state.unlockedGroups.includes(id),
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
        unlocked: state.unlockedGroups.includes(id),
      })
    }
    return rows
  }

  private isNeverProtected(tool: string, group: string): boolean {
    const protection = this.options.protection()
    if (protection?.tools[tool]?.injection === 'never') return true
    return protection?.groups[group]?.injection === 'never'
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

  /** List all tool groups with their current session unlock flag. */
  list(sessionId: string, agent?: VisibilityAgent): SessionGroupSummary[] {
    const resolvedAgent = agent ?? this.liveAgent(sessionId)
    const inventory = this.inventory()
    const state = this.store.state(sessionId)
    return this.groupRows(sessionId, resolvedAgent, inventory).map((row) => ({
      id: row.id,
      name: row.name,
      ...(row.description === undefined ? {} : { description: row.description }),
      toolCount: row.members.length,
      unlocked: state.unlockedGroups.includes(row.id),
    }))
  }

  /** Query one group: visible tools are names only, hidden tools carry compact descriptions. */
  groupTools(sessionId: string, groupId: string, agent?: VisibilityAgent): SessionGroupToolsResult {
    const resolvedAgent = agent ?? this.liveAgent(sessionId)
    const inventory = this.inventory()
    const row = this.groupRows(sessionId, resolvedAgent, inventory).find((candidate) => candidate.id === groupId)
    if (row === undefined) throw new ToolError('not_found', `unknown tool group "${groupId}"`)
    const byName = new Map(inventory.map((tool) => [tool.name, tool]))
    const denied = this.deniedFor(
      sessionId,
      resolvedAgent,
      inventory.map((tool) => tool.name),
    )
    const visible = row.members.filter((name) => !denied.has(name)).map((name) => ({ name }))
    const hidden = row.members
      .filter((name) => denied.has(name))
      .map((name) => {
        const description = byName.get(name)?.description ?? ''
        const truncated = truncateDescription(description)
        return {
          name,
          description: truncated.text,
          ...(truncated.truncated ? { descriptionTruncated: true } : {}),
        }
      })
    return {
      groupId: row.id,
      name: row.name,
      ...(row.description === undefined ? {} : { description: row.description }),
      unlocked: row.unlocked,
      visible,
      hidden,
    }
  }

  /** Query full metadata for a batch of tools; unknown names go to `missing`. */
  tools(sessionId: string, names: readonly string[], agent?: VisibilityAgent): SessionToolsResult {
    if (names.length > MAX_TOOL_LOOKUP) {
      throw new ToolError('invalid_argument', `names may contain at most ${String(MAX_TOOL_LOOKUP)} tools`)
    }
    const resolvedAgent = agent ?? this.liveAgent(sessionId)
    const inventory = this.inventory()
    const byName = new Map(inventory.map((tool) => [tool.name, tool]))
    const available = this.availableFor(resolvedAgent)
    const denied = this.deniedFor(
      sessionId,
      resolvedAgent,
      inventory.map((tool) => tool.name),
    )
    const seen = new Set<string>()
    const tools: SessionToolDetail[] = []
    const missing: string[] = []
    for (const rawName of names) {
      const name = rawName.trim()
      if (name === '' || seen.has(name)) continue
      seen.add(name)
      const record = byName.get(name)
      if (record === undefined) {
        missing.push(name)
        continue
      }
      const visible = (available === undefined || available.has(name)) && !denied.has(name)
      tools.push({
        name: record.name,
        description: record.description,
        parameters: record.parameters,
        group: record.group,
        visible,
      })
    }
    return { tools, missing }
  }

  /** Unlock one tool group or MCP server group for this session. */
  async unlockGroup(
    sessionId: string,
    groupIdInput: string,
    agent?: VisibilityAgent,
  ): Promise<{ groupId: string; unlockedGroups: string[] }> {
    const groupId = groupIdInput.trim()
    if (this.options.protection() === undefined) {
      throw new ToolError('read_only', '保护配置不可用，不能写入会话解锁')
    }
    const inventory = this.inventory()
    const row = this.groupRows(sessionId, agent ?? this.liveAgent(sessionId), inventory).find(
      (candidate) => candidate.id === groupId,
    )
    if (row === undefined) throw new ToolError('not_found', `unknown tool group "${groupId}"`)
    if (this.options.protection()?.groups[groupId]?.injection === 'never') {
      throw new ToolError('protected', `工具组 "${groupId}" 受保护，不能解锁`)
    }
    const current = this.store.state(sessionId)
    const next = this.cleanState(sessionId, {
      version: 1,
      unlockedGroups: [...current.unlockedGroups, groupId],
      unlockedTools: current.unlockedTools,
    })
    await this.persist(sessionId, next)
    return { groupId, unlockedGroups: next.unlockedGroups }
  }

  /** Unlock one tool (including a single MCP tool) for this session. */
  async unlockTool(sessionId: string, toolInput: string): Promise<{ tool: string; unlockedTools: string[] }> {
    const tool = toolInput.trim()
    if (this.options.protection() === undefined) {
      throw new ToolError('read_only', '保护配置不可用，不能写入会话解锁')
    }
    const record = this.inventory().find((candidate) => candidate.name === tool)
    if (record === undefined) throw new ToolError('not_found', `unknown tool "${tool}"`)
    if (this.isNeverProtected(tool, record.group)) {
      throw new ToolError('protected', `工具 "${tool}" 受保护，不能解锁`)
    }
    const current = this.store.state(sessionId)
    const next = this.cleanState(sessionId, {
      version: 1,
      unlockedGroups: current.unlockedGroups,
      unlockedTools: [...current.unlockedTools, tool],
    })
    await this.persist(sessionId, next)
    return { tool, unlockedTools: next.unlockedTools }
  }

  /** Build the dynamic system-prompt context: only hidden, unlockable groups. */
  promptText(agent?: VisibilityAgent): string {
    const sessionId = agent?.id
    if (sessionId === undefined) return ''
    if (this.options.protection() === undefined) return ''
    const toolName = sessionVisibilityPublicName()
    if (toolName === undefined) return ''
    const inventory = this.inventory()
    const byName = new Map(inventory.map((tool) => [tool.name, tool]))
    const rows = this.groupRows(sessionId, agent, inventory)
    const denied = this.deniedFor(
      sessionId,
      agent,
      inventory.map((tool) => tool.name),
    )
    const hiddenGroups = rows
      .map((row) => ({
        row,
        tools: row.members
          .filter((name) => denied.has(name) && !this.isNeverProtected(name, row.id))
          .map((name) => ({ name, description: byName.get(name)?.description ?? '' })),
      }))
      .filter((entry) => entry.tools.length > 0)
    if (hiddenGroups.length === 0) return ''
    const header =
      `## 当前会话隐藏的工具组\n` +
      `当前有 ${String(hiddenGroups.length)} 个隐藏工具组可通过 ${toolName} 临时解锁（仅对本会话有效）。` +
      `使用 ${toolName} 的 group_tools 查询组内工具，unlock_group 或 unlock_tool 解锁；已可见的组不会列在这里。`
    const blocks: string[] = [header]
    let shownGroups = 0
    for (const entry of hiddenGroups) {
      const { row, tools } = entry
      const description = row.description === undefined ? '' : truncateDescription(row.description).text
      const lines: string[] = [
        `- ${row.name}${row.name === row.id ? '' : `（${row.id}）`}${description === '' ? '' : `：${description}`}`,
        '  隐藏工具：',
      ]
      for (const tool of tools.slice(0, MAX_PROMPT_GROUP_TOOLS)) {
        const toolDescription = truncateDescription(tool.description).text
        lines.push(`  - ${tool.name}${toolDescription === '' ? '' : `：${toolDescription}`}`)
      }
      if (tools.length > MAX_PROMPT_GROUP_TOOLS) {
        lines.push(
          `  另有 ${String(tools.length - MAX_PROMPT_GROUP_TOOLS)} 个隐藏工具未列出，可使用 ${toolName} 的 group_tools 查询。`,
        )
      }
      const block = lines.join('\n')
      const candidate = [...blocks, block].join('\n')
      if (codePointLength(candidate) > MAX_PROMPT_TEXT) break
      blocks.push(block)
      shownGroups++
    }
    const omitted = hiddenGroups.length - shownGroups
    let text = blocks.join('\n')
    if (omitted > 0) {
      const note = `\n（受总长度限制，另有 ${String(omitted)} 个隐藏组未列出，可使用 ${toolName} 查询。）`
      while (blocks.length > 1 && codePointLength(text + note) > MAX_PROMPT_TEXT) {
        blocks.pop()
        text = blocks.join('\n')
      }
      if (codePointLength(text + note) <= MAX_PROMPT_TEXT) text += note
    }
    const chars = Array.from(text)
    return chars.length <= MAX_PROMPT_TEXT ? text : `${chars.slice(0, MAX_PROMPT_TEXT - 1).join('')}…`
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

/** One assembled prompt's context shape (the Agent is added by dsh-agent). */
export interface PromptAssembleContextLike {
  agent?: unknown
  session?: { id?: string }
}

/** Register the dynamic hidden-group prompt context. */
export function attachSessionVisibilityPrompt(ctx: HostContext, service: SessionVisibilityService): void {
  ctx.inject(['systemPrompt'], (child) => {
    const prompt = child.systemPrompt
    if (prompt === undefined) return
    child.effect(
      () =>
        prompt.context({
          name: 'dsh-tool-manage:hidden-tool-groups',
          order: 300,
          interpolate: false,
          required: true,
          text: (context) => {
            const agent = context.agent as VisibilityAgent | undefined
            const sessionId = agent?.id ?? context.session?.id
            if (sessionId === undefined) return ''
            // Keep the original Agent object: DSH keys scoped tool layers by
            // object identity, so a copy would read the wrong (empty) scope.
            const target: VisibilityAgent = agent === undefined ? { id: sessionId } : agent
            return service.promptText(target)
          },
        }),
      'dsh-tool-manage: hidden tool groups prompt',
    )
  })
}
