import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { mkdir, readFile, realpath, rm, stat, unlink, writeFile } from 'node:fs/promises'

import type {
  SkillCreateRequest,
  SkillDocumentInfo,
  SkillFieldsInput,
  SkillResourceContent,
  SkillRootInfo,
  SkillSaveRequest,
} from '../../shared/contracts.ts'

import { SKILL_NAME_PATTERN, applySkillFields, createSkillContent, parseSkillDocument } from '../frontmatter.ts'
import {
  defaultSkillRoots,
  isInside,
  MAX_SKILL_BYTES,
  runtimeLabel,
  summarizeSkillFile,
  type SkillRegistryFace,
} from './listing.ts'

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
