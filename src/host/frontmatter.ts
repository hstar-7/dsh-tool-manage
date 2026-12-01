/**
 * Skill file envelope handling.
 *
 * A skill file is YAML frontmatter plus a Markdown body. The manager edits a
 * handful of routing fields, so it parses the small scalar subset those fields
 * use and rewrites only the keys it owns; unrelated frontmatter (metadata,
 * license, unknown plugin keys) survives a form save byte-for-byte.
 *
 * This module is deliberately dependency-free: the browser-side tests import
 * the built artifact, and the Host half must not pull a YAML package into the
 * plugin bundle just to read four keys.
 */
import type { SkillFieldsInput } from '../shared/contracts.js'

/** The provider's skill-name rule; a file whose name fails it never loads. */
export const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** Parsed view of one skill file. */
export interface ParsedSkillDocument {
  name: string
  description: string
  whenToUse?: string
  disableModelInvocation: boolean
  userInvocable: boolean
  body: string
  valid: boolean
  issue?: string
}

/** A frontmatter document split at its closing delimiter. */
export interface SplitDocument {
  yamlLines: string[]
  body: string
}

/** One top-level YAML entry and the lines it occupies. */
interface YamlEntry {
  key: string | null
  lines: string[]
}

const TOP_KEY = /^([A-Za-z0-9_-]+):(.*)$/

/** Normalize line endings and remove a UTF-8 BOM without touching content. */
function normalize(raw: string): string {
  return raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
}

/**
 * Split a skill file into its frontmatter lines and body.
 * @param raw - complete file text.
 * @returns the split document, or undefined when the envelope is absent.
 */
export function splitDocument(raw: string): SplitDocument | undefined {
  const text = normalize(raw)
  const lines = text.split('\n')
  if (lines[0] !== '---') return undefined
  let close = -1
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index] === '---') {
      close = index
      break
    }
  }
  if (close < 0) return undefined
  return { yamlLines: lines.slice(1, close), body: lines.slice(close + 1).join('\n') }
}

/** Parse one YAML scalar the way the routing fields need it. */
export function parseScalar(raw: string): unknown {
  const value = raw.trim()
  if (value === '') return ''
  if (value === 'true') return true
  if (value === 'false') return false
  if (value === 'null' || value === '~') return null
  if (value.startsWith('"')) {
    try {
      return JSON.parse(value)
    } catch {
      return value.replace(/^"|"$/g, '').replace(/\\"/g, '"').replace(/\\\\/g, '\\')
    }
  }
  if (value.startsWith("'")) {
    return value.replace(/^'|'$/g, '').replace(/''/g, "'")
  }
  const comment = value.indexOf(' #')
  return comment < 0 ? value : value.slice(0, comment).trim()
}

/** Parse the top-level scalar entries used by the form editor. */
export function parseYamlScalars(lines: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    const match = TOP_KEY.exec(line)
    if (match === null) continue
    const key = match[1]
    if (key === undefined) continue
    let value = (match[2] ?? '').trim()
    const blockScalar = value === '' || value.startsWith('|') || value.startsWith('>')
    if (!blockScalar) {
      out[key] = parseScalar(value)
      continue
    }
    const block: string[] = []
    let cursor = index + 1
    for (; cursor < lines.length; cursor += 1) {
      const candidate = lines[cursor] ?? ''
      if (candidate === '') {
        block.push('')
        continue
      }
      if (!/^\s/.test(candidate)) break
      block.push(candidate)
    }
    index = cursor - 1
    if (block.length === 0) {
      out[key] = ''
      continue
    }
    const indents = block.filter((entry) => entry.trim() !== '').map((entry) => /^\s*/.exec(entry)?.[0].length ?? 0)
    const indent = indents.length === 0 ? 0 : Math.min(...indents)
    const dedented = block.map((entry) => entry.slice(Math.min(indent, entry.length)))
    value = value.startsWith('>')
      ? dedented
          .join(' ')
          .replace(/[ \t]+/g, ' ')
          .trim()
      : dedented.join('\n').replace(/\n+$/, '')
    out[key] = value
  }
  return out
}

