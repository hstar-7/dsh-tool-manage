/**
 * Agent Skills discovery and editing on the Host.
 *
 * The browser never sees a filesystem path it may write: every operation
 * re-resolves the requested file against the scanned roots, and a write is
 * accepted only for `<root>/<skill>/SKILL.md` or `<root>/<skill>.md` under a
 * writable root. Runtime-provided skills (bundled, preset, plugin) are listed
 * read-only alongside the files.
 */
import { homedir } from 'node:os'
import { basename, isAbsolute, join, relative } from 'node:path'
import { readFile, readdir, stat } from 'node:fs/promises'

import type { SkillListResult, SkillResourceInfo, SkillRootInfo, SkillSummaryInfo } from '../../shared/contracts.ts'

import { parseSkillDocument } from '../frontmatter.ts'

/** The skill registry face this plugin reads; declared locally to stay runtime-free. */
export interface SkillRegistryFace {
  list(options?: { cwd?: string; signal?: AbortSignal }): Promise<readonly RuntimeSkillSummary[]>
  get?(name: string, options?: { cwd?: string; signal?: AbortSignal }): Promise<RuntimeSkillDefinition | undefined>
}

/** Resolve the optional runtime skill registry without requiring the service. */
export function skillRegistryOf(host: { get(name: string): unknown }): SkillRegistryFace | undefined {
  const value = host.get('skills')
  if (typeof value !== 'object' || value === null) return undefined
  const list = Reflect.get(value, 'list')
  return typeof list === 'function' ? (value as SkillRegistryFace) : undefined
}

/** One runtime skill summary, matching `@deepseek-ai/dsh-skill`'s public shape. */
export interface RuntimeSkillSummary {
  name: string
  description: string
  whenToUse?: string
  path?: string
  source: string
  provider: string
  invocation: { modelInvocable: boolean; userInvocable: boolean }
}

/** One runtime skill with its loaded instruction body, matching the registry's `get()`. */
export interface RuntimeSkillDefinition extends RuntimeSkillSummary {
  content: string
}

/** The instruction-file content cap; a skill is documentation, not a dataset. */
export const MAX_SKILL_BYTES = 1_000_000

/** Where the manager looks for skills, in display order. */
export function defaultSkillRoots(environment: NodeJS.ProcessEnv = process.env, home = homedir()): SkillRootInfo[] {
  const dshHome = environment.DSH_HOME?.trim() || join(home, '.dsh')
  const agentsHome = environment.DSH_AGENTS_HOME?.trim() || join(home, '.agents')
  return [
    { key: 'user-dsh', label: 'DSH 全局', path: join(dshHome, 'skills'), writable: true, exists: false },
    { key: 'user-agents', label: '共享 Agent', path: join(agentsHome, 'skills'), writable: true, exists: false },
  ]
}

/** Result of scanning one root. */
interface RootScan {
  skills: SkillSummaryInfo[]
  warnings: string[]
}

/** One entry in a skill directory, recursively flattened for the wire. */
const MAX_RESOURCE_ENTRIES = 300

async function walkResources(
  directory: string,
  base: string,
  prefix: string,
  depth: number,
  out: SkillResourceInfo[],
): Promise<void> {
  if (out.length >= MAX_RESOURCE_ENTRIES || depth > 8) return
  let entries
  try {
    entries = await readdir(join(directory, ...prefix.split('/').filter(Boolean)), { withFileTypes: true })
  } catch {
    return
  }
  entries.sort((left, right) => {
    const leftDir = left.isDirectory() ? 0 : 1
    const rightDir = right.isDirectory() ? 0 : 1
    return leftDir - rightDir || left.name.localeCompare(right.name)
  })
  for (const entry of entries) {
    if (out.length >= MAX_RESOURCE_ENTRIES) return
    if (entry.name === 'SKILL.md' || entry.name.startsWith('.')) continue
    if (entry.isSymbolicLink()) continue
    const relative = prefix === '' ? entry.name : `${prefix}/${entry.name}`
    if (entry.isDirectory()) {
      out.push({ name: entry.name, path: relative, bytes: 0, directory: true })
      await walkResources(directory, base, relative, depth + 1, out)
      continue
    }
    try {
      const info = await stat(join(base, ...relative.split('/')))
      out.push({ name: entry.name, path: relative, bytes: info.size, directory: false })
    } catch {
      out.push({ name: entry.name, path: relative, bytes: 0, directory: false })
    }
  }
}

