/**
 * Issue reports for tools and skills.
 *
 * The Agent writes reports through the plugin's MCP tool; the panel reads the
 * same document. Records live in their own `issues.json` so neither the MCP
 * configuration nor a skill file is polluted, and a bad report can be
 * quarantined without touching the real definitions.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname } from 'node:path'

import type {
  IssueCounts,
  IssueListResult,
  IssueRecord,
  IssueSeverity,
  IssueStatus,
  IssueTarget,
  IssueTargetKind,
} from '../../shared/issues.ts'
import { isIssueSeverity, SEVERITY_RANK } from '../../shared/issues.ts'
import { splitMcpToolName } from '../mcp-tools.ts'
import { statePath } from '../state.ts'
import { ToolError } from '../tool-kit.ts'
import { decodeVersionedText, unsupportedMessage, type VersionedCodec } from '../state-schema.ts'

/** Document shape version. */
export const DOCUMENT_VERSION = 1
/** Bound the store so one runaway reporter cannot grow it forever. */
export const MAX_ISSUES = 500
/** Field bounds; oversized input is rejected so the Agent learns to shorten. */
export const MAX_NAME = 200
export const MAX_ISSUE_TITLE = 200
export const MAX_ISSUE_DETAIL = 4000
export const MAX_ISSUE_EVIDENCE = 2000
export const MAX_ISSUE_RESOLUTION = 2000

export const TARGET_KINDS: readonly IssueTargetKind[] = ['mcp', 'skill', 'tool', 'unbound']
export const STATUSES: readonly IssueStatus[] = ['open', 'resolved', 'dismissed', 'archived']

/** One stored document. */
export interface IssueDocument {
  version: typeof DOCUMENT_VERSION
  issues: IssueRecord[]
}

/** Result of one read, including non-fatal problems. */
export interface IssueReadResult {
  document: IssueDocument
  warnings: string[]
  /** True when the file cannot be quarantined or has an unsupported version. */
  writeBlocked: boolean
}

/** Filter options accepted by `listIssues`. */
export interface IssueListOptions {
  status?: IssueStatus
  kind?: IssueTargetKind
  severity?: IssueSeverity
}

/** The path of the issues document. */
export function issuesPath(environment: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  return statePath('issues.json', environment, home)
}

/** Versioned codec for the issues document. */
export const ISSUE_CODEC: VersionedCodec<{ document: IssueDocument; warnings: string[] }> = {
  minVersion: DOCUMENT_VERSION,
  currentVersion: DOCUMENT_VERSION,
  versionOf: (document) => document['version'],
  steps: {},
  normalize: (document) => normalizeIssueDocument(document),
}

/** An empty document. */
function emptyDocument(): IssueDocument {
  return { version: DOCUMENT_VERSION, issues: [] }
}

/** Clamp a string without throwing, used on the read side. */
function clampText(value: string, max: number): string {
  return value.length <= max ? value : value.slice(0, max)
}

/** A finite positive integer, or the fallback. */
function positiveInteger(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 1 ? Math.floor(value) : fallback
}

/** Normalize one date string; an invalid value becomes the epoch. */
function normalizeDate(value: unknown): string {
  if (typeof value !== 'string') return new Date(0).toISOString()
  const time = Date.parse(value)
  return Number.isNaN(time) ? new Date(0).toISOString() : new Date(time).toISOString()
}

/** Normalize one stored target; undefined drops the record. */
function normalizeStoredTarget(raw: unknown, warnings: string[], id: string): IssueTarget | undefined {
  if (typeof raw !== 'object' || raw === null) {
    warnings.push(`问题 ${id} 的目标无效，已跳过`)
    return undefined
  }
  const kind = Reflect.get(raw, 'kind')
  const name = Reflect.get(raw, 'name')
  if (typeof kind !== 'string' || !(TARGET_KINDS as readonly string[]).includes(kind)) {
    warnings.push(`问题 ${id} 的目标类型无效，已跳过`)
    return undefined
  }
  if (typeof name !== 'string' || (kind !== 'unbound' && name.trim() === '')) {
    warnings.push(`问题 ${id} 的目标名称为空，已跳过`)
    return undefined
  }
  const target: IssueTarget = { kind: kind as IssueTargetKind, name: clampText(name.trim(), MAX_NAME) }
  if (kind === 'mcp') {
    const parsed = splitMcpToolName(target.name)
    if (parsed !== undefined) {
      target.server = parsed.server
      target.tool = parsed.tool
    }
  }
  if (kind === 'skill') {
    const path = Reflect.get(raw, 'path')
    const rootKey = Reflect.get(raw, 'rootKey')
    const writable = Reflect.get(raw, 'writable')
    const source = Reflect.get(raw, 'source')
    if (typeof path === 'string' && path !== '') target.path = path
    if (typeof rootKey === 'string' && rootKey !== '') target.rootKey = rootKey
    if (typeof writable === 'boolean') target.writable = writable
    if (typeof source === 'string' && source !== '') target.source = source
  }
  return target
}

