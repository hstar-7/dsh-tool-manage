/**
 * `issue_manage` actions.
 */
import type { IssueRecord, IssueTarget } from '../../shared/issues.ts'
import type { HostContext } from '../context.ts'
import { readIssueSettings } from '../issue-settings.ts'
import { deleteIssue, getIssue, listIssues, reportIssue, updateIssue } from '../issues/index.ts'
import { readEnum, readNumber, readObject, readString, requireEnum, requireString, ToolError } from '../tool-kit.ts'

const ISSUE_ACTIONS = ['report', 'list', 'get', 'resolve', 'update', 'delete'] as const

/** Compact list row for the model; the full record stays in the panel. */
function issueRow(issue: IssueRecord): Record<string, unknown> {
  return {
    id: issue.id,
    target: issue.target,
    title: issue.title,
    status: issue.status,
    severity: issue.severity,
    count: issue.count,
    lastSeen: issue.lastSeen,
  }
}

/**
 * Run one `issue_manage` action. The Agent can do everything a person can on
 * an issue except archive it; archiving a resolved issue is the human review
 * step.
 */
export async function runIssueAction(ctx: HostContext, args: Record<string, unknown>): Promise<unknown> {
  const action = requireEnum(args, 'action', ISSUE_ACTIONS)
  if (action === 'list') {
    const status = readEnum(args, 'status', ['open', 'resolved', 'dismissed', 'archived'] as const)
    const kind = readEnum(args, 'kind', ['mcp', 'skill', 'tool', 'unbound'] as const)
    const severity = readEnum(args, 'severity', ['suggestion', 'normal', 'severe', 'blocking'] as const)
    const limit = Math.min(Math.max(Math.floor(readNumber(args, 'limit') ?? 20), 1), 100)
    const result = await listIssues({
      ...(status === undefined ? {} : { status }),
      ...(kind === undefined ? {} : { kind }),
      ...(severity === undefined ? {} : { severity }),
    })
    return {
      issues: result.issues.slice(0, limit).map(issueRow),
      counts: result.counts,
      warnings: result.warnings,
      ...(result.writeBlocked === true ? { writeBlocked: true } : {}),
    }
  }
  if (action === 'get') {
    return { issue: await getIssue(requireString(args, 'id')) }
  }
  if (action === 'resolve') {
    const id = requireString(args, 'id')
    const resolution = requireString(args, 'resolution')
    return { issue: await updateIssue(id, { status: 'resolved', resolution }, 'agent') }
  }
  if (action === 'update') {
    const id = requireString(args, 'id')
    const status = readEnum(args, 'status', ['open', 'dismissed'] as const)
    const severity = readEnum(args, 'severity', ['suggestion', 'normal', 'severe', 'blocking'] as const)
    const kind = readEnum(args, 'kind', ['mcp', 'skill', 'tool', 'unbound'] as const)
    if (status === undefined && severity === undefined && kind === undefined) {
      throw new ToolError('invalid_argument', 'update requires status, severity, or kind')
    }
    return {
      issue: await updateIssue(
        id,
        {
          ...(status === undefined ? {} : { status }),
          ...(severity === undefined ? {} : { severity }),
          ...(kind === undefined ? {} : { kind }),
        },
        'agent',
      ),
    }
  }
  if (action === 'delete') {
    const settings = await readIssueSettings()
    if (!settings.settings.allowMcpDelete) {
      throw new ToolError(
        'protected',
        'MCP issue deletion is disabled; enable "Allow MCP tools to delete issues" in Tool manager settings before using delete.',
      )
    }
    return { deleted: await deleteIssue(requireString(args, 'id')) }
  }
  const target = readObject(args, 'target')
  if (target === undefined) throw new ToolError('invalid_argument', '"target" is required')
  const kind = requireEnum(target, 'kind', ['mcp', 'skill', 'tool', 'unbound'] as const)
  // Environment/general issues may omit the target name; other kinds are checked by the Host.
  const name = readString(target, 'name') ?? ''
  const evidence = readString(args, 'evidence')
  const severity = readEnum(args, 'severity', ['suggestion', 'normal', 'severe', 'blocking'] as const)
  return await reportIssue(ctx, {
    target: { kind, name } satisfies IssueTarget,
    title: requireString(args, 'title'),
    detail: requireString(args, 'detail'),
    ...(evidence === undefined ? {} : { evidence }),
    ...(severity === undefined ? {} : { severity }),
  })
}
