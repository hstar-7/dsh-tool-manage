/**
 * User-editable prompt template for AI-written group descriptions.
 *
 * Kept in its own `description-settings.json` so it never competes with the
 * issue-handling template.
 */
import { homedir } from 'node:os'

import type { DescriptionSettings } from '../shared/description-prompt.js'
import { DEFAULT_DESCRIPTION_PROMPT_TEMPLATE, MAX_DESCRIPTION_PROMPT_TEMPLATE } from '../shared/description-prompt.js'
import { promptSettingsPath, readPromptSettings, savePromptSettings } from './prompt-settings.js'
import type { PromptSettingsSpec } from './prompt-settings.js'

const SPEC: PromptSettingsSpec = {
  fileName: 'description-settings.json',
  defaultTemplate: DEFAULT_DESCRIPTION_PROMPT_TEMPLATE,
  maxLength: MAX_DESCRIPTION_PROMPT_TEMPLATE,
}

/** One read plus non-fatal problems. */
export interface DescriptionSettingsRead {
  settings: DescriptionSettings
  warnings: string[]
  /** True when the existing file must not be overwritten. */
  writeBlocked: boolean
}

/** The path of the settings document. */
export function descriptionSettingsPath(environment: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  return promptSettingsPath(SPEC.fileName, environment, home)
}

/** The built-in document. */
export function defaultDescriptionSettings(): DescriptionSettings {
  return { version: 1, promptTemplate: DEFAULT_DESCRIPTION_PROMPT_TEMPLATE }
}

/** Read the template; a missing file yields the built-in one. */
export async function readDescriptionSettings(path = descriptionSettingsPath()): Promise<DescriptionSettingsRead> {
  const read = await readPromptSettings(SPEC, path)
  return {
    settings: { version: 1, promptTemplate: read.promptTemplate },
    warnings: read.warnings,
    writeBlocked: read.writeBlocked,
  }
}

/** Persist the template. */
export async function saveDescriptionSettings(
  template: string,
  path = descriptionSettingsPath(),
): Promise<DescriptionSettings> {
  const saved = await savePromptSettings(SPEC, template, path)
  return { version: 1, promptTemplate: saved }
}
