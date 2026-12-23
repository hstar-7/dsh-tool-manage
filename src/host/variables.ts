/**
 * Variables: named strings the MCP forms can reference as `{{name}}`.
 *
 * Two halves, deliberately kept apart:
 *
 * - **Values** live in the Harness credential store (`ctx.credentials`), which
 *   owns `$DSH_HOME/.credentials.yaml` at `0600` with atomic, locked writes. An
 *   MCP entry stores only `${credential:NAME}`, and the MCP client resolves it
 *   at connection time — so a secret is never copied into a settings file.
 * - **Metadata** (label, description, who created it, and the model's
 *   read-write-delete permissions) lives in `$DSH_HOME/dsh-tool-manage/variables.json`,
 *   which holds no value at all. The human panel always has full access; only
 *   the model's permissions are stored, and only the human may change them.
 *
 * Permissions are enforced by this module for every caller that goes through
 * it: the panel routes act as `human`, the model's MCP tools act as `ai`. They
 * bound what each surface may read or change; they are not a sandbox against
 * a shell that can open the credential file directly.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname } from 'node:path'

import type {
  VariableActor,
  VariablePermissions,
  VariableSaveRequest,
  VariableSource,
  VariableSummaryInfo,
} from '../shared/contracts.ts'
import {
  isVariableName,
  mapEntryStrings,
  toNativeToken,
  toSugarToken,
  type TemplatedEntry,
} from '../shared/variables.ts'
import { statePath } from './state.ts'
import { decodeVersionedText, unsupportedMessage, type VersionedCodec } from './state-schema.ts'
import { ToolError } from './tool-kit.ts'

/** The one metadata document version this build writes. */
export const VARIABLES_VERSION = 1
const DOCUMENT_VERSION = VARIABLES_VERSION
/** Bound every free text field so a broken client cannot bloat the file. */
const MAX_NAME = 100
const MAX_LABEL = 200
const MAX_DESCRIPTION = 2000
/** Mask shown when a value exists but the actor may not read it. */
const FALLBACK_MASK = '••••••'

/** One variable's metadata; the value itself is in the credential store. */
interface VariableRecord {
  label: string
  description: string
  source: VariableSource
  /** The model's permissions; the human panel always has all three. */
  permissions: VariablePermissions
  createdAt: string
  updatedAt: string
}

/** The metadata document. */
interface VariableDocument {
  version: 1
  variables: Record<string, VariableRecord>
}

/** The slice of the credential provider this module calls. */
export interface CredentialsFace {
  resolve(ref: string): Promise<{ value: string; source: string } | undefined>
  describe(ref: string): Promise<{ configured: boolean; source?: string; writable: boolean; masked?: string }>
  set(ref: string, value: string): Promise<void>
  unset(ref: string): Promise<void>
}

/** Services this module reaches. */
interface VariableHost {
  get(name: string): unknown
}

/** Resolve the metadata file under `$DSH_HOME`. */
export function variablesPath(environment: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  return statePath('variables.json', environment, home)
}

/** Validate and normalize a document already at the current version. */
function normalizeVariableDocument(parsed: Record<string, unknown>): VariableDocument {
  const variables = parsed['variables']
  if (typeof variables !== 'object' || variables === null) return emptyDocument()
  const out: Record<string, VariableRecord> = {}
  for (const [name, record] of Object.entries(variables as Record<string, unknown>)) {
    if (!isVariableName(name)) continue
    out[name] = normalizeRecord(record, name)
  }
  return { version: DOCUMENT_VERSION, variables: out }
}

/**
 * Versioned codec for the variable metadata document. Documents written before
 * the version field existed are treated as version 1.
 */
export const VARIABLES_CODEC: VersionedCodec<VariableDocument> = {
  minVersion: VARIABLES_VERSION,
  currentVersion: VARIABLES_VERSION,
  versionOf: (document) => document['version'] ?? VARIABLES_VERSION,
  steps: {},
  normalize: (document) => normalizeVariableDocument(document),
}

/** What a newly created variable lets the model do: rotate but not read or delete. */
export function defaultPermissions(): VariablePermissions {
  return { read: false, write: true, delete: false }
}

/** A document with no variables. */
function emptyDocument(): VariableDocument {
  return { version: DOCUMENT_VERSION, variables: {} }
}

/** Read the credential provider, or undefined when the composition mounts none. */
export function credentialsOf(host: VariableHost): CredentialsFace | undefined {
  const value = host.get('credentials')
  if (typeof value !== 'object' || value === null) return undefined
  if (typeof Reflect.get(value, 'set') !== 'function') return undefined
  return value as CredentialsFace
}

/**
 * Normalize the model's permissions. Older documents stored
 * `{ human, ai }`; only the `ai` half is kept, flat `{ read, write, delete }`
 * is the current shape. Absent flags fall back to the defaults.
 */
