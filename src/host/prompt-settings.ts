/**
 * One-prompt-template settings document shared by the issue and description
 * prompt editors. Each feature keeps its own file so a damaged template never
 * takes the other one down with it.
 */
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname } from 'node:path'

import { statePath } from './state.js'
import { ToolError } from './tool-kit.js'

/** The stored document version. */
export const PROMPT_SETTINGS_VERSION = 1

/** One settings file's identity and limits. */
export interface PromptSettingsSpec {
  fileName: string
  defaultTemplate: string
  maxLength: number
}

/** One read plus non-fatal problems. */
export interface PromptSettingsRead {
  promptTemplate: string
  warnings: string[]
  /** True when the existing file must not be overwritten. */
  writeBlocked: boolean
  /** The parsed document fields beyond `version` and `promptTemplate`. */
  extra: Record<string, unknown>
}

/** Serialize template writes so two tabs cannot race the same temporary path. */
let writeQueue: Promise<unknown> = Promise.resolve()

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = writeQueue.then(task, task)
  writeQueue = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

/** Resolve one settings document under `$DSH_HOME`. */
export function promptSettingsPath(
  fileName: string,
  environment: NodeJS.ProcessEnv = process.env,
  home = homedir(),
): string {
  return statePath(fileName, environment, home)
}

function defaultRead(spec: PromptSettingsSpec): PromptSettingsRead {
  return { promptTemplate: spec.defaultTemplate, warnings: [], writeBlocked: false, extra: {} }
}

/** Move an unusable document aside; failure means saving is refused. */
async function quarantine(
  spec: PromptSettingsSpec,
  path: string,
  reason: string,
): Promise<{ warnings: string[]; writeBlocked: boolean }> {
  const backup = `${path}.corrupt-${String(Date.now())}`
  try {
    await rename(path, backup)
    return { warnings: [`${spec.fileName} 无法解析（${reason}），已移到 ${backup}`], writeBlocked: false }
  } catch (error) {
    return {
      warnings: [
        `${spec.fileName} 无法解析（${reason}），且无法移到一边（${error instanceof Error ? error.message : String(error)}）；已拒绝写入。`,
      ],
      writeBlocked: true,
    }
  }
}

/** Read the template; a missing file yields the built-in one. */
export async function readPromptSettings(
  spec: PromptSettingsSpec,
  path = promptSettingsPath(spec.fileName),
): Promise<PromptSettingsRead> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    if (typeof error === 'object' && error !== null && Reflect.get(error, 'code') === 'ENOENT') {
      return defaultRead(spec)
    }
    throw error
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ...defaultRead(spec), ...(await quarantine(spec, path, '不是有效 JSON')) }
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ...defaultRead(spec), ...(await quarantine(spec, path, '不是对象')) }
  }
  const version = Reflect.get(parsed, 'version')
  if (version !== PROMPT_SETTINGS_VERSION) {
    return {
      ...defaultRead(spec),
      warnings: [`${spec.fileName} 版本 ${String(version)} 不受支持；为避免覆盖，已拒绝写入。`],
      writeBlocked: true,
    }
  }
  const template = Reflect.get(parsed, 'promptTemplate')
  if (typeof template !== 'string' || template.trim() === '' || template.length > spec.maxLength) {
    return {
      ...defaultRead(spec),
      warnings: [`${spec.fileName} 的 promptTemplate 无效，已使用默认模板。`],
      writeBlocked: false,
    }
  }
  return {
    promptTemplate: template,
    warnings: [],
    writeBlocked: false,
    extra: { ...(parsed as Record<string, unknown>) },
  }
}

/** Persist the template. */
export async function savePromptSettings(
  spec: PromptSettingsSpec,
  template: string,
  path = promptSettingsPath(spec.fileName),
  extra: Record<string, unknown> = {},
): Promise<string> {
  if (typeof template !== 'string' || template.trim() === '') {
    throw new ToolError('invalid_argument', '"promptTemplate" is required')
  }
  if (template.length > spec.maxLength) {
    throw new ToolError('invalid_argument', `"promptTemplate" is longer than ${String(spec.maxLength)} characters`)
  }
  return await enqueue(async () => {
    const current = await readPromptSettings(spec, path)
    if (current.writeBlocked) {
      throw new ToolError('read_only', current.warnings.join('；') || `${spec.fileName} 当前不可写`)
    }
    const extras = { ...extra }
    delete extras['version']
    delete extras['promptTemplate']
    const settings = { version: PROMPT_SETTINGS_VERSION, promptTemplate: template, ...extras }
    await mkdir(dirname(path), { recursive: true })
    const temporary = `${path}.${String(process.pid)}.${randomBytes(3).toString('hex')}.tmp`
    await writeFile(temporary, `${JSON.stringify(settings, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    await rename(temporary, path)
    return template
  })
}
