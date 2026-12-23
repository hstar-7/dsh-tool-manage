/**
 * Host API client. Every call is document-relative, so it inherits the page's
 * origin and the browser's authentication cookie.
 */
import { ROUTE_BASE } from '../shared/identity.ts'
import type {
  IssueCounts,
  IssueListResult,
  IssueRecord,
  IssueSeverity,
  IssueSettingsResult,
  IssueSettingsUpdate,
  IssueStatus,
  IssueStatusBatchResult,
  IssueTargetKind,
} from '../shared/issues.ts'
import type {
  ConfigIssueDeleteRequest,
  DescriptionGenerateRequest,
  DescriptionGenerateResult,
  DescriptionSettingsResult,
  InjectionPolicy,
  McpDiagnoseResult,
  McpServersResult,
  McpStatusEvent,
  McpToolsResult,
  OtherToolsResult,
  PolicyResult,
  PresetListResult,
  StateDocumentInfo,
  StateDocumentsResult,
  SkillCreateRequest,
  ToolGroupAssignRequest,
  ToolGroupDeleteRequest,
  ToolGroupSaveRequest,
  ToolGroupsResult,
  SkillDocumentInfo,
  SkillFieldsInput,
  SkillListResult,
  SkillResourceContent,
  SkillRootInfo,
  SkillSaveRequest,
  VariableListResult,
  VariableSaveRequest,
  VariableSummaryInfo,
} from '../shared/contracts.ts'
import type { DevTargetKind, DevTargetsResult } from '../shared/dev.ts'

/** A Host route failed; the message is already user-facing. */
export class HostError extends Error {}

/** Read a JSON response, turning the Host's `{ok:false,error}` into a throw. */
async function readJson<T>(response: Response): Promise<T> {
  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    throw new HostError(`Host 返回了非 JSON 响应（HTTP ${String(response.status)}）`)
  }
  if (typeof payload !== 'object' || payload === null) throw new HostError('Host 返回了空响应')
  const error = Reflect.get(payload, 'error')
  if (!response.ok || Reflect.get(payload, 'ok') === false) {
    throw new HostError(typeof error === 'string' ? error : `HTTP ${String(response.status)}`)
  }
  return payload as T
}

/** GET one route. */
async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, { method: 'GET', cache: 'no-store', signal })
  return await readJson<T>(response)
}

/** PUT one JSON body. */
async function put<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
    signal,
  })
  return await readJson<T>(response)
}

/** POST one JSON body. */
async function post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
    signal,
  })
  return await readJson<T>(response)
}

/** List every variable the Host declares, filtered for the human actor. */
export async function fetchVariables(signal?: AbortSignal): Promise<VariableListResult> {
  return await get<VariableListResult>(`${ROUTE_BASE}/variables`, signal)
}

/** Create or update one variable. */
export async function saveVariable(request: VariableSaveRequest): Promise<VariableSummaryInfo> {
  const payload = await post<{ variable: VariableSummaryInfo }>(`${ROUTE_BASE}/variable/save`, request)
  return payload.variable
}

/** Delete one variable and its stored value. */
export async function deleteVariable(name: string): Promise<void> {
  await post<{ ok: true }>(`${ROUTE_BASE}/variable/delete`, { name })
}

export async function fetchOtherTools(signal?: AbortSignal): Promise<OtherToolsResult> {
  return await get<OtherToolsResult>(`${ROUTE_BASE}/tools`, signal)
}

/** List groups, assignments, protection state, and group-owned issues. */
export async function fetchToolGroups(signal?: AbortSignal): Promise<ToolGroupsResult> {
  return await get<ToolGroupsResult>(`${ROUTE_BASE}/tool-groups`, signal)
}

/** Create or rename one group; the Host answers with the complete Other page payload. */
export async function saveToolGroup(request: ToolGroupSaveRequest): Promise<OtherToolsResult> {
  return await post<OtherToolsResult>(`${ROUTE_BASE}/tool-group/save`, request)
}

/** Delete one group; members fall back to default. */
export async function deleteToolGroup(request: ToolGroupDeleteRequest): Promise<OtherToolsResult> {
  return await post<OtherToolsResult>(`${ROUTE_BASE}/tool-group/delete`, request)
}

/** Move one tool into a group. */
export async function assignToolGroup(request: ToolGroupAssignRequest): Promise<OtherToolsResult> {
  return await post<OtherToolsResult>(`${ROUTE_BASE}/tool-group/assign`, request)
}

/** Delete invalid rules or clear orphaned tool-group assignments. */
export async function deleteConfigIssues(
  request: ConfigIssueDeleteRequest,
): Promise<{ deleted: number; skipped: number }> {
  return await post<{ deleted: number; skipped: number }>(`${ROUTE_BASE}/config-issue/delete`, request)
}

