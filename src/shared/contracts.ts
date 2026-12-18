/**
 * Shared wire contracts for the tool manager's Host routes and browser bundle.
 *
 * The Host owns the only authoritative view of the filesystem and of the tool
 * registry; the browser renders these shapes without re-deriving them.
 */
import type { ProtectionInjection, ProtectionLock, ProtectionStatusInfo } from './protection.js'
export type {
  DescriptionGenerateRequest,
  DescriptionGenerateResult,
  DescriptionSettingsResult,
  DescriptionTargetKind,
} from './description-prompt.js'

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

/** One MCP tool as the host registry exposes it. */
export interface McpToolInfo {
  /** Raw tool name without the `mcp__<server>__` prefix. */
  name: string
  description: string
  parameters: Record<string, unknown>
}

/** `GET /dsh-tool-manage/mcp/tools` answer, grouped by server key. */
export interface McpToolsResult {
  servers: Record<string, McpToolInfo[]>
}

/** One configured, registered, or retained MCP server. */
export interface McpServerSummaryInfo {
  name: string
  /** Plugin-owned description stored in `tool-groups.json`. */
  description?: string
  configured: boolean
  registered: boolean
  enabled: boolean
  transport: string
  endpoint: string
  status?: unknown
  tools: string[]
}

/** `GET /dsh-tool-manage/mcp/servers` answer. */
export interface McpServersResult {
  servers: McpServerSummaryInfo[]
  warnings: string[]
  /** False when settings/manager/registry was unreadable. */
  complete: boolean
  /** Persisted MCP injection rules whose server no longer binds. */
  issues: ConfigIssue[]
}

/** MCP transports the manager supports. */
export type McpTransport = 'stdio' | 'streamable-http'

/** Reconnect policy carried by every managed entry. */
export interface McpReconnectConfig {
  enabled: boolean
  initialDelayMs: number
  maxDelayMs: number
  maxAttempts: number
}

/** One managed MCP server entry, mirroring `dsh-mcp-manager`'s resolved shape. */
export interface McpServerEntry {
  transport: McpTransport
  command: string
  args: string[]
  env: Record<string, string>
  cwd: string
  url: string
  headers: Record<string, string>
  enabled: boolean
  toolCallTimeoutMs?: number
  startupTimeoutMs: number
  closeTimeoutMs?: number
  reconnect: McpReconnectConfig
  /** Whether the server's tools join every list eagerly or load on demand. */
  toolLoading?: 'eager' | 'on-demand'
  /** OAuth settings owned by the MCP client host; preserved across panel saves. */
  oauth?: Record<string, unknown>
}

/** The complete configured server map stored in the `mcp-manager` row. */
export type McpServerMap = Record<string, McpServerEntry>

/** Runtime status published by the MCP manager, kept loose across versions. */
export interface McpStatusView {
  state: string
  toolCount?: number
  connectedAt?: number
  attempt?: number
  maxAttempts?: number
  nextRetryAtMs?: number
  lastError?: string
  reason?: string
  result?: unknown
}

/** One row of the manager's watch stream. */
export interface McpServerView {
  name: string
  configured: boolean
  status: McpStatusView
}

/** One connection-state transition the panel kept, so a slow or looping connect can be explained. */
export interface McpStatusEvent {
  /** Epoch milliseconds when the Host recorded the transition. */
  at: number
  state: string
  /** Consecutive failed attempts for `connecting`/`reconnecting`. */
  attempt?: number
  toolCount?: number
  lastError?: string
  reason?: string
}

/** One captured stream of a diagnostic run. */
export interface McpDiagnoseStream {
  /** Captured text, redacted and bounded; the tail when `truncated`. */
  text: string
  /** Whole-stream bytes observed, including text dropped from the front. */
  bytes: number
  /** Whether the in-memory cap dropped the head of the stream. */
  truncated: boolean
}

