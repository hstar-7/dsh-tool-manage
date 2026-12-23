import { readFileSync, renameSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname } from 'node:path'

import type { McpInjectionRule } from '../../shared/contracts.ts'
import { MCP_SERVER_NAME } from '../../shared/mcp.ts'
import type { ProtectionConfig } from '../../shared/protection.ts'
import {
  DEFAULT_GROUP_ID,
  MAX_ASSIGNMENTS,
  MAX_GROUPS,
  TOOL_GROUP_ID,
  emptyToolGroupDocument,
  normalizeGroupDescription,
  normalizeGroupName,
  normalizeToolGroupDocument,
} from '../../shared/tool-groups.ts'
import type { ToolGroupDocument, ToolGroupRecord } from '../../shared/tool-groups.ts'
import { statePath } from '../state.ts'
import { decodeVersionedText, unsupportedMessage, type VersionedCodec } from '../state-schema.ts'
import { ToolError } from '../tool-kit.ts'
import { effectiveGroupOf } from './document.ts'

/** One read result, including the degraded states the routes must expose. */
export interface ToolGroupRead {
  document: ToolGroupDocument
  warnings: string[]
  writeBlocked: boolean
  /** False when the file existed but could not be trusted; health stays `unknown`. */
  readable: boolean
}

/** The allow-all rule used when a group has no stored entry. */
export const ALLOW_ALL: McpInjectionRule = { default: 'visible', presets: {} }

/** Resolve the group document under `$DSH_HOME`. */
export function toolGroupsPath(environment: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  return statePath('tool-groups.json', environment, home)
}

/** Schema versions of the tool-group document. */
export const TOOL_GROUP_VERSION = 1

/** Versioned codec for the tool-group document. */
export const TOOL_GROUP_CODEC: VersionedCodec<{ document: ToolGroupDocument; warnings: string[] }> = {
  minVersion: TOOL_GROUP_VERSION,
  currentVersion: TOOL_GROUP_VERSION,
  versionOf: (document) => document['version'],
  steps: {},
  normalize: (document) => normalizeToolGroupDocument(document),
}

function isNotFound(error: unknown): boolean {
  return typeof error === 'object' && error !== null && Reflect.get(error, 'code') === 'ENOENT'
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Map the codec's generic parse errors to the existing user-facing reasons. */
function corruptReason(message: string): string {
  if (message === 'not valid JSON') return '不是有效 JSON'
  if (message === 'expected an object') return '不是对象'
  return message
}

/** Move one unusable file aside; a failure means writes stay blocked. */
function quarantineSync(path: string, reason: string): ToolGroupRead {
  const backup = `${path}.corrupt-${String(Date.now())}`
  try {
    renameSync(path, backup)
    return {
      document: emptyToolGroupDocument(),
      warnings: [`tool-groups.json 无法解析（${reason}），已移到 ${backup}`],
      writeBlocked: false,
      readable: false,
    }
  } catch (error) {
    return {
      document: emptyToolGroupDocument(),
      warnings: [`tool-groups.json 无法解析（${reason}），且无法移到一边（${messageOf(error)}）；已拒绝写入。`],
      writeBlocked: true,
      readable: false,
    }
  }
}

/** Async variant of {@link quarantineSync}. */
async function quarantine(path: string, reason: string): Promise<ToolGroupRead> {
  const backup = `${path}.corrupt-${String(Date.now())}`
  try {
    await rename(path, backup)
    return {
      document: emptyToolGroupDocument(),
      warnings: [`tool-groups.json 无法解析（${reason}），已移到 ${backup}`],
      writeBlocked: false,
      readable: false,
    }
  } catch (error) {
    return {
      document: emptyToolGroupDocument(),
      warnings: [`tool-groups.json 无法解析（${reason}），且无法移到一边（${messageOf(error)}）；已拒绝写入。`],
      writeBlocked: true,
      readable: false,
    }
  }
}

/** Read the document synchronously, for plugin startup. */
export function readToolGroupsSync(path = toolGroupsPath()): ToolGroupRead {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    if (isNotFound(error)) {
      return { document: emptyToolGroupDocument(), warnings: [], writeBlocked: false, readable: true }
    }
    return {
      document: emptyToolGroupDocument(),
      warnings: [`tool-groups.json 无法读取：${messageOf(error)}`],
      writeBlocked: true,
      readable: false,
    }
  }
  const decoded = decodeVersionedText(text, TOOL_GROUP_CODEC)
  if (decoded.ok) {
    return {
      document: decoded.value.document,
      warnings: decoded.value.warnings,
      writeBlocked: false,
      readable: true,
    }
  }
  if (decoded.kind === 'unsupported') {
    return {
      document: emptyToolGroupDocument(),
      warnings: [
        unsupportedMessage('tool-groups.json', decoded.foundVersion, decoded.minVersion, decoded.currentVersion),
      ],
      writeBlocked: true,
      readable: false,
    }
  }
  return quarantineSync(path, corruptReason(decoded.message))
}

