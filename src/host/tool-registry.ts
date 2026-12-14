/**
 * Read DSH's tool registry across both service generations.
 *
 * DSH 0.2 exposes `definitions(scope)` and a private `view(scope)`; DSH 0.3
 * replaced them with `visible(scope)`, `names(scope)` and `getAll(scope)`.
 * Callers only need model-facing definitions, restrictable names and whether
 * one tool can see another, so this adapter normalises those three reads.
 *
 * All scopes are the Agent object (or undefined for the unscoped view), not
 * `agent.ctx`: DSH keys its per-Agent layers by the Agent itself.
 */

/** One model-facing tool definition, reduced to what this plugin reads. */
export interface ToolDefinitionLike {
  name: string
  description: string
  parameters: Record<string, unknown>
}

/** The structural tool registry face; every member is optional. */
export interface ToolRegistryFace {
  definitions?(scope?: unknown): readonly unknown[]
  view?(scope?: unknown): unknown
  visible?(scope?: unknown): unknown
  names?(scope?: unknown): unknown
  getAll?(scope?: unknown): readonly unknown[]
  get?(name: string, scope?: unknown): unknown
  restrict?(filter: { allow?: readonly string[]; deny?: readonly string[] }): () => void
}

function objectOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined
}

function faceOf(tools: unknown): ToolRegistryFace | undefined {
  return objectOf(tools) as ToolRegistryFace | undefined
}

/** Read a set-like collection of names without trusting its element types. */
function stringsOf(value: unknown): string[] | undefined {
  if (value === undefined || value === null || typeof value !== 'object' || !(Symbol.iterator in value)) {
    return undefined
  }
  const out: string[] = []
  for (const item of value as Iterable<unknown>) {
    if (typeof item === 'string') out.push(item)
  }
  return out
}

/** Resolve one candidate to a model-facing definition, when it is one. */
function asDefinition(value: unknown): ToolDefinitionLike | undefined {
  const record = objectOf(value)
  if (record === undefined || typeof record.name !== 'string' || record.name === '') return undefined
  const description = typeof record.description === 'string' ? record.description : ''
  const parameters = Array.isArray(record.parameters) ? {} : (objectOf(record.parameters) ?? {})
  return { name: record.name, description, parameters }
}

/** Flatten `ToolDefinition | AmbiguousCandidate` values into definitions. */
function definitionsOf(values: Iterable<unknown>): ToolDefinitionLike[] {
  const out: ToolDefinitionLike[] = []
  for (const value of values) {
    const record = objectOf(value)
    if (record !== undefined && !('name' in record) && Array.isArray(record.definitions)) {
      for (const inner of record.definitions as readonly unknown[]) {
        const definition = asDefinition(inner)
        if (definition !== undefined) out.push(definition)
      }
      continue
    }
    const definition = asDefinition(value)
    if (definition !== undefined) out.push(definition)
  }
  return out
}

/** Read the visible definitions for one scope from either service generation. */
export function toolDefinitions(tools: unknown, scope?: unknown): readonly ToolDefinitionLike[] {
  const face = faceOf(tools)
  if (face === undefined) return []
  if (typeof face.definitions === 'function') {
    return definitionsOf(face.definitions(scope))
  }
  if (typeof face.visible === 'function') {
    const visible = face.visible(scope)
    if (visible instanceof Map) return definitionsOf(visible.values())
    if (Array.isArray(visible)) return definitionsOf(visible)
    if (visible !== null && typeof visible === 'object' && Symbol.iterator in visible) {
      return definitionsOf(visible as Iterable<unknown>)
    }
    return []
  }
  if (typeof face.view === 'function') {
    const view = objectOf(face.view(scope))
    const visible = view?.['visible']
    if (visible instanceof Map) return definitionsOf(visible.values())
    if (Array.isArray(visible)) return definitionsOf(visible)
    return []
  }
  if (typeof face.getAll === 'function') {
    return definitionsOf(face.getAll(scope))
  }
  return []
}

/** Read the names a scope may restrict, pre-restriction; undefined when unavailable. */
export function restrictableToolNames(tools: unknown, scope?: unknown): readonly string[] | undefined {
  const face = faceOf(tools)
  if (face === undefined) return undefined
  if (typeof face.names === 'function') {
    const names = objectOf(face.names(scope))
    const restrictable = stringsOf(names?.['restrictable'])
    if (restrictable !== undefined) return restrictable
  }
  if (typeof face.view === 'function') {
    const view = objectOf(face.view(scope))
    const restrictable = stringsOf(view?.['restrictableNames'])
    if (restrictable !== undefined) return restrictable
  }
  return undefined
}

/** Whether one tool name is visible to a scope. */
export function hasVisibleTool(tools: unknown, name: string, scope?: unknown): boolean {
  const face = faceOf(tools)
  if (face === undefined) return false
  if (typeof face.visible === 'function') {
    const visible = face.visible(scope)
    if (visible instanceof Map) return visible.has(name)
    if (Array.isArray(visible)) {
      return visible.some((value) => {
        const record = objectOf(value)
        if (record !== undefined && !('name' in record) && Array.isArray(record.definitions)) {
          return (record.definitions as readonly unknown[]).some((inner) => asDefinition(inner)?.name === name)
        }
        return asDefinition(value)?.name === name
      })
    }
    if (visible !== null && typeof visible === 'object' && Symbol.iterator in visible) {
      for (const value of visible as Iterable<unknown>) {
        if (asDefinition(value)?.name === name) return true
      }
      return false
    }
  }
  if (typeof face.view === 'function') {
    const view = objectOf(face.view(scope))
    const visible = view?.['visible']
    if (visible instanceof Map) return visible.has(name)
    if (Array.isArray(visible)) return visible.some((value) => asDefinition(value)?.name === name)
  }
  if (typeof face.get === 'function') return face.get(name, scope) !== undefined
  if (typeof face.getAll === 'function') {
    return face.getAll(scope).some((value) => asDefinition(value)?.name === name)
  }
  return false
}
