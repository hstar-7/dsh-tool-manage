/**
 * Injection policy for MCP servers and skills.
 *
 * DSH keeps one registry per scope chain (global -> preset -> agent). A third
 * party cannot move another plugin's registration, but it can narrow what one
 * live Agent inherits: `agent.ctx.tools.restrict({ deny })` masks global tools,
 * and a same-name `agent.ctx.skills.register(...)` shadow with both invocation
 * flags off removes a skill from that Agent's model catalog. This module owns
 * the document and the per-Agent application.
 *
 * Version 5 carries only the injection rules: each MCP server and each skill
 * declares a default plus per-preset overrides, edited beside that resource.
 * The older preset-wide tool/skill mask lists are gone with the preset page.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname } from 'node:path'

import type { InjectionPolicy, McpInjectionRule, PolicyStatusInfo } from '../shared/contracts.js'
import type { ProtectionConfig, ProtectionStatusInfo } from '../shared/protection.js'
import type { SessionToolUnlock } from '../shared/session-visibility.js'
import { isMcpGroupId, mcpGroupId, MCP_GROUP_PREFIX } from '../shared/session-visibility.js'
import { LEGACY_SERVER_NAME, SERVER_NAME } from '../shared/identity.js'
import { MCP_SERVER_NAME } from '../shared/mcp.js'
import { configuredMcpServerNames } from './mcp-config.js'
import { resolveMcpServer } from './mcp-tools.js'
import { statePath } from './state.js'
import {
  restrictableToolNames,
  toolDefinitions,
  type ToolDefinitionLike,
  type ToolRegistryFace,
} from './tool-registry.js'

/** The one policy document version this build writes. */
export const POLICY_VERSION = 6
/** Preset ids stay readable and bounded; they are session-facing identities. */
const PRESET_ID_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/
/** Bound the document so a broken client cannot make it enormous. */
const MAX_PRESETS = 200
const MAX_MCP_SERVERS = 200
/** Skill names follow kebab-case; the policy key is the same identity. */
const SKILL_INJECTION_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
/** Icon glyphs stay short; count code points so emoji fit. */
const MAX_ICON_CODE_POINTS = 8
/** Tool-group ids match the group document; `default` is virtual but valid. */
const TOOL_GROUP_KEY = /^[a-z0-9][a-z0-9_-]{0,63}$/

/** Whether an error is a missing file rather than a broken one. */
function isNotFound(error: unknown): boolean {
  return typeof error === 'object' && error !== null && Reflect.get(error, 'code') === 'ENOENT'
}

/** A short error message without a stack. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** The skill surface one Agent exposes to the mask. */
export interface PolicySkill {
  name: string
  description: string
  invocation?: { modelInvocable?: boolean }
}

/** The Agent surface the policy reads and narrows. */
export interface PolicyAgent {
  id: string
  session: { header: { agentPreset?: string } }
  ctx: {
    tools?: ToolRegistryFace
    skills?: {
      list(options: { scope?: unknown; cwd?: string }): Promise<readonly PolicySkill[]>
      register(skill: {
        name: string
        description: string
        content: string
        source: string
        invocation: { modelInvocable: boolean; userInvocable: boolean }
      }): () => void
    }
  }
}

/** The preset registry face used to read a Session's committed selection. */
interface PresetRegistry {
  readonly defaultId?: string
  presetForSession?(session: unknown): string | null
}

/** The Host services the policy uses. */
export interface PolicyHost {
  on(event: string, listener: (...args: unknown[]) => void): () => void
  get(name: string): unknown
  logger?: { warn(message: string): void }
}

/** Resolve the policy file under `$DSH_HOME`. */
export function policyPath(environment: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  return statePath('policy.json', environment, home)
}

/** A document with no narrowing: every preset sees everything. */
export function emptyPolicy(): InjectionPolicy {
  return { version: POLICY_VERSION, mcp: {}, skillInjection: {}, toolGroups: {}, icons: {} }
}

