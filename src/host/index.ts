/**
 * dsh-tool-manage — Host half.
 *
 * One Loader row with no configuration of its own. It adds the management
 * routes the browser panel calls: skill discovery/read/save/create/delete on
 * the global skill roots, MCP tool metadata, variables, the preset roster, and
 * the MCP/skill injection policy. MCP server entries themselves stay in the
 * `mcp-manager` row's volatile Config, which the panel edits through the
 * settings service — this plugin never keeps a second copy.
 *
 * @module @hcstar/dsh-tool-manage
 */
import type { HostContext } from './context.ts'
import { attachDevMode } from './dev-mode.ts'
import { DevTargetStore } from './dev-targets.ts'
import { attachMcpServer } from './mcp-server.ts'
import { McpStatusLog } from './mcp-status-log.ts'
import { registeredMcpServerName, sessionVisibilityPublicName } from './own-server.ts'
import { McpPolicyController, policyPath } from './policy/index.ts'
import { loadProtectionSync, protectionPath, resolveServerProtection } from './protection.ts'
import { attachToolManagerRoutes } from './routes/index.ts'
import { attachSessionCallContext, SessionCallContext } from './session-call-context.ts'
import { SessionVisibilityStore, sessionsDir } from './session-store.ts'
import { SidecarCleanup } from './sessions/cleanup.ts'
import { attachSessionVisibilityPrompt, SessionVisibilityService } from './sessions/index.ts'
import { ToolGroupStore } from './groups/index.ts'
import type { SessionQueryLike } from './context.ts'

/** Register the management routes; headless compositions without a web server simply get none. */
export function apply(ctx: HostContext): void {
  const protection = loadProtectionSync(protectionPath())
  const groups = new ToolGroupStore(undefined, () => protection.config)
  groups.loadSync()
  const groupOf = (tool: string): string | undefined =>
    tool.startsWith('mcp__') || tool === 'skill' ? undefined : groups.groupOf(tool)

  const policy = new McpPolicyController(ctx, policyPath())
  const runtimeProtection = () => resolveServerProtection(protection.config, registeredMcpServerName())
  policy.setToolContext({
    protection: runtimeProtection(),
    protectionStatus: protection.status,
    groupOf,
    denyMode: 'restrictable',
  })
  const sessionStore = new SessionVisibilityStore(undefined, ctx.logger)
  sessionStore.loadSync()
  const sessionVisibility = new SessionVisibilityService(ctx, policy, groups, sessionStore, {
    groupOf,
    protection: runtimeProtection,
    observedTools: () => policy.observedToolDefinitions(),
    ...(ctx.logger === undefined ? {} : { logger: ctx.logger }),
  })
  policy.setSessionStateProvider((sessionId) => sessionVisibility.stateOf(sessionId))
  const sessionCallContext = new SessionCallContext()
  attachSessionCallContext(ctx, sessionCallContext, sessionVisibilityPublicName)
  attachSessionVisibilityPrompt(ctx, sessionVisibility)
  const sidecarCleanup = new SidecarCleanup({
    dir: sessionsDir(),
    ...(ctx.logger === undefined ? {} : { logger: ctx.logger }),
    listSessions: async () => {
      const query = ctx.get('sessionQuery') as SessionQueryLike | undefined
      if (query?.listSessions === undefined) return undefined
      const records = await query.listSessions()
      const existing = new Set<string>()
      for (const record of records) {
        if (typeof record.header?.id === 'string' && record.header.id !== '') existing.add(record.header.id)
      }
      const sessions = ctx.get('sessions') as { list?(): readonly { id?: unknown }[] } | undefined
      for (const session of sessions?.list?.() ?? []) {
        if (typeof session.id === 'string') existing.add(session.id)
      }
      const agents = ctx.get('agents') as { list?(): readonly { id?: unknown }[] } | undefined
      for (const agent of agents?.list?.() ?? []) {
        if (typeof agent.id === 'string') existing.add(agent.id)
      }
      return existing
    },
    onRemoved: (sessionId) => sessionStore.forget(sessionId),
  })
  ctx.effect(() => sidecarCleanup.start(), 'dsh-tool-manage: session sidecar cleanup')
  ctx.inject(['sessionQuery'], () => {
    void sidecarCleanup.maybeRun()
  })
  ctx.effect(() => () => policy.dispose(), 'dsh-tool-manage: policy controller')
  void policy.start().catch((error: unknown) => {
    ctx.logger?.warn(`dsh-tool-manage: policy controller failed to start: ${String(error)}`)
  })
  // The manager publishes transitions with no history; keep a small ring so the
  // panel can explain a slow or looping connect instead of showing one word.
  const statusLog = new McpStatusLog()
  ctx.effect(
    () =>
      ctx.on('mcp-manager/status', (...args: unknown[]) => {
        const [name, status] = args
        if (typeof name === 'string') statusLog.record(name, status)
      }),
    'dsh-tool-manage: mcp status timeline',
  )
  const devStore = new DevTargetStore()
  devStore.setGroupResolver(groupOf)
  void devStore.load().catch((error: unknown) => {
    ctx.logger?.warn(`dsh-tool-manage: DEV marks failed to load: ${String(error)}`)
  })
  attachDevMode(ctx, devStore)
  attachToolManagerRoutes(ctx, policy, devStore, { protection: () => protection, groups, statusLog })
  attachMcpServer(ctx, policy, {
    toolDeps: { sessionVisibility, sessionCallContext },
    onRegistrationChange: () => {
      policy.setToolContext({
        protection: runtimeProtection(),
        protectionStatus: protection.status,
        groupOf,
        denyMode: 'restrictable',
      })
    },
  })
}

