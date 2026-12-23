/**
 * User-created tool groups.
 *
 * Every non-MCP tool belongs to exactly one group. `default` is virtual and
 * never stored; an assignment that points at `default` is omitted. The Host
 * owns the file; this module owns validation and the wire shape.
 */

import { MCP_SERVER_NAME } from './mcp.ts'

/** The built-in group every unassigned tool falls into. */
export const DEFAULT_GROUP_ID = 'default'
/** Stable, bounded group ids; `default` is reserved. */
export const TOOL_GROUP_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/
/** Group names stay readable. */
export const MAX_GROUP_NAME = 80
/** Group descriptions stay short; the hidden-group prompt also truncates them. */
export const MAX_GROUP_DESCRIPTION = 500
/** MCP server description entries; one per configured server. */
export const MAX_MCP_DESCRIPTIONS = 200
/** Group count bound. */
export const MAX_GROUPS = 50
/** Assignment count bound. */
export const MAX_ASSIGNMENTS = 1000

/** One stored custom group. */
export interface ToolGroupRecord {
  name: string
  description?: string
  createdAt: string
  updatedAt: string
}

/** The complete stored document. */
export interface ToolGroupDocument {
  version: 1
  groups: Record<string, ToolGroupRecord>
  assignments: Record<string, string>
  /** Optional description for the virtual `default` group. */
  defaultDescription?: string
  /** Optional descriptions for virtual MCP groups, keyed by MCP server name. */
  mcpDescriptions?: Record<string, string>
}

/** A document with no custom groups and no assignments. */
export function emptyToolGroupDocument(): ToolGroupDocument {
  return { version: 1, groups: {}, assignments: {} }
}

/**
 * Normalize one stored document.
 *
 * Structural damage throws (the Host quarantines the file). Individual bad
 * groups and assignments are dropped with a warning so one hand-edited row
 * cannot hide the rest.
 */