/** Validate the per-MCP injection map. */
function normalizeMcpInjection(raw: unknown): Record<string, McpInjectionRule> {
  if (raw === undefined || raw === null) return {}
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('policy: "mcp" must be an object')
  const entries = Object.entries(raw as Record<string, unknown>)
  if (entries.length > MAX_MCP_SERVERS) throw new Error('policy: too many MCP servers')
  const out: Record<string, McpInjectionRule> = {}
  for (const [server, value] of entries) {
    if (!MCP_SERVER_NAME.test(server)) throw new Error(`policy: invalid MCP server name "${server}"`)
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error(`policy: MCP server "${server}" must be an object`)
    }
    const record = value as Record<string, unknown>
    const fallback = record['default']
    if (fallback !== undefined && typeof fallback !== 'boolean') {
      throw new Error(`policy: MCP server "${server}" default must be a boolean`)
    }
    const presets: Record<string, boolean> = {}
    const rawPresets = record['presets']
    if (rawPresets !== undefined && rawPresets !== null) {
      if (typeof rawPresets !== 'object' || Array.isArray(rawPresets)) {
        throw new Error(`policy: MCP server "${server}" presets must be an object`)
      }
      const presetEntries = Object.entries(rawPresets as Record<string, unknown>)
      if (presetEntries.length > MAX_PRESETS) throw new Error(`policy: MCP server "${server}" has too many presets`)
      for (const [presetId, enabled] of presetEntries) {
        if (!PRESET_ID_PATTERN.test(presetId)) {
          throw new Error(`policy: invalid preset id "${presetId}" on MCP server "${server}"`)
        }
        if (typeof enabled !== 'boolean') {
          throw new Error(`policy: MCP server "${server}" preset "${presetId}" must be a boolean`)
        }
        presets[presetId] = enabled
      }
    }
    out[server] = { default: fallback ?? true, presets }
  }
  return out
}

/** Validate the per-tool-group injection map. */
function normalizeToolGroupInjection(raw: unknown): Record<string, McpInjectionRule> {
  if (raw === undefined || raw === null) return {}
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('policy: "toolGroups" must be an object')
  const entries = Object.entries(raw as Record<string, unknown>)
  if (entries.length > MAX_MCP_SERVERS) throw new Error('policy: too many tool groups')
  const out: Record<string, McpInjectionRule> = {}
  for (const [group, value] of entries) {
    if (!TOOL_GROUP_KEY.test(group)) throw new Error(`policy: invalid tool group id "${group}"`)
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error(`policy: tool group "${group}" must be an object`)
    }
    const record = value as Record<string, unknown>
    const fallback = record['default']
    if (fallback !== undefined && typeof fallback !== 'boolean') {
      throw new Error(`policy: tool group "${group}" default must be a boolean`)
    }
    const presets: Record<string, boolean> = {}
    const rawPresets = record['presets']
    if (rawPresets !== undefined && rawPresets !== null) {
      if (typeof rawPresets !== 'object' || Array.isArray(rawPresets)) {
        throw new Error(`policy: tool group "${group}" presets must be an object`)
      }
      for (const [presetId, enabled] of Object.entries(rawPresets as Record<string, unknown>)) {
        if (!PRESET_ID_PATTERN.test(presetId)) {
          throw new Error(`policy: invalid preset id "${presetId}" on tool group "${group}"`)
        }
        if (typeof enabled !== 'boolean') {
          throw new Error(`policy: tool group "${group}" preset "${presetId}" must be a boolean`)
        }
        presets[presetId] = enabled
      }
    }
    out[group] = { default: fallback ?? true, presets }
  }
  return out
}

/** Validate the optional per-server text glyph map. */
function normalizeIcons(raw: unknown): Record<string, string> {
  if (raw === undefined || raw === null) return {}
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('policy: "icons" must be an object')
  const entries = Object.entries(raw as Record<string, unknown>)
  if (entries.length > MAX_MCP_SERVERS) throw new Error('policy: too many MCP icons')
  const out: Record<string, string> = {}
  for (const [server, value] of entries) {
    if (!MCP_SERVER_NAME.test(server)) throw new Error(`policy: invalid MCP server name "${server}"`)
    if (typeof value !== 'string') throw new Error(`policy: MCP icon "${server}" must be a string`)
    const glyph = value.trim()
    if (glyph === '') continue
    if (Array.from(glyph).length > MAX_ICON_CODE_POINTS) {
      throw new Error(`policy: MCP icon "${server}" is too long`)
    }
    out[server] = glyph
  }
  return out
}

