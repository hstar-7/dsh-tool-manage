/**
 * Custom skill scan directories.
 *
 * Built-in roots are fixed by DSH; a user can add absolute directories that the
 * panel treats like the built-in writable roots. The list lives in the
 * dsh-tool-manage state directory, not in the visibility policy: it is a discovery
 * setting, not a per-preset rule.
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, normalize } from 'node:path'

import type { SkillRootInfo } from '../shared/contracts.js'
import { defaultSkillRoots } from './skills.js'
import { statePath } from './state.js'

/** Bound the configured list. */
const MAX_CUSTOM_ROOTS = 20

/** Stable key for a custom path; survives reordering. */
function customKey(path: string): string {
  return `custom:${createHash('sha1').update(path).digest('hex').slice(0, 10)}`
}

/** Resolve the settings file under `$DSH_HOME/dsh-tool-manage`. */
export function skillRootsPath(environment: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  return statePath('skill-roots.json', environment, home)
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

/** Read the configured directories, tolerating a missing or damaged file. */
export async function readCustomSkillDirectories(): Promise<string[]> {
  let raw: string
  try {
    raw = await readFile(skillRootsPath(), 'utf8')
  } catch {
    return []
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return []
    const list = Reflect.get(parsed, 'directories')
    if (!Array.isArray(list)) return []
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
  } catch {
    return []
  }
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
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, `${JSON.stringify({ version: 1, directories: out }, null, 2)}\n`, 'utf8')
  return out
}