/** List the global skill roots and everything in them. */
export async function fetchSkills(signal?: AbortSignal): Promise<SkillListResult> {
  return await get<SkillListResult>(`${ROUTE_BASE}/skills`, signal)
}

/** Read one complete skill file by path, or a path-less runtime skill by name. */
export async function fetchSkill(target: string | { name: string }, signal?: AbortSignal): Promise<SkillDocumentInfo> {
  const body = typeof target === 'string' ? { path: target } : target
  const payload = await post<{ skill: SkillDocumentInfo }>(`${ROUTE_BASE}/skill/read`, body, signal)
  return payload.skill
}

/** Save form fields plus body, or a raw replacement document. */
export async function saveSkill(request: SkillSaveRequest): Promise<SkillDocumentInfo> {
  const payload = await post<{ skill: SkillDocumentInfo }>(`${ROUTE_BASE}/skill/save`, request)
  return payload.skill
}

/** Create a directory-bundle skill. */
export async function createSkill(request: SkillCreateRequest): Promise<SkillDocumentInfo> {
  const payload = await post<{ skill: SkillDocumentInfo }>(`${ROUTE_BASE}/skill/create`, request)
  return payload.skill
}

/** Delete one skill file or its directory bundle. */
export async function deleteSkill(path: string): Promise<void> {
  await post<{ ok: true }>(`${ROUTE_BASE}/skill/delete`, { path })
}

/** Read one resource file below a skill directory. */
export async function fetchSkillResource(
  path: string,
  resource: string,
  signal?: AbortSignal,
): Promise<SkillResourceContent> {
  const payload = await post<{ resource: SkillResourceContent }>(
    `${ROUTE_BASE}/skill/resource`,
    { path, resource },
    signal,
  )
  return payload.resource
}

/** Replace the custom skill scan directories. */
export async function saveSkillRoots(directories: string[]): Promise<SkillRootInfo[]> {
  const payload = await post<{ roots: SkillRootInfo[] }>(`${ROUTE_BASE}/skill/roots`, { directories })
  return payload.roots
}

/** Read the current skill scan roots. */
export async function fetchSkillRoots(signal?: AbortSignal): Promise<SkillRootInfo[]> {
  const payload = await get<{ roots: SkillRootInfo[] }>(`${ROUTE_BASE}/skill/roots`, signal)
  return payload.roots
}

/** Read MCP tools grouped by server. */
export async function fetchMcpTools(signal?: AbortSignal): Promise<McpToolsResult> {
  return await get<McpToolsResult>(`${ROUTE_BASE}/mcp/tools`, signal)
}

/** List configured, registered, and retained MCP servers. */
export async function fetchMcpServers(signal?: AbortSignal): Promise<McpServersResult> {
  return await get<McpServersResult>(`${ROUTE_BASE}/mcp/servers`, signal)
}

/** Save or clear one MCP virtual group's own description. */
export async function saveMcpDescription(name: string, description: string): Promise<string | undefined> {
  const payload = await post<{ description?: string }>(`${ROUTE_BASE}/mcp/description`, { name, description })
  return payload.description
}

/** Read the description-generation prompt settings. */
export async function fetchDescriptionSettings(signal?: AbortSignal): Promise<DescriptionSettingsResult> {
  return await get<DescriptionSettingsResult>(`${ROUTE_BASE}/description/settings`, signal)
}

/** Replace the description-generation prompt template. */
export async function saveDescriptionSettings(promptTemplate: string): Promise<string> {
  const payload = await post<{ promptTemplate: string }>(`${ROUTE_BASE}/description/settings`, { promptTemplate })
  return payload.promptTemplate
}

/** Generate one description with the current default model. */
export async function generateDescription(
  request: DescriptionGenerateRequest,
  signal?: AbortSignal,
): Promise<DescriptionGenerateResult> {
  return await post<DescriptionGenerateResult>(`${ROUTE_BASE}/description/generate`, request, signal)
}

/** Capture one configured stdio server's startup output with both channels collected. */
export async function diagnoseMcpServer(
  name: string,
  windowMs?: number,
  signal?: AbortSignal,
): Promise<McpDiagnoseResult> {
  const payload = await post<{ result: McpDiagnoseResult }>(
    `${ROUTE_BASE}/mcp/diagnose`,
    { name, ...(windowMs === undefined ? {} : { windowMs }) },
    signal,
  )
  return payload.result
}

/** Read the Host's retained connection-state timeline, keyed by server name. */
export async function fetchMcpStatusLog(signal?: AbortSignal): Promise<Record<string, McpStatusEvent[]>> {
  const payload = await get<{ servers: Record<string, McpStatusEvent[]> }>(`${ROUTE_BASE}/mcp/status-log`, signal)
  return payload.servers
}

