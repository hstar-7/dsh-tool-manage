/** One directory the skill manager scans. */
export interface SkillRootInfo {
  /** Stable key used when creating a skill into this root. */
  key: string
  /** Display label resolved on the Host so every client locale sees one name. */
  label: string
  /** Absolute directory path. */
  path: string
  /** Whether the manager may write here. */
  writable: boolean
  /** Whether the directory exists right now. */
  exists: boolean
  /** True for a user-configured scan directory, not a built-in root. */
  custom?: boolean
}

/** One file or directory shipped beside a SKILL.md. */
export interface SkillResourceInfo {
  /** Display name (a directory keeps no trailing slash). */
  name: string
  /** Path relative to the skill directory, using `/` separators. */
  path: string
  bytes: number
  /** Whether this entry is a directory. */
  directory: boolean
}

/** One readable resource file below a skill directory. */
export interface SkillResourceContent {
  /** Path relative to the skill directory. */
  path: string
  /** File size in bytes. */
  bytes: number
  /** UTF-8 text, absent for binary files. */
  content?: string
  /** True when the file is not valid UTF-8 text. */
  binary: boolean
}

/** One skill as a list row. */
export interface SkillSummaryInfo {
  /** Frontmatter name, or the directory / file stem when the file is invalid. */
  name: string
  description: string
  whenToUse?: string
  /** Absolute SKILL.md (or flat `.md`) path; absent for virtual runtime skills. */
  path?: string
  /** Absolute skill directory, present for directory bundles. */
  dir?: string
  /** Discovery source key (`user-dsh`, `user-agents`, `bundled`, …). */
  source: string
  /** Human-readable source group. */
  sourceLabel: string
  /** Owning scanned root key, absent for runtime-provided skills. */
  rootKey?: string
  /** Whether the file may be edited or deleted. */
  writable: boolean
  /** Whether the provider would accept this file as a skill. */
  valid: boolean
  /** Why an invalid file is not loaded. */
  issue?: string
  /** Whether the model catalog exposes it. */
  modelInvocable: boolean
  /** Whether the human `/` command exposes it. */
  userInvocable: boolean
  /** Instruction file size in bytes. */
  bytes: number
  /** Files beside SKILL.md, not counting SKILL.md itself. */
  resources: SkillResourceInfo[]
}

/** A skill with its complete instruction file. */
export interface SkillDocumentInfo extends SkillSummaryInfo {
  /** Full file content as stored. */
  content: string
  /** Instruction body after the frontmatter, leading blank lines stripped. */
  body: string
}

/** One persisted configuration row that no longer binds, or cannot be judged. */
export interface ConfigIssue {
  /** Which page owns the rule. */
  source: 'mcp' | 'skill' | 'tool-group'
  /** `invalid` is removable; `unknown` is read-only (tool assignments may still be cleared). */
  kind: 'invalid' | 'unknown'
  /** The owning group, server, or skill key. */
  owner: string
  /** The configured target name (a tool name, or the same key for a whole-owner rule). */
  name: string
  /** Short user-facing explanation. */
  detail?: string
}

/** `GET /dsh-tool-manage/skills` answer. */
export interface SkillListResult {
  roots: SkillRootInfo[]
  skills: SkillSummaryInfo[]
  /** Non-fatal discovery problems (unreadable roots, provider failures). */
  warnings: string[]
  /** False when a source was unreadable, so missing skill rules are `unknown`, never `invalid`. */
  complete: boolean
  /** Persisted skill-injection rules whose target no longer binds. */
  issues: ConfigIssue[]
}

/** Fields the form editor may change while preserving unknown frontmatter. */
export interface SkillFieldsInput {
  /** Frontmatter skill name; the UI only edits it for files that never loaded. */
  name: string
  description: string
  whenToUse: string
  disableModelInvocation: boolean
  userInvocable: boolean
}

/** `POST /dsh-tool-manage/skill/save` request. */
export interface SkillSaveRequest {
  path: string
  /** Form-mode edit: rewrite only these fields plus the body. */
  fields?: SkillFieldsInput
  body?: string
  /** Raw-mode edit: replace the whole file after validating the envelope. */
  content?: string
}

/** `POST /dsh-tool-manage/skill/create` request. */
export interface SkillCreateRequest {
  rootKey: string
  name: string
  description: string
  whenToUse?: string
  body?: string
  disableModelInvocation?: boolean
  userInvocable?: boolean
}
