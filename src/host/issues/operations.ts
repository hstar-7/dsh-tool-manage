import { randomBytes } from 'node:crypto'

import type {
  IssueActor,
  IssueCounts,
  IssueRecord,
  IssueReportInput,
  IssueSeverity,
  IssueStatus,
  IssueTargetKind,
} from '../../shared/issues.ts'
import {
  isIssueSeverity,
  isIssueTargetKind,
  issueTargetKey,
  maxSeverity,
  normalizeIssueTitle,
} from '../../shared/issues.ts'
import type { HostContext } from '../context.ts'
import { ToolError } from '../tool-kit.ts'
import {
  countOf,
  DOCUMENT_VERSION,
  MAX_ISSUE_DETAIL,
  MAX_ISSUE_EVIDENCE,
  MAX_ISSUE_RESOLUTION,
  MAX_ISSUE_TITLE,
  MAX_ISSUES,
  readIssueDocument,
  requireText,
  serialized,
  STATUSES,
  writeIssueDocument,
} from './store.ts'
import { resolveIssueTarget } from './targets.ts'

/** One report result. */
export interface IssueReportResult {
  issue: IssueRecord
  created: boolean
  reopened: boolean
}

/** Record one report, deduplicating against the same target and normalized title. */
export async function reportIssue(ctx: HostContext, input: IssueReportInput): Promise<IssueReportResult> {
  const target = await resolveIssueTarget(ctx, input.target)
  const title = requireText('title', input.title, MAX_ISSUE_TITLE)
  const detail = requireText('detail', input.detail, MAX_ISSUE_DETAIL)
  // An empty optional evidence is the same as omitting it; only a real payload counts.
  const evidence =
    input.evidence === undefined || input.evidence.trim() === ''
      ? undefined
      : requireText('evidence', input.evidence, MAX_ISSUE_EVIDENCE)
  const severity = input.severity ?? 'normal'
  if (!isIssueSeverity(severity)) {
    throw new ToolError('invalid_argument', '"severity" must be suggestion, normal, severe, or blocking')
  }
  const key = issueTargetKey(target)
  const normalized = normalizeIssueTitle(title)

  return await serialized(async () => {
    const read = await readIssueDocument()
    if (read.writeBlocked) {
      throw new ToolError('read_only', read.warnings.join('；') || 'issues.json 当前不可写')
    }
    const issues = read.document.issues
    const now = new Date().toISOString()
    const existing = issues.find(
      (issue) => issueTargetKey(issue.target) === key && normalizeIssueTitle(issue.title) === normalized,
    )
    if (existing !== undefined) {
      existing.count += 1
      existing.lastSeen = now
      // A person's decision is sticky: a later report may not raise it again.
      if (existing.severitySource !== 'manual') {
        existing.severity = maxSeverity(existing.severity, severity)
        existing.severitySource = 'report'
      }
      // A regression after a fix (resolved or human-confirmed archived) must
      // resurface; a dismissed issue stays dismissed.
      const reopened = existing.status === 'resolved' || existing.status === 'archived'
      if (reopened) {
        existing.status = 'open'
        existing.reopenedAt = now
        delete existing.resolution
        delete existing.resolvedAt
        delete existing.resolvedBy
        delete existing.archivedAt
      }
      if (existing.evidence === undefined && evidence !== undefined) existing.evidence = evidence
      await writeIssueDocument({ version: DOCUMENT_VERSION, issues })
      return { issue: existing, created: false, reopened }
    }
    if (issues.length >= MAX_ISSUES) {
      const closed = issues
        .filter((issue) => issue.status !== 'open')
        .sort((left, right) => Date.parse(left.lastSeen) - Date.parse(right.lastSeen))
      while (issues.length >= MAX_ISSUES && closed.length > 0) {
        const victim = closed.shift()
        if (victim === undefined) break
        const index = issues.indexOf(victim)
        if (index >= 0) issues.splice(index, 1)
      }
      if (issues.length >= MAX_ISSUES) {
        throw new ToolError('limit', `issues.json already holds ${String(MAX_ISSUES)} open reports; resolve some first`)
      }
    }
    const issue: IssueRecord = {
      id: `iss_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`,
      target,
      title,
      detail,
      status: 'open',
      severity,
      severitySource: 'report',
      count: 1,
      firstSeen: now,
      lastSeen: now,
      ...(evidence === undefined ? {} : { evidence }),
    }
    issues.push(issue)
    await writeIssueDocument({ version: DOCUMENT_VERSION, issues })
    return { issue, created: true, reopened: false }
  })
}

