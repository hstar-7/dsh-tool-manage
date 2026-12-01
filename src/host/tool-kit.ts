/**
 * Minimal model-facing tool scaffolding for the Host half.
 *
 * The plugin ships no `@deepseek-ai/*` runtime import: a profile install
 * resolves the plugin from the profile directory, where the Harness packages
 * are not necessarily visible. These definitions therefore speak the registry's
 * plain `ToolDefinition` shape directly. The helpers only narrow arguments and
 * render canonical JSON; the registry and the executor pipeline own the rest.
 */

/** One model-facing text block. */
export interface ToolTextBlock {
  type: 'text'
  text: string
}

/** The execution facts the tool bodies use. */
export interface ToolRunContextFace {
  /** Caller-owned cancellation. */
  signal: AbortSignal
  /** The Agent on whose behalf the call runs, when the executor supplies one. */
  agent?: unknown
}

/** The subset of `ToolDefinition` this plugin builds. */
export interface ToolDefinitionFace {
  name: string
  description: string
  parameters: Record<string, unknown>
  output: {
    schema: Record<string, unknown>
    render(args: unknown, value: unknown): ToolTextBlock[]
  }
  execute(args: unknown, exec: ToolRunContextFace): Promise<unknown>
}

/** Whether a value is a plain data object. */
export function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const prototype = Object.getPrototypeOf(value) as unknown
  return prototype === Object.prototype || prototype === null ? (value as Record<string, unknown>) : undefined
}

/** Narrow the call arguments to their implicit object root. */
export function argsRecord(args: unknown): Record<string, unknown> {
  const record = asRecord(args)
  if (record === undefined) throw new Error('arguments must be a JSON object')
  return record
}

/** Read one optional string argument. */
export function readString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key]
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw new Error(`argument "${key}" must be a string`)
  return value
}

/** Read one required string argument. */
export function requireString(record: Record<string, unknown>, key: string): string {
  const value = readString(record, key)
  if (value === undefined || value.trim() === '') throw new Error(`argument "${key}" is required`)
  return value
}

/** Read one optional enum argument. */
export function readEnum<const T extends string>(
  record: Record<string, unknown>,
  key: string,
  values: readonly T[],
): T | undefined {
  const value = record[key]
  if (value === undefined) return undefined
  if (typeof value !== 'string' || !(values as readonly string[]).includes(value)) {
    throw new Error(`argument "${key}" must be one of ${values.join(', ')}`)
  }
  return value as T
}

/** Read one required enum argument. */
export function requireEnum<const T extends string>(
  record: Record<string, unknown>,
  key: string,
  values: readonly T[],
): T {
  const value = readEnum(record, key, values)
  if (value === undefined) throw new Error(`argument "${key}" is required`)
  return value
}

/** Read one optional boolean argument. */
export function readBoolean(record: Record<string, unknown>, key: string): boolean | undefined {
  const value = record[key]
  if (value === undefined) return undefined
  if (typeof value !== 'boolean') throw new Error(`argument "${key}" must be a boolean`)
  return value
}

/** Read one optional finite number argument. */
export function readNumber(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key]
  if (value === undefined) return undefined
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`argument "${key}" must be a finite number`)
  return value
}

/** Read one optional string array argument. */
export function readStringArray(record: Record<string, unknown>, key: string): string[] | undefined {
  const value = record[key]
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new Error(`argument "${key}" must be an array of strings`)
  }
  return value as string[]
}

/** Read one optional string map argument. */
export function readStringMap(record: Record<string, unknown>, key: string): Record<string, string> | undefined {
  const value = record[key]
  if (value === undefined) return undefined
  const map = asRecord(value)
  if (map === undefined) throw new Error(`argument "${key}" must be an object of strings`)
  const out: Record<string, string> = {}
  for (const [entryKey, entryValue] of Object.entries(map)) {
    if (typeof entryValue !== 'string') throw new Error(`argument "${key}.${entryKey}" must be a string`)
    out[entryKey] = entryValue
  }
  return out
}

/** Read one optional object argument. */
export function readObject(record: Record<string, unknown>, key: string): Record<string, unknown> | undefined {
  const value = record[key]
  if (value === undefined) return undefined
  const object = asRecord(value)
  if (object === undefined) throw new Error(`argument "${key}" must be an object`)
  return object
}

/** Render a canonical value as the model-facing text block. */
export function renderJson(value: unknown): ToolTextBlock[] {
  const text = JSON.stringify(value, null, 2)
  return [{ type: 'text', text: text === undefined ? 'null' : text }]
}

/** A tool failure with a stable machine-readable code. */
export class ToolError extends Error {
  /** Stable code the caller can branch on. */
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'ToolError'
    this.code = code
  }
}

/** Require an explicit confirmation for a destructive action. */
export function requireConfirm(record: Record<string, unknown>, action: string): void {
  if (record['confirm'] !== true) {
    throw new ToolError('confirmation_required', `${action} requires "confirm": true`)
  }
}