/** One diagnostic capture: the configured stdio command run with both channels collected. */
export interface McpDiagnoseResult {
  name: string
  /** The argv actually spawned, redacted. */
  commandLine: string
  cwd: string
  /** Environment keys passed on top of the Host's scrubbed base; values never leave the Host. */
  envKeys: string[]
  /** Credential template names referenced by the entry. */
  credentials: string[]
  /** Credential templates that did not resolve; their placeholder stayed in place. */
  missingCredentials: string[]
  /** Capture window in milliseconds. */
  windowMs: number
  durationMs: number
  /** True when the process was still running at the end of the window and got terminated. */
  timedOut: boolean
  exitCode: number | null
  signal: string | null
  stdout: McpDiagnoseStream
  stderr: McpDiagnoseStream
  /** Facts worth acting on, in reading order. */
  notes: string[]
  /** Spawn failure text when the command never started. */
  error?: string
}

/** One MCP server's injection rule: a default plus per-preset overrides. */
export interface McpInjectionRule {
  /** Used when a preset has no explicit entry. */
  default: boolean
  /** Explicit overrides; an absent key follows `default`. */
  presets: Record<string, boolean>
}

/**
 * Injection policy, stored by the Host beside the profile.
 *
 * Version 6 adds per-group injection for the Other tools page. MCP servers,
 * skills, and tool groups each carry their own default-plus-preset rule.
 */
export interface InjectionPolicy {
  version: 6
  /** Per-MCP-server injection across Agent presets. */
  mcp: Record<string, McpInjectionRule>
  /** Per-skill injection across Agent presets, keyed by skill name. */
  skillInjection: Record<string, McpInjectionRule>
  /** Per-tool-group injection across Agent presets, keyed by group id. */
  toolGroups: Record<string, McpInjectionRule>
  /**
   * Optional per-server text glyphs. A missing key falls back to the server's
   * first character; values may be one or two letters or an emoji.
   */
  icons: Record<string, string>
}

/** One Agent preset the policy editor can target. */
export interface AgentPresetInfo {
  id: string
  name?: string
  description?: string
  isDefault?: boolean
}

/** The preset roster plus the default identity. */
export interface PresetListResult {
  presets: AgentPresetInfo[]
  defaultId?: string
}

/** Load state of the injection policy file, present only when it was unreadable. */
export interface PolicyStatusInfo {
  /** Why the stored document could not be loaded; the policy is empty until saved. */
  error?: string
  /** Where the unreadable document was moved, when isolation succeeded. */
  backupPath?: string
  /** True when the document could not be isolated, so the Host refuses to save over it. */
  writeBlocked?: boolean
}

/** Policy read/write payload. */
export interface PolicyResult {
  policy: InjectionPolicy
  /** Set when the stored file existed but could not be used as-is. */
  status?: PolicyStatusInfo
  /** Set when the last per-Agent deny application failed; cleared after a full success. */
  applyError?: string
}

/** The effective protection state of one tool. */
export interface OtherToolProtectionInfo {
  /** Effective group after protection overrides. */
  group: string
  /** Tool-level locks; group locks that apply to a tool are merged in. */
  locked: ProtectionLock[]
  /** Effective injection mode: tool rule, else group rule, else configurable. */
  injection: ProtectionInjection
}

/** One tool the Host registry exposes outside the MCP namespace. */
export interface OtherToolInfo {
  /** Public tool name exactly as the model sees it. */
  name: string
  description: string
  /** JSON Schema for the arguments. */
  parameters: Record<string, unknown>
  /** Whether the Host global registry defines it, independent of any preset. */
  global: boolean
  /** Presets whose live Agents can see it; empty without a live Agent. */
  presets: string[]
  /** Effective group id. */
  group: string
  /** Effective protection state, absent only for an unenriched legacy answer. */
  protection?: OtherToolProtectionInfo
  /** False when the Host cannot compile a deny for this tool (e.g. `run_code`, fallback mode). */
  enforceable?: boolean
}

/** One group as the Other page renders it. */
export interface ToolGroupInfo {
  id: string
  /** Host-provided name; the panel localizes the built-in `default` label. */
  name: string
  /** Optional description used by the panel and the hidden-group prompt. */
  description?: string
  /** True for the virtual `default` group. */
  builtin: boolean
  /** Current member names, resolved from assignments and protection overrides. */
  members: string[]
  /** Stored injection rule, or the implicit allow-all rule. */
  injection: McpInjectionRule
  /** Capabilities the panel must not offer. */
  locked: ProtectionLock[]
  /** How the group's injection may be edited. */
  injectionMode: ProtectionInjection
  /** True when the group cannot be deleted (built-in or protected). */
  protected: boolean
}