/** Fields one update may change. */
export interface IssueUpdatePatch {
  status?: IssueStatus
  severity?: IssueSeverity
  kind?: IssueTargetKind
  /** Required when an Agent marks an issue resolved; optional for a person. */
  resolution?: string
}

/** Validate and normalize one resolution note. */
function readResolution(value: unknown): string {
  return requireText('resolution', value, MAX_ISSUE_RESOLUTION)
}

/** Apply one status transition and its resolved/archived metadata. */
function applyStatusChange(
  issue: IssueRecord,
  status: IssueStatus,
  actor: IssueActor,
  now: string,
  resolution?: string,
): void {
  if (status === 'archived') {
    if (actor !== 'human') {
      throw new ToolError('invalid_argument', 'archived is human-only; the Agent can mark an issue resolved instead')
    }
    if (issue.status !== 'resolved') {
      throw new ToolError('invalid_argument', 'only a resolved issue can be archived; mark it resolved first')
    }
    issue.status = 'archived'
    issue.archivedAt = now
    return
  }
  if (issue.status === 'archived') delete issue.archivedAt
  issue.status = status
  if (status === 'resolved') {
    issue.resolvedAt = now
    issue.resolvedBy = actor
    if (resolution !== undefined) issue.resolution = resolution
    return
  }
  delete issue.resolution
  delete issue.resolvedAt
  delete issue.resolvedBy
}

/**
 * Read one issue in full, including detail, evidence, and resolution.
 * Used by the Agent `get` action; the panel reads the whole list.
 */
export async function getIssue(id: string): Promise<IssueRecord> {
  const read = await readIssueDocument()
  const issue = read.document.issues.find((candidate) => candidate.id === id)
  if (issue === undefined) throw new ToolError('not_found', `unknown issue "${id}"`)
  return issue
}

/** Delete one issue atomically. The Agent tool gates this behind the delete setting. */
export async function deleteIssue(id: string): Promise<string> {
  return await serialized(async () => {
    const read = await readIssueDocument()
    if (read.writeBlocked) {
      throw new ToolError('read_only', read.warnings.join('；') || 'issues.json 当前不可写')
    }
    const index = read.document.issues.findIndex((candidate) => candidate.id === id)
    if (index < 0) throw new ToolError('not_found', `unknown issue "${id}"`)
    read.document.issues.splice(index, 1)
    await writeIssueDocument({ version: DOCUMENT_VERSION, issues: read.document.issues })
    return id
  })
}

/**
 * Update one issue atomically. Shared by the human panel (routes) and the
 * Agent tool; `actor` decides who may archive. Defaults to `human` so the
 * existing panel routes keep their authority.
 */