/** Read the document asynchronously, for route mutations. */
export async function readToolGroups(path = toolGroupsPath()): Promise<ToolGroupRead> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    if (isNotFound(error)) {
      return { document: emptyToolGroupDocument(), warnings: [], writeBlocked: false, readable: true }
    }
    return {
      document: emptyToolGroupDocument(),
      warnings: [`tool-groups.json 无法读取：${messageOf(error)}`],
      writeBlocked: true,
      readable: false,
    }
  }
  const decoded = decodeVersionedText(text, TOOL_GROUP_CODEC)
  if (decoded.ok) {
    return {
      document: decoded.value.document,
      warnings: decoded.value.warnings,
      writeBlocked: false,
      readable: true,
    }
  }
  if (decoded.kind === 'unsupported') {
    return {
      document: emptyToolGroupDocument(),
      warnings: [
        unsupportedMessage('tool-groups.json', decoded.foundVersion, decoded.minVersion, decoded.currentVersion),
      ],
      writeBlocked: true,
      readable: false,
    }
  }
  return quarantine(path, corruptReason(decoded.message))
}

/** Atomically replace the document. */
export async function writeToolGroups(path: string, document: ToolGroupDocument): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${String(process.pid)}.${Math.random().toString(36).slice(2)}.tmp`
  await writeFile(temporary, `${JSON.stringify(document, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  })
  await rename(temporary, path)
}