/** Read every file and directory below one skill directory. */
async function listResources(directory: string): Promise<SkillResourceInfo[]> {
  const out: SkillResourceInfo[] = []
  await walkResources(directory, directory, '', 0, out)
  return out
}

/** Build a summary from one instruction file plus its owning root. */
export async function summarizeSkillFile(
  filePath: string,
  root: SkillRootInfo,
  fallbackName: string,
  directory?: string,
): Promise<SkillSummaryInfo> {
  const [raw, info] = await Promise.all([readFile(filePath, 'utf8'), stat(filePath)])
  const parsed = parseSkillDocument(raw, fallbackName)
  const resources = directory === undefined ? [] : await listResources(directory)
  return {
    name: parsed.name,
    description: parsed.description,
    ...(parsed.whenToUse === undefined ? {} : { whenToUse: parsed.whenToUse }),
    path: filePath,
    ...(directory === undefined ? {} : { dir: directory }),
    source: root.key,
    sourceLabel: root.label,
    rootKey: root.key,
    writable: root.writable,
    valid: parsed.valid,
    ...(parsed.issue === undefined ? {} : { issue: parsed.issue }),
    modelInvocable: !parsed.disableModelInvocation,
    userInvocable: parsed.userInvocable,
    bytes: info.size,
    resources,
  }
}

/** Scan one root for directory bundles and flat `.md` files. */
async function scanRoot(root: SkillRootInfo): Promise<RootScan> {
  const warnings: string[] = []
  let entries
  try {
    entries = await readdir(root.path, { withFileTypes: true })
  } catch (error) {
    const code = (error as { code?: unknown }).code
    if (code !== 'ENOENT' && code !== 'ENOTDIR') warnings.push(`${root.label}（${root.path}）无法读取`)
    return { skills: [], warnings }
  }
  const skills: SkillSummaryInfo[] = []
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    if (entry.name.startsWith('.')) continue
    if (entry.isDirectory()) {
      const file = join(root.path, entry.name, 'SKILL.md')
      try {
        const info = await stat(file)
        if (!info.isFile()) continue
        skills.push(await summarizeSkillFile(file, root, entry.name, join(root.path, entry.name)))
      } catch (error) {
        if ((error as { code?: unknown }).code !== 'ENOENT') warnings.push(`${entry.name}/SKILL.md 无法读取`)
      }
      continue
    }
    if (!entry.name.endsWith('.md')) continue
    const file = join(root.path, entry.name)
    try {
      skills.push(await summarizeSkillFile(file, root, basename(entry.name, '.md')))
    } catch {
      warnings.push(`${entry.name} 无法读取`)
    }
  }
  return { skills, warnings }
}

/** Human label for a runtime provider, falling back to the source key. */
export function runtimeLabel(summary: RuntimeSkillSummary): string {
  if (summary.provider.startsWith('dsh-') && summary.provider.includes('office')) return '内置 Office'
  if (summary.source === 'bundled') return '内置 Skills'
  return '运行时技能'
}

