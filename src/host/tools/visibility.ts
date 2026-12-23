/**
 * `visibility_manage` actions.
 */
import type { InjectionPolicy, InjectionVisibility } from '../../shared/contracts.ts'
import type { HostContext } from '../context.ts'
import type { McpPolicyController } from '../policy/index.ts'
import { readBoolean, requireEnum, requireString, ToolError, type ToolRunContextFace } from '../tool-kit.ts'
import { runCatalogAction } from './catalog.ts'
import { readBooleanMap, readVisibilityMap, VISIBILITY_VALUES } from './shared.ts'

const VISIBILITY_ACTIONS = ['get', 'set_injection', 'remove_injection', 'tools', 'tool', 'presets'] as const
const INJECTION_KINDS = ['mcp', 'skill', 'tool-group'] as const

/** Run one `visibility_manage` action. */
export async function runVisibilityAction(
  ctx: HostContext,
  policy: McpPolicyController,
  args: Record<string, unknown>,
  exec: ToolRunContextFace,
): Promise<unknown> {
  const action = requireEnum(args, 'action', VISIBILITY_ACTIONS)
  if (action === 'get') {
    const status = policy.status()
    return {
      policy: policy.current(),
      ...(Object.keys(status).length === 0 ? {} : { status }),
    }
  }
  if (action === 'tools' || action === 'tool' || action === 'presets') return await runCatalogAction(ctx, args, exec)
  const next = JSON.parse(JSON.stringify(policy.current())) as InjectionPolicy
  if (action === 'remove_injection') {
    const kind = requireEnum(args, 'kind', INJECTION_KINDS)
    const name = requireString(args, 'name')
    if (kind === 'mcp') delete next.mcp[name]
    else if (kind === 'skill') delete next.skillInjection[name]
    else delete next.toolGroups[name]
    return { policy: await policy.save(next) }
  }
  const kind = requireEnum(args, 'kind', INJECTION_KINDS)
  const name = requireString(args, 'name')
  if (kind === 'skill') {
    const fallback = readBoolean(args, 'default')
    if (fallback === undefined) throw new ToolError('invalid_argument', 'argument "default" is required')
    const existing = next.skillInjection[name]
    const presets = args['presets'] === undefined ? (existing?.presets ?? {}) : readBooleanMap(args, 'presets')
    next.skillInjection[name] = { default: fallback, presets }
    return { policy: await policy.save(next) }
  }
  const raw = args['default']
  if (typeof raw !== 'string' || !(VISIBILITY_VALUES as readonly string[]).includes(raw)) {
    throw new ToolError('invalid_argument', '"default" must be visible, on-demand, or off')
  }
  const key = kind === 'mcp' ? 'mcp' : 'toolGroups'
  const existing = next[key][name]
  const presets = args['presets'] === undefined ? (existing?.presets ?? {}) : readVisibilityMap(args, 'presets')
  next[key][name] = { default: raw as InjectionVisibility, presets }
  return { policy: await policy.save(next) }
}
