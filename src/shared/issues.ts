/**
 * Shared issue-report contracts.
 *
 * The Agent reports a defect against one tool or skill; the panel reads the
 * same records. Targets stay structural so the Host can validate them against
 * the live registry and the browser can render a stable label without parsing
 * a combined string.
 */

/** What an issue is about. */
export type IssueTargetKind = 'mcp' | 'skill' | 'tool' | 'unbound'

/** Lifecycle of one issue. */
export type IssueStatus = 'open' | 'resolved' | 'dismissed'

/** How much the issue hurts. */
export type IssueSeverity = 'suggestion' | 'normal' | 'severe' | 'blocking'

/** Higher wins when a repeat report escalates an issue. */
export const SEVERITY_RANK: Record<IssueSeverity, number> = {
  suggestion: 0,
  normal: 1,
  severe: 2,
  blocking: 3,
}

/** The stronger of two severities. */
export function maxSeverity(left: IssueSeverity, right: IssueSeverity): IssueSeverity {
  return SEVERITY_RANK[left] >= SEVERITY_RANK[right] ? left : right
}

/** Whether a value is one of the four severities. */
export function isIssueSeverity(value: unknown): value is IssueSeverity {
  return value === 'suggestion' || value === 'normal' || value === 'severe' || value === 'blocking'
}

/** Whether a value is one of the four target kinds. */
export function isIssueTargetKind(value: unknown): value is IssueTargetKind {
  return value === 'mcp' || value === 'skill' || value === 'tool' || value === 'unbound'
}

/** One report target, normalized by the Host. */
export interface IssueTarget {
  kind: IssueTargetKind
  /** mcp/tool: public tool name; skill: frontmatter name; unbound: reported text. */
  name: string
  /** mcp only: display split of the public name; never the identity. */
  server?: string
  /** mcp only: display split of the public name; never the identity. */
  tool?: string
  /** skill only: absolute SKILL.md path. */
  path?: string
  /** skill only: scanned root key. */
  rootKey?: string
  /** skill only: whether the resolved file may be edited. */
  writable?: boolean
  /** skill only: discovery source (`user-dsh`, `bundled`, …). */
  source?: string
}

/** One stored issue. */
export interface IssueRecord {
  id: string
  target: IssueTarget
  title: string
  detail: string
  evidence?: string
  status: IssueStatus
  /** Impact; old records default to `normal` when read. */
  severity: IssueSeverity
  /** Set to `human` when a person changes severity; later reports must not raise it again. */
  severitySource?: 'agent' | 'human'
  /** How many reports hit this target + normalized title. */
  count: number
  firstSeen: string
  lastSeen: string
  /** Set when a resolved issue received a new report and reopened. */
  reopenedAt?: string
}

/** Aggregate counts shown on the tab and in the list header. */
export interface IssueCounts {
  open: number
  resolved: number
  dismissed: number
  total: number
}

/** `GET /dsh-tool-manage/issues` answer. */
export interface IssueListResult {
  issues: IssueRecord[]
  counts: IssueCounts
  warnings: string[]
  /** True when the stored document could not be quarantined, so writes are refused. */
  writeBlocked?: boolean
}

/** `POST /dsh-tool-manage/issue/status` request. */
export interface IssueStatusRequest {
  id: string
  status: IssueStatus
}

/** `POST /dsh-tool-manage/issue/status/batch` request. */
export interface IssueStatusBatchRequest {
  ids: string[]
  status: IssueStatus
}

/** `POST /dsh-tool-manage/issue/status/batch` answer. */
export interface IssueStatusBatchResult {
  issues: IssueRecord[]
  missing: string[]
}

/** `POST /dsh-tool-manage/issue/severity` request. */
export interface IssueSeverityRequest {
  id: string
  severity: IssueSeverity
}

/** `POST /dsh-tool-manage/issue/kind` request. */
export interface IssueKindRequest {
  id: string
  kind: IssueTargetKind
}

/** One prompt template document. */
export interface IssueSettings {
  version: 1
  promptTemplate: string
}

/** `GET /dsh-tool-manage/issue/settings` answer. */
export interface IssueSettingsResult {
  promptTemplate: string
  defaultTemplate: string
  warnings: string[]
  writeBlocked?: boolean
}

/** Fields one report writes. */
export interface IssueReportInput {
  target: IssueTarget
  title: string
  detail: string
  evidence?: string
  severity?: IssueSeverity
}

/** Normalize a title so the same defect with different spacing still dedupes. */
export function normalizeIssueTitle(title: string): string {
  return title.trim().replace(/\s+/g, ' ').toLowerCase()
}

/** Stable identity of one target, used for deduplication. */
export function issueTargetKey(target: IssueTarget): string {
  if (target.kind === 'mcp') return `mcp:${target.name}`
  if (target.kind === 'tool') return `tool:${target.name}`
  if (target.kind === 'skill') return `skill:${target.path ?? target.name}`
  return `unbound:${normalizeIssueTitle(target.name)}`
}

/** Human-readable target label shared by the panel and copied text. */
export function issueTargetLabel(target: IssueTarget): string {
  if (target.kind === 'mcp') return target.name
  if (target.kind === 'skill') return `skill:${target.name}`
  if (target.kind === 'tool') return `tool:${target.name}`
  return `unbound:${target.name}`
}
