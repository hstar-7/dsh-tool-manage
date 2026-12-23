import type { InjectionPolicy, OtherToolInfo, ToolGroupInfo } from '../../shared/contracts.ts'
import type { ProtectionConfig, ProtectionLock } from '../../shared/protection.ts'
import type { ToolGroupDocument } from '../../shared/tool-groups.ts'
import { DEFAULT_GROUP_ID } from '../../shared/tool-groups.ts'
import { effectiveGroupOf, protectionOf } from './document.ts'
import { ALLOW_ALL } from './store.ts'

/** Build the group rows the Other page renders from the current inventory. */
export function buildToolGroups(
  document: ToolGroupDocument,
  policy: InjectionPolicy,
  protection: ProtectionConfig | undefined,
  tools: readonly string[],
): ToolGroupInfo[] {
  const members = new Map<string, string[]>()
  const add = (id: string, tool: string): void => {
    const list = members.get(id)
    if (list === undefined) members.set(id, [tool])
    else list.push(tool)
  }
  for (const tool of tools) add(effectiveGroupOf(document, protection, tool), tool)

  const out: ToolGroupInfo[] = []
  const defaultLocks = new Set<ProtectionLock>(['rename', 'delete'])
  for (const lock of protection?.groups[DEFAULT_GROUP_ID]?.locked ?? []) defaultLocks.add(lock)
  const defaultInjection = protection?.groups[DEFAULT_GROUP_ID]?.injection ?? 'configurable'
  out.push({
    id: DEFAULT_GROUP_ID,
    name: DEFAULT_GROUP_ID,
    ...(document.defaultDescription === undefined ? {} : { description: document.defaultDescription }),
    builtin: true,
    members: (members.get(DEFAULT_GROUP_ID) ?? []).sort((left, right) => left.localeCompare(right)),
    injection: policy.toolGroups[DEFAULT_GROUP_ID] ?? ALLOW_ALL,
    locked: [...defaultLocks],
    injectionMode: defaultInjection,
    protected: true,
  })

  const custom = Object.entries(document.groups).sort((left, right) => left[1].name.localeCompare(right[1].name))
  for (const [id, record] of custom) {
    const locked = protection?.groups[id]?.locked ?? []
    const injectionMode = protection?.groups[id]?.injection ?? 'configurable'
    out.push({
      id,
      name: record.name,
      ...(record.description === undefined ? {} : { description: record.description }),
      builtin: false,
      members: (members.get(id) ?? []).sort((left, right) => left.localeCompare(right)),
      injection: policy.toolGroups[id] ?? ALLOW_ALL,
      locked: [...locked],
      injectionMode,
      protected: locked.includes('delete') || injectionMode !== 'configurable',
    })
  }
  return out
}

/** Synthesize the reserved PTC transport tool the panel always shows. */
export function runCodeTool(protection: ProtectionConfig | undefined): OtherToolInfo {
  return {
    name: 'run_code',
    description: 'PTC code executor (reserved core tool).',
    parameters: {},
    global: true,
    presets: [],
    group: protection?.tools['run_code']?.group ?? DEFAULT_GROUP_ID,
    protection: protectionOf(protection, 'run_code', DEFAULT_GROUP_ID),
    enforceable: false,
  }
}

/** Enrich one collector row with group and protection data. */
export function enrichTool(
  tool: Omit<OtherToolInfo, 'group' | 'protection' | 'enforceable'>,
  document: ToolGroupDocument,
  protection: ProtectionConfig | undefined,
  enforceable: boolean,
): OtherToolInfo {
  const group = effectiveGroupOf(document, protection, tool.name)
  return { ...tool, group, protection: protectionOf(protection, tool.name, group), enforceable }
}
