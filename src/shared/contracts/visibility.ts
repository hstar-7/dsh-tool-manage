import type { ProtectionInjection, ProtectionLock, ProtectionStatusInfo } from '../protection.ts'
import type { ConfigIssue } from './skills.ts'

/** Tool-side visibility: fully visible, hidden but loadable on demand, or off. */
export type InjectionVisibility = 'visible' | 'on-demand' | 'off'

/** One tool-side injection rule: a default plus per-preset overrides. */
export interface McpInjectionRule {
  /** Used when a preset has no explicit entry. */
  default: InjectionVisibility
  /** Explicit overrides; an absent key follows `default`. */
  presets: Record<string, InjectionVisibility>
}

/** One Skill injection rule; Skills stay a boolean switch. */
export interface SkillInjectionRule {
  /** Used when a preset has no explicit entry. */
  default: boolean
  /** Explicit overrides; an absent key follows `default`. */
  presets: Record<string, boolean>
}

/**
 * Injection policy, stored by the Host beside the profile.
 *
 * Version 7 uses three-state visibility for MCP servers and tool groups;
 * Skills keep the boolean injection rule.
 */
export interface InjectionPolicy {
  version: 7
  /** Per-MCP-server visibility across Agent presets. */
  mcp: Record<string, McpInjectionRule>
  /** Per-skill injection across Agent presets, keyed by skill name. */
  skillInjection: Record<string, SkillInjectionRule>
  /** Per-tool-group visibility across Agent presets, keyed by group id. */
  toolGroups: Record<string, McpInjectionRule>
  /**
   * Optional per-server text glyphs. A missing key falls back to the server's
   * first character; values may be one or two letters or an emoji.
   */
  icons: Record<string, string>
}

/** Health of one versioned state document, for the panel's unsupported-version path. */
export interface StateDocumentInfo {
  /** Stable document id used by the export/reset routes. */
  id: string
  /** File name under the plugin state directory. */
  file: string
  /** Current schema version this build writes. */
  currentVersion: number
  /** Oldest schema version this build can still read and migrate. */
  minVersion: number
  /** `ok` when readable (possibly migrated), otherwise unsupported or corrupt. */
  status: 'ok' | 'unsupported' | 'corrupt'
  /** Version found on disk, when parseable. */
  foundVersion?: unknown
  /** Human-readable reason for a degraded document. */
  reason?: string
  /** Raw file text, present only when the file was read. */
  raw?: string
}

/** `GET /dsh-tool-manage/state-documents` answer. */
export interface StateDocumentsResult {
  documents: StateDocumentInfo[]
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
