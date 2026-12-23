/**
 * Live per-Agent policy controller: load, quarantine, and mask application.
 */
import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

import type { InjectionPolicy, PolicyStatusInfo } from '../../shared/contracts.ts'
import type { ProtectionConfig, ProtectionStatusInfo } from '../../shared/protection.ts'
import type { SessionToolUnlock } from '../../shared/session-visibility.ts'
import { configuredMcpServerNames } from '../mcp-config.ts'
import { resolveMcpServer } from '../mcp-tools.ts'
import { restrictableToolNames, toolDefinitions, type ToolDefinitionLike } from '../tool-registry.ts'
import { decodeVersionedText } from '../state-schema.ts'
import { compileSkillHides, compileToolDeny } from './deny.ts'
import {
  emptyPolicy,
  normalizePolicy,
  POLICY_CODEC,
  POLICY_MIN_VERSION,
  type PolicyAgent,
  type PolicySkill,
} from './document.ts'

/** Whether an error is a missing file rather than a broken one. */
function isNotFound(error: unknown): boolean {
  return typeof error === 'object' && error !== null && Reflect.get(error, 'code') === 'ENOENT'
}

/** A short error message without a stack. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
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
    const decoded = decodeVersionedText(text, POLICY_CODEC)
    if (decoded.ok) {
      this.policy = decoded.value
      return
    }
    if (decoded.kind === 'unsupported') {
      this.policy = emptyPolicy()
      this.loadError =
        `注入策略文件版本 ${String(decoded.foundVersion)} 不受支持` +
        `（支持 ${String(POLICY_MIN_VERSION)}~${String(POLICY_CODEC.currentVersion)}）；已保留原文件并禁止写入。`
      this.writeBlocked = true
      this.host.logger?.warn(`dsh-tool-manage: ${this.loadError}`)
      return
    }
    await this.quarantine(new Error(decoded.message))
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

  /** Reload from disk after an external reset; clears degraded state first. */
  async reload(): Promise<void> {
    this.policy = emptyPolicy()
    this.loadError = undefined
    this.backupPath = undefined
    this.writeBlocked = false
    await this.load()
    this.applyAll()
  }

  /** Back up the existing document and write an empty current-version policy. */
  async reset(): Promise<InjectionPolicy> {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    try {
      await copyFile(this.path, `${this.path}.bak-${stamp}`)
    } catch (error) {
      if (!isNotFound(error)) throw error
    }
    const next = emptyPolicy()
    await mkdir(dirname(this.path), { recursive: true })
    await writeFile(this.path, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
    this.policy = next
    this.loadError = undefined
    this.backupPath = undefined
    this.writeBlocked = false
    this.applyAll()
    return next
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
