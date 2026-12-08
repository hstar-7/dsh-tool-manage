/**
 * Read every non-MCP tool the Host currently exposes.
 *
 * The registry has no owner metadata per definition, so the collector reports
 * what it can prove: the name, the model-facing description and schema, whether
 * the Host global plane defines it, and which live preset scopes can see it.
 * MCP tools belong to the MCP tab and are filtered out here.
 */
import type { OtherToolInfo } from '../shared/contracts.js'
import { MCP_TOOL_PREFIX } from './mcp-tools.js'

/** Bound the rendered answer so a pathological registry cannot flood the panel. */
const MAX_TOOLS = 500

/** The collector row before the route adds group and protection state. */
export type CollectedOtherTool = Omit<OtherToolInfo, 'group' | 'protection' | 'enforceable'>

/** The collector answer. */
export interface CollectedOtherTools {
  tools: CollectedOtherTool[]
  warnings: string[]
  /** False when a registry or an agent scope could not be read completely. */
  complete: boolean
}

interface ToolLike {
  name: string
  description: string
  parameters: Record<string, unknown>
}

interface ToolsFace {
  definitions(scope?: unknown): readonly ToolLike[]
}

interface AgentLike {
  session: unknown
  ctx: { tools?: ToolsFace }
}

/** The Host services this collector reads. */
export interface OtherToolsHost {
  get(name: string): unknown
  on?(event: string, listener: (payload: unknown) => void): () => void
}

/** Read one agent's preset, preferring the committed projection over the header. */
function presetOf(host: OtherToolsHost, agent: AgentLike): string | undefined {
  try {
    const registry = host.get('agentPresets') as
      { presetForSession?(session: unknown): string | null; defaultId?: string } | undefined
    const selected = registry?.presetForSession?.(agent.session)
    if (typeof selected === 'string' && selected !== '') return selected
  } catch {
    // Fall through to the structural header.
  }
  const header = (agent.session as { header?: { agentPreset?: unknown } } | undefined)?.header?.agentPreset
  return typeof header === 'string' && header !== '' ? header : undefined
}

/** Merge one definition into the accumulating map. */
function remember(
  map: Map<string, CollectedOtherTool>,
  definition: ToolLike,
  preset: string | undefined,
  global: boolean,
): void {
  if (definition.name.startsWith(MCP_TOOL_PREFIX)) return
  if (definition.name === 'run_code') return
  const existing = map.get(definition.name)
  if (existing === undefined) {
    map.set(definition.name, {
      name: definition.name,
      description: definition.description,
      parameters: definition.parameters,
      global,
      presets: preset === undefined ? [] : [preset],
    })
    return
  }
  if (global) existing.global = true
  if (preset !== undefined && !existing.presets.includes(preset)) existing.presets.push(preset)
}

/**
 * Collect the non-MCP tool catalog.
 * @param host - the plugin Host context.
 * @returns sorted tools plus non-fatal read problems and a completeness flag.
 */
export function collectOtherTools(host: OtherToolsHost): CollectedOtherTools {
  const map = new Map<string, CollectedOtherTool>()
  const warnings: string[] = []

  try {
    const tools = host.get('tools') as ToolsFace | undefined
    for (const definition of tools?.definitions() ?? []) remember(map, definition, undefined, true)
  } catch (error) {
    warnings.push(`全局工具注册表读取失败：${error instanceof Error ? error.message : String(error)}`)
  }

  let agents: readonly AgentLike[] = []
  try {
    agents = (host.get('agents') as { list(): readonly AgentLike[] } | undefined)?.list() ?? []
  } catch {
    agents = []
  }
  for (const agent of agents) {
    const preset = presetOf(host, agent)
    try {
      const tools = agent.ctx.tools
      for (const definition of tools?.definitions() ?? []) remember(map, definition, preset, false)
    } catch {
      // A disposing Agent scope contributes nothing; the global pass still ran.
    }
  }

  const tools = [...map.values()].sort((left, right) => left.name.localeCompare(right.name)).slice(0, MAX_TOOLS)
  if (map.size > MAX_TOOLS) warnings.push(`工具数量超过 ${String(MAX_TOOLS)}，只展示前 ${String(MAX_TOOLS)} 个。`)
  return { tools, warnings, complete: warnings.length === 0 }
}
