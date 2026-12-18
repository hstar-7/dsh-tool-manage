/**
 * User-editable issue prompt template.
 *
 * Kept in its own `issue-settings.json` so a template edit never rewrites the
 * report store, and a damaged template can be isolated without touching issues.
 */
import { homedir } from 'node:os'

import type { IssueSettings } from '../shared/issues.js'
import { DEFAULT_ISSUE_PROMPT_TEMPLATE, MAX_ISSUE_PROMPT_TEMPLATE } from '../shared/issue-prompt.js'
import { promptSettingsPath, readPromptSettings, savePromptSettings } from './prompt-settings.js'
import type { PromptSettingsSpec } from './prompt-settings.js'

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
  return { version: 1, promptTemplate: DEFAULT_ISSUE_PROMPT_TEMPLATE }
}

/** Read the template; a missing file yields the built-in one. */
export async function readIssueSettings(path = issueSettingsPath()): Promise<IssueSettingsRead> {
  const read = await readPromptSettings(SPEC, path)
  return {
    settings: { version: 1, promptTemplate: read.promptTemplate },
    warnings: read.warnings,
    writeBlocked: read.writeBlocked,
  }
}

/** Persist the template. */
export async function saveIssueSettings(template: string, path = issueSettingsPath()): Promise<IssueSettings> {
  const saved = await savePromptSettings(SPEC, template, path)
  return { version: 1, promptTemplate: saved }
}
