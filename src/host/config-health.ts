/**
 * Health projection for persisted injection rules.
 *
 * A rule is `invalid` only when its owner container is known and the target is
 * provably gone. A partial inventory (an unreadable tool scope, an MCP manager
 * that has not mounted, a missing skill registry) yields `unknown`, which the
 * panel must not offer to batch-delete.
 */
import type { ConfigIssue, InjectionPolicy } from '../shared/contracts.ts'
import type { ToolGroupDocument } from '../shared/tool-groups.ts'
import { DEFAULT_GROUP_ID } from '../shared/tool-groups.ts'
import { hasToolGroup, toolGroupLabel } from './groups/index.ts'

function keyOf(issue: ConfigIssue): string {
  return `${issue.source}:${issue.kind}:${issue.owner}:${issue.name}`
}

/** De-duplicate and sort issues: invalid first, then by source/owner/name. */
export function sortIssues(issues: readonly ConfigIssue[]): ConfigIssue[] {
  const seen = new Set<string>()
  const out: ConfigIssue[] = []
  for (const issue of issues) {
    const key = keyOf(issue)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(issue)
  }
  return out.sort((left, right) => {
    if (left.kind !== right.kind) return left.kind === 'invalid' ? -1 : 1
    if (left.source !== right.source) return left.source.localeCompare(right.source)
    if (left.owner !== right.owner) return left.owner.localeCompare(right.owner)
    return left.name.localeCompare(right.name)
  })
}

/** Issues owned by the Other tools page. */
export function toolGroupIssues(
  document: ToolGroupDocument,
  policy: InjectionPolicy,
  tools: readonly string[],
  options: { groupsReadable: boolean; toolsComplete: boolean },
): ConfigIssue[] {
  const issues: ConfigIssue[] = []
  const names = new Set(tools)

  for (const id of Object.keys(policy.toolGroups)) {
    if (id === DEFAULT_GROUP_ID) continue
    if (!options.groupsReadable) {
      issues.push({
        source: 'tool-group',
        kind: 'unknown',
        owner: id,
        name: id,
        detail: '分组文件不可读，暂时无法判断这条规则是否仍然有效',
      })
      continue
    }
    if (!hasToolGroup(document, id)) {
      issues.push({
        source: 'tool-group',
        kind: 'invalid',
        owner: id,
        name: id,
        detail: `分组 ${toolGroupLabel(document, id)} 已不存在`,
      })
    }
  }

  for (const [tool, group] of Object.entries(document.assignments)) {
    if (!options.groupsReadable) {
      issues.push({
        source: 'tool-group',
        kind: 'unknown',
        owner: group,
        name: tool,
        detail: '分组文件不可读，暂时无法判断这条分配是否仍然有效',
      })
      continue
    }
    if (!hasToolGroup(document, group)) {
      issues.push({
        source: 'tool-group',
        kind: 'invalid',
        owner: group,
        name: tool,
        detail: '目标分组已不存在',
      })
      continue
    }
    if (!names.has(tool)) {
      // Preset-only tools are not enumerable from the public registry, so a
      // missing name is not proof that the assignment is dead.
      issues.push({
        source: 'tool-group',
        kind: 'unknown',
        owner: group,
        name: tool,
        detail: '工具不在当前清单中，可能是预设专属或已卸载；可清除分配',
      })
    }
  }
  return sortIssues(issues)
}

/** Issues owned by the MCP page. */
export function mcpIssues(policy: InjectionPolicy, servers: readonly string[], complete: boolean): ConfigIssue[] {
  const names = new Set(servers)
  const issues: ConfigIssue[] = []
  for (const server of Object.keys(policy.mcp)) {
    if (complete && names.has(server)) continue
    issues.push({
      source: 'mcp',
      kind: complete ? 'invalid' : 'unknown',
      owner: server,
      name: server,
      detail: complete ? 'MCP 服务已不存在' : 'MCP 服务清单不可读，暂时无法判断',
    })
  }
  return sortIssues(issues)
}

/** Issues owned by the Skills page. */
export function skillIssues(policy: InjectionPolicy, skills: readonly string[], complete: boolean): ConfigIssue[] {
  const names = new Set(skills)
  const issues: ConfigIssue[] = []
  for (const skill of Object.keys(policy.skillInjection)) {
    if (complete && names.has(skill)) continue
    issues.push({
      source: 'skill',
      kind: complete ? 'invalid' : 'unknown',
      owner: skill,
      name: skill,
      detail: complete ? 'Skill 已不存在' : 'Skill 清单不可读，暂时无法判断',
    })
  }
  return sortIssues(issues)
}
