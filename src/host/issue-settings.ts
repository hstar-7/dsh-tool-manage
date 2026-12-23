/**
 * User-editable issue prompt template.
 *
 * Kept in its own `issue-settings.json` so a template edit never rewrites the
 * report store, and a damaged template can be isolated without touching issues.
 */
import { homedir } from 'node:os'

import type { IssueSettings } from '../shared/issues.ts'
import { DEFAULT_ISSUE_PROMPT_TEMPLATE, MAX_ISSUE_PROMPT_TEMPLATE } from '../shared/issue-prompt.ts'
import { promptSettingsPath, readPromptSettings, savePromptSettings } from './prompt-settings.ts'
import type { PromptSettingsSpec } from './prompt-settings.ts'
import { ToolError } from './tool-kit.ts'

/** The file identity the shared prompt-settings reader/writer uses. */
const SPEC: PromptSettingsSpec = {
  fileName: 'issue-settings.json',
  defaultTemplate: DEFAULT_ISSUE_PROMPT_TEMPLATE,
  maxLength: MAX_ISSUE_PROMPT_TEMPLATE,
}

/** One read plus non-fatal problems. */
export interface IssueSettingsRead {
  settings: IssueSettings
  warnings: string[]
  /** True when the existing file must not be overwritten. */
  writeBlocked: boolean
}

/** The path of the settings document. */
export function issueSettingsPath(environment: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  return promptSettingsPath(SPEC.fileName, environment, home)
}

/** The built-in document. */
export function defaultIssueSettings(): IssueSettings {
  return { version: 1, promptTemplate: DEFAULT_ISSUE_PROMPT_TEMPLATE, allowMcpDelete: false }
}

/** Read the optional boolean; an unknown value falls back to off with a warning. */
function readAllowMcpDelete(value: unknown, warnings: string[]): boolean {
  if (value === undefined) return false
  if (typeof value === 'boolean') return value
  warnings.push('issue-settings.json 的 allowMcpDelete 无效，已按关闭处理。')
  return false
}

/** Read the template; a missing file yields the built-in one. */
export async function readIssueSettings(path = issueSettingsPath()): Promise<IssueSettingsRead> {
  const read = await readPromptSettings(SPEC, path)
  const warnings = [...read.warnings]
  const allowMcpDelete = readAllowMcpDelete(read.extra['allowMcpDelete'], warnings)
  return {
    settings: { version: 1, promptTemplate: read.promptTemplate, allowMcpDelete },
    warnings,
    writeBlocked: read.writeBlocked,
  }
}

/** Persist both fields. */
async function persistIssueSettings(
  promptTemplate: string,
  allowMcpDelete: boolean,
  path: string,
): Promise<IssueSettings> {
  const saved = await savePromptSettings(SPEC, promptTemplate, path, { allowMcpDelete })
  return { version: 1, promptTemplate: saved, allowMcpDelete }
}

/** Persist the template. */
export async function saveIssueSettings(template: string, path = issueSettingsPath()): Promise<IssueSettings> {
  const current = await readIssueSettings(path)
  return await persistIssueSettings(template, current.settings.allowMcpDelete, path)
}

/** Patch one or both settings fields without dropping the other. */
export async function updateIssueSettings(
  patch: { promptTemplate?: string; allowMcpDelete?: boolean },
  path = issueSettingsPath(),
): Promise<IssueSettings> {
  if (patch.promptTemplate === undefined && patch.allowMcpDelete === undefined) {
    throw new ToolError('invalid_argument', 'nothing to update; pass promptTemplate or allowMcpDelete')
  }
  if (patch.allowMcpDelete !== undefined && typeof patch.allowMcpDelete !== 'boolean') {
    throw new ToolError('invalid_argument', '"allowMcpDelete" must be a boolean')
  }
  const current = await readIssueSettings(path)
  return await persistIssueSettings(
    patch.promptTemplate ?? current.settings.promptTemplate,
    patch.allowMcpDelete ?? current.settings.allowMcpDelete,
    path,
  )
}
