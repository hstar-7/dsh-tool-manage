/**
 * Input schema helpers and shared schema constants for the model-facing tools.
 */
export { argsRecord } from '../tool-kit.ts'

/** One action variant in a tool's `oneOf` input schema. */
export interface ActionVariant {
  action: string
  description: string
  properties?: Record<string, unknown>
  required?: readonly string[]
}

/** Build an action-discriminated input schema; every branch declares its own required fields. */
export function actionSchema(variants: readonly ActionVariant[]): Record<string, unknown> {
  return {
    type: 'object',
    oneOf: variants.map((variant) => ({
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', const: variant.action, description: variant.description },
        ...variant.properties,
      },
      required: ['action', ...(variant.required ?? [])],
    })),
  }
}

/** The MCP entry patch accepted by create/update. */
export const MCP_ENTRY_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: true,
  properties: {
    transport: { type: 'string', enum: ['stdio', 'streamable-http'] },
    command: { type: 'string', description: 'stdio executable; no shell expansion.' },
    args: { type: 'array', items: { type: 'string' } },
    env: { type: 'object', additionalProperties: true },
    cwd: { type: 'string' },
    url: { type: 'string' },
    headers: { type: 'object', additionalProperties: true },
    enabled: { type: 'boolean' },
    toolCallTimeoutMs: { type: 'number' },
    startupTimeoutMs: { type: 'number' },
    closeTimeoutMs: { type: 'number' },
    toolLoading: { type: 'string', enum: ['eager', 'on-demand'] },
    reconnect: {
      type: 'object',
      additionalProperties: false,
      properties: {
        enabled: { type: 'boolean' },
        initialDelayMs: { type: 'number' },
        maxDelayMs: { type: 'number' },
        maxAttempts: { type: 'number' },
      },
    },
    oauth: { type: 'object', additionalProperties: true },
  },
}

/** Skill frontmatter fields accepted by create/update. */
export const SKILL_FIELDS: Record<string, unknown> = {
  description: { type: 'string' },
  whenToUse: { type: 'string', description: 'Optional routing guidance.' },
  body: { type: 'string' },
  disableModelInvocation: { type: 'boolean' },
  userInvocable: { type: 'boolean', description: 'Default true.' },
}

/** Name/path target shared by skill reads and writes. */
export const SKILL_TARGET: Record<string, unknown> = {
  name: { type: 'string', description: 'Frontmatter name.' },
  path: { type: 'string', description: 'Absolute SKILL.md path; use when names collide.' },
}

/** Per-preset overrides for one injection rule; omitted presets inherit default. */
export const PRESET_OVERRIDES_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: {
    oneOf: [{ type: 'string', enum: ['visible', 'on-demand', 'off'] }, { type: 'boolean' }],
  },
  description:
    'Per-preset overrides; omitted presets inherit default. Skills use booleans; tools use visible|on-demand|off.',
}

/** One issue target: kind plus the exact public name. */
export const ISSUE_TARGET_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  properties: {
    kind: {
      type: 'string',
      enum: ['mcp', 'skill', 'tool', 'unbound'],
      description: 'mcp: MCP tool; skill: Agent Skill; tool: core/plugin tool; unbound: general/unknown issue.',
    },
    name: {
      type: 'string',
      description:
        'Exact public name: mcp__<server>__<tool>, skill frontmatter name, or tool name; omit for general unbound issues.',
    },
  },
  required: ['kind'],
}

/** Shared optional format selector for every session visibility action. */
export const SESSION_FORMAT_SCHEMA: Record<string, unknown> = {
  type: 'string',
  enum: ['text', 'json'],
  description: 'Output format; default text, json returns the canonical object.',
}
