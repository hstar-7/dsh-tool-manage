import type { ConfigIssue } from './skills.ts'

/** One MCP tool as the host registry exposes it. */
export interface McpToolInfo {
  /** Raw tool name without the `mcp__<server>__` prefix. */
  name: string
  description: string
  parameters: Record<string, unknown>
}

/** `GET /dsh-tool-manage/mcp/tools` answer, grouped by server key. */
export interface McpToolsResult {
  servers: Record<string, McpToolInfo[]>
}

/** One configured, registered, or retained MCP server. */
export interface McpServerSummaryInfo {
  name: string
  /** Plugin-owned description stored in `tool-groups.json`. */
  description?: string
  configured: boolean
  registered: boolean
  enabled: boolean
  transport: string
  endpoint: string
  status?: unknown
  tools: string[]
}

/** `GET /dsh-tool-manage/mcp/servers` answer. */
export interface McpServersResult {
  servers: McpServerSummaryInfo[]
  warnings: string[]
  /** False when settings/manager/registry was unreadable. */
  complete: boolean
  /** Persisted MCP injection rules whose server no longer binds. */
  issues: ConfigIssue[]
}

/** MCP transports the manager supports. */
export type McpTransport = 'stdio' | 'streamable-http'

/** Reconnect policy carried by every managed entry. */
export interface McpReconnectConfig {
  enabled: boolean
  initialDelayMs: number
  maxDelayMs: number
  maxAttempts: number
}

/** One managed MCP server entry, mirroring `dsh-mcp-manager`'s resolved shape. */
export interface McpServerEntry {
  transport: McpTransport
  command: string
  args: string[]
  env: Record<string, string>
  cwd: string
  url: string
  headers: Record<string, string>
  enabled: boolean
  toolCallTimeoutMs?: number
  startupTimeoutMs: number
  closeTimeoutMs?: number
  reconnect: McpReconnectConfig
  /** Whether the server's tools join every list eagerly or load on demand. */
  toolLoading?: 'eager' | 'on-demand'
  /** OAuth settings owned by the MCP client host; preserved across panel saves. */
  oauth?: Record<string, unknown>
}

/** The complete configured server map stored in the `mcp-manager` row. */
export type McpServerMap = Record<string, McpServerEntry>

/** Runtime status published by the MCP manager, kept loose across versions. */
export interface McpStatusView {
  state: string
  toolCount?: number
  connectedAt?: number
  attempt?: number
  maxAttempts?: number
  nextRetryAtMs?: number
  lastError?: string
  reason?: string
  result?: unknown
}

/** One row of the manager's watch stream. */
export interface McpServerView {
  name: string
  configured: boolean
  status: McpStatusView
}

/** One connection-state transition the panel kept, so a slow or looping connect can be explained. */
export interface McpStatusEvent {
  /** Epoch milliseconds when the Host recorded the transition. */
  at: number
  state: string
  /** Consecutive failed attempts for `connecting`/`reconnecting`. */
  attempt?: number
  toolCount?: number
  lastError?: string
  reason?: string
}

/** One captured stream of a diagnostic run. */
export interface McpDiagnoseStream {
  /** Captured text, redacted and bounded; the tail when `truncated`. */
  text: string
  /** Whole-stream bytes observed, including text dropped from the front. */
  bytes: number
  /** Whether the in-memory cap dropped the head of the stream. */
  truncated: boolean
}

/** One diagnostic capture: the configured stdio command run with both channels collected. */
export interface McpDiagnoseResult {
  name: string
  /** The argv actually spawned, redacted. */
  commandLine: string
  cwd: string
  /** Environment keys passed on top of the Host's scrubbed base; values never leave the Host. */
  envKeys: string[]
  /** Credential template names referenced by the entry. */
  credentials: string[]
  /** Credential templates that did not resolve; their placeholder stayed in place. */
  missingCredentials: string[]
  /** Capture window in milliseconds. */
  windowMs: number
  durationMs: number
  /** True when the process was still running at the end of the window and got terminated. */
  timedOut: boolean
  exitCode: number | null
  signal: string | null
  stdout: McpDiagnoseStream
  stderr: McpDiagnoseStream
  /** Facts worth acting on, in reading order. */
  notes: string[]
  /** Spawn failure text when the command never started. */
  error?: string
}