export async function updateIssue(
  id: string,
  patch: IssueUpdatePatch,
  actor: IssueActor = 'human',
): Promise<IssueRecord> {
  const { status, severity, kind } = patch
  const resolution = patch.resolution === undefined ? undefined : readResolution(patch.resolution)
  if (status === undefined && severity === undefined && kind === undefined && resolution === undefined) {
    throw new ToolError('invalid_argument', 'nothing to update; pass status, severity, kind, or resolution')
  }
  if (status !== undefined && !(STATUSES as readonly string[]).includes(status)) {
    throw new ToolError('invalid_argument', `"status" must be one of ${STATUSES.join(', ')}`)
  }
  if (severity !== undefined && !isIssueSeverity(severity)) {
    throw new ToolError('invalid_argument', '"severity" must be suggestion, normal, severe, or blocking')
  }
  if (kind !== undefined && !isIssueTargetKind(kind)) {
    throw new ToolError('invalid_argument', '"kind" must be mcp, skill, tool, or unbound')
  }
  if (resolution !== undefined && status !== 'resolved') {
    throw new ToolError('invalid_argument', '"resolution" requires status="resolved"')
  }
  if (actor === 'agent' && status === 'archived') {
    throw new ToolError('invalid_argument', 'archived is human-only; the Agent can mark an issue resolved instead')
  }
  if (actor === 'agent' && status === 'resolved' && resolution === undefined) {
    throw new ToolError('invalid_argument', 'marking an issue resolved requires "resolution" (a short fix note)')
  }
  return await serialized(async () => {
    const read = await readIssueDocument()
    if (read.writeBlocked) {
      throw new ToolError('read_only', read.warnings.join('；') || 'issues.json 当前不可写')
    }
    const issue = read.document.issues.find((candidate) => candidate.id === id)
    if (issue === undefined) throw new ToolError('not_found', `unknown issue "${id}"`)
    const now = new Date().toISOString()
    // Validate the transition before mutating anything else in the same patch.
    if (status !== undefined) applyStatusChange(issue, status, actor, now, resolution)
    if (severity !== undefined) {
      issue.severity = severity
      issue.severitySource = 'manual'
    }
    if (kind !== undefined) issue.target.kind = kind
    await writeIssueDocument({ version: DOCUMENT_VERSION, issues: read.document.issues })
    return issue
  })
}

/** Change one issue's severity; shared by panel and Agent. */
export async function setIssueSeverity(id: string, severity: IssueSeverity): Promise<IssueRecord> {
  return await updateIssue(id, { severity }, 'human')
}

/** Change one issue's target kind; shared by panel and Agent. */
export async function setIssueKind(id: string, kind: IssueTargetKind): Promise<IssueRecord> {
  return await updateIssue(id, { kind }, 'human')
}

/** Read only the status counts, for the panel tab badge. */
export async function countIssues(): Promise<IssueCounts> {
  const read = await readIssueDocument()
  return countOf(read.document.issues)
}

/** Result of one batch status change. */
export interface IssueStatusBatchResult {
  issues: IssueRecord[]
  missing: string[]
}

/** Change many statuses in one read/write transaction; ids are capped to keep one request bounded. */
export async function setIssueStatuses(ids: readonly string[], status: IssueStatus): Promise<IssueStatusBatchResult> {
  if (!Array.isArray(ids) || ids.length === 0) {
    throw new ToolError('invalid_argument', '"ids" must be a non-empty array')
  }
  if (ids.length > 500) {
    throw new ToolError('invalid_argument', '"ids" holds more than 500 entries')
  }
  if (!(STATUSES as readonly string[]).includes(status)) {
    throw new ToolError('invalid_argument', `"status" must be one of ${STATUSES.join(', ')}`)
  }
  return await serialized(async () => {
    const read = await readIssueDocument()
    if (read.writeBlocked) {
      throw new ToolError('read_only', read.warnings.join('；') || 'issues.json 当前不可写')
    }
    const wanted = new Set(ids)
    const changed: IssueRecord[] = []
    const missing: string[] = []
    const found: IssueRecord[] = []
    for (const id of wanted) {
      const issue = read.document.issues.find((candidate) => candidate.id === id)
      if (issue === undefined) {
        missing.push(id)
        continue
      }
      if (status === 'archived' && issue.status !== 'resolved') {
        throw new ToolError('invalid_argument', `issue "${id}" is not resolved; only resolved issues can be archived`)
      }
      found.push(issue)
    }
    const now = new Date().toISOString()
    for (const issue of found) {
      applyStatusChange(issue, status, 'human', now)
      changed.push(issue)
    }
    if (changed.length > 0) {
      await writeIssueDocument({ version: DOCUMENT_VERSION, issues: read.document.issues })
    }
    return { issues: changed, missing }
  })
}

/** Change one issue's status; shared by panel (human) and Agent. */
export async function setIssueStatus(
  id: string,
  status: IssueStatus,
  options: { actor?: IssueActor; resolution?: string } = {},
): Promise<IssueRecord> {
  return await updateIssue(
    id,
    { status, ...(options.resolution === undefined ? {} : { resolution: options.resolution }) },
    options.actor ?? 'human',
  )
}
