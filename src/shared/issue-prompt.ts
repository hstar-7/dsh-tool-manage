/**
 * Prompt assembly for the issue "one-click handle" flow.
 *
 * The template is user-editable and stored by the Host; this module only
 * performs literal placeholder replacement. It never evaluates template text
 * and never calls a model, so rendering is deterministic and testable.
 */
import type { IssueRecord, IssueSeverity, IssueTarget } from './issues.js'

/** Built-in template used until the user saves their own. */
export const DEFAULT_ISSUE_PROMPT_TEMPLATE = `请处理以下 {{count}} 个问题。它们是 AI 在使用中上报、由人筛选确认的；先确认问题真实存在，再动手。

{{issues}}

额外要求：
{{extra}}

要求：
1. 先复现或确认问题；无法复现就说明原因并停下。
2. 有本地可写文件的（Skill），先读对应文件，只改与该问题相关的部分，保持其它内容不变。
3. MCP 工具、只读 Skill 和系统工具只做诊断/记录，不要修改上游源码；给出复现步骤、证据和修复建议。
4. 环境类问题先收集版本、日志、配置等证据，再给结论。
5. 如果当前工作区或沙箱没有写权限，先停下并告诉我。
6. 处理完说明改了什么、为什么；确认修复后调用 issue_manage 的 resolve 动作（id + 一句修复说明），把人作为最后一道审核、由人在面板归档。无法复现或没有修复就不要标记已解决。`

/** Hard cap, matching the Host-side validation. */
export const MAX_ISSUE_PROMPT_TEMPLATE = 20_000

/** Keep one batch small enough for a session draft and a readable prompt. */
export const MAX_HANDLE_ISSUES = 20

/** Labels the client injects so the shared module stays language-neutral. */
export interface IssuePromptLabels {
  severity: (severity: IssueSeverity) => string
  target: (target: IssueTarget) => string
  handling: (issue: IssueRecord) => string
}

/** Indent a multi-line block under a bullet. */
function indent(text: string, prefix: string): string {
  return text
    .split('\n')
    .map((line) => `${prefix}${line}`)
    .join('\n')
}

/** One issue as a Markdown block. */
export function renderIssueBlock(issue: IssueRecord, index: number, labels: IssuePromptLabels): string {
  const lines = [
    `## ${String(index + 1)}. [${labels.severity(issue.severity)}] ${issue.title}`,
    `- ID: ${issue.id}`,
    `- Target: ${labels.target(issue.target)}`,
  ]
  if (issue.target.path !== undefined) lines.push(`- File: ${issue.target.path}`)
  lines.push(`- Seen: ${String(issue.count)}`)
  lines.push('- Detail:', indent(issue.detail, '  '))
  if (issue.evidence !== undefined) lines.push('- Evidence:', indent(issue.evidence, '  '))
  lines.push(`- Handling: ${labels.handling(issue)}`)
  return lines.join('\n')
}

/**
 * Render the final prompt.
 * @param template - user template with `{{issues}}`, `{{extra}}`, `{{count}}`.
 * @param issues - selected issues, in display order.
 * @param extra - free-form instruction; empty becomes a placeholder sentence.
 * @param labels - localized severity/target/handling labels.
 * @returns the prompt with every known placeholder replaced.
 */
export function renderIssuePrompt(
  template: string,
  issues: readonly IssueRecord[],
  extra: string,
  labels: IssuePromptLabels,
): string {
  const source = template.trim() === '' ? DEFAULT_ISSUE_PROMPT_TEMPLATE : template
  const blocks = issues.map((issue, index) => renderIssueBlock(issue, index, labels)).join('\n\n')
  const extraText = extra.trim() === '' ? '（无额外要求）' : extra.trim()
  const values: Record<'issues' | 'extra' | 'count', string> = {
    issues: blocks,
    extra: extraText,
    count: String(issues.length),
  }
  // A single pass over the template only: issue text must never be re-scanned
  // for placeholders, or a report that mentions {{extra}} would be rewritten.
  let prompt = source.replace(
    /\{\{(issues|extra|count)\}\}/g,
    (_match, key: string) => values[key as keyof typeof values],
  )
  if (!source.includes('{{issues}}')) prompt += `\n\n${blocks}`
  if (!source.includes('{{extra}}') && extra.trim() !== '') prompt += `\n\n额外要求：\n${extra.trim()}`
  return prompt.trim()
}
