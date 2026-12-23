/**
 * Host-side administration of the `mcp-manager` server fleet.
 *
 * The browser edits the same entries through the settings form service; this
 * module reads and writes the one stored copy in the profile patch. It never
 * keeps its own list: a write goes through `ctx.settings.replace`, so the
 * manager validates the entry and rebuilds the connection, and a concurrent
 * edit surfaces as a revision conflict rather than a lost update.
 */
import type { McpServerEntry, McpServerMap, McpServerView, McpToolInfo } from '../shared/contracts.ts'
import {
  DEFAULT_RECONNECT,
  MCP_SERVER_NAME,
  coerceMcpEntry,
  defaultMcpEntry,
  isMcpTransport,
  normalizeMcpEntry,
} from '../shared/mcp.ts'
import type { HostContext } from './context.ts'
import { groupMcpTools } from './mcp-tools.ts'
import { toolDefinitions } from './tool-registry.ts'
import { ToolError, asRecord } from './tool-kit.ts'

/** One settings descriptor as the Host settings service returns it. */
interface SettingsDescriptorFace {
  ns: string
  value?: unknown
  revision: number
}

/** The Host settings surface this module writes through. */
export interface SettingsFace {
  describe(options?: { redactSecrets?: boolean }): SettingsDescriptorFace[]
  replace(ns: string, section: object, expectedRevision?: number): Promise<void>
}

/** The MCP manager surface read for statuses, probes, and restarts. */
export interface McpManagerFace {
  config?: { servers?: { get(): McpServerMap } }
  list?(): readonly McpServerView[]
  probe?(name: string, options?: { signal?: AbortSignal; timeoutMs?: number }): Promise<unknown>
  restart?(name: string): Promise<void>
}

/** One configured server plus the runtime facts the tools can prove. */
export interface McpServerSummary {
  name: string
  /** Whether the entry belongs to the stored `mcp-manager` config. */
  configured: boolean
  /** Whether a plugin registered the entry for its own lifetime. */
  registered: boolean
  enabled: boolean
  transport: string
  /** `command` for stdio, `url` for streamable-http. */
  endpoint: string
  status?: unknown
  tools: string[]
}

/** The stored `mcp-manager` config plus the revision a later write must match. */
export interface McpConfigSnapshot {
  ns: string
  revision: number
  servers: McpServerMap
}

/** Read the settings descriptor for the `mcp-manager` row. */
function settingsOf(ctx: HostContext): SettingsFace | undefined {
  const value = ctx.get('settings')
  if (typeof value !== 'object' || value === null) return undefined
  return typeof Reflect.get(value, 'describe') === 'function' ? (value as SettingsFace) : undefined
}

/** Read the MCP manager when the composition mounts one. */
function managerOf(ctx: HostContext): McpManagerFace | undefined {
  const value = ctx.get('mcpManager')
  if (typeof value !== 'object' || value === null) return undefined
  return value as McpManagerFace
}

/**
 * Names of MCP servers this Host currently knows about, from both the stored
 * settings row and the live manager. Used only for name-to-server resolution
 * of `mcp__<server>__<tool>`; any read failure degrades to the remaining
 * sources.
 */
export function configuredMcpServerNames(ctx: { get(name: string): unknown }): string[] {
  const host = ctx as HostContext
  const names = new Set<string>()
  try {
    const snapshot = readMcpConfig(host)
    for (const name of Object.keys(snapshot?.servers ?? {})) names.add(name)
  } catch {
    // Fall through to the live manager and its config.
  }
  try {
    const manager = managerOf(host)
    for (const view of manager?.list?.() ?? []) {
      const name = asRecord(view)?.['name']
      if (typeof name === 'string' && name !== '') names.add(name)
    }
    for (const name of Object.keys(manager?.config?.servers?.get() ?? {})) names.add(name)
  } catch {
    // A missing or failing manager leaves the policy keys as the usable set.
  }
  return [...names]
}

/**
 * Read the stored server map and its revision.
 *
 * The row id is `mcp-manager` in every shipped profile; a renamed row is found
 * by the shape of its projected value instead.
 */
