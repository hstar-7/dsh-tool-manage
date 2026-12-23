/**
 * Policy document: version, defaults, validation, and legacy migrations.
 */
import { homedir } from 'node:os'

import type {
  InjectionPolicy,
  InjectionVisibility,
  McpInjectionRule,
  SkillInjectionRule,
} from '../../shared/contracts.ts'
import { LEGACY_SERVER_NAME, SERVER_NAME } from '../../shared/identity.ts'
import { MCP_SERVER_NAME } from '../../shared/mcp.ts'
import { statePath } from '../state.ts'
import { decodeVersionedDocument, type VersionedCodec } from '../state-schema.ts'
import type { ToolRegistryFace } from '../tool-registry.ts'

/** The one policy document version this build writes. */
export const POLICY_VERSION = 7
/** Oldest policy version readable through the migration chain. */
export const POLICY_MIN_VERSION = 1
/** Allowed three-state values. */
const VISIBILITIES: readonly InjectionVisibility[] = ['visible', 'on-demand', 'off']
/** Preset ids stay readable and bounded; they are session-facing identities. */
const PRESET_ID_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/
/** Bound the document so a broken client cannot make it enormous. */
const MAX_PRESETS = 200
const MAX_MCP_SERVERS = 200
/** Skill names follow kebab-case; the policy key is the same identity. */
const SKILL_INJECTION_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
/** Icon glyphs stay short; count code points so emoji fit. */
const MAX_ICON_CODE_POINTS = 8
/** Tool-group ids match the group document; `default` is virtual but valid. */
const TOOL_GROUP_KEY = /^[a-z0-9][a-z0-9_-]{0,63}$/

/** The skill surface one Agent exposes to the mask. */
export interface PolicySkill {
  name: string
  description: string
  invocation?: { modelInvocable?: boolean }
}

/** The Agent surface the policy reads and narrows. */
export interface PolicyAgent {
  id: string
  session: { header: { agentPreset?: string } }
  ctx: {
    tools?: ToolRegistryFace
    skills?: {
      list(options: { scope?: unknown; cwd?: string }): Promise<readonly PolicySkill[]>
      register(skill: {
        name: string
        description: string
        content: string
        source: string
        invocation: { modelInvocable: boolean; userInvocable: boolean }
      }): () => void
    }
  }
}

/** Resolve the policy file under `$DSH_HOME`. */
export function policyPath(environment: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  return statePath('policy.json', environment, home)
}

