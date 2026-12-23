/**
 * DEV test-mode marks.
 *
 * The Host is the only writer; the post-execute hook reads an in-memory
 * snapshot so a tool result never waits on disk. Writes reuse the same
 * serialized + atomic pattern as the issue store.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname } from 'node:path'

import type { DevTarget, DevTargetKind, DevTargetsResult } from '../shared/dev.ts'
import type { IssueTarget } from '../shared/issues.ts'
import { statePath } from './state.ts'
import { decodeVersionedText, unsupportedMessage, type VersionedCodec } from './state-schema.ts'
import { ToolError } from './tool-kit.ts'

/** The stored document version. */
const DOCUMENT_VERSION = 1
/** Hard cap on marks. */
const MAX_TARGETS = 1000
/** Hard cap on one target name. */
const MAX_NAME = 300
/** Allowed kinds. */
const KINDS: readonly DevTargetKind[] = ['mcp-server', 'mcp-tool', 'skill', 'tool', 'tool-group']

/** One read plus non-fatal problems. */
interface DevTargetRead extends DevTargetsResult {
  writeBlocked?: boolean
}

/** The path of the mark document. */
export function devTargetsPath(environment: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  return statePath('dev-targets.json', environment, home)
}

/** Validate and normalize a document already at the current version. */
function normalizeDevTargetsDocument(parsed: Record<string, unknown>): {
  targets: DevTarget[]
  warnings: string[]
} {
  const rawTargets = parsed['targets']
  if (!Array.isArray(rawTargets)) throw new Error('targets 不是数组')
  const warnings: string[] = []
  const seen = new Set<string>()
  const targets: DevTarget[] = []
  for (const raw of rawTargets) {
    const target = normalizeDevTarget(raw)
    if (target === undefined) {
      warnings.push('dev-targets.json 中有无效标记，已忽略')
      continue
    }
    const key = `${target.kind}:${target.name}`
    if (seen.has(key)) continue
    seen.add(key)
    targets.push(target)
  }
  return { targets, warnings }
}

/** Versioned codec for the DEV marks document. */
export const DEV_TARGETS_CODEC: VersionedCodec<{ targets: DevTarget[]; warnings: string[] }> = {
  minVersion: DOCUMENT_VERSION,
  currentVersion: DOCUMENT_VERSION,
  versionOf: (document) => document['version'],
  steps: {},
  normalize: (document) => normalizeDevTargetsDocument(document),
}

/** JSON object check. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Validate one stored or incoming mark. */
export function normalizeDevTarget(raw: unknown): DevTarget | undefined {
  if (!isRecord(raw)) return undefined
  const kind = raw['kind']
  const name = raw['name']
  if (typeof kind !== 'string' || !(KINDS as readonly string[]).includes(kind)) return undefined
  if (typeof name !== 'string') return undefined
  const trimmed = name.trim()
  if (trimmed === '' || trimmed.length > MAX_NAME) return undefined
  return { kind: kind as DevTargetKind, name: trimmed }
}

/** Move an unusable document aside; failure means saving is refused. */
async function quarantine(path: string, reason: string): Promise<{ warnings: string[]; writeBlocked: boolean }> {
  const backup = `${path}.corrupt-${String(Date.now())}`
  try {
    await rename(path, backup)
    return { warnings: [`dev-targets.json 无法解析（${reason}），已移到 ${backup}`], writeBlocked: false }
  } catch (error) {
    return {
      warnings: [
        `dev-targets.json 无法解析（${reason}），且无法移到一边（${error instanceof Error ? error.message : String(error)}）；已拒绝写入。`,
      ],
      writeBlocked: true,
    }
  }
}

/** Map the codec's generic parse errors to the existing user-facing reasons. */
function corruptReason(message: string): string {
  if (message === 'not valid JSON') return '不是有效 JSON'
  if (message === 'expected an object') return '不是对象'
  return message
}

/** Read the mark document; a missing file yields an empty set. */
export async function readDevTargets(path = devTargetsPath()): Promise<DevTargetRead> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    if (typeof error === 'object' && error !== null && Reflect.get(error, 'code') === 'ENOENT') {
      return { targets: [], warnings: [] }
    }
    throw error
  }
  const decoded = decodeVersionedText(text, DEV_TARGETS_CODEC)
  if (decoded.ok) {
    return { targets: decoded.value.targets, warnings: decoded.value.warnings }
  }
  if (decoded.kind === 'unsupported') {
    return {
      targets: [],
      warnings: [
        unsupportedMessage('dev-targets.json', decoded.foundVersion, decoded.minVersion, decoded.currentVersion),
      ],
      writeBlocked: true,
    }
  }
  return { targets: [], ...(await quarantine(path, corruptReason(decoded.message))) }
}

/** Persist a complete mark set. */
async function writeDevTargets(path: string, targets: readonly DevTarget[]): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${String(process.pid)}.${Math.random().toString(36).slice(2)}.tmp`
  await writeFile(temporary, `${JSON.stringify({ version: DOCUMENT_VERSION, targets }, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  })
  await rename(temporary, path)
}

/** The match a tool execution produced. */
export interface DevMatch {
  /** Effective mark key (a server mark shadows tool marks). */
  key: string
  label: string
  target: IssueTarget
}