/** Normalize one stored record; undefined drops it and leaves a warning. */
function normalizeStoredIssue(raw: unknown, index: number, warnings: string[]): IssueRecord | undefined {
  if (typeof raw !== 'object' || raw === null) {
    warnings.push(`第 ${String(index + 1)} 条问题不是对象，已跳过`)
    return undefined
  }
  const id = Reflect.get(raw, 'id')
  if (typeof id !== 'string' || id === '') {
    warnings.push(`第 ${String(index + 1)} 条问题缺少 id，已跳过`)
    return undefined
  }
  const target = normalizeStoredTarget(Reflect.get(raw, 'target'), warnings, id)
  if (target === undefined) return undefined
  const title = Reflect.get(raw, 'title')
  const detail = Reflect.get(raw, 'detail')
  if (typeof title !== 'string' || title.trim() === '') {
    warnings.push(`问题 ${id} 缺少标题，已跳过`)
    return undefined
  }
  if (typeof detail !== 'string') {
    warnings.push(`问题 ${id} 缺少详情，已跳过`)
    return undefined
  }
  const severityValue = Reflect.get(raw, 'severity')
  const severity = isIssueSeverity(severityValue) ? severityValue : 'normal'
  const sourceValue = Reflect.get(raw, 'severitySource')
  // Old records use `human`/`agent`; both `manual` and `human` mean an explicit
  // decision that later reports must not override.
  const severitySource = sourceValue === 'human' || sourceValue === 'manual' ? 'manual' : 'report'
  const statusValue = Reflect.get(raw, 'status')
  const status =
    typeof statusValue === 'string' && (STATUSES as readonly string[]).includes(statusValue)
      ? (statusValue as IssueStatus)
      : 'open'
  if (status !== statusValue) warnings.push(`问题 ${id} 的状态无效，已按 open 处理`)
  const evidence = Reflect.get(raw, 'evidence')
  const reopenedAt = Reflect.get(raw, 'reopenedAt')
  const resolution = Reflect.get(raw, 'resolution')
  const resolvedAt = Reflect.get(raw, 'resolvedAt')
  const resolvedBy = Reflect.get(raw, 'resolvedBy')
  const archivedAt = Reflect.get(raw, 'archivedAt')
  const record: IssueRecord = {
    id,
    target,
    title: clampText(title.trim(), MAX_ISSUE_TITLE),
    detail: clampText(detail, MAX_ISSUE_DETAIL),
    status,
    severity,
    severitySource,
    count: positiveInteger(Reflect.get(raw, 'count'), 1),
    firstSeen: normalizeDate(Reflect.get(raw, 'firstSeen')),
    lastSeen: normalizeDate(Reflect.get(raw, 'lastSeen')),
  }
  if (typeof evidence === 'string' && evidence !== '') record.evidence = clampText(evidence, MAX_ISSUE_EVIDENCE)
  if (typeof reopenedAt === 'string') record.reopenedAt = normalizeDate(reopenedAt)
  if (typeof resolution === 'string' && resolution.trim() !== '') {
    record.resolution = clampText(resolution, MAX_ISSUE_RESOLUTION)
  }
  if (typeof resolvedAt === 'string') record.resolvedAt = normalizeDate(resolvedAt)
  if (resolvedBy === 'agent' || resolvedBy === 'human') record.resolvedBy = resolvedBy
  if (typeof archivedAt === 'string') record.archivedAt = normalizeDate(archivedAt)
  return record
}

/** Move an unusable document aside; if that fails, refuse further writes. */
async function quarantine(path: string, reason: string): Promise<IssueReadResult> {
  const backup = `${path}.corrupt-${String(Date.now())}`
  try {
    await rename(path, backup)
    return {
      document: emptyDocument(),
      warnings: [`issues.json 无法解析（${reason}），已移到 ${backup}`],
      writeBlocked: false,
    }
  } catch (error) {
    // Two concurrent readers may race the same damaged file: the loser sees
    // ENOENT, which means the quarantine already succeeded.
    if (typeof error === 'object' && error !== null && Reflect.get(error, 'code') === 'ENOENT') {
      return {
        document: emptyDocument(),
        warnings: [`issues.json 无法解析（${reason}），已被另一个读取隔离。`],
        writeBlocked: false,
      }
    }
    return {
      document: emptyDocument(),
      warnings: [
        `issues.json 无法解析（${reason}），且无法移到一边（${error instanceof Error ? error.message : String(error)}）；为避免覆盖证据，已拒绝写入。`,
      ],
      writeBlocked: true,
    }
  }
}

