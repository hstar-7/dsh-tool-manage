/**
 * Prompt assembly for AI-written group descriptions.
 *
 * The template is user-editable and stored by the Host; this module only does
 * literal placeholder replacement. Group and MCP tool text is never re-scanned
 * for placeholders.
 */
import { MAX_GROUP_DESCRIPTION } from './tool-groups.ts'

/** Built-in template used until the user saves their own. */
export const DEFAULT_DESCRIPTION_PROMPT_TEMPLATE = `请根据下面的工具清单，写一段简洁的中文概述，说明这组工具的主要用途和适用场景。

目标名称：{{name}}
工具数量：{{count}}

工具清单：
{{tools}}

要求：
1. 只输出描述正文，不要标题、引号或 Markdown 代码块。
2. 用 1-3 句话说明这组工具能做什么、什么时候使用。
3. 不超过 500 个字符。
4. 不要编造清单里没有的信息。`

/** Hard cap, matching the Host-side validation. */
export const MAX_DESCRIPTION_PROMPT_TEMPLATE = 20_000
/** One tool's description in the prompt; longer text is cut with an ellipsis. */
export const MAX_DESCRIPTION_TOOL_CHARS = 1000
/** Tools listed in one prompt; the remainder is summarized in one line. */
export const MAX_DESCRIPTION_TOOLS = 200

/** One tool line sent to the model. */
export interface DescriptionToolLine {
  name: string
  description: string
}

/** Placeholder input for one generated description. */
export interface DescriptionPromptInput {
  /** Group id or MCP server name. */
  name: string
  tools: readonly DescriptionToolLine[]
}

/** One stored description-prompt document. */
export interface DescriptionSettings {
  version: 1
  promptTemplate: string
}

/** `GET /dsh-tool-manage/description/settings` answer. */
export interface DescriptionSettingsResult {
  promptTemplate: string
  defaultTemplate: string
  warnings: string[]
  writeBlocked?: boolean
}

/** Description target kinds. */
export type DescriptionTargetKind = 'tool-group' | 'mcp'

/** `POST /dsh-tool-manage/description/generate` request. */
export interface DescriptionGenerateRequest {
  kind: DescriptionTargetKind
  id: string
}

/** `POST /dsh-tool-manage/description/generate` answer. */
export interface DescriptionGenerateResult {
  text: string
  truncated: boolean
}

/** Cut by code point so a surrogate pair is never split. */
function truncateCodePoints(text: string, maxUnits: number): string {
  if (text.length <= maxUnits) return text
  let out = ''
  for (const char of text) {
    if (out.length + char.length > maxUnits - 1) break
    out += char
  }
  return `${out}…`
}

/** Render the tool list block one line per tool. */
export function renderDescriptionTools(tools: readonly DescriptionToolLine[]): string {
  const lines = tools.slice(0, MAX_DESCRIPTION_TOOLS).map((tool) => {
    const description = tool.description.trim()
    return `- ${tool.name}：${description === '' ? '（无描述）' : truncateCodePoints(description, MAX_DESCRIPTION_TOOL_CHARS)}`
  })
  if (tools.length > MAX_DESCRIPTION_TOOLS) {
    lines.push(`- （另有 ${String(tools.length - MAX_DESCRIPTION_TOOLS)} 个工具未列入）`)
  }
  return lines.join('\n')
}

/**
 * Render the final prompt.
 * @param template - user template with `{{name}}`, `{{tools}}`, `{{count}}`.
 * @param input - target name and its tools.
 * @returns the prompt with every known placeholder replaced.
 */
export function renderDescriptionPrompt(template: string, input: DescriptionPromptInput): string {
  const source = template.trim() === '' ? DEFAULT_DESCRIPTION_PROMPT_TEMPLATE : template
  const toolsText = renderDescriptionTools(input.tools)
  const values: Record<'name' | 'tools' | 'count', string> = {
    name: input.name,
    tools: toolsText,
    count: String(input.tools.length),
  }
  let prompt = source.replace(
    /\{\{(name|tools|count)\}\}/g,
    (_match, key: string) => values[key as keyof typeof values],
  )
  if (!source.includes('{{tools}}')) prompt += `\n\n工具清单：\n${toolsText}`
  return prompt.trim()
}

/**
 * Normalize one model-written description to the stored field rules.
 * @param text - raw model text.
 * @returns trimmed text and whether it had to be cut to the stored cap.
 */
export function clampDescription(text: string): { text: string; truncated: boolean } {
  const normalized = text.trim().replace(/\r\n/g, '\n')
  if (normalized.length <= MAX_GROUP_DESCRIPTION) return { text: normalized, truncated: false }
  let out = ''
  for (const char of normalized) {
    if (out.length + char.length > MAX_GROUP_DESCRIPTION) break
    out += char
  }
  return { text: out, truncated: true }
}
