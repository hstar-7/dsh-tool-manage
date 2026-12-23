/**
 * Read-only catalog actions shared by `visibility_manage`.
 */
import type { AgentPresetInfo } from '../../shared/contracts.ts'
import type { HostContext } from '../context.ts'
import { collectOtherTools } from '../other-tools.ts'
import { requireEnum, requireString, ToolError, type ToolRunContextFace } from '../tool-kit.ts'
import { presetOfAgent } from './shared.ts'

const CATALOG_ACTIONS = ['tools', 'tool', 'presets'] as const

/** Run one read-only catalog action from `visibility_manage`. */
export async function runCatalogAction(
  ctx: HostContext,
  args: Record<string, unknown>,
  exec: ToolRunContextFace,
): Promise<unknown> {
  const action = requireEnum(args, 'action', CATALOG_ACTIONS)
  if (action === 'tools') {
    const { tools, warnings } = collectOtherTools(ctx)
    return {
      tools: tools.map(({ parameters: _parameters, ...tool }) => tool),
      warnings,
    }
  }
  if (action === 'tool') {
    const name = requireString(args, 'name')
    const { tools, warnings } = collectOtherTools(ctx)
    const tool = tools.find((candidate) => candidate.name === name)
    if (tool === undefined) throw new ToolError('not_found', `unknown tool "${name}"`)
    return { tool, warnings }
  }
  const presets = ctx.get('agentPresets') as HostContext['agentPresets']
  const list: AgentPresetInfo[] = (await presets?.list()) ?? []
  const defaultId = presets?.defaultId
  const current = exec.agent === undefined ? undefined : presetOfAgent(ctx, exec.agent)
  return {
    presets: list.map((preset) => ({ ...preset, isDefault: preset.id === defaultId })),
    ...(defaultId === undefined ? {} : { defaultId }),
    ...(current === undefined ? {} : { currentPreset: current }),
  }
}
