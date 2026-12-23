/** Pure helpers and constants shared by the issues tab files. */
import type {
  IssueCounts,
  IssueRecord,
  IssueSeverity,
  IssueStatus,
  IssueTarget,
  IssueTargetKind,
} from '../../../shared/issues.ts'
import type { IssuePromptLabels } from '../../../shared/issue-prompt.ts'
import type { Translator } from '../../context.ts'

export type StatusFilter = 'all' | IssueStatus
export type KindFilter = 'all' | IssueTargetKind
export type SeverityFilter = 'all' | IssueSeverity

/** Severity order used in the filter and labels. */
export const SEVERITIES: readonly IssueSeverity[] = ['suggestion', 'normal', 'severe', 'blocking']

/** Kind values used in the filter and editor. */
export const KINDS: readonly IssueTargetKind[] = ['mcp', 'skill', 'tool', 'unbound']

/** Status values used in the bottom editor. */
export const STATUSES: readonly IssueStatus[] = ['open', 'resolved', 'dismissed', 'archived']

export { SEVERITY_RANK } from '../../../shared/issues.ts'
export { MAX_HANDLE_ISSUES } from '../../../shared/issue-prompt.ts'

/** Recompute counts after one local status change. */
export function recount(issues: readonly IssueRecord[]): IssueCounts {
  const counts: IssueCounts = { open: 0, resolved: 0, dismissed: 0, archived: 0, total: issues.length }
  for (const issue of issues) {
    if (issue.status === 'open') counts.open += 1
    else if (issue.status === 'resolved') counts.resolved += 1
    else if (issue.status === 'dismissed') counts.dismissed += 1
    else counts.archived += 1
  }
  return counts
}

/** Indent a multi-line block so copied Markdown keeps its structure. */
export function indent(text: string, prefix: string): string {
  return text
    .split('\n')
    .map((line) => `${prefix}${line}`)
    .join('\n')
}

/** Severity label. */
export function severityLabel(severity: IssueSeverity, t: Translator): string {
  return t(`issues.severity.${severity}`)
}

/** Status label. */
export function statusLabel(status: IssueStatus, t: Translator): string {
  if (status === 'open') return t('issues.status.open')
  if (status === 'resolved') return t('issues.status.resolved')
  if (status === 'dismissed') return t('issues.status.dismissed')
  return t('issues.status.archived')
}

/** Kind label. */
export function kindLabel(kind: IssueTargetKind, t: Translator): string {
  if (kind === 'mcp') return t('issues.kind.mcp')
  if (kind === 'skill') return t('issues.kind.skill')
  if (kind === 'tool') return t('issues.kind.tool')
  return t('issues.kind.unbound')
}

/** Target label with a friendly environment fallback. */
export function targetLabel(target: IssueTarget, t: Translator): string {
  if (target.kind === 'unbound') {
    if (target.name.trim() === '') return `${t('issues.kind.unbound')}: ${t('issues.target.runtime')}`
    return `${t('issues.target.unknown')}: ${target.name}`
  }
  if (target.kind === 'skill') return `skill:${target.name}`
  if (target.kind === 'tool') return `tool:${target.name}`
  return target.name
}

/** How the repair session should treat this kind of target. */
export function handlingLabel(issue: IssueRecord, t: Translator): string {
  if (issue.target.kind === 'skill') {
    return issue.target.writable === true ? t('issues.handling.skillWritable') : t('issues.handling.skillReadonly')
  }
  if (issue.target.kind === 'mcp') return t('issues.handling.mcp')
  if (issue.target.kind === 'tool') return t('issues.handling.tool')
  return issue.target.name.trim() === '' ? t('issues.handling.env') : t('issues.handling.unknown')
}

/** The labels injected into the shared prompt renderer. */
export function promptLabels(t: Translator): IssuePromptLabels {
  return {
    severity: (severity) => severityLabel(severity, t),
    target: (target) => targetLabel(target, t),
    handling: (issue) => handlingLabel(issue, t),
  }
}

/** Markdown for one report. */
export function markdownOf(issue: IssueRecord, t: Translator): string {
  const lines = [
    `### ${issue.title}`,
    `- ${t('issues.md.id')}: ${issue.id}`,
    `- ${t('issues.md.target')}: ${targetLabel(issue.target, t)}`,
    `- ${t('issues.md.severity')}: ${severityLabel(issue.severity, t)}`,
    `- ${t('issues.md.status')}: ${statusLabel(issue.status, t)} · ${t('issues.md.count', { count: String(issue.count) })}`,
    `- ${t('issues.md.detail')}:`,
    indent(issue.detail, '  '),
  ]
  if (issue.evidence !== undefined) lines.push(`- ${t('issues.md.evidence')}:`, indent(issue.evidence, '  '))
  if (issue.resolution !== undefined) {
    lines.push(`- ${t('issues.md.resolution')}:`, indent(issue.resolution, '  '))
  }
  if (issue.target.path !== undefined) lines.push(`- ${t('issues.md.path')}: ${issue.target.path}`)
  lines.push(`- ${t('issues.md.handling')}: ${handlingLabel(issue, t)}`)
  return lines.join('\n')
}

/** Copy text to the clipboard; false lets the caller keep its own UI state. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/** Compact date for the "last seen" list rows. */
export function shortTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString(undefined, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

/** Sort rank for status filters (open first, archived last). */
export function statusRank(status: IssueStatus): number {
  return status === 'open' ? 0 : status === 'resolved' ? 1 : status === 'dismissed' ? 2 : 3
}