function normalizePermissions(raw: unknown): VariablePermissions {
  const base = defaultPermissions()
  if (typeof raw !== 'object' || raw === null) return base
  const nested = Reflect.get(raw, 'ai')
  const source = typeof nested === 'object' && nested !== null ? nested : raw
  const flag = (key: keyof VariablePermissions): boolean => {
    const value = Reflect.get(source, key)
    return typeof value === 'boolean' ? value : base[key]
  }
  return { read: flag('read'), write: flag('write'), delete: flag('delete') }
}

/** Validate and copy one stored record. */
function normalizeRecord(raw: unknown, name: string): VariableRecord {
  if (typeof raw !== 'object' || raw === null) throw new Error(`variables: "${name}" is not an object`)
  const record = raw as Record<string, unknown>
  const source = record['source']
  if (source !== 'plugin' && source !== 'manual' && source !== 'ai') {
    throw new Error(`variables: "${name}" has an invalid source`)
  }
  const createdAt = typeof record['createdAt'] === 'string' ? record['createdAt'] : new Date(0).toISOString()
  const updatedAt = typeof record['updatedAt'] === 'string' ? record['updatedAt'] : createdAt
  return {
    label: typeof record['label'] === 'string' ? record['label'].slice(0, MAX_LABEL) : '',
    description: typeof record['description'] === 'string' ? record['description'].slice(0, MAX_DESCRIPTION) : '',
    source,
    permissions: normalizePermissions(record['permissions']),
    createdAt,
    updatedAt,
  }
}

/** Read the metadata document; a missing file is an empty one. */
export async function readVariableDocument(path = variablesPath()): Promise<VariableDocument> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    if (typeof error === 'object' && error !== null && Reflect.get(error, 'code') === 'ENOENT') return emptyDocument()
    throw error
  }
  const decoded = decodeVersionedText(text, VARIABLES_CODEC)
  if (decoded.ok) return decoded.value
  if (decoded.kind === 'unsupported') {
    throw new ToolError(
      'read_only',
      unsupportedMessage('variables.json', decoded.foundVersion, decoded.minVersion, decoded.currentVersion),
    )
  }
  throw new ToolError('read_only', `variables.json 无法解析（${decoded.message}）；已保留原文件并禁止写入。`)
}

