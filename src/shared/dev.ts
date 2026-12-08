/** DEV test-mode contracts: marks a human sets, and the panel reads. */

/** What can be marked for DEV testing. */
export type DevTargetKind = 'mcp-server' | 'mcp-tool' | 'skill' | 'tool' | 'tool-group'

/** One human-set DEV mark. */
export interface DevTarget {
  kind: DevTargetKind
  /** Server key, full public MCP tool name, Skill name, or public tool name. */
  name: string
}

/** `GET /dev-targets` answer. */
export interface DevTargetsResult {
  targets: DevTarget[]
  warnings: string[]
  /** Present when the mark file must not be overwritten. */
  writeBlocked?: boolean
}

/** `POST /dev-target/set` request. */
export interface DevTargetSetRequest extends DevTarget {
  enabled: boolean
}

/** A stable key for de-duplication and panel state. */
export function devTargetKey(target: DevTarget): string {
  return `${target.kind}:${target.name}`
}
