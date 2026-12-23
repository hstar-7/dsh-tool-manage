import type { ProtectionConfig, ProtectionInjection, ProtectionLock } from '../../shared/protection.ts'
import type { ToolGroupDocument } from '../../shared/tool-groups.ts'
import { DEFAULT_GROUP_ID } from '../../shared/tool-groups.ts'

/** Whether a group id currently exists, including the virtual default. */
export function hasToolGroup(document: ToolGroupDocument, id: string): boolean {
  return id === DEFAULT_GROUP_ID || Object.hasOwn(document.groups, id)
}

/** Human label for one group. */
export function toolGroupLabel(document: ToolGroupDocument, id: string): string {
  if (id === DEFAULT_GROUP_ID) return 'default'
  return document.groups[id]?.name ?? id
}

/** The raw stored assignment, without protection or fallback. */
export function assignedGroupOf(document: ToolGroupDocument, tool: string): string | undefined {
  return document.assignments[tool]
}

/** The effective group after protection overrides and fallback. */
export function effectiveGroupOf(
  document: ToolGroupDocument,
  protection: ProtectionConfig | undefined,
  tool: string,
): string {
  const fixed = protection?.tools[tool]?.group
  if (fixed !== undefined) return fixed
  const assigned = document.assignments[tool]
  if (assigned === undefined || assigned === DEFAULT_GROUP_ID) return DEFAULT_GROUP_ID
  // An assignment to a removed group falls back to default; health reports the
  // dangling assignment separately so the user can clear it.
  return Object.hasOwn(document.groups, assigned) ? assigned : DEFAULT_GROUP_ID
}

/** Merge tool- and group-level locks into the capabilities the tool row shows. */
export function protectionOf(
  protection: ProtectionConfig | undefined,
  tool: string,
  group: string,
): { group: string; locked: ProtectionLock[]; injection: ProtectionInjection } {
  const groupRule = protection?.groups[group]
  const toolRule = protection?.tools[tool]
  const locked: ProtectionLock[] = []
  for (const lock of toolRule?.locked ?? []) if (!locked.includes(lock)) locked.push(lock)
  for (const lock of groupRule?.locked ?? []) {
    if ((lock === 'group' || lock === 'toolTest' || lock === 'config') && !locked.includes(lock)) locked.push(lock)
  }
  return {
    group: toolRule?.group ?? group,
    locked,
    injection: toolRule?.injection ?? groupRule?.injection ?? 'configurable',
  }
}

/** Resolve one group's display name, or undefined when it is not a group. */
export function groupNameOf(document: ToolGroupDocument, id: string): string | undefined {
  if (id === DEFAULT_GROUP_ID) return 'default'
  return document.groups[id]?.name
}

/** Resolve one group's description, including the virtual default group. */
export function groupDescriptionOf(document: ToolGroupDocument, id: string): string | undefined {
  if (id === DEFAULT_GROUP_ID) return document.defaultDescription
  return document.groups[id]?.description
}

/** Resolve one MCP virtual group's description. */
export function mcpDescriptionOf(document: ToolGroupDocument, server: string): string | undefined {
  return document.mcpDescriptions?.[server]
}
