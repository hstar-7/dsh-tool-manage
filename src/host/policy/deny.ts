/**
 * Deny compilation for MCP servers, tool groups, and skills.
 */
import type { InjectionPolicy, InjectionVisibility, McpInjectionRule } from '../../shared/contracts.ts'
import type { ProtectionConfig } from '../../shared/protection.ts'
import type { SessionToolUnlock } from '../../shared/session-visibility.ts'
import { isMcpGroupId, mcpGroupId, MCP_GROUP_PREFIX } from '../../shared/session-visibility.ts'
import type { PolicySkill } from './document.ts'

/** The policy-key fallback for resolving an MCP tool's server when no host resolver is passed. */
function policyMcpServer(policy: InjectionPolicy, name: string): string | undefined {
  let hit: string | undefined
  for (const server of Object.keys(policy.mcp)) {
    if (!name.startsWith(`mcp__${server}__`)) continue
    // Prefer the longest server name when one key is a prefix of another.
    if (hit === undefined || server.length > hit.length) hit = server
  }
  return hit
}

/** Extra inputs for the per-Agent deny compilation. */
export interface CompileToolDenyOptions {
  /** Effective group for a non-MCP tool; return undefined for MCP/skill dispatchers. */
  groupOf?: (tool: string) => string | undefined
  /** Protection document; absent when it failed to load (the caller refuses to apply). */
  protection?: ProtectionConfig
  /** Explicit unlocks for one session; overrides group-policy hides but not protection. */
  session?: SessionToolUnlock
  /**
   * Resolve the actual server owning an MCP tool. The controller passes this
   * from the host's known server names so a server such as `a__b` is not
   * attributed to policy rule `a`; absent callers fall back to policy keys.
   */
  mcpServerOf?: (toolName: string) => string | undefined
}

/** The visibility a stored rule selects for this preset; absent means visible. */
export function ruleVisibility(rule: McpInjectionRule | undefined, presetId: string | undefined): InjectionVisibility {
  if (rule === undefined || presetId === undefined) return 'visible'
  return rule.presets[presetId] ?? rule.default
}

/** Whether a visibility level hides its target even before session unlocks. */
export function visibilityDenied(visibility: InjectionVisibility, unlocked: boolean): boolean {
  if (visibility === 'off') return true
  if (visibility === 'on-demand') return !unlocked
  return false
}

/**
 * Compute the tool names one preset must not see.
 *
 * Priority: tool-level protection > group-level protection > group policy rule
 * > session unlock > default allow. MCP server rules still apply to tools
 * outside groups. The reserved `run_code` and this plugin's own tools carry
 * `injection: "always"` in the protection document, so they never rely on
 * name-based exemptions in this compiler.
 */
export function compileToolDeny(
  policy: InjectionPolicy,
  presetId: string | undefined,
  toolNames: readonly string[],
  options: CompileToolDenyOptions = {},
): string[] {
  const { groupOf, protection, session, mcpServerOf } = options
  const unlockedGroups = new Set(session?.unlockedGroups ?? [])
  const unlockedTools = new Set(session?.unlockedTools ?? [])
  return toolNames
    .filter((name) => {
      const toolRule = protection?.tools[name]
      if (toolRule?.injection === 'always') return false
      if (toolRule?.injection === 'never') return true
      const rawGroup = toolRule?.group ?? groupOf?.(name)
      const mcpTypedGroup = rawGroup !== undefined && isMcpGroupId(rawGroup) ? rawGroup : undefined
      if (rawGroup !== undefined && mcpTypedGroup === undefined) {
        const groupProtection = protection?.groups[rawGroup]
        if (groupProtection?.injection === 'always') return false
        if (groupProtection?.injection === 'never') return true
        const visibility = ruleVisibility(policy.toolGroups[rawGroup], presetId)
        return visibilityDenied(
          visibility,
          unlockedTools.has(name) || unlockedGroups.has(rawGroup) || protection?.tools[name]?.injection === 'always',
        )
      }
      const server =
        mcpTypedGroup !== undefined
          ? mcpTypedGroup.slice(MCP_GROUP_PREFIX.length)
          : mcpServerOf !== undefined
            ? mcpServerOf(name)
            : policyMcpServer(policy, name)
      if (server === undefined) return false
      const visibility = ruleVisibility(policy.mcp[server], presetId)
      return visibilityDenied(visibility, unlockedTools.has(name) || unlockedGroups.has(mcpGroupId(server)))
    })
    .sort()
}

/** One skill the policy hides: enough to shadow it in the Agent's catalog. */
export interface HiddenSkill {
  name: string
  description: string
  source: string
  modelInvocable: boolean
}

/**
 * Compute the skills one preset must keep out of its model catalog. Every
 * visible name participates, including a skill this controller already
 * shadowed: excluding shadows would flip the desired set on every re-apply and
 * loop through `skills/change`.
 */
export function compileSkillHides(
  policy: InjectionPolicy,
  presetId: string | undefined,
  skills: readonly PolicySkill[],
): HiddenSkill[] {
  return skills
    .filter((skill) => {
      if (presetId === undefined) return false
      const rule = policy.skillInjection[skill.name]
      return rule !== undefined && (rule.presets[presetId] ?? rule.default) === false
    })
    .map((skill) => ({
      name: skill.name,
      description: skill.description,
      source: 'runtime',
      modelInvocable: true,
    }))
    .sort((a, b) => a.name.localeCompare(b.name))
}
