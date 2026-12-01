/**
 * `{{name}}` tokens and their `${credential:NAME}` translation.
 *
 * The panel and the model speak `{{name}}`: short, readable, and safe to embed
 * inside a longer string such as `Bearer {{token}}`. The MCP client resolves
 * only `${credential:NAME}` at connection time, so the Host rewrites one form
 * into the other at the storage boundary. Rewriting is per token and
 * conditional: a token whose name no variable declares stays literal text,
 * which makes a half-typed template harmless and keeps `Bearer {{x}}` working
 * once `x` exists.
 */

/** A variable name is a POSIX identifier: it doubles as the credential reference. */
const VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

/** `{{name}}` with optional inner spaces; the group is the candidate name. */
const SUGAR_TOKEN = /\{\{\s*([^{}]+?)\s*\}\}/g

/** The native credential template the MCP client expands. */
const NATIVE_TOKEN = /\$\{credential:([A-Za-z_][A-Za-z0-9_]*)\}/g

/** Whether a raw string could name a variable at all (and thus a credential ref). */
export function isVariableName(value: string): boolean {
  return VARIABLE_NAME.test(value)
}

/** The fields of an MCP entry whose strings the MCP client expands at connect time. */
export interface TemplatedEntry {
  command?: string
  args?: string[]
  cwd?: string
  url?: string
  env?: Record<string, string>
  headers?: Record<string, string>
}

/** Apply one string mapping to every template-capable field of an entry. */
export function mapEntryStrings<T extends TemplatedEntry>(entry: T, map: (value: string) => string): T {
  const next: T = { ...entry }
  if (typeof entry.command === 'string') next.command = map(entry.command)
  if (Array.isArray(entry.args)) next.args = entry.args.map(map)
  if (typeof entry.cwd === 'string') next.cwd = map(entry.cwd)
  if (typeof entry.url === 'string') next.url = map(entry.url)
  if (entry.env !== undefined) {
    next.env = Object.fromEntries(Object.entries(entry.env).map(([key, value]) => [key, map(value)]))
  }
  if (entry.headers !== undefined) {
    next.headers = Object.fromEntries(Object.entries(entry.headers).map(([key, value]) => [key, map(value)]))
  }
  return next
}

/**
 * Rewrite every `{{name}}` the store knows into `${credential:NAME}`.
 * @param value - any configuration string, possibly with tokens inside a longer text.
 * @param known - whether the store declares that variable.
 * @returns the native template string; unknown tokens are preserved verbatim.
 */
export function toNativeToken(value: string, known: (name: string) => boolean): string {
  return value.replace(SUGAR_TOKEN, (match, name: string) =>
    isVariableName(name) && known(name) ? `\${credential:${name}}` : match,
  )
}

/**
 * Rewrite every `${credential:NAME}` that a variable declares back into `{{NAME}}` for display.
 * @param value - stored configuration string.
 * @param known - whether the store declares that variable.
 * @returns the readable form; native templates this plugin does not own stay as they are.
 */
export function toSugarToken(value: string, known: (name: string) => boolean): string {
  return value.replace(NATIVE_TOKEN, (match, name: string) => (known(name) ? `{{${name}}}` : match))
}

/**
 * Names referenced as `{{name}}` anywhere in an entry, in first-seen order.
 * Only names the store declares count, so a stray `{{foo}}` never becomes a reference.
 * @param entry - template-capable entry fields.
 * @param known - whether the store declares that variable.
 */
export function entryVariableRefs(entry: TemplatedEntry, known: (name: string) => boolean): string[] {
  const found: string[] = []
  const scan = (value: string): void => {
    for (const match of value.matchAll(SUGAR_TOKEN)) {
      const name = match[1]
      if (name !== undefined && isVariableName(name) && known(name) && !found.includes(name)) found.push(name)
    }
  }
  mapEntryStrings(entry, (value) => {
    scan(value)
    return value
  })
  return found
}
