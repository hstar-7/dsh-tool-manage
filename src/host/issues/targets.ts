import type { IssueTarget, IssueTargetKind } from '../../shared/issues.ts'
import type { HostContext } from '../context.ts'
import { splitMcpToolName } from '../mcp-tools.ts'
import { allSkillRoots } from '../skill-roots.ts'
import { listLocalSkills, listSkills, skillRegistryOf } from '../skills/index.ts'
import { ToolError } from '../tool-kit.ts'
import { toolDefinitions } from '../tool-registry.ts'
import { MAX_NAME, requireText, TARGET_KINDS } from './store.ts'

/** Read the tool names the Host currently exposes: global first, then every live Agent scope. */
function collectToolNames(ctx: HostContext): Set<string> {
  const names = new Set<string>()
  const read = (tools: unknown, scope?: unknown): void => {
    try {
      for (const definition of toolDefinitions(tools, scope)) names.add(definition.name)
    } catch {
      // A disposing Agent scope contributes nothing; the other passes still run.
    }
  }
  read(ctx.get('tools'))
  let agents: readonly { ctx?: { tools?: unknown } }[] = []
  try {
    agents =
      (ctx.get('agents') as { list?: () => readonly { ctx?: { tools?: unknown } }[] } | undefined)?.list?.() ?? []
  } catch {
    agents = []
  }
  for (const agent of agents) read(agent.ctx?.tools, agent)
  return names
}

/** Up to five names that look related, for a model-facing correction. */
function suggestions(name: string, pool: Iterable<string>): string[] {
  const needle = name.toLowerCase()
  const matches: string[] = []
  for (const candidate of pool) {
    const lower = candidate.toLowerCase()
    if (lower.includes(needle) || needle.includes(lower)) matches.push(candidate)
    if (matches.length >= 5) break
  }
  return matches
}

/** Throw a not-found error that tells the caller how to recover. */
function notFound(kind: IssueTargetKind, name: string, pool: Iterable<string>, extra: string): never {
  const near = suggestions(name, pool)
  const hint = near.length === 0 ? '' : `; similar names: ${near.join(', ')}`
  throw new ToolError(
    'not_found',
    `unknown ${kind} "${name}"${hint}. ${extra} If you cannot identify the target, call again with target.kind="unbound" and the observed name.`,
  )
}

/** Resolve a skill by name, preferring a writable local file over a runtime copy. */
async function resolveSkillTarget(ctx: HostContext, name: string): Promise<IssueTarget> {
  const roots = await allSkillRoots()
  const local = await listLocalSkills(roots)
  const candidates = local.skills.filter((skill) => skill.name === name)
  const match = candidates.find((skill) => skill.writable) ?? candidates[0]
  if (match !== undefined) {
    return {
      kind: 'skill',
      name,
      ...(match.path === undefined ? {} : { path: match.path }),
      ...(match.rootKey === undefined ? {} : { rootKey: match.rootKey }),
      writable: match.writable,
      source: match.source,
    }
  }
  const all = await listSkills(skillRegistryOf(ctx), roots)
  const runtime = all.skills.find((skill) => skill.name === name)
  if (runtime === undefined) {
    notFound(
      'skill',
      name,
      all.skills.map((skill) => skill.name),
      'Call skill_manage list to see the current skills.',
    )
  }
  return {
    kind: 'skill',
    name,
    ...(runtime.path === undefined ? {} : { path: runtime.path }),
    ...(runtime.rootKey === undefined ? {} : { rootKey: runtime.rootKey }),
    writable: runtime.writable,
    source: runtime.source,
  }
}

/**
 * Validate one reported target against the live registry and fill in what the
 * panel needs. Unknown names are rejected so a typo cannot create an orphan;
 * genuinely unidentified defects use `kind: 'unbound'`.
 */
export async function resolveIssueTarget(ctx: HostContext, raw: IssueTarget): Promise<IssueTarget> {
  const kind = raw.kind
  if (!(TARGET_KINDS as readonly string[]).includes(kind)) {
    throw new ToolError('invalid_argument', `"target.kind" must be one of ${TARGET_KINDS.join(', ')}`)
  }
  if (kind === 'unbound') {
    const name = typeof raw.name === 'string' ? raw.name.trim() : ''
    if (name.length > MAX_NAME) {
      throw new ToolError('invalid_argument', `"target.name" is longer than ${String(MAX_NAME)} characters`)
    }
    return { kind, name }
  }
  const name = requireText('target.name', raw.name, MAX_NAME)
  const tools = collectToolNames(ctx)
  if (kind === 'mcp') {
    if (!name.startsWith('mcp__')) {
      throw new ToolError('invalid_argument', `"mcp" targets use the public name mcp__<server>__<tool>; got "${name}"`)
    }
    if (!tools.has(name)) notFound('mcp', name, tools, 'Use the exact public tool name the model sees.')
    const parsed = splitMcpToolName(name)
    return {
      kind,
      name,
      ...(parsed === undefined ? {} : { server: parsed.server, tool: parsed.tool }),
    }
  }
  if (kind === 'tool') {
    if (name.startsWith('mcp__')) {
      throw new ToolError('invalid_argument', `"${name}" is an MCP tool; use target.kind="mcp" instead`)
    }
    if (!tools.has(name)) notFound('tool', name, tools, 'Use the exact public tool name the model sees.')
    return { kind, name }
  }
  return await resolveSkillTarget(ctx, name)
}