export function normalizeToolGroupDocument(input: unknown): {
  document: ToolGroupDocument
  warnings: string[]
} {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new Error('tool-groups: expected an object')
  }
  const record = input as Record<string, unknown>
  if (record['version'] !== 1) throw new Error(`tool-groups: unsupported version ${String(record['version'])}`)
  const rawGroups = record['groups']
  if (rawGroups !== undefined && (typeof rawGroups !== 'object' || rawGroups === null || Array.isArray(rawGroups))) {
    throw new Error('tool-groups: "groups" must be an object')
  }
  const warnings: string[] = []
  const groups: Record<string, ToolGroupRecord> = {}
  const usedNames = new Set<string>()
  const now = new Date().toISOString()
  for (const [id, raw] of Object.entries((rawGroups as Record<string, unknown> | undefined) ?? {})) {
    if (id === DEFAULT_GROUP_ID || !TOOL_GROUP_ID.test(id)) {
      warnings.push(`分组 id "${id}" 无效，已忽略`)
      continue
    }
    if (Object.keys(groups).length >= MAX_GROUPS) {
      warnings.push(`分组数量超过 ${String(MAX_GROUPS)}，多余分组已忽略`)
      break
    }
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      warnings.push(`分组 "${id}" 不是对象，已忽略`)
      continue
    }
    const item = raw as Record<string, unknown>
    const name = typeof item['name'] === 'string' ? item['name'].trim().replace(/\s+/g, ' ') : ''
    if (name === '' || name.length > MAX_GROUP_NAME) {
      warnings.push(`分组 "${id}" 名称无效，已忽略`)
      continue
    }
    if (name.toLowerCase() === DEFAULT_GROUP_ID) {
      warnings.push(`分组 "${id}" 使用了保留名，已忽略`)
      continue
    }
    if (usedNames.has(name.toLowerCase())) {
      warnings.push(`分组名 "${name}" 重复，已忽略重复项`)
      continue
    }
    usedNames.add(name.toLowerCase())
    const rawDescription = item['description']
    let description: string | undefined
    if (typeof rawDescription === 'string') {
      const trimmedDescription = rawDescription.trim()
      if (trimmedDescription !== '') {
        if (trimmedDescription.length <= MAX_GROUP_DESCRIPTION) description = trimmedDescription
        else warnings.push(`分组 "${id}" 描述过长，已忽略`)
      }
    }
    groups[id] = {
      name,
      ...(description === undefined ? {} : { description }),
      createdAt: typeof item['createdAt'] === 'string' ? item['createdAt'] : now,
      updatedAt: typeof item['updatedAt'] === 'string' ? item['updatedAt'] : now,
    }
  }

  const rawDefaultDescription = record['defaultDescription']
  let defaultDescription: string | undefined
  if (rawDefaultDescription !== undefined) {
    if (typeof rawDefaultDescription !== 'string') {
      warnings.push('默认分组描述无效，已忽略')
    } else {
      const trimmed = rawDefaultDescription.trim()
      if (trimmed !== '') {
        if (trimmed.length <= MAX_GROUP_DESCRIPTION) defaultDescription = trimmed
        else warnings.push('默认分组描述过长，已忽略')
      }
    }
  }

  const rawMcpDescriptions = record['mcpDescriptions']
  const mcpDescriptions: Record<string, string> = {}
  if (rawMcpDescriptions !== undefined) {
    if (typeof rawMcpDescriptions !== 'object' || rawMcpDescriptions === null || Array.isArray(rawMcpDescriptions)) {
      warnings.push('MCP 分组描述无效，已忽略')
    } else {
      for (const [rawServer, rawDescription] of Object.entries(rawMcpDescriptions as Record<string, unknown>)) {
        const server = rawServer.trim()
        if (!MCP_SERVER_NAME.test(server)) {
          warnings.push(`MCP 服务名 "${rawServer}" 无效，描述已忽略`)
          continue
        }
        if (Object.keys(mcpDescriptions).length >= MAX_MCP_DESCRIPTIONS) {
          warnings.push(`MCP 描述数量超过 ${String(MAX_MCP_DESCRIPTIONS)}，多余项已忽略`)
          break
        }
        if (typeof rawDescription !== 'string') {
          warnings.push(`MCP "${server}" 描述无效，已忽略`)
          continue
        }
        const trimmed = rawDescription.trim()
        if (trimmed === '') continue
        if (trimmed.length <= MAX_GROUP_DESCRIPTION) mcpDescriptions[server] = trimmed
        else warnings.push(`MCP "${server}" 描述过长，已忽略`)
      }
    }
  }

  const rawAssignments = record['assignments']
  if (
    rawAssignments !== undefined &&
    (typeof rawAssignments !== 'object' || rawAssignments === null || Array.isArray(rawAssignments))
  ) {
    throw new Error('tool-groups: "assignments" must be an object')
  }
  const assignments: Record<string, string> = {}
  for (const [rawTool, rawGroup] of Object.entries((rawAssignments as Record<string, unknown> | undefined) ?? {})) {
    const tool = rawTool.trim()
    if (tool === '' || tool.length > 200) {
      warnings.push(`工具名 "${rawTool}" 无效，分配已忽略`)
      continue
    }
    if (typeof rawGroup !== 'string' || !TOOL_GROUP_ID.test(rawGroup)) {
      warnings.push(`工具 "${tool}" 的分组无效，分配已忽略`)
      continue
    }
    if (rawGroup === DEFAULT_GROUP_ID) continue
    assignments[tool] = rawGroup
  }
  return {
    document: {
      version: 1,
      groups,
      assignments,
      ...(defaultDescription === undefined ? {} : { defaultDescription }),
      ...(Object.keys(mcpDescriptions).length === 0 ? {} : { mcpDescriptions }),
    },
    warnings,
  }
}

/** Normalize a user-facing group name; throws a user-facing error when invalid. */
export function normalizeGroupName(input: unknown): string {
  if (typeof input !== 'string') throw new Error('分组名称必须是字符串')
  const name = input.trim().replace(/\s+/g, ' ')
  if (name === '') throw new Error('分组名称不能为空')
  if (name.length > MAX_GROUP_NAME) throw new Error(`分组名称不能超过 ${String(MAX_GROUP_NAME)} 个字符`)
  if (name.toLowerCase() === DEFAULT_GROUP_ID) throw new Error('"default" 是保留分组名')
  return name
}

/** Normalize a user-facing group description; empty clears, missing is handled by callers. */
export function normalizeGroupDescription(input: unknown): string | undefined {
  if (typeof input !== 'string') throw new Error('分组描述必须是字符串')
  const description = input.trim().replace(/\r\n/g, '\n')
  if (description === '') return undefined
  if (description.length > MAX_GROUP_DESCRIPTION) {
    throw new Error(`分组描述不能超过 ${String(MAX_GROUP_DESCRIPTION)} 个字符`)
  }
  return description
}
