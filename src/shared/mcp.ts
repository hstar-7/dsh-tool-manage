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