/** `GET /dsh-tool-manage/tool-groups` answer. */
export interface ToolGroupsResult {
  groups: ToolGroupInfo[]
  assignments: Record<string, string>
  /** Protection load state; absent when the internal document is healthy. */
  protection?: ProtectionStatusInfo
  /** Group-owned configuration issues. */
  issues: ConfigIssue[]
  warnings: string[]
  /** `global` means the running DSH cannot expose per-Agent restrictable names. */
  denyMode: 'restrictable' | 'global'
}

/** `GET /dsh-tool-manage/tools` answer. */
export interface OtherToolsResult {
  tools: OtherToolInfo[]
  /** Non-fatal problems while reading agent scopes. */
  warnings: string[]
  /** False when the tool inventory may be incomplete; assignments are then `unknown`. */
  complete: boolean
  groups: ToolGroupInfo[]
  assignments: Record<string, string>
  /** Protection load state; absent when healthy. */
  protection?: ProtectionStatusInfo
  issues: ConfigIssue[]
  denyMode: 'restrictable' | 'global'
  /** Set when the last per-Agent deny application failed. */
  applyError?: string
}

/** `POST /dsh-tool-manage/tool-group/save` request. */
export interface ToolGroupSaveRequest {
  /** Absent creates a group; present renames it. */
  id?: string
  /** Required for create; optional for an existing group when only description changes. */
  name?: string
  /** Empty string clears the description; absent keeps it. */
  description?: string
}

/** `POST /dsh-tool-manage/tool-group/delete` request. */
export interface ToolGroupDeleteRequest {
  id: string
}

/** `POST /dsh-tool-manage/tool-group/assign` request. */
export interface ToolGroupAssignRequest {
  /** One tool, used by the row-level group selector. */
  tool?: string
  /** Batch form used by the add-tools picker. */
  tools?: string[]
  group: string
}

/** `POST /dsh-tool-manage/config-issue/delete` request. */
export interface ConfigIssueDeleteRequest {
  source: ConfigIssue['source']
  items: { owner: string; name: string; kind?: ConfigIssue['kind'] }[]
}

/** One actor a variable's permission applies to: the human at the panel, or the model. */
export type VariableActor = 'human' | 'ai'

/** What one actor may do with one variable. */
export interface VariablePermissions {
  /** Whether the value may be read; while false the wire carries a mask instead. */
  read: boolean
  /** Whether the label, description, value, or permissions may be changed. */
  write: boolean
  /** Whether the variable may be removed. */
  delete: boolean
}

/** Who created the variable. */
export type VariableSource = 'plugin' | 'manual' | 'ai'

/** One variable as a list row, already filtered for the asking actor. */
export interface VariableSummaryInfo {
  /** POSIX-style name; also the `{{name}}` token and the credential reference. */
  name: string
  label: string
  description: string
  source: VariableSource
  /** Whether the credential store currently holds a value. */
  configured: boolean
  /**
   * Why `configured` has its value: the store answered that no value exists
   * (`missing`), or the store itself could not be read (`unavailable`).
   */
  credential: 'present' | 'missing' | 'unavailable'
  /** Provider-masked preview, safe for every actor. */
  masked: string
  /** The value, only when the asking actor may read it. */
  value?: string
  /** Both permission sets, so the editor can show and change them. */
  permissions: Record<VariableActor, VariablePermissions>
  /** The asking actor's own effective permissions. */
  can: VariablePermissions
  createdAt: string
  updatedAt: string
}

/** `GET /dsh-tool-manage/variables` answer. */
export interface VariableListResult {
  variables: VariableSummaryInfo[]
  warnings: string[]
}

/** `POST /dsh-tool-manage/variable/save` request. */
export interface VariableSaveRequest {
  /** The variable's name; a new name creates a variable, an existing one edits it. */
  name: string
  label?: string
  description?: string
  /** New value; absent leaves the stored value alone, an empty string clears it. */
  value?: string
  permissions?: {
    human?: Partial<VariablePermissions>
    ai?: Partial<VariablePermissions>
  }
}

/** `POST /dsh-tool-manage/variable/delete` request. */
export interface VariableDeleteRequest {
  name: string
}
