/**
 * Protection rules for the tool manager.
 *
 * The document is shipped inside the package, not edited by the user. It fixes
 * the invariants the panel must not offer to change: which groups and tools
 * are read-only, which injection mode they have, and the `run_code` reservation.
 * A missing or malformed document is a real error, never a silent fallback.
 */

/** How protection may influence a target's injection. */
export type ProtectionInjection = 'configurable' | 'always' | 'never'

/** One capability the protection document may lock. */
export type ProtectionLock = 'rename' | 'delete' | 'groupTest' | 'group' | 'toolTest' | 'config'

/** The group section of the protection document. */
export interface ProtectionGroupRule {
  /** Capabilities the panel must not offer. */
  locked: ProtectionLock[]
  /** Whether the group's injection is editable, forced on, or forced off. */
  injection: ProtectionInjection
}

/** The tool section of the protection document. */
export interface ProtectionToolRule {
  /** Fixed group; overrides any stored assignment. */
  group?: string
  /** Capabilities the panel must not offer. */
  locked: ProtectionLock[]
  /** Whether the tool's injection is editable, forced on, or forced off. */
  injection: ProtectionInjection
}

/** The complete, validated protection document. */
export interface ProtectionConfig {
  version: 1
  groups: Record<string, ProtectionGroupRule>
  tools: Record<string, ProtectionToolRule>
  /**
   * Tool rules keyed by the logical tool name under this plugin's own MCP
   * server. The Host expands each key to the actual public name at runtime;
   * package files never need to know which server-name fallback won.
   */
  serverTools?: Record<string, ProtectionToolRule>
}

/** Why the protection document could not be used, plus its path. */
export interface ProtectionStatusInfo {
  error?: string
  path?: string
}

/** Every valid lock value; unknown values are ignored for forward compatibility. */
const LOCKS: readonly ProtectionLock[] = ['rename', 'delete', 'groupTest', 'group', 'toolTest', 'config']
/** Every valid injection value. */
const INJECTIONS: readonly ProtectionInjection[] = ['configurable', 'always', 'never']
/** Group ids are stable and bounded. */
const GROUP_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/
/** Tool names are public names; keep them bounded without inventing a charset. */
const MAX_TOOL_NAME = 200
/** Group count bound. */
const MAX_GROUPS = 50
/** Tool count bound. */
const MAX_TOOLS = 500

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizeLocks(raw: unknown): ProtectionLock[] {
  if (!Array.isArray(raw)) return []
  const out: ProtectionLock[] = []
  for (const entry of raw) {
    if (typeof entry !== 'string') continue
    if (!(LOCKS as readonly string[]).includes(entry)) continue
    if (!out.includes(entry as ProtectionLock)) out.push(entry as ProtectionLock)
  }
  return out
}

function normalizeInjection(raw: unknown): ProtectionInjection {
  return typeof raw === 'string' && (INJECTIONS as readonly string[]).includes(raw)
    ? (raw as ProtectionInjection)
    : 'configurable'
}

/**
 * Validate and copy one protection document.
 * Unknown lock entries are ignored; unknown top-level keys are ignored.
 */
export function normalizeProtection(input: unknown): ProtectionConfig {
  if (!isRecord(input)) throw new Error('protection: expected an object')
  if (input['version'] !== 1) throw new Error(`protection: unsupported version ${String(input['version'])}`)
  const rawGroups = input['groups']
  if (rawGroups !== undefined && !isRecord(rawGroups)) throw new Error('protection: "groups" must be an object')
  const groups: Record<string, ProtectionGroupRule> = {}
  for (const [id, raw] of Object.entries(rawGroups ?? {})) {
    if (!GROUP_ID.test(id)) throw new Error(`protection: invalid group id "${id}"`)
    if (Object.keys(groups).length >= MAX_GROUPS) throw new Error('protection: too many groups')
    if (!isRecord(raw)) throw new Error(`protection: group "${id}" must be an object`)
    groups[id] = { locked: normalizeLocks(raw['locked']), injection: normalizeInjection(raw['injection']) }
  }
  const rawTools = input['tools']
  if (rawTools !== undefined && !isRecord(rawTools)) throw new Error('protection: "tools" must be an object')
  const tools: Record<string, ProtectionToolRule> = {}
  for (const [name, raw] of Object.entries(rawTools ?? {})) {
    const trimmed = name.trim()
    if (trimmed === '' || trimmed.length > MAX_TOOL_NAME) throw new Error(`protection: invalid tool name "${name}"`)
    if (Object.keys(tools).length >= MAX_TOOLS) throw new Error('protection: too many tools')
    if (!isRecord(raw)) throw new Error(`protection: tool "${trimmed}" must be an object`)
    const group = raw['group']
    if (group !== undefined && (typeof group !== 'string' || !GROUP_ID.test(group))) {
      throw new Error(`protection: tool "${trimmed}" has an invalid group`)
    }
    tools[trimmed] = {
      ...(group === undefined ? {} : { group }),
      locked: normalizeLocks(raw['locked']),
      injection: normalizeInjection(raw['injection']),
    }
  }
  const rawServerTools = input['serverTools']
  if (rawServerTools !== undefined && !isRecord(rawServerTools)) {
    throw new Error('protection: "serverTools" must be an object')
  }
  const serverTools: Record<string, ProtectionToolRule> = {}
  for (const [name, raw] of Object.entries(rawServerTools ?? {})) {
    const trimmed = name.trim()
    if (trimmed === '' || trimmed.length > MAX_TOOL_NAME) {
      throw new Error(`protection: invalid server tool name "${name}"`)
    }
    if (Object.keys(serverTools).length >= MAX_TOOLS) throw new Error('protection: too many server tools')
    if (!isRecord(raw)) throw new Error(`protection: server tool "${trimmed}" must be an object`)
    const group = raw['group']
    if (group !== undefined && (typeof group !== 'string' || !GROUP_ID.test(group))) {
      throw new Error(`protection: server tool "${trimmed}" has an invalid group`)
    }
    serverTools[trimmed] = {
      ...(group === undefined ? {} : { group }),
      locked: normalizeLocks(raw['locked']),
      injection: normalizeInjection(raw['injection']),
    }
  }
  return { version: 1, groups, tools, ...(Object.keys(serverTools).length === 0 ? {} : { serverTools }) }
}
