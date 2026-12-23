/**
 * Shared helpers for the model-facing management tools.
 */
import type { InjectionVisibility } from '../../shared/contracts.ts'
import type { HostContext } from '../context.ts'
import type { SessionCallContext } from '../session-call-context.ts'
import type { SessionVisibilityService } from '../sessions/index.ts'
import { renderJson, ToolError, type ToolTextBlock } from '../tool-kit.ts'

/** `output.render` receives `(arguments, value)`; only the canonical value is rendered. */
export function renderResult(_args: unknown, value: unknown): ToolTextBlock[] {
  return renderJson(value)
}

/** Optional collaborators for the session visibility tool. */
export interface ToolManagerToolDeps {
  sessionVisibility?: SessionVisibilityService
  sessionCallContext?: SessionCallContext
}

/** The three tool-side visibility values. */
export const VISIBILITY_VALUES = ['visible', 'on-demand', 'off'] as const

/** Read an optional preset override map of booleans. */
export function readBooleanMap(record: Record<string, unknown>, key: string): Record<string, boolean> {
  const value = record[key]
  if (value === undefined) return {}
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ToolError('invalid_argument', `"${key}" must be an object of booleans`)
  }
  const out: Record<string, boolean> = {}
  for (const [name, enabled] of Object.entries(value)) {
    if (typeof enabled !== 'boolean') {
      throw new ToolError('invalid_argument', `"${key}.${name}" must be a boolean`)
    }
    out[name] = enabled
  }
  return out
}

/** The preset an Agent currently runs under, preferring the committed projection. */
export function presetOfAgent(ctx: HostContext, agent: unknown): string | undefined {
  const session = (agent as { session?: unknown } | undefined)?.session
  try {
    const presets = ctx.get('agentPresets') as { presetForSession?(session: unknown): string | null } | undefined
    const selected = presets?.presetForSession?.(session)
    if (typeof selected === 'string' && selected !== '') return selected
  } catch {
    // Fall through to the durable header.
  }
  const header = (session as { header?: { agentPreset?: unknown } } | undefined)?.header?.agentPreset
  return typeof header === 'string' && header !== '' ? header : undefined
}

/** The canonical shape assertions used only by the text renderer. */
export function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

export function arrayOf(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
    : []
}

/** Read an optional preset override map of three-state visibility values. */
export function readVisibilityMap(record: Record<string, unknown>, key: string): Record<string, InjectionVisibility> {
  const value = record[key]
  if (value === undefined) return {}
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ToolError('invalid_argument', `"${key}" must be an object of visible|on-demand|off`)
  }
  const out: Record<string, InjectionVisibility> = {}
  for (const [name, visibility] of Object.entries(value)) {
    if (typeof visibility !== 'string' || !(VISIBILITY_VALUES as readonly string[]).includes(visibility)) {
      throw new ToolError('invalid_argument', `"${key}.${name}" must be visible, on-demand, or off`)
    }
    out[name] = visibility as InjectionVisibility
  }
  return out
}