export function readMcpConfig(ctx: HostContext): McpConfigSnapshot | undefined {
  const settings = settingsOf(ctx)
  if (settings === undefined) return undefined
  try {
    const descriptors = settings.describe()
    const exact = descriptors.find((descriptor) => descriptor.ns === 'mcp-manager')
    const shaped = descriptors.find((descriptor) => {
      const value = asRecord(descriptor.value)
      return value !== undefined && asRecord(value['servers']) !== undefined
    })
    const descriptor = exact ?? shaped
    if (descriptor === undefined) return undefined
    const value = asRecord(descriptor.value)
    const raw = value === undefined ? {} : (asRecord(value['servers']) ?? {})
    const servers: McpServerMap = {}
    for (const [name, entry] of Object.entries(raw)) servers[name] = coerceMcpEntry(entry)
    return { ns: descriptor.ns, revision: descriptor.revision, servers }
  } catch {
    return undefined
  }
}

/** The live configured map, used for reads when settings is unavailable. */
export function liveMcpServers(ctx: HostContext): McpServerMap {
  try {
    const raw = managerOf(ctx)?.config?.servers?.get() ?? {}
    const servers: McpServerMap = {}
    for (const [name, entry] of Object.entries(raw)) servers[name] = coerceMcpEntry(entry)
    return servers
  } catch {
    return {}
  }
}

/** List configured, registered, and retained servers with their tool names. */
export function listMcpServers(ctx: HostContext): {
  servers: McpServerSummary[]
  warnings: string[]
  complete: boolean
} {
  const warnings: string[] = []
  const snapshot = readMcpConfig(ctx)
  const manager = managerOf(ctx)
  const servers = snapshot?.servers ?? liveMcpServers(ctx)
  let views: readonly McpServerView[] = []
  if (manager?.list !== undefined) {
    try {
      views = manager.list()
    } catch (error) {
      warnings.push(`读取 MCP 运行状态失败：${messageOf(error)}`)
    }
  }
  let tools: Record<string, McpToolInfo[]> = {}
  try {
    tools = groupMcpTools(toolDefinitions(ctx.get('tools'))).servers
  } catch (error) {
    warnings.push(`读取 MCP 工具失败：${messageOf(error)}`)
  }
  const viewByName = new Map(views.map((view) => [view.name, view]))
  const names = new Set<string>([...Object.keys(servers), ...viewByName.keys()])
  const out: McpServerSummary[] = []
  for (const name of [...names].sort((left, right) => left.localeCompare(right))) {
    const entry = servers[name]
    const view = viewByName.get(name)
    out.push({
      name,
      configured: entry !== undefined,
      registered: entry === undefined && view !== undefined,
      // A plugin-registered server has no stored entry; its durable switch is
      // the live instance, so report that instead of assuming "enabled".
      enabled: entry?.enabled ?? view?.status?.state !== 'disabled',
      transport: entry?.transport ?? 'unknown',
      endpoint: entry === undefined ? '' : entry.transport === 'stdio' ? entry.command : entry.url,
      ...(view === undefined ? {} : { status: view.status }),
      tools: (tools[name] ?? []).map((tool) => tool.name),
    })
  }
  return {
    servers: out,
    warnings,
    complete: warnings.length === 0 && (snapshot !== undefined || manager !== undefined),
  }
}

/** Read one server's stored entry, or undefined when it is only registered. */
export function findMcpEntry(ctx: HostContext, name: string): McpServerEntry | undefined {
  return (readMcpConfig(ctx)?.servers ?? liveMcpServers(ctx))[name]
}