/** A document with no narrowing: every preset sees everything. */
export function emptyPolicy(): InjectionPolicy {
  return { version: POLICY_VERSION, mcp: {}, skillInjection: {}, toolGroups: {}, icons: {} }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Validate a three-state rule. */
function normalizeVisibilityRule(value: unknown, label: string): McpInjectionRule {
  if (!isRecord(value)) throw new Error(`${label} must be an object`)
  const fallback = value['default']
  if (
    fallback !== undefined &&
    (typeof fallback !== 'string' || !VISIBILITIES.includes(fallback as InjectionVisibility))
  ) {
    throw new Error(`${label} default must be visible, on-demand, or off`)
  }
  const presets: Record<string, InjectionVisibility> = {}
  const rawPresets = value['presets']
  if (rawPresets !== undefined && rawPresets !== null) {
    if (!isRecord(rawPresets)) throw new Error(`${label} presets must be an object`)
    const entries = Object.entries(rawPresets)
    if (entries.length > MAX_PRESETS) throw new Error(`${label} has too many presets`)
    for (const [presetId, visibility] of entries) {
      if (!PRESET_ID_PATTERN.test(presetId)) throw new Error(`invalid preset id "${presetId}" on ${label}`)
      if (typeof visibility !== 'string' || !VISIBILITIES.includes(visibility as InjectionVisibility)) {
        throw new Error(`${label} preset "${presetId}" must be visible, on-demand, or off`)
      }
      presets[presetId] = visibility as InjectionVisibility
    }
  }
  return { default: (fallback as InjectionVisibility | undefined) ?? 'visible', presets }
}

/** Validate the per-MCP injection map. */
function normalizeMcpInjection(raw: unknown): Record<string, McpInjectionRule> {
  if (raw === undefined || raw === null) return {}
  if (!isRecord(raw)) throw new Error('policy: "mcp" must be an object')
  const entries = Object.entries(raw)
  if (entries.length > MAX_MCP_SERVERS) throw new Error('policy: too many MCP servers')
  const out: Record<string, McpInjectionRule> = {}
  for (const [server, value] of entries) {
    if (!MCP_SERVER_NAME.test(server)) throw new Error(`policy: invalid MCP server name "${server}"`)
    out[server] = normalizeVisibilityRule(value, `policy: MCP server "${server}"`)
  }
  return out
}

/** Validate the per-tool-group injection map. */
function normalizeToolGroupInjection(raw: unknown): Record<string, McpInjectionRule> {
  if (raw === undefined || raw === null) return {}
  if (!isRecord(raw)) throw new Error('policy: "toolGroups" must be an object')
  const entries = Object.entries(raw)
  if (entries.length > MAX_MCP_SERVERS) throw new Error('policy: too many tool groups')
  const out: Record<string, McpInjectionRule> = {}
  for (const [group, value] of entries) {
    if (!TOOL_GROUP_KEY.test(group)) throw new Error(`policy: invalid tool group id "${group}"`)
    out[group] = normalizeVisibilityRule(value, `policy: tool group "${group}"`)
  }
  return out
}

/** Validate the optional per-server text glyph map. */
function normalizeIcons(raw: unknown): Record<string, string> {
  if (raw === undefined || raw === null) return {}
  if (!isRecord(raw)) throw new Error('policy: "icons" must be an object')
  const entries = Object.entries(raw)
  if (entries.length > MAX_MCP_SERVERS) throw new Error('policy: too many MCP icons')
  const out: Record<string, string> = {}
  for (const [server, value] of entries) {
    if (!MCP_SERVER_NAME.test(server)) throw new Error(`policy: invalid MCP server name "${server}"`)
    if (typeof value !== 'string') throw new Error(`policy: MCP icon "${server}" must be a string`)
    const glyph = value.trim()
    if (glyph === '') continue
    if (Array.from(glyph).length > MAX_ICON_CODE_POINTS) {
      throw new Error(`policy: MCP icon "${server}" is too long`)
    }
    out[server] = glyph
  }
  return out
}

/** Validate the per-skill boolean injection map. */
function normalizeSkillInjection(raw: unknown): Record<string, SkillInjectionRule> {
  if (raw === undefined || raw === null) return {}
  if (!isRecord(raw)) throw new Error('policy: "skillInjection" must be an object')
  const entries = Object.entries(raw)
  if (entries.length > MAX_MCP_SERVERS) throw new Error('policy: too many skill injection rules')
  const out: Record<string, SkillInjectionRule> = {}
  for (const [skill, value] of entries) {
    if (!SKILL_INJECTION_NAME.test(skill)) throw new Error(`policy: invalid skill name "${skill}"`)
    if (!isRecord(value)) throw new Error(`policy: skill "${skill}" must be an object`)
    const fallback = value['default']
    if (fallback !== undefined && typeof fallback !== 'boolean') {
      throw new Error(`policy: skill "${skill}" default must be a boolean`)
    }
    const presets: Record<string, boolean> = {}
    const rawPresets = value['presets']
    if (rawPresets !== undefined && rawPresets !== null) {
      if (!isRecord(rawPresets)) throw new Error(`policy: skill "${skill}" presets must be an object`)
      for (const [presetId, enabled] of Object.entries(rawPresets)) {
        if (!PRESET_ID_PATTERN.test(presetId)) {
          throw new Error(`policy: invalid preset id "${presetId}" on skill "${skill}"`)
        }
        if (typeof enabled !== 'boolean') {
          throw new Error(`policy: skill "${skill}" preset "${presetId}" must be a boolean`)
        }
        presets[presetId] = enabled
      }
    }
    out[skill] = { default: fallback ?? true, presets }
  }
  return out
}

/** Normalize a document already at version 7. */
function normalizePolicyV7(record: Record<string, unknown>): InjectionPolicy {
  const mcp = normalizeMcpInjection(record['mcp'])
  const skillInjection = normalizeSkillInjection(record['skillInjection'])
  const toolGroups = normalizeToolGroupInjection(record['toolGroups'])
  const icons = normalizeIcons(record['icons'])
  // The plugin's own server was renamed with the package; carry the user's
  // injection rule and icon over instead of resetting them to defaults.
  const legacyRule = mcp[LEGACY_SERVER_NAME]
  if (legacyRule !== undefined && mcp[SERVER_NAME] === undefined) {
    mcp[SERVER_NAME] = legacyRule
    delete mcp[LEGACY_SERVER_NAME]
  }
  const legacyIcon = icons[LEGACY_SERVER_NAME]
  if (legacyIcon !== undefined && icons[SERVER_NAME] === undefined) {
    icons[SERVER_NAME] = legacyIcon
    delete icons[LEGACY_SERVER_NAME]
  }
  return { version: POLICY_VERSION, mcp, skillInjection, toolGroups, icons }
}

/** Empty injection maps for versions that predate them. */
function dropInjection(document: Record<string, unknown>): Record<string, unknown> {
  // Versions before 4 kept the injection maps elsewhere (or not at all);
  // their preset masks have no replacement, so the migration drops them.
  void document
  return { mcp: {}, skillInjection: {}, icons: {} }
}

/** Convert one legacy boolean rule to the three-state shape. */
function convertLegacyRules(raw: unknown): unknown {
  if (!isRecord(raw)) return raw
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (!isRecord(value)) {
      out[key] = value
      continue
    }
    const convert = (item: unknown): unknown => (item === true ? 'visible' : item === false ? 'on-demand' : item)
    const rule: Record<string, unknown> = { ...value }
    rule['default'] = value['default'] === undefined ? 'visible' : convert(value['default'])
    if (isRecord(value['presets'])) {
      const presets: Record<string, unknown> = {}
      for (const [preset, enabled] of Object.entries(value['presets'])) presets[preset] = convert(enabled)
      rule['presets'] = presets
    }
    out[key] = rule
  }
  return out
}

/** Migration codec for the policy document. */
export const POLICY_CODEC: VersionedCodec<InjectionPolicy> = {
  minVersion: POLICY_MIN_VERSION,
  currentVersion: POLICY_VERSION,
  // Documents written before the version field existed used the last schema.
  versionOf: (document) => document['version'] ?? 6,
  steps: {
    1: (document) => dropInjection(document),
    2: (document) => document,
    3: (document) => dropInjection(document),
    4: (document) => document,
    5: (document) => ({ ...document, toolGroups: {} }),
    6: (document) => ({
      ...document,
      mcp: convertLegacyRules(document['mcp'] ?? {}),
      toolGroups: convertLegacyRules(document['toolGroups'] ?? {}),
    }),
  },
  normalize: normalizePolicyV7,
}

/** Validate and copy a whole policy document, accepting every shipped version. */
export function normalizePolicy(input: unknown): InjectionPolicy {
  const decoded = decodeVersionedDocument(input, POLICY_CODEC)
  if (!decoded.ok)
    throw new Error(decoded.message.startsWith('policy:') ? decoded.message : `policy: ${decoded.message}`)
  return decoded.value
}
