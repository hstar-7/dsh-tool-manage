/**
 * Session-level tool visibility state.
 *
 * The stored document is sparse: it records only explicit unlocks. Hidden is
 * the default produced by the existing policy layers; an unlocked group or
 * tool overrides a group-policy hide for the current session unless protection
 * forbids it.
 */

import type { InjectionVisibility } from './contracts/visibility.ts'
import { MCP_SERVER_NAME } from './mcp.ts'

/** Version this build writes. */
export const SESSION_VISIBILITY_VERSION = 1
/** Bound one session's explicit unlock lists. */
export const MAX_SESSION_TOOL_ENTRIES = 200
/** Longest accepted public tool name in a session file. */
const MAX_TOOL_NAME = 200
/** Group ids match the tool-group document; `default` is valid. */
const GROUP_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/
/** MCP server groups are namespaced because server names allow mixed case and underscores. */
export const MCP_GROUP_PREFIX = 'mcp:'

/** The session group id for one MCP server. */
export function mcpGroupId(server: string): string {
  return `${MCP_GROUP_PREFIX}${server}`
}

/** Whether an id is an MCP server group id. */
export function isMcpGroupId(value: string): boolean {
  return value.startsWith(MCP_GROUP_PREFIX) && MCP_SERVER_NAME.test(value.slice(MCP_GROUP_PREFIX.length))
}

/** Whether an id is a valid session unlock group: a tool group or an MCP server group. */
export function isSessionGroupId(value: string): boolean {
  return GROUP_ID.test(value) || isMcpGroupId(value)
}

/** The canonical session-level unlock state. */
export interface SessionVisibilityState {
  version: 1
  unlockedGroups: string[]
  unlockedTools: string[]
}

/** The subset the deny compiler needs from one session. */
export interface SessionToolUnlock {
  unlockedGroups?: readonly string[]
  unlockedTools?: readonly string[]
}

/** A document with no unlocks. */
export function emptySessionVisibilityState(): SessionVisibilityState {
  return { version: 1, unlockedGroups: [], unlockedTools: [] }
}

function normalizeList(raw: unknown, label: string, validate: (value: string) => boolean): string[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) throw new Error(`session-visibility: "${label}" must be an array`)
  const out = new Set<string>()
  for (const item of raw) {
    if (typeof item !== 'string') throw new Error(`session-visibility: "${label}" entries must be strings`)
    const trimmed = item.trim()
    if (trimmed === '' || !validate(trimmed)) {
      throw new Error(`session-visibility: invalid entry in "${label}"`)
    }
    out.add(trimmed)
  }
  if (out.size > MAX_SESSION_TOOL_ENTRIES) {
    throw new Error(`session-visibility: "${label}" has too many entries`)
  }
  return [...out].sort()
}

/** Validate and copy one stored session file. Structural damage throws. */
export function normalizeSessionVisibilityState(input: unknown): SessionVisibilityState {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new Error('session-visibility: expected an object')
  }
  const record = input as Record<string, unknown>
  if (record['version'] !== SESSION_VISIBILITY_VERSION) {
    throw new Error(`session-visibility: unsupported version ${String(record['version'])}`)
  }
  const unlockedGroups = normalizeList(record['unlockedGroups'], 'unlockedGroups', isSessionGroupId)
  const unlockedTools = normalizeList(
    record['unlockedTools'],
    'unlockedTools',
    (value) => value.length <= MAX_TOOL_NAME && !value.includes('\n'),
  )
  return { version: SESSION_VISIBILITY_VERSION, unlockedGroups, unlockedTools }
}

/** One on-demand hidden group in the session catalog. */
export interface SessionCatalogGroup {
  id: string
  name: string
  description?: string
  /** Hidden tools still loadable in this group. */
  toolCount: number
}

export interface SessionCatalogResult {
  groups: SessionCatalogGroup[]
}

/** One tool row in a group browse result. */
export interface SessionBrowseTool {
  name: string
  description: string
  descriptionTruncated?: boolean
  visible: boolean
}

export interface SessionGroupBrowseResult {
  groupId: string
  name: string
  description?: string
  visibility: InjectionVisibility
  tools: SessionBrowseTool[]
}

export interface SessionLoadGroupResult {
  groupId: string
  unlockedGroups: string[]
  alreadyVisible?: boolean
}

export interface SessionLoadToolResult {
  tool: string
  unlockedTools: string[]
  alreadyVisible?: boolean
}
