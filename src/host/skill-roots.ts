/**
 * Custom skill scan directories.
 *
 * Built-in roots are fixed by DSH; a user can add absolute directories that the
 * panel treats like the built-in writable roots. The list lives in the
 * dsh-tool-manage state directory, not in the visibility policy: it is a discovery
 * setting, not a per-preset rule.
 */
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, normalize } from 'node:path'

import type { SkillRootInfo } from '../shared/contracts.ts'
import { defaultSkillRoots } from './skills/index.ts'
import { statePath } from './state.ts'
import { decodeVersionedText, unsupportedMessage, type VersionedCodec } from './state-schema.ts'
import { ToolError } from './tool-kit.ts'

/** Bound the configured list. */
const MAX_CUSTOM_ROOTS = 20
/** Schema version of the skill-roots document. */
export const SKILL_ROOTS_VERSION = 1

/** Stable key for a custom path; survives reordering. */
function customKey(path: string): string {
  return `custom:${createHash('sha1').update(path).digest('hex').slice(0, 10)}`
}

/** Resolve the settings file under `$DSH_HOME/dsh-tool-manage`. */
export function skillRootsPath(environment: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  return statePath('skill-roots.json', environment, home)
}

/** One read plus non-fatal problems and the write-blocked flag. */
export interface SkillRootsRead {
  directories: string[]
  warnings: string[]
  writeBlocked: boolean
}

/** Validate and normalize a document already at the current version. */
function normalizeSkillRootsDocument(parsed: Record<string, unknown>): string[] {
  const list = parsed['directories']
  if (!Array.isArray(list)) throw new Error('directories 不是数组')
  const out: string[] = []
  for (const entry of list) {
    try {
      const path = normalizeDirectory(entry)
      if (!out.includes(path)) out.push(path)
    } catch {
      // Ignore one bad entry rather than losing every configured root.
    }
  }
  return out.slice(0, MAX_CUSTOM_ROOTS)
}

/**
 * Versioned codec for the skill-roots document. Documents written before the
 * version field existed are treated as version 1.
 */
export const SKILL_ROOTS_CODEC: VersionedCodec<string[]> = {
  minVersion: SKILL_ROOTS_VERSION,
  currentVersion: SKILL_ROOTS_VERSION,
  versionOf: (document) => document['version'] ?? SKILL_ROOTS_VERSION,
  steps: {},
  normalize: (document) => normalizeSkillRootsDocument(document),
}

/** Normalize one user-supplied absolute directory. */
function normalizeDirectory(input: unknown): string {
  if (typeof input !== 'string') throw new Error('扫描目录必须是字符串')
  const value = input.trim()
  if (value === '') throw new Error('扫描目录不能为空')
  if (!isAbsolute(value)) throw new Error(`扫描目录必须是绝对路径：${value}`)
  const normalized = normalize(value)
  if (normalized === '/' || normalized === '') throw new Error('不能把文件系统根目录作为扫描目录')
  return normalized
}

/** Read the configured directories plus the degraded-file state. */
export async function readSkillRootsWithStatus(path = skillRootsPath()): Promise<SkillRootsRead> {
  let raw: string
  try {
    raw = await readFile(path, 'utf8')
  } catch (error) {
    if (typeof error === 'object' && error !== null && Reflect.get(error, 'code') === 'ENOENT') {
      return { directories: [], warnings: [], writeBlocked: false }
    }
    return {
      directories: [],
      warnings: [`skill-roots.json 无法读取：${error instanceof Error ? error.message : String(error)}`],
      writeBlocked: true,
    }
  }
  const decoded = decodeVersionedText(raw, SKILL_ROOTS_CODEC)
  if (decoded.ok) return { directories: decoded.value, warnings: [], writeBlocked: false }
  if (decoded.kind === 'unsupported') {
    return {
      directories: [],
      warnings: [
        unsupportedMessage('skill-roots.json', decoded.foundVersion, decoded.minVersion, decoded.currentVersion),
      ],
      writeBlocked: true,
    }
  }
  return {
    directories: [],
    warnings: [`skill-roots.json 无法解析（${decoded.message}）；已保留原文件并禁止写入。`],
    writeBlocked: true,
  }
}

/** Read the configured directories, tolerating a missing or damaged file. */
export async function readCustomSkillDirectories(path = skillRootsPath()): Promise<string[]> {
  return (await readSkillRootsWithStatus(path)).directories
}

/** Fill the volatile `exists` flag without changing the stable identity. */
async function withExists(root: SkillRootInfo): Promise<SkillRootInfo> {
  return {
    ...root,
    exists: await stat(root.path)
      .then((info) => info.isDirectory())
      .catch(() => false),
  }
}

/** All roots: built-ins in display order, then custom directories. */
export async function allSkillRoots(): Promise<SkillRootInfo[]> {
  const custom = await readCustomSkillDirectories()
  const builtIns = await Promise.all(defaultSkillRoots().map(withExists))
  const customRoots = await Promise.all(
    custom.map(async (path) =>
      withExists({
        key: customKey(path),
        label: basename(path) || path,
        path,
        writable: true,
        exists: false,
        custom: true,
      }),
    ),
  )
  return [...builtIns, ...customRoots]
}

/** Persist the custom list. Unknown fields are discarded. */
export async function saveCustomSkillDirectories(input: unknown): Promise<string[]> {
  if (!Array.isArray(input)) throw new Error('directories 必须是数组')
  const out: string[] = []
  for (const entry of input) {
    const path = normalizeDirectory(entry)
    if (!out.includes(path)) out.push(path)
    if (out.length > MAX_CUSTOM_ROOTS) throw new Error(`最多配置 ${String(MAX_CUSTOM_ROOTS)} 个扫描目录`)
  }
  const file = skillRootsPath()
  const current = await readSkillRootsWithStatus(file)
  if (current.writeBlocked) {
    throw new ToolError('read_only', current.warnings.join('；') || 'skill-roots.json 当前不可写')
  }
  await mkdir(dirname(file), { recursive: true })
  const temporary = `${file}.${String(process.pid)}.${randomBytes(3).toString('hex')}.tmp`
  await writeFile(temporary, `${JSON.stringify({ version: SKILL_ROOTS_VERSION, directories: out }, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  })
  await rename(temporary, file)
  return out
}