/** Replace the metadata document atomically. */
async function writeVariableDocument(document: VariableDocument, path = variablesPath()): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${String(process.pid)}.tmp`
  await writeFile(temporary, `${JSON.stringify(document, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  await rename(temporary, path)
}

/** In-process write queue: metadata updates are read-modify-write, so they must not interleave. */
let writeTail: Promise<unknown> = Promise.resolve()

/** Run one mutation exclusively. */
function serialized<T>(work: () => Promise<T>): Promise<T> {
  const next = writeTail.then(work, work)
  writeTail = next.catch(() => undefined)
  return next
}

/** The names the document declares, for token rewriting. */
export async function variableNames(): Promise<(name: string) => boolean> {
  const document = await readVariableDocument()
  const known = new Set(Object.keys(document.variables))
  return (name: string) => known.has(name)
}

/**
 * Rewrite `{{name}}` tokens a variable declares into native templates.
 * @param entry - an MCP entry's template-capable fields.
 * @returns the same shape with native templates; unknown tokens are untouched.
 */
export async function entryToNative<T extends TemplatedEntry>(entry: T): Promise<T> {
  const known = await variableNames()
  return mapEntryStrings(entry, (value) => toNativeToken(value, known))
}

/**
 * Rewrite native templates this plugin owns back into `{{name}}` for display.
 * @param entry - a stored MCP entry.
 */
export async function entryToSugar<T extends TemplatedEntry>(entry: T): Promise<T> {
  const known = await variableNames()
  return mapEntryStrings(entry, (value) => toSugarToken(value, known))
}

/** The effective permissions for one actor. */
function permissionsFor(record: VariableRecord | undefined, actor: VariableActor): VariablePermissions {
  if (actor === 'human') return { read: true, write: true, delete: true }
  return { ...(record?.permissions ?? defaultPermissions()) }
}

/** Build one wire row for an actor; the value is resolved only when the actor may read it. */
async function summarize(
  credentials: CredentialsFace | undefined,
  name: string,
  record: VariableRecord,
  actor: VariableActor,
): Promise<VariableSummaryInfo> {
  const can = permissionsFor(record, actor)
  let configured = false
  let credential: VariableSummaryInfo['credential'] = 'unavailable'
  let masked = FALLBACK_MASK
  let value: string | undefined
  if (credentials !== undefined) {
    try {
      const info = await credentials.describe(name)
      configured = info.configured
      credential = info.configured ? 'present' : 'missing'
      if (typeof info.masked === 'string' && info.masked !== '') masked = info.masked
      if (can.read && info.configured) value = (await credentials.resolve(name))?.value
    } catch {
      // A store failure leaves the row masked rather than failing the whole list.
      credential = 'unavailable'
    }
  }
  return {
    name,
    label: record.label,
    description: record.description,
    source: record.source,
    configured,
    credential,
    masked,
    ...(value === undefined ? {} : { value }),
    permissions: { ...record.permissions },
    can,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  }
}

/**
 * List every variable for one actor.
 * @param host - services the module reaches.
 * @param actor - who is asking; decides the value and the effective permissions.
 */
export async function listVariables(
  host: VariableHost,
  actor: VariableActor,
): Promise<{ variables: VariableSummaryInfo[]; warnings: string[] }> {
  const document = await readVariableDocument()
  const credentials = credentialsOf(host)
  const warnings: string[] = []
  if (credentials === undefined) warnings.push('凭据服务不可用：变量值无法读取或保存')
  const rows: VariableSummaryInfo[] = []
  for (const name of Object.keys(document.variables).sort((left, right) => left.localeCompare(right))) {
    const record = document.variables[name]
    if (record === undefined) continue
    rows.push(await summarize(credentials, name, record, actor))
  }
  return { variables: rows, warnings }
}

/**
 * Read one variable for one actor, requiring only that it exists.
 * @param host - services the module reaches.
 * @param name - the variable name.
 * @param actor - who is asking.
 */
export async function getVariable(
  host: VariableHost,
  name: string,
  actor: VariableActor,
): Promise<VariableSummaryInfo> {
  const document = await readVariableDocument()
  const record = document.variables[name]
  if (record === undefined) throw new Error(`变量 "${name}" 不存在`)
  return await summarize(credentialsOf(host), name, record, actor)
}

/** Reject a field that is too long or empty where it must not be. */
function bounded(value: string, limit: number, field: string): string {
  if (value.length > limit) throw new Error(`${field} 超过 ${String(limit)} 个字符`)
  return value
}

/**
 * Create or update one variable.
 *
 * Creating requires the credential reference to be free: silently overwriting a
 * reference another surface already stores would change that surface's
 * credentials. Editing changes only what was sent and never resurrects a value.
 * @param host - services the module reaches.
 * @param input - the requested fields.
 * @param actor - who is writing; decides the permission checks and the source.
 */
export async function saveVariable(
  host: VariableHost,
  input: VariableSaveRequest,
  actor: VariableActor,
): Promise<VariableSummaryInfo> {
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  if (!isVariableName(name)) throw new Error('变量名必须是 POSIX 标识符：字母或下划线开头，只含字母、数字、下划线')
  bounded(name, MAX_NAME, '变量名')
  const credentials = credentialsOf(host)
  if (credentials === undefined) throw new Error('凭据服务不可用：变量无法保存')

  return await serialized(async () => {
    const document = await readVariableDocument()
    const existing = document.variables[name]
    const can = permissionsFor(existing, actor)
    if (existing !== undefined && !can.write) throw new Error(`当前身份没有修改变量 "${name}" 的权限`)

    if (existing === undefined && (await credentials.describe(name)).configured) {
      throw new Error(`凭据 "${name}" 已被其他来源使用；请换一个变量名`)
    }

    const now = new Date().toISOString()
    const record: VariableRecord = existing ?? {
      label: '',
      description: '',
      source: actor === 'ai' ? 'ai' : 'manual',
      permissions: defaultPermissions(),
      createdAt: now,
      updatedAt: now,
    }
    if (typeof input.label === 'string') record.label = bounded(input.label.trim(), MAX_LABEL, '显示名')
    if (typeof input.description === 'string') {
      record.description = bounded(input.description.trim(), MAX_DESCRIPTION, '描述')
    }
    if (input.permissions !== undefined) {
      if (actor !== 'human') throw new Error('只有人可以修改变量权限')
      record.permissions = normalizePermissions({ ...record.permissions, ...input.permissions })
    }
    record.updatedAt = now

    // Metadata first: a failure here leaves nothing behind. If the value write
    // then fails, the variable stays listed (with `credential: missing`) and
    // the same edit can be retried; the opposite order would leave a secret
    // the panel can neither see nor delete.
    document.variables[name] = record
    await writeVariableDocument(document)

    if (typeof input.value === 'string') {
      if (input.value.length > 0) await credentials.set(name, input.value)
      else await credentials.unset(name)
    }

    return await summarize(credentials, name, record, actor)
  })
}

/**
 * Remove one variable and its stored value.
 * @param host - services the module reaches.
 * @param name - the variable name.
 * @param actor - who is deleting; requires the delete permission.
 */
export async function deleteVariable(host: VariableHost, name: string, actor: VariableActor): Promise<void> {
  await serialized(async () => {
    const document = await readVariableDocument()
    const record = document.variables[name]
    if (record === undefined) throw new Error(`变量 "${name}" 不存在`)
    if (!permissionsFor(record, actor).delete) throw new Error(`当前身份没有删除变量 "${name}" 的权限`)
    const credentials = credentialsOf(host)
    // Unset first: if the document write then fails, the row stays visible as
    // `credential: missing` and deletion can be retried; the opposite order
    // would leave a secret with no row pointing at it.
    if (credentials !== undefined) await credentials.unset(name)
    delete document.variables[name]
    await writeVariableDocument(document)
  })
}
