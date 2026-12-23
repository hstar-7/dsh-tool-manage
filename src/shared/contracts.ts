/**
 * Shared wire contracts for the tool manager's Host routes and browser bundle.
 *
 * The Host owns the only authoritative view of the filesystem and of the tool
 * registry; the browser renders these shapes without re-deriving them.
 */
export type {
  DescriptionGenerateRequest,
  DescriptionGenerateResult,
  DescriptionSettingsResult,
  DescriptionTargetKind,
} from './description-prompt.ts'

export type {
  ConfigIssue,
  SkillCreateRequest,
  SkillDocumentInfo,
  SkillFieldsInput,
  SkillListResult,
  SkillResourceContent,
  SkillResourceInfo,
  SkillRootInfo,
  SkillSaveRequest,
  SkillSummaryInfo,
} from './contracts/skills.ts'

export type {
  McpDiagnoseResult,
  McpDiagnoseStream,
  McpReconnectConfig,
  McpServerEntry,
  McpServerMap,
  McpServerSummaryInfo,
  McpServerView,
  McpServersResult,
  McpStatusEvent,
  McpStatusView,
  McpToolInfo,
  McpToolsResult,
  McpTransport,
} from './contracts/mcp.ts'

export type {
  AgentPresetInfo,
  ConfigIssueDeleteRequest,
  InjectionPolicy,
  InjectionVisibility,
  McpInjectionRule,
  OtherToolInfo,
  OtherToolProtectionInfo,
  OtherToolsResult,
  PolicyResult,
  PolicyStatusInfo,
  PresetListResult,
  SkillInjectionRule,
  StateDocumentInfo,
  StateDocumentsResult,
  ToolGroupAssignRequest,
  ToolGroupDeleteRequest,
  ToolGroupInfo,
  ToolGroupSaveRequest,
  ToolGroupsResult,
} from './contracts/visibility.ts'

export type {
  VariableActor,
  VariableDeleteRequest,
  VariableListResult,
  VariablePermissions,
  VariableSaveRequest,
  VariableSource,
  VariableSummaryInfo,
} from './contracts/variables.ts'
