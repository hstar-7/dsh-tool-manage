/**
 * User-editable issue prompt template.
 *
 * Kept in its own `issue-settings.json` so a template edit never rewrites the
 * report store, and a damaged template can be isolated without touching issues.
 */
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname } from 'node:path'

import type { IssueSettings } from '../shared/issues.js'
import { DEFAULT_ISSUE_PROMPT_TEMPLATE, MAX_ISSUE_PROMPT_TEMPLATE } from '../shared/issue-prompt.js'
import { statePath } from './state.js'
import { ToolError } from './tool-kit.js'

/** The stored document version. */
const DOCUMENT_VERSION = 1

/** One read plus non-fatal problems. */
export interface IssueSettingsRead {
  settings: IssueSettings
  warnings: string[]
  /** True when the existing file must not be overwritten. */
  writeBlocked: boolean
}

/** Serialize template writes so two tabs cannot race the same temporary path. */
let writeQueue: Promise<unknown> = Promise.resolve()

/** Queue only the write body; reads stay unqueued. */
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = writeQueue.then(task, task)
  writeQueue = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

/** The path of the settings document. */
export function issueSettingsPath(environment: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  return statePath('issue-settings.json', environment, home)
}

/** The built-in document. */
export function defaultIssueSettings(): IssueSettings {
  return { version: DOCUMENT_VERSION, promptTemplate: DEFAULT_ISSUE_PROMPT_TEMPLATE }
}

/** Move an unusable document aside; failure means saving is refused. */
async function quarantine(path: string, reason: string): Promise<{ warnings: string[]; writeBlocked: boolean }> {
  const backup = `${path}.corrupt-${String(Date.now())}`
  try {
    await rename(path, backup)
    return { warnings: [`issue-settings.json 无法解析（${reason}），已移到 ${backup}`], writeBlocked: false }
  } catch (error) {
    return {
      warnings: [
        `issue-settings.json 无法解析（${reason}），且无法移到一边（${error instanceof Error ? error.message : String(error)}）；已拒绝写入。`,
      ],
      writeBlocked: true,
    }
  }
}

/** Read the template; a missing file yields the built-in one. */
export async function readIssueSettings(path = issueSettingsPath()): Promise<IssueSettingsRead> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    if (typeof error === 'object' && error !== null && Reflect.get(error, 'code') === 'ENOENT') {
      return { settings: defaultIssueSettings(), warnings: [], writeBlocked: false }
    }
    throw error
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { settings: defaultIssueSettings(), ...(await quarantine(path, '不是有效 JSON')) }
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return { settings: defaultIssueSettings(), ...(await quarantine(path, '不是对象')) }
  }
  const version = Reflect.get(parsed, 'version')
  if (version !== DOCUMENT_VERSION) {
    return {
      settings: defaultIssueSettings(),
      warnings: [`issue-settings.json 版本 ${String(version)} 不受支持；为避免覆盖，已拒绝写入。`],
      writeBlocked: true,
    }
  }
  const template = Reflect.get(parsed, 'promptTemplate')
  if (typeof template !== 'string' || template.trim() === '' || template.length > MAX_ISSUE_PROMPT_TEMPLATE) {
    return {
      settings: defaultIssueSettings(),
      warnings: ['issue-settings.json 的 promptTemplate 无效，已使用默认模板。'],
      writeBlocked: false,
    }
  }
  return { settings: { version: DOCUMENT_VERSION, promptTemplate: template }, warnings: [], writeBlocked: false }
}

/** Persist the template. */
export async function saveIssueSettings(template: string, path = issueSettingsPath()): Promise<IssueSettings> {
  if (typeof template !== 'string' || template.trim() === '') {
    throw new ToolError('invalid_argument', '"promptTemplate" is required')
  }
  if (template.length > MAX_ISSUE_PROMPT_TEMPLATE) {
    throw new ToolError(
      'invalid_argument',
      `"promptTemplate" is longer than ${String(MAX_ISSUE_PROMPT_TEMPLATE)} characters`,
    )
  }
  return await enqueue(async () => {
    const current = await readIssueSettings(path)
    if (current.writeBlocked) {
      throw new ToolError('read_only', current.warnings.join('；') || 'issue-settings.json 当前不可写')
    }
    const settings: IssueSettings = { version: DOCUMENT_VERSION, promptTemplate: template }
    await mkdir(dirname(path), { recursive: true })
    const temporary = `${path}.${String(process.pid)}.${randomBytes(3).toString('hex')}.tmp`
    await writeFile(temporary, `${JSON.stringify(settings, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    await rename(temporary, path)
    return settings
  })
}