/** Validate the per-skill injection map. */
function normalizeSkillInjection(raw: unknown): Record<string, McpInjectionRule> {
  if (raw === undefined || raw === null) return {}
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('policy: "skillInjection" must be an object')
  const entries = Object.entries(raw as Record<string, unknown>)
  if (entries.length > MAX_MCP_SERVERS) throw new Error('policy: too many skill injection rules')
  const out: Record<string, McpInjectionRule> = {}
  for (const [skill, value] of entries) {
    if (!SKILL_INJECTION_NAME.test(skill)) throw new Error(`policy: invalid skill name "${skill}"`)
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error(`policy: skill "${skill}" must be an object`)
    }
    const record = value as Record<string, unknown>
    const fallback = record['default']
    if (fallback !== undefined && typeof fallback !== 'boolean') {
      throw new Error(`policy: skill "${skill}" default must be a boolean`)
    }
    const presets: Record<string, boolean> = {}
    const rawPresets = record['presets']
    if (rawPresets !== undefined && rawPresets !== null) {
      if (typeof rawPresets !== 'object' || Array.isArray(rawPresets)) {
        throw new Error(`policy: skill "${skill}" presets must be an object`)
      }
      for (const [presetId, enabled] of Object.entries(rawPresets as Record<string, unknown>)) {
        if (!PRESET_ID_PATTERN.test(presetId))
          throw new Error(`policy: invalid preset id "${presetId}" on skill "${skill}"`)
        if (typeof enabled !== 'boolean')
          throw new Error(`policy: skill "${skill}" preset "${presetId}" must be a boolean`)
        presets[presetId] = enabled
      }
    }
    out[skill] = { default: fallback ?? true, presets }
  }
  return out
}

/** Validate and copy a whole policy document, accepting every shipped version. */
export function normalizePolicy(input: unknown): InjectionPolicy {
  if (typeof input !== 'object' || input === null) throw new Error('policy: expected an object')
  const record = input as Record<string, unknown>
  const version = record['version'] ?? POLICY_VERSION
  if (version !== 1 && version !== 3 && version !== 4 && version !== 5 && version !== POLICY_VERSION) {
    throw new Error(`policy: unsupported version ${String(version)}`)
  }
  // Versions before 4 kept the injection maps elsewhere; the preset masks they
  // also carried have no replacement, so a migration simply drops them.
  const carriesInjection = version === 4 || version === 5 || version === POLICY_VERSION
  const mcp = carriesInjection ? normalizeMcpInjection(record['mcp']) : {}
  const skillInjection = carriesInjection ? normalizeSkillInjection(record['skillInjection']) : {}
  const toolGroups = version === POLICY_VERSION ? normalizeToolGroupInjection(record['toolGroups']) : {}
  const icons = carriesInjection ? normalizeIcons(record['icons']) : {}
  // The plugin's own server was renamed with the package; carry the user's
  // injection rule and icon over instead of resetting them to defaults. When
  // both names already have a rule, keep the legacy key in place: deleting it
  // would discard a rule the user can no longer see, and the current name wins
  // for matching anyway.
  const legacyRule = mcp[LEGACY_SERVER_NAME]
  if (legacyRule !== undefined && mcp[SERVER_NAME] === undefined) {
    mcp[SERVER_NAME] = legacyRule
    delete mcp[LEGACY_SERVER_NAME]
  }
  const legacyIcon = icons[LEGACY_SERVER_NAME]
  if (legacyIcon !== undefined && icons[SERVER_NAME] === undefined) {
    icons[SERVER_NAME] = legacyIcon
    delete icons[LEGACY_SERVER_NAME]
  }
  return { version: POLICY_VERSION, mcp, skillInjection, toolGroups, icons }
}

/** The policy-key fallback for resolving an MCP tool's server when no host resolver is passed. */
function policyMcpServer(policy: InjectionPolicy, name: string): string | undefined {
  let hit: string | undefined
  for (const server of Object.keys(policy.mcp)) {
    if (!name.startsWith(`mcp__${server}__`)) continue
    // Prefer the longest server name when one key is a prefix of another.
    if (hit === undefined || server.length > hit.length) hit = server
  }
  return hit
}