/** Read runtime skills through the registry, tolerating an absent service. */
async function runtimeSkills(
  registry: SkillRegistryFace | undefined,
): Promise<{ skills: SkillSummaryInfo[]; warning?: string }> {
  if (registry === undefined) return { skills: [] }
  try {
    const list = await registry.list()
    const skills: SkillSummaryInfo[] = []
    for (const summary of list) {
      let bytes = 0
      if (summary.path !== undefined) {
        try {
          bytes = (await stat(summary.path)).size
        } catch {
          continue
        }
      }
      skills.push({
        name: summary.name,
        description: summary.description,
        ...(summary.whenToUse === undefined ? {} : { whenToUse: summary.whenToUse }),
        ...(summary.path === undefined ? {} : { path: summary.path }),
        source: summary.source,
        sourceLabel: runtimeLabel(summary),
        writable: false,
        valid: true,
        modelInvocable: summary.invocation.modelInvocable,
        userInvocable: summary.invocation.userInvocable,
        bytes,
        resources: [],
      })
    }
    return { skills }
  } catch {
    return { skills: [], warning: '读取运行时技能目录失败' }
  }
}

/** Whether `candidate` is inside `root` (both already resolved). */
export function isInside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/**
 * List every skill found in the writable roots, without merging runtime
 * providers. The skill tools address files, so they need this projection even
 * when a runtime provider would shadow a same-name file in the panel list.
 */
export async function listLocalSkills(roots: SkillRootInfo[] = defaultSkillRoots()): Promise<SkillListResult> {
  const warnings: string[] = []
  const byName = new Map<string, SkillSummaryInfo>()
  const order: string[] = []
  for (const root of roots) {
    try {
      root.exists = (await stat(root.path)).isDirectory()
    } catch {
      root.exists = false
    }
    const scan = await scanRoot(root)
    warnings.push(...scan.warnings)
    for (const skill of scan.skills) {
      if (!byName.has(skill.name)) order.push(skill.name)
      byName.set(skill.name, skill)
    }
  }
  const rank = new Map(roots.map((root, index) => [root.key, index]))
  const skills = order
    .map((name) => byName.get(name))
    .filter((skill): skill is SkillSummaryInfo => skill !== undefined)
    .sort((left, right) => {
      const leftRank = rank.get(left.rootKey ?? '') ?? roots.length
      const rightRank = rank.get(right.rootKey ?? '') ?? roots.length
      if (leftRank !== rightRank) return leftRank - rightRank
      return left.name.localeCompare(right.name)
    })
  return { roots, skills, warnings, complete: warnings.length === 0, issues: [] }
}

/**
 * List every skill the manager can show.
 * @param registry - the runtime skill registry when the Host composition provides one.
 */
export async function listSkills(
  registry: SkillRegistryFace | undefined,
  roots: SkillRootInfo[] = defaultSkillRoots(),
): Promise<SkillListResult> {
  const local = await listLocalSkills(roots)
  const warnings = [...local.warnings]
  const byName = new Map(local.skills.map((skill) => [skill.name, skill]))
  const order = local.skills.map((skill) => skill.name)
  const runtime = await runtimeSkills(registry)
  warnings.push(...(runtime.warning === undefined ? [] : [runtime.warning]))
  for (const skill of runtime.skills) {
    if (byName.has(skill.name)) {
      warnings.push(`技能 ${skill.name} 被运行时提供者覆盖，列表中显示只读版本`)
    } else {
      order.push(skill.name)
    }
    byName.set(skill.name, skill)
  }
  const rank = new Map(local.roots.map((root, index) => [root.key, index]))
  const skills = order
    .map((name) => byName.get(name))
    .filter((skill): skill is SkillSummaryInfo => skill !== undefined)
    .sort((left, right) => {
      const leftRank = rank.get(left.rootKey ?? '') ?? local.roots.length
      const rightRank = rank.get(right.rootKey ?? '') ?? local.roots.length
      if (leftRank !== rightRank) return leftRank - rightRank
      return left.name.localeCompare(right.name)
    })
  return {
    roots: local.roots,
    skills,
    warnings,
    complete: warnings.length === 0 && registry !== undefined,
    issues: [],
  }
}
