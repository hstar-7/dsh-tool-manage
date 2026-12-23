/** Dictionaries for the tool manager panel and its sidebar entry. */
import { en as enCommon, zh as zhCommon } from './locales/common.ts'
import { en as enIssues, zh as zhIssues } from './locales/issues.ts'
import { en as enMcp, zh as zhMcp } from './locales/mcp.ts'
import { en as enOther, zh as zhOther } from './locales/other.ts'
import { en as enSkills, zh as zhSkills } from './locales/skills.ts'
import { en as enVariables, zh as zhVariables } from './locales/variables.ts'

export const zh: Record<string, string> = {
  ...zhCommon,
  ...zhMcp,
  ...zhSkills,
  ...zhIssues,
  ...zhOther,
  ...zhVariables,
}

export const en: Record<string, string> = {
  ...enCommon,
  ...enMcp,
  ...enSkills,
  ...enIssues,
  ...enOther,
  ...enVariables,
}