/** Extra inputs for the per-Agent deny compilation. */
export interface CompileToolDenyOptions {
  /** Effective group for a non-MCP tool; return undefined for MCP/skill dispatchers. */
  groupOf?: (tool: string) => string | undefined
  /** Protection document; absent when it failed to load (the caller refuses to apply). */
  protection?: ProtectionConfig
  /** Explicit unlocks for one session; overrides group-policy hides but not protection. */
  session?: SessionToolUnlock
  /**
   * Resolve the actual server owning an MCP tool. The controller passes this
   * from the host's known server names so a server such as `a__b` is not
   * attributed to policy rule `a`; absent callers fall back to policy keys.
   */
  mcpServerOf?: (toolName: string) => string | undefined
}

/** Whether a stored rule hides its target for this preset. */
function ruleDenied(rule: McpInjectionRule | undefined, presetId: string | undefined): boolean {
  if (rule === undefined || presetId === undefined) return false
  return (rule.presets[presetId] ?? rule.default) === false
}

/**
 * Compute the tool names one preset must not see.
 *
 * Priority: tool-level protection > group-level protection > group policy rule
 * > session unlock > default allow. MCP server rules still apply to tools
 * outside groups. The reserved `run_code` and this plugin's own tools carry
 * `injection: "always"` in the protection document, so they never rely on
 * name-based exemptions in this compiler.
 */
export function compileToolDeny(
  policy: InjectionPolicy,
  presetId: string | undefined,
  toolNames: readonly string[],
  options: CompileToolDenyOptions = {},
): string[] {
  const { groupOf, protection, session, mcpServerOf } = options
  const unlockedGroups = new Set(session?.unlockedGroups ?? [])
  const unlockedTools = new Set(session?.unlockedTools ?? [])
  return toolNames
    .filter((name) => {
      const toolRule = protection?.tools[name]
      if (toolRule?.injection === 'always') return false
      if (toolRule?.injection === 'never') return true
      const rawGroup = toolRule?.group ?? groupOf?.(name)
      const mcpTypedGroup = rawGroup !== undefined && isMcpGroupId(rawGroup) ? rawGroup : undefined
      if (rawGroup !== undefined && mcpTypedGroup === undefined) {
        const groupProtection = protection?.groups[rawGroup]
        if (groupProtection?.injection === 'always') return false
        if (groupProtection?.injection === 'never') return true
        if (!ruleDenied(policy.toolGroups[rawGroup], presetId)) return false
        if (unlockedTools.has(name) || unlockedGroups.has(rawGroup)) return false
        return true
      }
      if (unlockedTools.has(name)) return false
      const server =
        mcpTypedGroup !== undefined
          ? mcpTypedGroup.slice(MCP_GROUP_PREFIX.length)
          : mcpServerOf !== undefined
            ? mcpServerOf(name)
            : policyMcpServer(policy, name)
      if (server === undefined) return false
      if (unlockedGroups.has(mcpGroupId(server))) return false
      return ruleDenied(policy.mcp[server], presetId)
    })
    .sort()
}

/** One skill the policy hides: enough to shadow it in the Agent's catalog. */
export interface HiddenSkill {
  name: string
  description: string
  source: string
  modelInvocable: boolean
}

/**
 * Compute the skills one preset must keep out of its model catalog. Every
 * visible name participates, including a skill this controller already
 * shadowed: excluding shadows would flip the desired set on every re-apply and
 * loop through `skills/change`.
 */
