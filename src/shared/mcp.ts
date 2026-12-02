/**
 * MCP server entry rules shared by the browser form and the Host tools.
 *
 * The panel and the agent tools edit the same `mcp-manager` config, so the
 * default entry and the cross-transport cleanup must not drift apart. Both
 * callers import this module; the manager still owns the final validation.
 */
import type { McpReconnectConfig, McpServerEntry, McpTransport } from './contracts.js'

/** `dsh-mcp-manager`'s key rule for a server name. */
export const MCP_SERVER_NAME = /^[A-Za-z0-9_-]{1,32}$/

/** Default reconnect policy a new entry starts from. */
export const DEFAULT_RECONNECT: McpReconnectConfig = {
  enabled: true,
  initialDelayMs: 500,
  maxDelayMs: 30_000,
  maxAttempts: 10,
}

/** A fresh stdio entry with the manager's schema defaults. */
export function defaultMcpEntry(): McpServerEntry {
  return {
    transport: 'stdio',
    command: '',
    args: [],
    env: {},
    cwd: '',
    url: '',
    headers: {},
    enabled: true,
    startupTimeoutMs: 30_000,
    reconnect: { ...DEFAULT_RECONNECT },
  }
}

/** Whether a transport value is one the manager accepts. */
export function isMcpTransport(value: unknown): value is McpTransport {
  return value === 'stdio' || value === 'streamable-http'
}

/** Whether a value is a plain data object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value) as unknown
  return prototype === Object.prototype || prototype === null
}

/** Read one optional non-empty string, falling back when the value is absent or invalid. */
function stringOr(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback
}

/** Read one optional string array, dropping non-string members. */
function stringArrayOr(value: unknown, fallback: string[]): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : fallback
}

/** Read one optional string map, dropping non-string values. */
function stringMapOr(value: unknown, fallback: Record<string, string>): Record<string, string> {
  if (!isRecord(value)) return fallback
  const out: Record<string, string> = {}
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'string') out[key] = item
  }
  return out
}

/** Read one optional positive finite number. */
function positiveOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback
}

/**
 * Fill every required field from a stored entry that may predate the current
 * shape. The settings row can carry entries written by an older release, by
 * another surface, or by hand in `cordis.patch.yml`; the manager fills its own
 * schema defaults but leaves `reconnect` untouched, so a read-only projection
 * must not assume the full form shape. Unlike {@link mergeMcpEntry}, this never
 * rejects the entry: a read path has to keep listing the rest of the fleet.
 */
export function coerceMcpEntry(raw: unknown): McpServerEntry {
  const base = defaultMcpEntry()
  if (!isRecord(raw)) return base
  const transport = isMcpTransport(raw['transport']) ? raw['transport'] : base.transport
  const reconnectRaw = isRecord(raw['reconnect']) ? raw['reconnect'] : {}
  const reconnect = {
    enabled: typeof reconnectRaw['enabled'] === 'boolean' ? reconnectRaw['enabled'] : DEFAULT_RECONNECT.enabled,
    initialDelayMs: positiveOr(reconnectRaw['initialDelayMs'], DEFAULT_RECONNECT.initialDelayMs),
    maxDelayMs: positiveOr(reconnectRaw['maxDelayMs'], DEFAULT_RECONNECT.maxDelayMs),
    maxAttempts: positiveOr(reconnectRaw['maxAttempts'], DEFAULT_RECONNECT.maxAttempts),
  }
  const toolCallTimeoutMs = positiveOr(raw['toolCallTimeoutMs'], 0)
  const closeTimeoutMs = positiveOr(raw['closeTimeoutMs'], 0)
  const toolLoading = raw['toolLoading']
  const oauth = isRecord(raw['oauth']) ? raw['oauth'] : undefined
  return normalizeMcpEntry({
    transport,
    command: stringOr(raw['command'], base.command),
    args: stringArrayOr(raw['args'], base.args),
    env: stringMapOr(raw['env'], base.env),
    cwd: stringOr(raw['cwd'], base.cwd),
    url: stringOr(raw['url'], base.url),
    headers: stringMapOr(raw['headers'], base.headers),
    enabled: typeof raw['enabled'] === 'boolean' ? raw['enabled'] : base.enabled,
    startupTimeoutMs: positiveOr(raw['startupTimeoutMs'], base.startupTimeoutMs),
    ...(toolCallTimeoutMs > 0 ? { toolCallTimeoutMs } : {}),
    ...(closeTimeoutMs > 0 ? { closeTimeoutMs } : {}),
    reconnect,
    ...(toolLoading === 'eager' || toolLoading === 'on-demand' ? { toolLoading } : {}),
    ...(oauth === undefined ? {} : { oauth }),
  })
}

/** Copy an entry without sharing nested arrays or objects. */
export function cloneMcpEntry(entry: McpServerEntry): McpServerEntry {
  return structuredClone(entry)
}

/** Drop cross-transport fields and empty optional numbers before writing. */
export function normalizeMcpEntry(entry: McpServerEntry): McpServerEntry {
  const next = cloneMcpEntry(entry)
  if (next.transport === 'stdio') {
    next.url = ''
    next.headers = {}
  } else {
    next.command = ''
    next.args = []
    next.env = {}
    next.cwd = ''
  }
  next.args = next.args.filter((arg) => arg !== '')
  if (next.toolCallTimeoutMs === undefined || !Number.isFinite(next.toolCallTimeoutMs) || next.toolCallTimeoutMs <= 0) {
    delete next.toolCallTimeoutMs
  }
  if (next.closeTimeoutMs !== undefined && (!Number.isFinite(next.closeTimeoutMs) || next.closeTimeoutMs <= 0)) {
    delete next.closeTimeoutMs
  }
  if (!Number.isFinite(next.startupTimeoutMs) || next.startupTimeoutMs <= 0) next.startupTimeoutMs = 30_000
  return next
}