/** Drop cross-transport fields, fill defaults, and validate the name. */
export function mergeMcpEntry(base: McpServerEntry | undefined, patch: Record<string, unknown>): McpServerEntry {
  const source = base ?? defaultMcpEntry()
  const transport = patch['transport'] === undefined ? source.transport : patch['transport']
  if (!isMcpTransport(transport)) throw new Error('entry.transport must be "stdio" or "streamable-http"')
  const reconnectSource = source.reconnect ?? DEFAULT_RECONNECT
  const reconnectPatch = asRecord(patch['reconnect'])
  const reconnect = {
    enabled: readBoolean(reconnectPatch, 'enabled') ?? reconnectSource.enabled,
    initialDelayMs: readPositive(reconnectPatch, 'initialDelayMs') ?? reconnectSource.initialDelayMs,
    maxDelayMs: readPositive(reconnectPatch, 'maxDelayMs') ?? reconnectSource.maxDelayMs,
    maxAttempts: readPositive(reconnectPatch, 'maxAttempts') ?? reconnectSource.maxAttempts,
  }
  const toolCallTimeoutMs = optionalPositive(patch, 'toolCallTimeoutMs', source.toolCallTimeoutMs)
  const closeTimeoutMs = optionalPositive(patch, 'closeTimeoutMs', source.closeTimeoutMs)
  const toolLoading = patch['toolLoading'] ?? source.toolLoading
  if (toolLoading !== undefined && toolLoading !== 'eager' && toolLoading !== 'on-demand') {
    throw new Error('entry.toolLoading must be "eager" or "on-demand"')
  }
  const oauth = patch['oauth'] === undefined ? source.oauth : asRecord(patch['oauth'])
  const next = normalizeMcpEntry({
    transport,
    command: readString(patch, 'command') ?? source.command,
    args: readStringArray(patch, 'args') ?? source.args,
    env: readStringMap(patch, 'env') ?? source.env,
    cwd: readString(patch, 'cwd') ?? source.cwd,
    url: readString(patch, 'url') ?? source.url,
    headers: readStringMap(patch, 'headers') ?? source.headers,
    enabled: readBoolean(patch, 'enabled') ?? source.enabled,
    startupTimeoutMs: readPositive(patch, 'startupTimeoutMs') ?? source.startupTimeoutMs,
    ...(toolCallTimeoutMs === undefined ? {} : { toolCallTimeoutMs }),
    ...(closeTimeoutMs === undefined ? {} : { closeTimeoutMs }),
    reconnect,
    ...(toolLoading === undefined ? {} : { toolLoading }),
    ...(oauth === undefined ? {} : { oauth }),
  })
  if (next.transport === 'stdio' && next.command.trim() === '') {
    throw new Error('a stdio server requires a non-empty command')
  }
  if (next.transport === 'streamable-http' && next.url.trim() === '') {
    throw new Error('a streamable-http server requires a non-empty url')
  }
  return next
}

/** Whether a settings write lost the revision race. */
function isConflict(error: unknown): boolean {
  return typeof error === 'object' && error !== null && Reflect.get(error, 'code') === 'SETTINGS_CONFLICT'
}

/**
 * The Host serializes profile edits through its HMR transaction queue. A tool
 * call that already runs inside one (the desktop path can do this) gets a
 * nested-transaction rejection instead of a write. The queue cannot be
 * re-entered safely from here — awaiting its tail from inside the current
 * transaction would deadlock — so report an actionable failure instead of an
 * opaque `internal`.
 */
function isNestedTransaction(error: unknown): boolean {
  return error instanceof Error && error.message.includes('HMR transactions cannot be nested')
}

/**
 * Apply a mutation to the stored map, retrying once after a revision conflict.
 * @param ctx - Host services.
 * @param mutate - pure change from the current map to the next map.
 * @returns the map actually stored.
 */
