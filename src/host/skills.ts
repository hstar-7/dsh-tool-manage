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
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { mkdir, readFile, readdir, realpath, rm, stat, unlink, writeFile } from 'node:fs/promises'

import type {
  SkillCreateRequest,
  SkillDocumentInfo,
  SkillFieldsInput,
  SkillListResult,
  SkillResourceInfo,
  SkillResourceContent,
  SkillRootInfo,
  SkillSaveRequest,
  SkillSummaryInfo,
} from '../shared/contracts.js'

import { SKILL_NAME_PATTERN, applySkillFields, createSkillContent, parseSkillDocument } from './frontmatter.js'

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
const MAX_SKILL_BYTES = 1_000_000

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
function runtimeLabel(summary: RuntimeSkillSummary): string {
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

/** A resolved instruction file and the root that owns it. */
interface ResolvedSkillFile {
  root: SkillRootInfo
  file: string
  directory?: string
}

/** Resolve a requested file to a skill instruction file under a scanned root. */
async function resolveSkillFile(
  requested: string,
  roots: SkillRootInfo[] = defaultSkillRoots(),
): Promise<ResolvedSkillFile | undefined> {
  for (const root of roots) {
    let realRoot: string
    try {
      realRoot = await realpath(root.path)
    } catch {
      continue
    }
    let file: string
    try {
      file = await realpath(requested)
    } catch {
      continue
    }
    if (!isInside(realRoot, file)) continue
    const parts = relative(realRoot, file).split(sep)
    if (parts.length === 2 && parts[1] === 'SKILL.md') {
      const directory = dirname(file)
      try {
        if (!(await stat(directory)).isDirectory()) continue
      } catch {
        continue
      }
      return { root, file, directory }
    }
    if (parts.length === 1 && parts[0] !== undefined && parts[0].endsWith('.md')) {
      return { root, file }
    }
  }
  return undefined
}

/** Whether a path is one of the runtime skills' instruction files. */
async function isRuntimeSkillFile(path: string, registry: SkillRegistryFace | undefined): Promise<boolean> {
  if (registry === undefined) return false
  try {
    const list = await registry.list()
    let real: string
    try {
      real = await realpath(path)
    } catch {
      return false
    }
    for (const summary of list) {
      if (summary.path === undefined) continue
      try {
        if ((await realpath(summary.path)) === real) return true
      } catch {
        continue
      }
    }
  } catch {
    return false
  }
  return false
}

/** Read one skill file, including its complete content. */
export async function readSkillDocument(
  registry: SkillRegistryFace | undefined,
  path: string,
  roots: SkillRootInfo[] = defaultSkillRoots(),
): Promise<SkillDocumentInfo> {
  const local = await resolveSkillFile(path, roots)
  if (local !== undefined) {
    const fallback = local.directory === undefined ? basename(local.file, '.md') : basename(local.directory)
    const summary = await summarizeSkillFile(local.file, local.root, fallback, local.directory)
    const content = await readFile(local.file, 'utf8')
    if (Buffer.byteLength(content, 'utf8') > MAX_SKILL_BYTES) throw new Error('技能文件超过 1 MB')
    const parsed = parseSkillDocument(content, fallback)
    return { ...summary, content, body: parsed.body }
  }
  if (await isRuntimeSkillFile(path, registry)) {
    const content = await readFile(path, 'utf8')
    const fallback = basename(dirname(path))
    const parsed = parseSkillDocument(content, fallback)
    return {
      name: parsed.name,
      description: parsed.description,
      ...(parsed.whenToUse === undefined ? {} : { whenToUse: parsed.whenToUse }),
      path,
      source: 'runtime',
      sourceLabel: '运行时技能',
      writable: false,
      valid: parsed.valid,
      ...(parsed.issue === undefined ? {} : { issue: parsed.issue }),
      modelInvocable: !parsed.disableModelInvocation,
      userInvocable: parsed.userInvocable,
      bytes: Buffer.byteLength(content, 'utf8'),
      resources: [],
      content,
      body: parsed.body,
    }
  }
  throw new Error('该技能文件不在可管理的目录中')
}

/** Read one runtime skill (including path-less virtual skills) by its registry name. */
export async function readRuntimeSkillDocument(
  registry: SkillRegistryFace | undefined,
  name: string,
): Promise<SkillDocumentInfo> {
  if (registry?.get === undefined) throw new Error('运行时技能目录不可读取')
  const definition = await registry.get(name)
  if (definition === undefined) throw new Error(`未知技能 ${name}`)
  const content = definition.content
  if (Buffer.byteLength(content, 'utf8') > MAX_SKILL_BYTES) throw new Error('技能文件超过 1 MB')
  return {
    name: definition.name,
    description: definition.description,
    ...(definition.whenToUse === undefined ? {} : { whenToUse: definition.whenToUse }),
    ...(definition.path === undefined ? {} : { path: definition.path }),
    source: definition.source,
    sourceLabel: runtimeLabel(definition),
    writable: false,
    valid: true,
    modelInvocable: definition.invocation.modelInvocable,
    userInvocable: definition.invocation.userInvocable,
    bytes: Buffer.byteLength(content, 'utf8'),
    resources: [],
    content,
    body: content,
  }
}

/**
 * Save one skill file in form mode or raw mode.
 * @param registry - runtime registry for read-back.
 * @param request - path plus either form fields or complete content.
 */
export async function saveSkillDocument(
  registry: SkillRegistryFace | undefined,
  request: SkillSaveRequest,
  roots: SkillRootInfo[] = defaultSkillRoots(),
): Promise<SkillDocumentInfo> {
  const resolved = await resolveSkillFile(request.path, roots)
  if (resolved === undefined) throw new Error('该技能文件不在可管理的目录中')
  if (!resolved.root.writable) throw new Error('该目录是只读的')
  const current = await readFile(resolved.file, 'utf8')
  let next: string
  if (request.content !== undefined) {
    if (Buffer.byteLength(request.content, 'utf8') > MAX_SKILL_BYTES) throw new Error('技能文件超过 1 MB')
    next = request.content
  } else {
    if (request.fields === undefined) throw new Error('缺少要保存的字段')
    const fields = validateFields(request.fields)
    next = applySkillFields(current, fields, request.body ?? '')
    if (Buffer.byteLength(next, 'utf8') > MAX_SKILL_BYTES) throw new Error('技能文件超过 1 MB')
  }
  await writeFile(resolved.file, next, 'utf8')
  return await readSkillDocument(registry, resolved.file, roots)
}

/** Reject form values the provider would refuse to load. */
function validateFields(fields: SkillFieldsInput): SkillFieldsInput {
  const name = fields.name.trim()
  if (!SKILL_NAME_PATTERN.test(name)) throw new Error('技能名必须是小写 kebab-case（例如 my-skill）')
  const description = fields.description.trim()
  if (description === '') throw new Error('描述不能为空')
  return { ...fields, name, description, whenToUse: fields.whenToUse.trim() }
}

/** Create a directory-bundle skill in one writable root. */
export async function createSkillDocument(
  registry: SkillRegistryFace | undefined,
  request: SkillCreateRequest,
  roots: SkillRootInfo[] = defaultSkillRoots(),
): Promise<SkillDocumentInfo> {
  const fields = validateFields({
    name: request.name,
    description: request.description,
    whenToUse: request.whenToUse ?? '',
    disableModelInvocation: request.disableModelInvocation === true,
    userInvocable: request.userInvocable !== false,
  })
  const root = roots.find((candidate) => candidate.key === request.rootKey)
  if (root === undefined || !root.writable) throw new Error('目标目录不可写')
  await mkdir(root.path, { recursive: true })
  const realRoot = await realpath(root.path)
  const flat = join(realRoot, `${fields.name}.md`)
  try {
    await stat(flat)
    throw new Error(`已存在同名技能文件 ${fields.name}.md`)
  } catch (error) {
    if ((error as { code?: unknown }).code !== 'ENOENT') throw error
  }
  const directory = join(realRoot, fields.name)
  try {
    await stat(directory)
    throw new Error(`已存在同名技能目录 ${fields.name}/`)
  } catch (error) {
    if ((error as { code?: unknown }).code !== 'ENOENT') throw error
  }
  const requestedBody = request.body?.trim() ?? ''
  const body = requestedBody === '' ? `# ${fields.name}\n` : requestedBody
  const content = createSkillContent({ ...fields, body })
  await mkdir(directory)
  try {
    await writeFile(join(directory, 'SKILL.md'), content, 'utf8')
  } catch (error) {
    await rm(directory, { recursive: true, force: true })
    throw error
  }
  return await readSkillDocument(registry, join(directory, 'SKILL.md'), roots)
}

/** Delete a skill directory bundle or flat skill file. */
export async function deleteSkillDocument(path: string, roots: SkillRootInfo[] = defaultSkillRoots()): Promise<void> {
  const resolved = await resolveSkillFile(path, roots)
  if (resolved === undefined) throw new Error('该技能文件不在可管理的目录中')
  if (!resolved.root.writable) throw new Error('该目录是只读的')
  if (resolved.directory === undefined) {
    await unlink(resolved.file)
    return
  }
  const realRoot = await realpath(resolved.root.path)
  if (dirname(resolved.directory) !== realRoot) throw new Error('拒绝删除非技能目录')
  await rm(resolved.directory, { recursive: true, force: false })
}

/** Read one file below a directory-bundle skill, with traversal and size guards. */
export async function readSkillResource(
  registry: SkillRegistryFace | undefined,
  skillPath: string,
  resource: string,
  roots: SkillRootInfo[] = defaultSkillRoots(),
): Promise<SkillResourceContent> {
  const resolved = await resolveSkillFile(skillPath, roots)
  if (resolved === undefined || resolved.directory === undefined) {
    throw new Error('该技能没有可浏览的目录')
  }
  const parts = resource.split('/')
  if (resource.trim() === '' || isAbsolute(resource) || parts.some((part) => part === '..' || part === '')) {
    throw new Error('资源路径无效')
  }
  let realDir: string
  let file: string
  try {
    realDir = await realpath(resolved.directory)
    file = await realpath(join(resolved.directory, ...parts))
  } catch {
    throw new Error('资源文件不存在')
  }
  if (!isInside(realDir, file)) throw new Error('资源文件不在技能目录中')
  const info = await stat(file)
  if (!info.isFile()) throw new Error('该路径不是文件')
  if (info.size > MAX_SKILL_BYTES) throw new Error('资源文件超过 1 MB')
  const buffer = await readFile(file)
  const binary = buffer.includes(0)
  return {
    path: resource,
    bytes: info.size,
    ...(binary ? {} : { content: buffer.toString('utf8') }),
    binary,
  }
}