export {
  parseSkillDocument,
  applySkillFields,
  createSkillContent,
  parseYamlScalars,
  splitDocument,
} from './frontmatter.ts'
export {
  createSkillDocument,
  defaultSkillRoots,
  deleteSkillDocument,
  isInside,
  listLocalSkills,
  listSkills,
  readSkillDocument,
  readRuntimeSkillDocument,
  saveSkillDocument,
  summarizeSkillFile,
} from './skills/index.ts'
export { createToolManagerTools } from './agent-tools.ts'
export {
  attachMcpServer,
  issueManagePublicName,
  sessionVisibilityPublicName,
  ToolManagerMcpServer,
} from './mcp-server.ts'
export {
  issueManagePublicName as ownIssueManagePublicName,
  registeredMcpServerName,
  setRegisteredMcpServerName,
  sessionVisibilityPublicName as ownSessionVisibilityPublicName,
} from './own-server.ts'
export { attachDevMode } from './dev-mode.ts'
export { attachToolManagerRoutes } from './routes/index.ts'
export { STATE_DOCUMENTS_PATH, STATE_DOCUMENT_EXPORT_PATH, STATE_DOCUMENT_RESET_PATH } from './routes/paths.ts'
export {
  DevTargetStore,
  DEV_TARGETS_CODEC,
  devNoticeText,
  devTargetsPath,
  matchDevTarget,
  normalizeDevTarget,
  readDevTargets,
} from './dev-targets.ts'
export { dshHome, stateDir, statePath } from './state.ts'
export { McpStatusLog, statusEventOf } from './mcp-status-log.ts'
export { diagnoseMcpServer, redactDiagnostic } from './mcp-diagnose.ts'
export {
  findMcpEntry,
  listMcpServers,
  mergeMcpEntry,
  probeMcpServer,
  readMcpConfig,
  removeMcpServer,
  restartMcpServer,
  upsertMcpServer,
} from './mcp-config.ts'
export { coerceMcpEntry, defaultMcpEntry, normalizeMcpEntry } from '../shared/mcp.ts'
export { groupMcpTools, mcpToolName, resolveMcpServer, splitMcpToolName } from './mcp-tools.ts'
export { collectOtherTools } from './other-tools.ts'
export {
  defaultPermissions,
  deleteVariable,
  entryToNative,
  entryToSugar,
  getVariable,
  listVariables,
  readVariableDocument,
  saveVariable,
  variableNames,
  variablesPath,
  VARIABLES_CODEC,
  VARIABLES_VERSION,
} from './variables.ts'
export {
  countIssues,
  deleteIssue,
  getIssue,
  ISSUE_CODEC,
  issuesPath,
  listIssues,
  MAX_ISSUE_DETAIL,
  MAX_ISSUE_EVIDENCE,
  MAX_ISSUE_RESOLUTION,
  MAX_ISSUE_TITLE,
  readIssueDocument,
  reportIssue,
  resolveIssueTarget,
  setIssueSeverity,
  setIssueKind,
  setIssueStatus,
  setIssueStatuses,
  updateIssue,
} from './issues/index.ts'
export type { IssueUpdatePatch } from './issues/index.ts'
export {
  defaultIssueSettings,
  issueSettingsPath,
  readIssueSettings,
  saveIssueSettings,
  updateIssueSettings,
} from './issue-settings.ts'
export {
  PROMPT_SETTINGS_CODEC,
  PROMPT_SETTINGS_VERSION,
  promptSettingsPath,
  readPromptSettings,
  savePromptSettings,
} from './prompt-settings.ts'
export {
  allSkillRoots,
  readCustomSkillDirectories,
  readSkillRootsWithStatus,
  saveCustomSkillDirectories,
  SKILL_ROOTS_CODEC,
  SKILL_ROOTS_VERSION,
  skillRootsPath,
} from './skill-roots.ts'
export { DEFAULT_ISSUE_PROMPT_TEMPLATE, MAX_ISSUE_PROMPT_TEMPLATE, renderIssuePrompt } from '../shared/issue-prompt.ts'
export {
  DEFAULT_DESCRIPTION_PROMPT_TEMPLATE,
  MAX_DESCRIPTION_PROMPT_TEMPLATE,
  MAX_DESCRIPTION_TOOL_CHARS,
  MAX_DESCRIPTION_TOOLS,
  clampDescription,
  renderDescriptionPrompt,
  renderDescriptionTools,
} from '../shared/description-prompt.ts'
export { DESCRIPTION_GENERATION_TIMEOUT_MS, collectDescriptionText, generateDescription } from './description.ts'
export {
  defaultDescriptionSettings,
  descriptionSettingsPath,
  readDescriptionSettings,
  saveDescriptionSettings,
} from './description-settings.ts'
export { ToolError } from './tool-kit.ts'
export { isVariableName, toNativeToken, toSugarToken } from '../shared/variables.ts'
export {
  compileSkillHides,
  compileToolDeny,
  emptyPolicy,
  McpPolicyController,
  normalizePolicy,
  POLICY_CODEC,
  POLICY_MIN_VERSION,
  POLICY_VERSION,
  policyPath,
} from './policy/index.ts'
export { loadProtection, loadProtectionSync, protectionPath, resolveServerProtection } from './protection.ts'
export { normalizeProtection } from '../shared/protection.ts'
export type {
  ProtectionConfig,
  ProtectionLock,
  ProtectionInjection,
  ProtectionStatusInfo,
} from '../shared/protection.ts'
export {
  ToolGroupStore,
  assignedGroupOf,
  buildToolGroups,
  effectiveGroupOf,
  enrichTool,
  groupDescriptionOf,
  groupNameOf,
  hasToolGroup,
  mcpDescriptionOf,
  protectionOf,
  readToolGroups,
  readToolGroupsSync,
  runCodeTool,
  toolGroupLabel,
  toolGroupsPath,
  TOOL_GROUP_CODEC,
  TOOL_GROUP_VERSION,
  writeToolGroups,
} from './groups/index.ts'
export { normalizeGroupDescription, normalizeGroupName, normalizeToolGroupDocument } from '../shared/tool-groups.ts'
export {
  emptySessionVisibilityState,
  isMcpGroupId,
  isSessionGroupId,
  MAX_SESSION_TOOL_ENTRIES,
  mcpGroupId,
  MCP_GROUP_PREFIX,
  normalizeSessionVisibilityState,
  SESSION_VISIBILITY_VERSION,
} from '../shared/session-visibility.ts'
export { attachSessionCallContext, SessionCallContext } from './session-call-context.ts'
export { SESSION_VISIBILITY_CODEC, sessionStatePath, sessionsDir, SessionVisibilityStore } from './session-store.ts'
export {
  CLEANUP_INTERVAL_MS,
  CLEANUP_MARKER,
  CORRUPT_MAX_AGE_MS,
  isCleanupDue,
  MAX_SIDECARS,
  parseCleanupMarker,
  SIDECAR_TTL_MS,
  SidecarCleanup,
  TMP_MAX_AGE_MS,
  TTL_MS,
} from './sessions/cleanup.ts'
export type { CleanupLogger, CleanupResult, SidecarCleanupOptions } from './sessions/cleanup.ts'
export { exportStateDocument, listStateDocuments, probeStateDocument, resetStateDocument } from './state-documents.ts'
export type { StateDocumentResetDeps } from './state-documents.ts'
export {
  decodeVersionedDocument,
  decodeVersionedText,
  errorMessage as schemaErrorMessage,
  identitySteps,
  isNotFound as isStateFileNotFound,
  readVersionedFile,
  readVersionedFileSync,
  unsupportedMessage,
} from './state-schema.ts'
export type { DecodeResult, FileReadResult, SchemaMigration, VersionedCodec } from './state-schema.ts'
export {
  attachSessionVisibilityPrompt,
  MAX_COMPACT_DESCRIPTION,
  SessionVisibilityService,
  truncateDescription,
} from './sessions/index.ts'
export type {
  SessionBrowseTool,
  SessionCatalogGroup,
  SessionCatalogResult,
  SessionGroupBrowseResult,
  SessionLoadGroupResult,
  SessionLoadToolResult,
  SessionVisibilityState,
} from '../shared/session-visibility.ts'
export { mcpIssues, skillIssues, sortIssues, toolGroupIssues } from './config-health.ts'
export {
  hasVisibleTool,
  restrictableToolNames,
  toolDefinitions,
  type ToolDefinitionLike,
  type ToolRegistryFace,
} from './tool-registry.ts'