/** Read a non-empty string field, or undefined. */
function stringField(data: Record<string, unknown>, key: string): string | undefined {
  const value = data[key]
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/** Read an optional boolean field, flagging a malformed value. */
function booleanField(data: Record<string, unknown>, key: string): boolean | undefined | 'invalid' {
  const value = data[key]
  if (value === undefined || value === null) return undefined
  if (typeof value === 'boolean') return value
  return 'invalid'
}

/**
 * Parse a complete skill file into the view the manager renders.
 * @param raw - file text.
 * @param fallbackName - directory or file stem used when the frontmatter lacks a name.
 * @returns parsed fields plus a validity verdict the manager surfaces instead of hiding bad files.
 */
export function parseSkillDocument(raw: string, fallbackName: string): ParsedSkillDocument {
  const split = splitDocument(raw)
  if (split === undefined) {
    return {
      name: fallbackName,
      description: '',
      disableModelInvocation: false,
      userInvocable: true,
      body: normalize(raw).replace(/^\n+/, ''),
      valid: false,
      issue: '缺少 YAML frontmatter（文件必须以 --- 开头并闭合）',
    }
  }
  const data = parseYamlScalars(split.yamlLines)
  const declaredName = stringField(data, 'name')
  const description = stringField(data, 'description')
  const whenToUse = stringField(data, 'whenToUse')
  const modelFlag = booleanField(data, 'disable-model-invocation')
  const userFlag = booleanField(data, 'user-invocable')
  const issues: string[] = []
  if (declaredName === undefined) issues.push('缺少 name')
  else if (!SKILL_NAME_PATTERN.test(declaredName)) issues.push(`name "${declaredName}" 不是 kebab-case`)
  if (description === undefined) issues.push('缺少 description')
  if (modelFlag === 'invalid') issues.push('disable-model-invocation 必须是布尔值')
  if (userFlag === 'invalid') issues.push('user-invocable 必须是布尔值')
  return {
    name: declaredName ?? fallbackName,
    description: description ?? '',
    ...(whenToUse === undefined ? {} : { whenToUse }),
    disableModelInvocation: modelFlag === true,
    userInvocable: userFlag !== false,
    body: split.body.replace(/^\n+/, '').replace(/\s+$/, '\n'),
    valid: issues.length === 0,
    ...(issues.length === 0 ? {} : { issue: issues.join('；') }),
  }
}

/** Quote a string as a single-line YAML double-quoted scalar. */
function quote(value: string): string {
  return JSON.stringify(value)
}

/** Split YAML lines into top-level entries, preserving each entry's raw lines. */
function entriesOf(lines: readonly string[]): YamlEntry[] {
  const entries: YamlEntry[] = []
  for (const line of lines) {
    const match = TOP_KEY.exec(line)
    if (match !== null) {
      const key = match[1]
      entries.push({ key: key === undefined ? null : key, lines: [line] })
      continue
    }
    const last = entries[entries.length - 1]
    if (last === undefined) entries.push({ key: null, lines: [line] })
    else last.lines.push(line)
  }
  return entries
}

/** Frontmatter keys the form owns; every other key is preserved verbatim. */
const MANAGED_KEYS = new Set(['name', 'description', 'whenToUse', 'disable-model-invocation', 'user-invocable'])

/** The canonical field lines a form save writes, omitting defaults. */
function fieldLines(fields: SkillFieldsInput): Array<[string, string]> {
  const lines: Array<[string, string]> = []
  lines.push(['name', quote(fields.name)])
  lines.push(['description', quote(fields.description)])
  if (fields.whenToUse.trim() !== '') lines.push(['whenToUse', quote(fields.whenToUse.trim())])
  if (fields.disableModelInvocation) lines.push(['disable-model-invocation', 'true'])
  if (!fields.userInvocable) lines.push(['user-invocable', 'false'])
  return lines
}

/**
 * Rewrite the manager-owned frontmatter fields and the body.
 *
 * Unknown keys and their indented blocks survive; an owned key that becomes
 * empty is removed, which keeps files in the shape the provider documents.
 * @param raw - current file text.
 * @param fields - form values.
 * @param body - new Markdown body.
 * @returns complete replacement file text.
 */
export function applySkillFields(raw: string, fields: SkillFieldsInput, body: string): string {
  const split = splitDocument(raw)
  if (split === undefined) return createSkillContent({ ...fields, body })
  const owned = new Map(fieldLines(fields))
  const entries = entriesOf(split.yamlLines)
  const emitted = new Set<string>()
  const next: string[] = []
  for (const entry of entries) {
    // Unknown keys and their indented blocks survive verbatim. An owned key is replaced by the
    // canonical line, or dropped when the form value became empty (its default).
    if (entry.key === null || !MANAGED_KEYS.has(entry.key)) {
      next.push(...entry.lines)
      continue
    }
    if (emitted.has(entry.key)) continue
    emitted.add(entry.key)
    const line = owned.get(entry.key)
    if (line !== undefined) next.push(`${entry.key}: ${line}`)
  }
  for (const [key, line] of owned) {
    if (!emitted.has(key)) next.push(`${key}: ${line}`)
  }
  return envelope(next, body)
}

/** Build a canonical skill file from scratch. */
export function createSkillContent(input: SkillFieldsInput & { body: string }): string {
  return envelope(
    fieldLines(input).map(([key, line]) => `${key}: ${line}`),
    input.body,
  )
}

/** Join frontmatter lines and a body into one file with a stable trailing newline. */
function envelope(lines: readonly string[], body: string): string {
  const cleanBody = body.replace(/^\n+/, '').replace(/\s+$/, '')
  return `---\n${lines.join('\n')}\n---\n\n${cleanBody === '' ? '' : `${cleanBody}\n`}`
}