/** One serialized mutation queue, local to the store. */
export class ToolGroupStore {
  private document: ToolGroupDocument = emptyToolGroupDocument()
  private warnings: string[] = []
  private writeBlocked = false
  private loaded = false
  private readable = false
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly path: string = toolGroupsPath(),
    private readonly protection: () => ProtectionConfig | undefined = () => undefined,
  ) {}

  /** Load the startup snapshot synchronously. */
  loadSync(): void {
    const read = readToolGroupsSync(this.path)
    this.applyRead(read)
  }

  /** Load the snapshot asynchronously. */
  async load(): Promise<void> {
    this.applyRead(await readToolGroups(this.path))
  }

  private applyRead(read: ToolGroupRead): void {
    this.document = read.document
    this.warnings = [...read.warnings]
    this.writeBlocked = read.writeBlocked
    this.readable = read.readable
    this.loaded = true
  }

  /** The current document. */
  current(): ToolGroupDocument {
    return this.document
  }

  /** Non-fatal load warnings plus the blocked state. */
  status(): { warnings: string[]; writeBlocked: boolean; loaded: boolean; readable: boolean } {
    return {
      warnings: [...this.warnings],
      writeBlocked: this.writeBlocked,
      loaded: this.loaded,
      readable: this.readable,
    }
  }

  /** Effective group for one tool. */
  groupOf(tool: string): string {
    return effectiveGroupOf(this.document, this.protection(), tool)
  }

  /** The raw assignment, or undefined when the tool follows default. */
  assignedGroupOf(tool: string): string | undefined {
    return this.document.assignments[tool]
  }

  private serialized<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task)
    this.queue = run.catch(() => undefined)
    return run
  }

  private assertWritable(read: ToolGroupRead): void {
    if (read.writeBlocked) throw new ToolError('read_only', read.warnings.join('；') || 'tool-groups.json 当前不可写')
  }

  private generateId(name: string, document: ToolGroupDocument): string {
    const slug = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40)
    let base = slug === '' || slug === DEFAULT_GROUP_ID ? `g-${Math.random().toString(36).slice(2, 8)}` : slug
    if (base === DEFAULT_GROUP_ID) base = `g-${Math.random().toString(36).slice(2, 8)}`
    let id = base
    let index = 2
    while (Object.hasOwn(document.groups, id)) {
      id = `${base}-${String(index)}`
      index++
    }
    return id
  }

  /** Create one custom group. */
  async createGroup(nameInput: unknown, descriptionInput?: unknown): Promise<ToolGroupRecord & { id: string }> {
    const name = normalizeGroupName(nameInput)
    const description = descriptionInput === undefined ? undefined : normalizeGroupDescription(descriptionInput)
    return await this.serialized(async () => {
      const read = await readToolGroups(this.path)
      this.assertWritable(read)
      const document = read.document
      if (Object.keys(document.groups).length >= MAX_GROUPS) throw new Error(`分组数量不能超过 ${String(MAX_GROUPS)}`)
      if (Object.values(document.groups).some((group) => group.name.toLowerCase() === name.toLowerCase())) {
        throw new Error(`分组名 "${name}" 已存在`)
      }
      const id = this.generateId(name, document)
      const now = new Date().toISOString()
      const record: ToolGroupRecord = {
        name,
        ...(description === undefined ? {} : { description }),
        createdAt: now,
        updatedAt: now,
      }
      document.groups[id] = record
      await writeToolGroups(this.path, document)
      this.applyRead({ document, warnings: read.warnings, writeBlocked: false, readable: true })
      return { id, ...record }
    })
  }

  /** Update a group's name and/or description; the default group accepts description only. */
  async saveGroup(id: string, patch: { name?: unknown; description?: unknown }): Promise<ToolGroupRecord | undefined> {
    if (id === DEFAULT_GROUP_ID && patch.name !== undefined) throw new Error('默认分组不能改名')
    const nextName = patch.name === undefined ? undefined : normalizeGroupName(patch.name)
    const hasDescription = Object.prototype.hasOwnProperty.call(patch, 'description')
    const nextDescription = hasDescription ? normalizeGroupDescription(patch.description) : undefined
    return await this.serialized(async () => {
      const read = await readToolGroups(this.path)
      this.assertWritable(read)
      const document = read.document
      if (id === DEFAULT_GROUP_ID) {
        if (!hasDescription) throw new Error('缺少要修改的字段')
        if (nextDescription === undefined) delete document.defaultDescription
        else document.defaultDescription = nextDescription
        await writeToolGroups(this.path, document)
        this.applyRead({ document, warnings: read.warnings, writeBlocked: false, readable: true })
        return undefined
      }
      const record = document.groups[id]
      if (record === undefined) throw new Error('分组不存在')
      if (nextName !== undefined) {
        if (this.protection()?.groups[id]?.locked.includes('rename') === true) throw new Error('该分组受保护，不能改名')
        if (
          Object.entries(document.groups).some(
            ([other, group]) => other !== id && group.name.toLowerCase() === nextName.toLowerCase(),
          )
        ) {
          throw new Error(`分组名 "${nextName}" 已存在`)
        }
        record.name = nextName
      }
      if (hasDescription) {
        if (nextDescription === undefined) delete record.description
        else record.description = nextDescription
      }
      if (nextName === undefined && !hasDescription) throw new Error('缺少要修改的字段')
      record.updatedAt = new Date().toISOString()
      await writeToolGroups(this.path, document)
      this.applyRead({ document, warnings: read.warnings, writeBlocked: false, readable: true })
      return record
    })
  }

  /** Rename one custom group. */
  async renameGroup(id: string, nameInput: unknown): Promise<ToolGroupRecord> {
    const record = await this.saveGroup(id, { name: nameInput })
    if (record === undefined) throw new Error('分组不存在')
    return record
  }

  /** Save or clear one MCP virtual group's description. */
  async saveMcpDescription(nameInput: unknown, descriptionInput: unknown): Promise<string | undefined> {
    if (typeof nameInput !== 'string') throw new Error('MCP 服务名必须是字符串')
    const name = nameInput.trim()
    if (!MCP_SERVER_NAME.test(name)) throw new Error('MCP 服务名无效')
    const nextDescription = normalizeGroupDescription(descriptionInput)
    return await this.serialized(async () => {
      const read = await readToolGroups(this.path)
      this.assertWritable(read)
      const document = read.document
      const next = { ...(document.mcpDescriptions ?? {}) }
      if (nextDescription === undefined) delete next[name]
      else next[name] = nextDescription
      if (Object.keys(next).length === 0) delete document.mcpDescriptions
      else document.mcpDescriptions = next
      await writeToolGroups(this.path, document)
      this.applyRead({ document, warnings: read.warnings, writeBlocked: false, readable: true })
      return nextDescription
    })
  }

  /** Delete one custom group; its members fall back to default. */
  async deleteGroup(id: string): Promise<{ members: string[] }> {
    return await this.serialized(async () => {
      const read = await readToolGroups(this.path)
      this.assertWritable(read)
      const document = read.document
      if (id === DEFAULT_GROUP_ID) throw new Error('默认分组不能删除')
      if (document.groups[id] === undefined) throw new Error('分组不存在')
      if (this.protection()?.groups[id]?.locked.includes('delete') === true) throw new Error('该分组受保护，不能删除')
      const members = Object.entries(document.assignments)
        .filter(([, group]) => group === id)
        .map(([tool]) => tool)
      delete document.groups[id]
      for (const tool of members) delete document.assignments[tool]
      await writeToolGroups(this.path, document)
      this.applyRead({ document, warnings: read.warnings, writeBlocked: false, readable: true })
      return { members }
    })
  }

  /**
   * Move one tool to a group.
   * @param knownTools - current inventory names; the cap only counts resolvable members.
   */
  async assignTool(toolInput: string, group: string, knownTools?: ReadonlySet<string>): Promise<void> {
    await this.assignTools([toolInput], group, knownTools)
  }

  /** Move several tools in one write; one invalid member aborts the whole batch. */
  async assignTools(toolInputs: readonly string[], group: string, knownTools?: ReadonlySet<string>): Promise<void> {
    const tools = [...new Set(toolInputs.map((input) => input.trim()).filter((input) => input !== ''))]
    if (tools.length === 0 || tools.some((tool) => tool.length > 200)) throw new Error('工具名无效')
    if (!TOOL_GROUP_ID.test(group)) throw new Error('目标分组无效')
    return await this.serialized(async () => {
      const read = await readToolGroups(this.path)
      this.assertWritable(read)
      const document = read.document
      if (group !== DEFAULT_GROUP_ID && document.groups[group] === undefined) throw new Error('目标分组不存在')
      const next = { ...document.assignments }
      for (const tool of tools) {
        const fixed = this.protection()?.tools[tool]
        if (fixed?.group !== undefined) throw new Error('该工具的分组由保护配置固定，不能修改')
        if (fixed?.locked.includes('group') === true) throw new Error('该工具受保护，不能修改分组')
        if (group === DEFAULT_GROUP_ID) delete next[tool]
        else next[tool] = group
      }
      const counted = Object.keys(next).filter((name) => (knownTools === undefined ? true : knownTools.has(name)))
      if (counted.length > MAX_ASSIGNMENTS) throw new Error(`工具分配数量不能超过 ${String(MAX_ASSIGNMENTS)}`)
      document.assignments = next
      await writeToolGroups(this.path, document)
      this.applyRead({ document, warnings: read.warnings, writeBlocked: false, readable: true })
    })
  }

  /** Remove an assignment without touching policy or the group itself. */
  async clearAssignment(toolInput: string): Promise<void> {
    const tool = toolInput.trim()
    if (tool === '') throw new Error('工具名无效')
    return await this.serialized(async () => {
      const read = await readToolGroups(this.path)
      this.assertWritable(read)
      const document = read.document
      if (!Object.hasOwn(document.assignments, tool)) return
      delete document.assignments[tool]
      await writeToolGroups(this.path, document)
      this.applyRead({ document, warnings: read.warnings, writeBlocked: false, readable: true })
    })
  }
}