/** Validate and normalize a document already at the current version. */
function normalizeIssueDocument(parsed: Record<string, unknown>): {
  document: IssueDocument
  warnings: string[]
} {
  const list = parsed['issues']
  if (!Array.isArray(list)) throw new Error('issues 不是数组')
  const warnings: string[] = []
  const issues: IssueRecord[] = []
  for (const [index, raw] of list.entries()) {
    const record = normalizeStoredIssue(raw, index, warnings)
    if (record !== undefined) issues.push(record)
  }
  return { document: { version: DOCUMENT_VERSION, issues }, warnings }
}

/** Map the codec's generic parse errors to the existing user-facing reasons. */
function corruptReason(message: string): string {
  if (message === 'not valid JSON') return '不是有效 JSON'
  if (message === 'expected an object') return '不是对象'
  return message
}

/** Read the document; a missing file is an empty one. */
export async function readIssueDocument(path = issuesPath()): Promise<IssueReadResult> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    if (typeof error === 'object' && error !== null && Reflect.get(error, 'code') === 'ENOENT') {
      return { document: emptyDocument(), warnings: [], writeBlocked: false }
    }
    throw error
  }
  const decoded = decodeVersionedText(text, ISSUE_CODEC)
  if (decoded.ok) {
    return { document: decoded.value.document, warnings: decoded.value.warnings, writeBlocked: false }
  }
  if (decoded.kind === 'unsupported') {
    return {
      document: emptyDocument(),
      warnings: [unsupportedMessage('issues.json', decoded.foundVersion, decoded.minVersion, decoded.currentVersion)],
      writeBlocked: true,
    }
  }
  return await quarantine(path, corruptReason(decoded.message))
}

/** Replace the document atomically. */
export async function writeIssueDocument(document: IssueDocument, path = issuesPath()): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${String(process.pid)}.tmp`
  await writeFile(temporary, `${JSON.stringify(document, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  await rename(temporary, path)
}

/** In-process write queue: reports are read-modify-write. */
let writeTail: Promise<unknown> = Promise.resolve()

/** Run one mutation exclusively. */
export function serialized<T>(work: () => Promise<T>): Promise<T> {
  const next = writeTail.then(work, work)
  writeTail = next.catch(() => undefined)
  return next
}

/** Count every stored status. */
export function countOf(issues: readonly IssueRecord[]): IssueCounts {
  let open = 0
  let resolved = 0
  let dismissed = 0
  let archived = 0
  for (const issue of issues) {
    if (issue.status === 'open') open += 1
    else if (issue.status === 'resolved') resolved += 1
    else if (issue.status === 'dismissed') dismissed += 1
    else archived += 1
  }
  return { open, resolved, dismissed, archived, total: issues.length }
}

/** Sort open first, then most recently seen. */
function rank(status: IssueStatus): number {
  if (status === 'open') return 0
  if (status === 'resolved') return 1
  if (status === 'dismissed') return 2
  return 3
}

/** Read and filter every issue. */
export async function listIssues(options: IssueListOptions = {}): Promise<IssueListResult> {
  const read = await readIssueDocument()
  const counts = countOf(read.document.issues)
  const filtered = read.document.issues.filter(
    (issue) =>
      (options.status === undefined || issue.status === options.status) &&
      (options.kind === undefined || issue.target.kind === options.kind) &&
      (options.severity === undefined || issue.severity === options.severity),
  )
  const issues = [...filtered].sort((left, right) => {
    const byStatus = rank(left.status) - rank(right.status)
    if (byStatus !== 0) return byStatus
    const bySeverity = SEVERITY_RANK[right.severity] - SEVERITY_RANK[left.severity]
    if (bySeverity !== 0) return bySeverity
    return Date.parse(right.lastSeen) - Date.parse(left.lastSeen)
  })
  return {
    issues,
    counts,
    warnings: read.warnings,
    ...(read.writeBlocked ? { writeBlocked: true } : {}),
  }
}

/** Require a non-empty bounded string; throws a model-facing error. */
export function requireText(field: string, value: unknown, max: number): string {
  if (typeof value !== 'string') throw new ToolError('invalid_argument', `"${field}" must be a string`)
  const trimmed = value.trim()
  if (trimmed === '') throw new ToolError('invalid_argument', `"${field}" is required`)
  if (trimmed.length > max) {
    throw new ToolError('invalid_argument', `"${field}" is longer than ${String(max)} characters`)
  }
  return trimmed
}