export function compileSkillHides(
  policy: InjectionPolicy,
  presetId: string | undefined,
  skills: readonly PolicySkill[],
): HiddenSkill[] {
  return skills
    .filter((skill) => {
      if (presetId === undefined) return false
      const rule = policy.skillInjection[skill.name]
      return rule !== undefined && (rule.presets[presetId] ?? rule.default) === false
    })
    .map((skill) => ({
      name: skill.name,
      description: skill.description,
      source: 'runtime',
      modelInvocable: true,
    }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** Live narrowing of the tool registry and skill catalog, one set per Agent. */
export class McpPolicyController {
  private policy: InjectionPolicy = emptyPolicy()
  private readonly toolMasks = new Map<string, () => void>()
  private readonly toolSignatures = new Map<string, string>()
  private readonly observedTools = new Map<string, ToolDefinitionLike>()
  private readonly skillMasks = new Map<string, (() => void)[]>()
  private readonly skillSignatures = new Map<string, string>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private defaultId: string | undefined
  private loadError: string | undefined
  private backupPath: string | undefined
  private writeBlocked = false
  private protectionConfig: ProtectionConfig | undefined
  private protectionStatus: ProtectionStatusInfo = {}
  private groupOfTool: (tool: string) => string | undefined = () => undefined
  private denyModeValue: 'restrictable' | 'global' = 'restrictable'
  private sessionState: ((sessionId: string) => SessionToolUnlock | undefined) | undefined
  private readonly applyErrors = new Map<string, string>()

  constructor(
    private readonly host: PolicyHost,
    private readonly path: string,
  ) {}

  /** Load the document and start watching agents, presets, tools, and skills. */
  async start(): Promise<void> {
    await this.load()
    try {
      const presets = this.host.get('agentPresets') as PresetRegistry | undefined
      this.defaultId = presets?.defaultId
    } catch {
      this.defaultId = undefined
    }
    this.host.on('agent/created', (...args) => {
      const agent = (args[0] as { agent: PolicyAgent } | undefined)?.agent
      if (agent !== undefined) this.applyAgent(agent)
    })
    this.host.on('agent/disposed', (...args) => {
      const id = (args[0] as { agent: PolicyAgent } | undefined)?.agent.id
      if (id !== undefined) this.release(id)
    })
    this.host.on('agent-preset/selected', (...args) => {
      const sessionId = typeof args[0] === 'string' ? args[0] : undefined
      if (sessionId === undefined) return
      const agent = this.agentById(sessionId)
      if (agent !== undefined) this.applyAgent(agent)
    })
    this.host.on('tools/change', () => this.schedule())
    this.host.on('skills/change', () => this.schedule())
    this.applyAll()
  }

  /**
   * Load the stored document, distinguishing a first run from a broken file.
   * A broken file is moved aside and reported; the in-memory policy stays empty
   * so a later save cannot silently replace the user's rules without a backup.
   * When the file cannot even be moved, saves are refused instead.
   */
  private async load(): Promise<void> {
    let text: string
    try {
      text = await readFile(this.path, 'utf8')
    } catch (error) {
      if (isNotFound(error)) {
        this.policy = emptyPolicy()
        return
      }
      await this.quarantine(error)
      return
    }
    try {
      this.policy = normalizePolicy(JSON.parse(text))
    } catch (error) {
      await this.quarantine(error)
    }
  }

  /** Preserve one unreadable policy file and publish the degraded state. */
  private async quarantine(error: unknown): Promise<void> {
    this.policy = emptyPolicy()
    this.loadError = `注入策略文件无法读取：${messageOf(error)}`
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const backup = `${this.path}.corrupt-${stamp}`
    try {
      await rename(this.path, backup)
      this.backupPath = backup
      this.host.logger?.warn(`dsh-tool-manage: ${this.loadError}; moved to ${backup}`)
    } catch (renameError) {
      if (isNotFound(renameError)) return
      this.writeBlocked = true
      this.host.logger?.warn(
        `dsh-tool-manage: ${this.loadError}; could not move it aside (${messageOf(renameError)}), so policy saves are disabled`,
      )
    }
  }

  /** Install the group/protection view used by the deny compiler and reapply. */
  setToolContext(input: {
    protection: ProtectionConfig | undefined
    protectionStatus: ProtectionStatusInfo
    groupOf: (tool: string) => string | undefined
    denyMode: 'restrictable' | 'global'
  }): void {
    this.protectionConfig = input.protection
    this.protectionStatus = input.protectionStatus
    this.groupOfTool = input.groupOf
    this.denyModeValue = input.denyMode
    this.reapply()
  }

  /** Install the per-session unlock lookup used while compiling live Agents. */
  setSessionStateProvider(provider: ((sessionId: string) => SessionToolUnlock | undefined) | undefined): void {
    this.sessionState = provider
    this.reapply()
  }

  /** Recompile every live Agent after a group or protection-affecting write. */
  reapply(): void {
    this.applyAll()
  }

  /** Whether deny uses the per-Agent restrictable set or the global fallback. */
  denyMode(): 'restrictable' | 'global' {
    return this.denyModeValue
  }

  /**
   * Model-facing definitions observed before this controller's masks were
   * installed. DSH hides restricted tools from getAll(), so this catalog keeps
   * the metadata needed to describe hidden tools to the model.
   */
  observedToolDefinitions(): readonly ToolDefinitionLike[] {
    return [...this.observedTools.values()]
  }

  /** The first current per-Agent apply failure, if any. */
  applyError(): string | undefined {
    return this.applyErrors.values().next().value
  }

  private setApplyError(id: string, message: string): void {
    this.applyErrors.set(id, message)
    this.host.logger?.warn(`dsh-tool-manage: Agent ${id}: ${message}`)
  }

  private clearApplyError(id: string): void {
    this.applyErrors.delete(id)
  }

  /** The current document, for the panel and the Agent tools. */
  current(): InjectionPolicy {
    return this.policy
  }

  /** Load state when the stored document could not be used as-is. */
  status(): PolicyStatusInfo {
    return {
      ...(this.loadError === undefined ? {} : { error: this.loadError }),
      ...(this.backupPath === undefined ? {} : { backupPath: this.backupPath }),
      ...(this.writeBlocked ? { writeBlocked: true } : {}),
    }
  }

  /** Persist a complete document and re-apply it to every live Agent. */
  async save(input: unknown): Promise<InjectionPolicy> {
    if (this.writeBlocked) {
      throw new Error(`策略文件损坏且无法备份，已拒绝覆盖：${this.loadError ?? this.path}`)
    }
    const next = normalizePolicy(input)
    await mkdir(dirname(this.path), { recursive: true })
    await writeFile(this.path, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
    this.policy = next
    this.loadError = undefined
    this.backupPath = undefined
    this.applyAll()
    return this.policy
  }

  /** Stop the debounce timer (the Host owns the rest through effect scopes). */
  dispose(): void {
    if (this.timer !== undefined) clearTimeout(this.timer)
    this.timer = undefined
    for (const id of [...this.toolMasks.keys()]) this.release(id)
  }

  private schedule(): void {
    if (this.timer !== undefined) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      this.applyAll()
    }, 40)
    this.timer.unref?.()
  }

  private agentById(sessionId: string): PolicyAgent | undefined {
    try {
      const agents = (this.host.get('agents') as { list(): readonly PolicyAgent[] } | undefined)?.list() ?? []
      return agents.find((agent) => agent.id === sessionId)
    } catch {
      return undefined
    }
  }

  /**
   * The preset the Agent currently runs under. A Session's creation header is
   * only the initial fact: a switch writes `agent-preset/selected`, which the
   * presets registry projects. Read that projection first.
   */
  private presetOf(agent: PolicyAgent): string | undefined {
    try {
      const presets = this.host.get('agentPresets') as PresetRegistry | undefined
      const selected = presets?.presetForSession?.(agent.session)
      if (typeof selected === 'string' && selected !== '') return selected
    } catch {
      // Fall through to the durable creation header.
    }
    return agent.session.header.agentPreset
  }

  private globalToolNames(): readonly string[] {
    try {
      return toolDefinitions(this.host.get('tools')).map((definition) => definition.name)
    } catch {
      return []
    }
  }

  /** Resolve one Agent's MCP tools against the server names this Host knows now. */
  private mcpServerResolver(): (toolName: string) => string | undefined {
    const known = new Set<string>(Object.keys(this.policy.mcp))
    try {
      for (const name of configuredMcpServerNames(this.host)) known.add(name)
    } catch {
      // Keep the policy keys as the usable set.
    }
    return (toolName) => resolveMcpServer(toolName, known)
  }

  private applyAll(): void {
    const live = new Set<string>()
    let agents: readonly PolicyAgent[] = []
    try {
      agents = (this.host.get('agents') as { list(): readonly PolicyAgent[] } | undefined)?.list() ?? []
    } catch {
      agents = []
    }
    const mcpServerOf = this.mcpServerResolver()
    for (const agent of agents) {
      live.add(agent.id)
      this.applyAgent(agent, mcpServerOf)
    }
    for (const id of [...this.toolMasks.keys()]) {
      if (!live.has(id)) this.release(id)
    }
    for (const id of [...this.skillMasks.keys()]) {
      if (!live.has(id)) this.release(id)
    }
    for (const id of [...this.applyErrors.keys()]) {
      if (!live.has(id)) this.applyErrors.delete(id)
    }
    if (live.size === 0) this.applyErrors.clear()
  }

  private applyAgent(agent: PolicyAgent, mcpServerOf = this.mcpServerResolver()): void {
    const preset = this.presetOf(agent) ?? this.defaultId
    this.applyTools(agent, preset, mcpServerOf)
    void this.applySkills(agent, preset).catch(() => {
      // Skill discovery is optional; a failing provider leaves the mask as is.
    })
  }

  private applyTools(
    agent: PolicyAgent,
    preset: string | undefined,
    mcpServerOf: (toolName: string) => string | undefined,
  ): void {
    if (this.protectionStatus.error !== undefined) {
      this.setApplyError(agent.id, `保护配置不可用：${this.protectionStatus.error}`)
      return
    }
    const tools = agent.ctx.tools
    if (tools === undefined) return
    if (tools.restrict === undefined) {
      this.setApplyError(agent.id, '注入应用失败：工具服务不支持 restrict')
      return
    }
    for (const definition of toolDefinitions(tools, agent)) {
      this.observedTools.set(definition.name, definition)
    }
    const restrict = tools.restrict.bind(tools)
    let restrictable: Iterable<string> | undefined
    try {
      restrictable = restrictableToolNames(tools, agent)
    } catch {
      // Fall back to the global list instead of breaking every apply.
      restrictable = undefined
    }
    if (restrictable === undefined) this.denyModeValue = 'global'
    const names = restrictable === undefined ? this.globalToolNames() : [...restrictable]
    const deny = compileToolDeny(this.policy, preset, names, {
      groupOf: this.groupOfTool,
      protection: this.protectionConfig,
      ...(this.sessionState === undefined ? {} : { session: this.sessionState(agent.id) }),
      mcpServerOf,
    })
    const signature = deny.join('\n')
    if (this.toolSignatures.get(agent.id) === signature) {
      this.clearApplyError(agent.id)
      return
    }
    let next: (() => void) | undefined
    if (deny.length > 0) {
      try {
        next = restrict({ deny })
      } catch (error) {
        // Keep the previous mask. Releasing first would expose every tool on a
        // failed replacement, which is the opposite of a safety control.
        this.setApplyError(agent.id, `注入应用失败：${messageOf(error)}`)
        return
      }
    }
    this.releaseTools(agent.id)
    if (next !== undefined) this.toolMasks.set(agent.id, next)
    this.toolSignatures.set(agent.id, signature)
    this.clearApplyError(agent.id)
  }

  private async applySkills(agent: PolicyAgent, preset: string | undefined): Promise<void> {
    const skills = agent.ctx.skills
    if (skills === undefined) return
    let visible: readonly PolicySkill[] = []
    try {
      visible = await skills.list({ scope: agent, cwd: process.cwd() })
    } catch {
      return
    }
    const hidden = compileSkillHides(this.policy, preset, visible)
    const signature = hidden.map((skill) => skill.name).join('\n')
    if (this.skillSignatures.get(agent.id) === signature) return
    this.releaseSkills(agent.id)
    this.skillSignatures.set(agent.id, signature)
    const disposers: (() => void)[] = []
    for (const skill of hidden) {
      try {
        const dispose = skills.register({
          name: skill.name,
          description: skill.description || 'Hidden by the tool manager.',
          content: '',
          source: 'runtime',
          invocation: { modelInvocable: false, userInvocable: false },
        })
        disposers.push(dispose)
      } catch {
        // A duplicate name in the same layer is already hidden or immutable.
      }
    }
    if (disposers.length > 0) this.skillMasks.set(agent.id, disposers)
  }

  private release(id: string): void {
    this.releaseTools(id)
    this.releaseSkills(id)
    this.toolSignatures.delete(id)
    this.skillSignatures.delete(id)
    this.applyErrors.delete(id)
  }

  private releaseTools(id: string): void {
    const dispose = this.toolMasks.get(id)
    this.toolMasks.delete(id)
    if (dispose === undefined) return
    try {
      dispose()
    } catch {
      // Already disposed with the Agent scope.
    }
  }

  private releaseSkills(id: string): void {
    const disposers = this.skillMasks.get(id)
    this.skillMasks.delete(id)
    if (disposers === undefined) return
    for (const dispose of disposers) {
      try {
        dispose()
      } catch {
        // Already disposed with the Agent scope.
      }
    }
  }
}
