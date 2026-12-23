/**
 * Shared constants, shapes, and text helpers for session visibility.
 */

/** Code points kept from a tool or group description in compact output. */
export const MAX_COMPACT_DESCRIPTION = 200

/** The Agent shape visibility calculations need. */
export interface VisibilityAgent {
  id: string
  session?: { header?: { agentPreset?: string } }
  ctx?: { tools?: unknown }
}

export interface ToolRecord {
  name: string
  description: string
  parameters: Record<string, unknown>
  group: string
}

export interface GroupRow {
  id: string
  name: string
  description?: string
  builtin: boolean
  members: string[]
  mcp: boolean
}

/** Truncate text to a code-point budget, adding an ellipsis when shortened. */
export function truncateDescription(text: string, max = MAX_COMPACT_DESCRIPTION): { text: string; truncated: boolean } {
  const chars = Array.from(text)
  if (chars.length <= max) return { text, truncated: false }
  return { text: `${chars.slice(0, Math.max(0, max - 1)).join('')}…`, truncated: true }
}