async function writeMcpServers(
  ctx: HostContext,
  mutate: (servers: McpServerMap) => McpServerMap,
): Promise<McpServerMap> {
  const settings = settingsOf(ctx)
  if (settings === undefined) throw new Error('settings service is unavailable; MCP servers cannot be saved')
  let lastError: unknown
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const snapshot = readMcpConfig(ctx)
    if (snapshot === undefined) throw new Error('mcp-manager settings row is unavailable')
    const next = mutate(snapshot.servers)
    try {
      await settings.replace(snapshot.ns, { servers: next }, snapshot.revision)
      return next
    } catch (error) {
      lastError = error
      if (isNestedTransaction(error)) {
        throw new ToolError(
          'unavailable',
          'MCP 配置写入被宿主的配置事务拒绝（HMR transactions cannot be nested）。请从「工具管理 → MCP 服务」面板修改；Agent 工具无法在配置事务内写宿主配置。',
        )
      }
      if (attempt > 0 || !isConflict(error)) throw error
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

/** Create or update one configured server; registered servers are read-only. */
export async function upsertMcpServer(
  ctx: HostContext,
  name: string,
  patch: Record<string, unknown>,
): Promise<McpServerEntry> {
  if (!MCP_SERVER_NAME.test(name)) {
    throw new Error('server name must match /^[A-Za-z0-9_-]{1,32}$/')
  }
  const manager = managerOf(ctx)
  if (manager?.list !== undefined) {
    const view = manager.list().find((candidate) => candidate.name === name)
    if (view !== undefined && !view.configured) {
      throw new Error(`server "${name}" is contributed by a plugin and cannot be edited here`)
    }
  }
  let entry: McpServerEntry | undefined
  await writeMcpServers(ctx, (servers) => {
    entry = mergeMcpEntry(servers[name], patch)
    return { ...servers, [name]: entry }
  })
  return entry as McpServerEntry
}

/** Remove one configured server. */
export async function removeMcpServer(ctx: HostContext, name: string): Promise<void> {
  const snapshot = readMcpConfig(ctx)
  if (snapshot === undefined) {
    throw new Error('settings service is unavailable; MCP servers cannot be removed')
  }
  if (!Object.hasOwn(snapshot.servers, name)) {
    const view = managerOf(ctx)
      ?.list?.()
      .find((candidate) => candidate.name === name)
    if (view !== undefined) throw new Error(`server "${name}" is contributed by a plugin and cannot be removed here`)
    throw new Error(`unknown MCP server "${name}"`)
  }
  await writeMcpServers(ctx, (servers) => {
    const next = { ...servers }
    delete next[name]
    return next
  })
}

/** Probe one configured or registered server without touching its live instance. */
export async function probeMcpServer(
  ctx: HostContext,
  name: string,
  options: { signal?: AbortSignal; timeoutMs?: number },
): Promise<unknown> {
  const manager = managerOf(ctx)
  if (manager?.probe === undefined) throw new Error('mcpManager service is unavailable; the server cannot be probed')
  return await manager.probe(name, {
    ...(options.signal === undefined ? {} : { signal: options.signal }),
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
  })
}

/** Rebuild one server from its current entry. */
export async function restartMcpServer(ctx: HostContext, name: string): Promise<void> {
  const manager = managerOf(ctx)
  if (manager?.restart === undefined)
    throw new Error('mcpManager service is unavailable; the server cannot be restarted')
  await manager.restart(name)
}

/** One server's tools with full parameter schemas, for a focused read. */
export function mcpServerTools(ctx: HostContext, name: string): McpToolInfo[] {
  try {
    return groupMcpTools(toolDefinitions(ctx.get('tools'))).servers[name] ?? []
  } catch {
    return []
  }
}

/** Read one optional string patch field. */
function readString(patch: Record<string, unknown>, key: string): string | undefined {
  const value = patch[key]
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw new Error(`entry.${key} must be a string`)
  return value
}

/** Read one optional boolean patch field. */
function readBoolean(patch: Record<string, unknown> | undefined, key: string): boolean | undefined {
  if (patch === undefined) return undefined
  const value = patch[key]
  if (value === undefined) return undefined
  if (typeof value !== 'boolean') throw new Error(`entry.${key} must be a boolean`)
  return value
}

/** Read one optional positive number patch field. */
function readPositive(patch: Record<string, unknown> | undefined, key: string): number | undefined {
  if (patch === undefined) return undefined
  const value = patch[key]
  if (value === undefined) return undefined
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new Error(`entry.${key} must be a positive finite number`)
  }
  return value
}

/** Read one optional number field where an explicit null clears the value. */
function optionalPositive(
  patch: Record<string, unknown>,
  key: string,
  fallback: number | undefined,
): number | undefined {
  if (!Object.hasOwn(patch, key)) return fallback
  const value = patch[key]
  if (value === null) return undefined
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new Error(`entry.${key} must be a positive finite number or null`)
  }
  return value
}

/** Read one optional string array patch field. */
function readStringArray(patch: Record<string, unknown>, key: string): string[] | undefined {
  const value = patch[key]
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new Error(`entry.${key} must be an array of strings`)
  }
  return value as string[]
}

/** Read one optional string map patch field. */
function readStringMap(patch: Record<string, unknown>, key: string): Record<string, string> | undefined {
  const value = patch[key]
  if (value === undefined) return undefined
  const map = asRecord(value)
  if (map === undefined) throw new Error(`entry.${key} must be an object of strings`)
  const out: Record<string, string> = {}
  for (const [entryKey, entryValue] of Object.entries(map)) {
    if (typeof entryValue !== 'string') throw new Error(`entry.${key}.${entryKey} must be a string`)
    out[entryKey] = entryValue
  }
  return out
}

/** A short error message without a stack. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