/**
 * Match one execution against the marks. A group mark covers current and
 * future members and wins over a per-tool mark; server marks shadow tool marks.
 * @param resolveGroup - current tool -> group id; omit or return undefined for
 *   MCP tools and the `skill` dispatcher, which are not group members.
 */
export function matchDevTarget(
  targets: readonly DevTarget[],
  execName: string,
  args: unknown,
  resolveGroup?: (tool: string) => string | undefined,
): DevMatch | undefined {
  if (execName !== 'skill' && !execName.startsWith('mcp__') && resolveGroup !== undefined) {
    const group = resolveGroup(execName)
    if (group !== undefined) {
      const mark = targets.find((target) => target.kind === 'tool-group' && target.name === group)
      if (mark !== undefined) {
        return {
          key: `tool-group:${group}`,
          label: `工具组 ${group}（工具 ${execName}）`,
          target: { kind: 'tool', name: execName },
        }
      }
    }
  }
  if (execName === 'skill') {
    if (!isRecord(args) || typeof args['name'] !== 'string') return undefined
    const name = args['name'].trim()
    if (name === '') return undefined
    const mark = targets.find((target) => target.kind === 'skill' && target.name === name)
    if (mark === undefined) return undefined
    return { key: `skill:${name}`, label: `Skill ${name}`, target: { kind: 'skill', name } }
  }
  if (execName.startsWith('mcp__')) {
    const servers = targets
      .filter((target) => target.kind === 'mcp-server')
      .map((target) => target.name)
      .sort((left, right) => right.length - left.length)
    for (const server of servers) {
      if (!execName.startsWith(`mcp__${server}__`)) continue
      return {
        key: `mcp-server:${server}`,
        label: `MCP 服务 ${server}（工具 ${execName}）`,
        target: { kind: 'mcp', name: execName },
      }
    }
    const tool = targets.find((target) => target.kind === 'mcp-tool' && target.name === execName)
    if (tool === undefined) return undefined
    return { key: `mcp-tool:${execName}`, label: `MCP 工具 ${execName}`, target: { kind: 'mcp', name: execName } }
  }
  const tool = targets.find((target) => target.kind === 'tool' && target.name === execName)
  if (tool === undefined) return undefined
  return { key: `tool:${execName}`, label: `工具 ${execName}`, target: { kind: 'tool', name: execName } }
}

/** The reminder text, with the exact issue_manage name the session can call. */
export function devNoticeText(match: DevMatch, issueToolName: string): string {
  // Deliberately one line: the tool schema already documents arguments, and the
  // issue tool already documents the report fields.
  return `【测试模式】发现真实问题请用 ${issueToolName} 上报，target: ${JSON.stringify(match.target)}；无问题请忽略。`
}

/** Serialized mutation queue, local to the mark store. */
let queue: Promise<unknown> = Promise.resolve()

function serialized<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task)
  queue = run.catch(() => undefined)
  return run
}

/** The in-memory snapshot plus atomic writers. */
export class DevTargetStore {
  private snapshot: DevTargetsResult = { targets: [], warnings: [] }
  private groupResolver: ((tool: string) => string | undefined) | undefined

  constructor(private readonly path: string = devTargetsPath()) {}

  /** Install the current tool -> group resolver used by group marks. */
  setGroupResolver(resolver: ((tool: string) => string | undefined) | undefined): void {
    this.groupResolver = resolver
  }

  /** Load the snapshot from disk. */
  async load(): Promise<DevTargetsResult> {
    const read = await readDevTargets(this.path)
    this.snapshot = {
      targets: read.targets,
      warnings: read.warnings,
      ...(read.writeBlocked === true ? { writeBlocked: true } : {}),
    }
    return this.snapshot
  }

  /** The current snapshot. */
  list(): DevTargetsResult {
    return {
      targets: [...this.snapshot.targets],
      warnings: [...this.snapshot.warnings],
      ...(this.snapshot.writeBlocked === true ? { writeBlocked: true } : {}),
    }
  }

  /** Match one execution against the current snapshot. */
  match(execName: string, args: unknown): DevMatch | undefined {
    return matchDevTarget(this.snapshot.targets, execName, args, this.groupResolver)
  }

  /** Add or remove one mark. */
  async set(kind: DevTargetKind, name: string, enabled: boolean): Promise<DevTargetsResult> {
    if (!(KINDS as readonly string[]).includes(kind)) {
      throw new ToolError('invalid_argument', `"kind" must be one of ${KINDS.join(', ')}`)
    }
    const target = normalizeDevTarget({ kind, name })
    if (target === undefined) {
      throw new ToolError('invalid_argument', '"name" is required and must be at most 300 characters')
    }
    return await serialized(async () => {
      const read = await readDevTargets(this.path)
      if (read.writeBlocked === true) {
        throw new ToolError('read_only', read.warnings.join('；') || 'dev-targets.json 当前不可写')
      }
      const key = `${target.kind}:${target.name}`
      const targets = read.targets.filter((candidate) => `${candidate.kind}:${candidate.name}` !== key)
      if (enabled) {
        if (targets.length >= MAX_TARGETS) {
          throw new ToolError('limit', `dev-targets.json already holds ${String(MAX_TARGETS)} marks`)
        }
        targets.push(target)
      }
      await writeDevTargets(this.path, targets)
      this.snapshot = { targets, warnings: read.warnings }
      return this.list()
    })
  }
}
