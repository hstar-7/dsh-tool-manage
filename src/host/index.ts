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
import type { HostContext } from './context.js'
import { attachDevMode } from './dev-mode.js'
import { DevTargetStore } from './dev-targets.js'
import { attachMcpServer } from './mcp-server.js'
import { McpStatusLog } from './mcp-status-log.js'
import { registeredMcpServerName, sessionVisibilityPublicName } from './own-server.js'
import { McpPolicyController, policyPath } from './policy.js'
import { loadProtectionSync, protectionPath, resolveServerProtection } from './protection.js'
import { attachToolManagerRoutes } from './routes.js'
import { attachSessionCallContext, SessionCallContext } from './session-call-context.js'
import { SessionVisibilityStore } from './session-store.js'
import { attachSessionVisibilityPrompt, SessionVisibilityService } from './session-visibility.js'
import { ToolGroupStore } from './tool-groups.js'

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
  ctx.inject(['sessionQuery'], () => {
    void sessionVisibility.reconcileSessions().catch((error: unknown) => {
      ctx.logger?.warn(`dsh-tool-manage: session state reconciliation failed: ${String(error)}`)
    })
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
} from './frontmatter.js'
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
} from './skills.js'
export { createToolManagerTools } from './agent-tools.js'
export {
  attachMcpServer,
  issueManagePublicName,
  sessionVisibilityPublicName,
  ToolManagerMcpServer,
} from './mcp-server.js'
export {
  issueManagePublicName as ownIssueManagePublicName,
  registeredMcpServerName,
  setRegisteredMcpServerName,
  sessionVisibilityPublicName as ownSessionVisibilityPublicName,
} from './own-server.js'
export { attachDevMode } from './dev-mode.js'
export { attachToolManagerRoutes } from './routes.js'
export {
  DevTargetStore,
  devNoticeText,
  devTargetsPath,
  matchDevTarget,
  normalizeDevTarget,
  readDevTargets,
} from './dev-targets.js'
export { dshHome, stateDir, statePath } from './state.js'
export { McpStatusLog, statusEventOf } from './mcp-status-log.js'
export { diagnoseMcpServer, redactDiagnostic } from './mcp-diagnose.js'
export {
  findMcpEntry,
  listMcpServers,
  mergeMcpEntry,
  probeMcpServer,
  readMcpConfig,
  removeMcpServer,
  restartMcpServer,
  upsertMcpServer,
} from './mcp-config.js'
export { coerceMcpEntry, defaultMcpEntry, normalizeMcpEntry } from '../shared/mcp.js'
export { groupMcpTools, mcpToolName, resolveMcpServer, splitMcpToolName } from './mcp-tools.js'
export { collectOtherTools } from './other-tools.js'
export {
  defaultPermissions,
  deleteVariable,
  entryToNative,
  entryToSugar,
  getVariable,
  listVariables,
  saveVariable,
  variableNames,
  variablesPath,
} from './variables.js'
export {
  countIssues,
  deleteIssue,
  getIssue,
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
} from './issues.js'
export type { IssueUpdatePatch } from './issues.js'
export {
  defaultIssueSettings,
  issueSettingsPath,
  readIssueSettings,
  saveIssueSettings,
  updateIssueSettings,
} from './issue-settings.js'
export { DEFAULT_ISSUE_PROMPT_TEMPLATE, MAX_ISSUE_PROMPT_TEMPLATE, renderIssuePrompt } from '../shared/issue-prompt.js'
export {
  DEFAULT_DESCRIPTION_PROMPT_TEMPLATE,
  MAX_DESCRIPTION_PROMPT_TEMPLATE,
  MAX_DESCRIPTION_TOOL_CHARS,
  MAX_DESCRIPTION_TOOLS,
  clampDescription,
  renderDescriptionPrompt,
  renderDescriptionTools,
} from '../shared/description-prompt.js'
export { DESCRIPTION_GENERATION_TIMEOUT_MS, collectDescriptionText, generateDescription } from './description.js'
export {
  defaultDescriptionSettings,
  descriptionSettingsPath,
  readDescriptionSettings,
  saveDescriptionSettings,
} from './description-settings.js'
export { ToolError } from './tool-kit.js'
export { isVariableName, toNativeToken, toSugarToken } from '../shared/variables.js'
export {
  compileSkillHides,
  compileToolDeny,
  emptyPolicy,
  McpPolicyController,
  normalizePolicy,
  POLICY_VERSION,
  policyPath,
} from './policy.js'
export { loadProtection, loadProtectionSync, protectionPath, resolveServerProtection } from './protection.js'
export { normalizeProtection } from '../shared/protection.js'
export type {
  ProtectionConfig,
  ProtectionLock,
  ProtectionInjection,
  ProtectionStatusInfo,
} from '../shared/protection.js'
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
  writeToolGroups,
} from './tool-groups.js'
export { normalizeGroupDescription, normalizeGroupName, normalizeToolGroupDocument } from '../shared/tool-groups.js'
export {
  emptySessionVisibilityState,
  isMcpGroupId,
  isSessionGroupId,
  MAX_SESSION_TOOL_ENTRIES,
  mcpGroupId,
  MCP_GROUP_PREFIX,
  normalizeSessionVisibilityState,
  SESSION_VISIBILITY_VERSION,
} from '../shared/session-visibility.js'
export { attachSessionCallContext, SessionCallContext } from './session-call-context.js'
export { sessionStatePath, sessionsDir, SessionVisibilityStore } from './session-store.js'
export {
  attachSessionVisibilityPrompt,
  MAX_COMPACT_DESCRIPTION,
  MAX_PROMPT_GROUP_TOOLS,
  MAX_PROMPT_TEXT,
  MAX_TOOL_LOOKUP,
  SessionVisibilityService,
  truncateDescription,
} from './session-visibility.js'
export type {
  SessionGroupSummary,
  SessionGroupToolsResult,
  SessionToolDetail,
  SessionToolsResult,
  SessionVisibilityState,
} from '../shared/session-visibility.js'
export { mcpIssues, skillIssues, sortIssues, toolGroupIssues } from './config-health.js'
export {
  hasVisibleTool,
  restrictableToolNames,
  toolDefinitions,
  type ToolDefinitionLike,
  type ToolRegistryFace,
} from './tool-registry.js'
