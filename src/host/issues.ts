/**
 * Issue reports for tools and skills.
 *
 * The Agent writes reports through the plugin's MCP tool; the panel reads the
 * same document. Records live in their own `issues.json` so neither the MCP
 * configuration nor a skill file is polluted, and a bad report can be
 * quarantined without touching the real definitions.
 */
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname } from 'node:path'

import type {
  IssueActor,
  IssueCounts,
  IssueListResult,
  IssueRecord,
  IssueReportInput,
  IssueSeverity,
  IssueStatus,
  IssueTarget,
  IssueTargetKind,
} from '../shared/issues.js'
import {
  isIssueSeverity,
  isIssueTargetKind,
  issueTargetKey,
  maxSeverity,
  normalizeIssueTitle,
  SEVERITY_RANK,
} from '../shared/issues.js'
import type { HostContext } from './context.js'
import { toolDefinitions } from './tool-registry.js'
import { splitMcpToolName } from './mcp-tools.js'
import { allSkillRoots } from './skill-roots.js'
import { listLocalSkills, listSkills, skillRegistryOf } from './skills.js'
import { statePath } from './state.js'
import { ToolError } from './tool-kit.js'

/** Document shape version. */
const DOCUMENT_VERSION = 1
/** Bound the store so one runaway reporter cannot grow it forever. */
const MAX_ISSUES = 500
/** Field bounds; oversized input is rejected so the Agent learns to shorten. */
const MAX_NAME = 200
export const MAX_ISSUE_TITLE = 200
export const MAX_ISSUE_DETAIL = 4000
export const MAX_ISSUE_EVIDENCE = 2000
export const MAX_ISSUE_RESOLUTION = 2000

const TARGET_KINDS: readonly IssueTargetKind[] = ['mcp', 'skill', 'tool', 'unbound']
const STATUSES: readonly IssueStatus[] = ['open', 'resolved', 'dismissed', 'archived']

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
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return await quarantine(path, '不是有效 JSON')
  }
  if (typeof parsed !== 'object' || parsed === null) return await quarantine(path, '不是对象')
  const version = Reflect.get(parsed, 'version')
  if (version !== DOCUMENT_VERSION) {
    return {
      document: emptyDocument(),
      warnings: [`issues.json 版本 ${String(version)} 不受支持；为避免覆盖，已拒绝写入。`],
      writeBlocked: true,
    }
  }
  const list = Reflect.get(parsed, 'issues')
  if (!Array.isArray(list)) return await quarantine(path, 'issues 不是数组')
  const warnings: string[] = []
  const issues: IssueRecord[] = []
  for (const [index, raw] of list.entries()) {
    const record = normalizeStoredIssue(raw, index, warnings)
    if (record !== undefined) issues.push(record)
  }
  return { document: { version: DOCUMENT_VERSION, issues }, warnings, writeBlocked: false }
}

/** Replace the document atomically. */
async function writeIssueDocument(document: IssueDocument, path = issuesPath()): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${String(process.pid)}.tmp`
  await writeFile(temporary, `${JSON.stringify(document, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  await rename(temporary, path)
}

/** In-process write queue: reports are read-modify-write. */
let writeTail: Promise<unknown> = Promise.resolve()

/** Run one mutation exclusively. */
function serialized<T>(work: () => Promise<T>): Promise<T> {
  const next = writeTail.then(work, work)
  writeTail = next.catch(() => undefined)
  return next
}

/** Count every stored status. */
function countOf(issues: readonly IssueRecord[]): IssueCounts {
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
function requireText(field: string, value: unknown, max: number): string {
  if (typeof value !== 'string') throw new ToolError('invalid_argument', `"${field}" must be a string`)
  const trimmed = value.trim()
  if (trimmed === '') throw new ToolError('invalid_argument', `"${field}" is required`)
  if (trimmed.length > max) {
    throw new ToolError('invalid_argument', `"${field}" is longer than ${String(max)} characters`)
  }
  return trimmed
}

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
