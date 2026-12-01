/**
 * Host API client. Every call is document-relative, so it inherits the page's
 * origin and the browser's authentication cookie.
 */
import { ROUTE_BASE } from '../shared/identity.js'
import type {
  InjectionPolicy,
  OtherToolsResult,
  McpToolsResult,
  PresetListResult,
  SkillCreateRequest,
  SkillDocumentInfo,
  SkillFieldsInput,
  SkillListResult,
  SkillResourceContent,
  SkillRootInfo,
  SkillSaveRequest,
  VariableListResult,
  VariableSaveRequest,
  VariableSummaryInfo,
} from '../shared/contracts.js'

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

/** List the global skill roots and everything in them. */
export async function fetchSkills(signal?: AbortSignal): Promise<SkillListResult> {
  return await get<SkillListResult>(`${ROUTE_BASE}/skills`, signal)
}

/** Read one complete skill file. */
export async function fetchSkill(path: string, signal?: AbortSignal): Promise<SkillDocumentInfo> {
  const payload = await post<{ skill: SkillDocumentInfo }>(`${ROUTE_BASE}/skill/read`, { path }, signal)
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

/** Read MCP tools grouped by server. */
export async function fetchMcpTools(signal?: AbortSignal): Promise<McpToolsResult> {
  return await get<McpToolsResult>(`${ROUTE_BASE}/mcp/tools`, signal)
}

/** Convenience re-export for form saves. */
export type { SkillFieldsInput, SkillSaveRequest }

/** List the Agent presets a policy can target. */
export async function fetchPresets(signal?: AbortSignal): Promise<PresetListResult> {
  return await get<PresetListResult>(`${ROUTE_BASE}/presets`, signal)
}

/** Read the current per-preset policy document. */
export async function fetchPolicy(signal?: AbortSignal): Promise<InjectionPolicy> {
  const payload = await get<{ policy: InjectionPolicy }>(`${ROUTE_BASE}/policy`, signal)
  return payload.policy
}

/** Replace the policy document. */
export async function savePolicy(policy: InjectionPolicy, signal?: AbortSignal): Promise<InjectionPolicy> {
  const payload = await put<{ policy: InjectionPolicy }>(`${ROUTE_BASE}/policy`, { policy }, signal)
  return payload.policy
}