/** Convenience re-export for form saves. */
export type { SkillFieldsInput, SkillSaveRequest }

/** List the Agent presets a policy can target. */
export async function fetchPresets(signal?: AbortSignal): Promise<PresetListResult> {
  return await get<PresetListResult>(`${ROUTE_BASE}/presets`, signal)
}

/** Read the current per-preset policy document and its load state. */
export async function fetchPolicy(signal?: AbortSignal): Promise<PolicyResult> {
  return await get<PolicyResult>(`${ROUTE_BASE}/policy`, signal)
}

/** Replace the policy document. */
export async function savePolicy(policy: InjectionPolicy, signal?: AbortSignal): Promise<InjectionPolicy> {
  const payload = await put<{ policy: InjectionPolicy }>(`${ROUTE_BASE}/policy`, { policy }, signal)
  return payload.policy
}

/** Read the issue report collection. */
export async function fetchIssues(signal?: AbortSignal): Promise<IssueListResult> {
  return await get<IssueListResult>(`${ROUTE_BASE}/issues`, signal)
}

/** Change one issue's status from the panel. */
export async function setIssueStatus(id: string, status: IssueStatus): Promise<IssueRecord> {
  const payload = await post<{ issue: IssueRecord }>(`${ROUTE_BASE}/issue/status`, { id, status })
  return payload.issue
}

/** Change many statuses in one request. */
export async function setIssueStatuses(ids: string[], status: IssueStatus): Promise<IssueStatusBatchResult> {
  return await post<IssueStatusBatchResult>(`${ROUTE_BASE}/issue/status/batch`, { ids, status })
}

/** Change one issue's severity from the panel. */
export async function setIssueSeverity(id: string, severity: IssueSeverity): Promise<IssueRecord> {
  const payload = await post<{ issue: IssueRecord }>(`${ROUTE_BASE}/issue/severity`, { id, severity })
  return payload.issue
}

/** Change one issue's target kind from the panel. */
export async function setIssueKind(id: string, kind: IssueTargetKind): Promise<IssueRecord> {
  const payload = await post<{ issue: IssueRecord }>(`${ROUTE_BASE}/issue/kind`, { id, kind })
  return payload.issue
}

/** Read the status counts for the tab badge. */
export async function fetchIssueCounts(signal?: AbortSignal): Promise<IssueCounts> {
  const payload = await get<{ counts: IssueCounts }>(`${ROUTE_BASE}/issue/counts`, signal)
  return payload.counts
}

/** Read the prompt template document. */
export async function fetchIssueSettings(signal?: AbortSignal): Promise<IssueSettingsResult> {
  return await get<IssueSettingsResult>(`${ROUTE_BASE}/issue/settings`, signal)
}

/** Persist the issue prompt template and/or the MCP delete permission. */
export async function saveIssueSettings(
  input: IssueSettingsUpdate,
): Promise<{ promptTemplate: string; allowMcpDelete: boolean }> {
  const payload = await post<{ promptTemplate: string; allowMcpDelete: boolean }>(`${ROUTE_BASE}/issue/settings`, input)
  return { promptTemplate: payload.promptTemplate, allowMcpDelete: payload.allowMcpDelete }
}

/** Read every DEV mark. */
export async function fetchDevTargets(signal?: AbortSignal): Promise<DevTargetsResult> {
  return await get<DevTargetsResult>(`${ROUTE_BASE}/dev-targets`, signal)
}

/** Add or remove one DEV mark. */
export async function setDevTarget(kind: DevTargetKind, name: string, enabled: boolean): Promise<DevTargetsResult> {
  return await post<DevTargetsResult>(`${ROUTE_BASE}/dev-target/set`, { kind, name, enabled })
}

/** Read the health of every versioned state document. */
export async function fetchStateDocuments(signal?: AbortSignal): Promise<StateDocumentsResult> {
  return await get<StateDocumentsResult>(`${ROUTE_BASE}/state-documents`, signal)
}

/** Export one state document's raw JSON text. */
export async function exportStateDocument(file: string, signal?: AbortSignal): Promise<StateDocumentInfo> {
  const payload = await post<{ document: StateDocumentInfo }>(`${ROUTE_BASE}/state-document/export`, { file }, signal)
  return payload.document
}

/** Back up and reset one state document to an empty current-version document. */
export async function resetStateDocument(file: string): Promise<StateDocumentInfo> {
  const payload = await post<{ document: StateDocumentInfo }>(`${ROUTE_BASE}/state-document/reset`, {
    file,
    confirm: true,
  })
  return payload.document
}
