/**
 * Host routes for the tool manager.
 *
 * Skills live on the Host's filesystem, so the browser asks the Host; MCP tool
 * metadata lives in the Host's tool registry, so it does too. Every route is
 * admitted by the web server's `required` policy (browser token plus Host/Origin
 * trust) and speaks bounded JSON.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'

import { ROUTE_BASE } from '../shared/identity.js'
import type { IssueSeverity, IssueStatus, IssueTargetKind } from '../shared/issues.js'
import type { DevTargetKind } from '../shared/dev.js'
import type { OtherToolsResult } from '../shared/contracts.js'
import type { ProtectionConfig, ProtectionStatusInfo } from '../shared/protection.js'
import { DEFAULT_ISSUE_PROMPT_TEMPLATE } from '../shared/issue-prompt.js'
import { DEFAULT_DESCRIPTION_PROMPT_TEMPLATE, renderDescriptionPrompt } from '../shared/description-prompt.js'
import { MCP_SERVER_NAME } from '../shared/mcp.js'
import type { HostContext } from './context.js'
import type { McpPolicyController } from './policy.js'
import { countIssues, listIssues, setIssueKind, setIssueSeverity, setIssueStatus, setIssueStatuses } from './issues.js'
import { readIssueSettings, updateIssueSettings } from './issue-settings.js'
import { listMcpServers, mcpServerTools } from './mcp-config.js'
import { generateDescription } from './description.js'
import { readDescriptionSettings, saveDescriptionSettings } from './description-settings.js'
import { MAX_DIAGNOSE_WINDOW_MS, diagnoseMcpServer } from './mcp-diagnose.js'
import type { McpStatusLog } from './mcp-status-log.js'
import type { DevTargetStore } from './dev-targets.js'
import {
  createSkillDocument,
  deleteSkillDocument,
  listSkills,
  readSkillDocument,
  readSkillResource,
  readRuntimeSkillDocument,
  saveSkillDocument,
  skillRegistryOf,
} from './skills.js'
import { groupMcpTools } from './mcp-tools.js'
import { toolDefinitions } from './tool-registry.js'
import { buildToolGroups, enrichTool, groupNameOf, hasToolGroup, mcpDescriptionOf, runCodeTool } from './tool-groups.js'
import type { ToolGroupStore } from './tool-groups.js'
import { collectOtherTools } from './other-tools.js'
import { mcpIssues, skillIssues, toolGroupIssues } from './config-health.js'
import { deleteVariable, listVariables, saveVariable } from './variables.js'
import { allSkillRoots, saveCustomSkillDirectories } from './skill-roots.js'

/** Base path of the skill collection. */
const BASE = `/${ROUTE_BASE}`

export const SKILLS_PATH = `${BASE}/skills`
/** Read one skill file. */
export const SKILL_READ_PATH = `${BASE}/skill/read`
/** Read one resource below a skill directory. */
export const SKILL_RESOURCE_PATH = `${BASE}/skill/resource`
/** Configure custom skill scan directories. */
export const SKILL_ROOTS_PATH = `${BASE}/skill/roots`
/** Save one skill file. */
export const SKILL_SAVE_PATH = `${BASE}/skill/save`
/** Create one skill. */
export const SKILL_CREATE_PATH = `${BASE}/skill/create`
/** Delete one skill. */
export const SKILL_DELETE_PATH = `${BASE}/skill/delete`
/** Aggregated MCP tool metadata. */
export const MCP_TOOLS_PATH = `${BASE}/mcp/tools`
/** The Agent preset roster. */
export const PRESETS_PATH = `${BASE}/presets`
/** The per-preset visibility policy document. */
export const POLICY_PATH = `${BASE}/policy`
/** Non-MCP tools the Host registry exposes (plugins, presets, core). */
export const OTHER_TOOLS_PATH = `${BASE}/tools`
/** The variable collection. */
export const VARIABLES_PATH = `${BASE}/variables`
/** Create or update one variable. */
export const VARIABLE_SAVE_PATH = `${BASE}/variable/save`
/** Remove one variable. */
export const VARIABLE_DELETE_PATH = `${BASE}/variable/delete`
/** The issue report collection. */
export const ISSUES_PATH = `${BASE}/issues`
/** Change one issue's status from the human panel. */
export const ISSUE_STATUS_PATH = `${BASE}/issue/status`
/** Change many issue statuses in one write. */
export const ISSUE_STATUS_BATCH_PATH = `${BASE}/issue/status/batch`
/** Change one issue's severity from the human panel. */
export const ISSUE_SEVERITY_PATH = `${BASE}/issue/severity`
/** Change one issue's target kind from the human panel. */
export const ISSUE_KIND_PATH = `${BASE}/issue/kind`
/** Status counts for the panel tab badge. */
export const ISSUE_COUNTS_PATH = `${BASE}/issue/counts`
/** Read or replace the prompt template. */
export const ISSUE_SETTINGS_PATH = `${BASE}/issue/settings`
/** Save or clear one MCP virtual group's description. */
export const MCP_DESCRIPTION_PATH = `${BASE}/mcp/description`
/** Read or replace the description-generation prompt template. */
export const DESCRIPTION_SETTINGS_PATH = `${BASE}/description/settings`
/** Generate one description with the current default model. */
export const DESCRIPTION_GENERATE_PATH = `${BASE}/description/generate`
/** List configured, registered, and retained MCP servers. */
export const MCP_SERVERS_PATH = `${BASE}/mcp/servers`
/** Capture one stdio server's startup output. */
export const MCP_DIAGNOSE_PATH = `${BASE}/mcp/diagnose`
/** Read the retained connection-state timeline of the MCP fleet. */
export const MCP_STATUS_LOG_PATH = `${BASE}/mcp/status-log`
/** Read every DEV mark. */
export const DEV_TARGETS_PATH = `${BASE}/dev-targets`
/** Add or remove one DEV mark. */
export const DEV_TARGET_SET_PATH = `${BASE}/dev-target/set`
/** The tool-group collection. */
export const TOOL_GROUPS_PATH = `${BASE}/tool-groups`
/** Create or rename one tool group. */
export const TOOL_GROUP_SAVE_PATH = `${BASE}/tool-group/save`
/** Delete one tool group. */
export const TOOL_GROUP_DELETE_PATH = `${BASE}/tool-group/delete`
/** Move one tool to a group. */
export const TOOL_GROUP_ASSIGN_PATH = `${BASE}/tool-group/assign`
/** Delete or clear one or more persisted configuration issues. */
export const CONFIG_ISSUE_DELETE_PATH = `${BASE}/config-issue/delete`

/** Read cap: a skill is a document, and an 8 MB body is already generous. */
const MAX_BODY_BYTES = 4_000_000

/** Host services the new routes need beyond the policy controller. */
export interface ToolManagerRouteDeps {
  protection: () => { config?: ProtectionConfig; status: ProtectionStatusInfo }
  groups: ToolGroupStore
  /** Connection-state history recorded at the Host; absent in checks that only mount routes. */
  statusLog?: McpStatusLog
}

/** Build the complete Other tools answer from the current services. */
function otherToolsPayload(
  ctx: HostContext,
  policy: McpPolicyController,
  deps: ToolManagerRouteDeps,
): OtherToolsResult {
  const collected = collectOtherTools(ctx)
  const protection = deps.protection()
  const document = deps.groups.current()
  const status = deps.groups.status()
  const tools = collected.tools.map((tool) =>
    enrichTool(tool, document, protection.config, policy.denyMode() === 'restrictable'),
  )
  if (!tools.some((tool) => tool.name === 'run_code')) tools.push(runCodeTool(protection.config))
  const groups = buildToolGroups(
    document,
    policy.current(),
    protection.config,
    tools.map((tool) => tool.name),
  )
  const issues = toolGroupIssues(
    document,
    policy.current(),
    tools.map((tool) => tool.name),
    { groupsReadable: status.readable, toolsComplete: collected.complete },
  )
  const applyError = policy.applyError()
  return {
    tools,
    warnings: [...collected.warnings, ...status.warnings],
    complete: collected.complete,
    groups,
    assignments: { ...document.assignments },
    ...(protection.status.error === undefined ? {} : { protection: protection.status }),
    issues,
    denyMode: policy.denyMode(),
    ...(applyError === undefined ? {} : { applyError }),
  }
}

/** Refuse group/test/injection writes while the protection document is unusable. */
function assertProtectionWritable(deps: ToolManagerRouteDeps): void {
  const status = deps.protection().status
  if (status.error !== undefined) throw new Error(`保护配置不可用：${status.error}`)
}

/** Answer with JSON and no caching. */
function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

/** Read a bounded JSON body; undefined when it is absent, oversized, or not JSON. */
async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = chunk as Buffer
    size += buffer.byteLength
    if (size > MAX_BODY_BYTES) {
      req.resume()
      return undefined
    }
    chunks.push(buffer)
  }
  if (size === 0) return undefined
  try {
    return JSON.parse(Buffer.concat(chunks, size).toString('utf8'))
  } catch {
    return undefined
  }
}

/** A short, user-facing message that never leaks a stack. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Read a string field from an unknown request body. */
function stringOf(body: unknown, key: string): string | undefined {
  if (typeof body !== 'object' || body === null) return undefined
  const value = Reflect.get(body, key)
  return typeof value === 'string' ? value : undefined
}

/** Read a boolean field from an unknown request body. */
function booleanOf(body: unknown, key: string): boolean | undefined {
  if (typeof body !== 'object' || body === null) return undefined
  const value = Reflect.get(body, key)
  return typeof value === 'boolean' ? value : undefined
}

/** Whether an unknown request body carries a key at all. */
function hasField(body: unknown, key: string): boolean {
  return typeof body === 'object' && body !== null && Object.hasOwn(body, key)
}

/** Read a finite number field from an unknown request body. */
function numberOf(body: unknown, key: string): number | undefined {
  if (typeof body !== 'object' || body === null) return undefined
  const value = Reflect.get(body, key)
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** Register every dsh-tool-manage route on the Host web server. */
export function attachToolManagerRoutes(
  ctx: HostContext,
  policy: McpPolicyController,
  devStore: DevTargetStore,
  deps: ToolManagerRouteDeps,
): void {
  ctx.inject(['webServer'], (child) => {
    const register = (path: string, handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>): void => {
      child.effect(
        () =>
          child.webServer.register({
            kind: 'exact',
            path,
            auth: 'required',
            handler: async (req, res) => {
              try {
                await handler(req, res)
              } catch (error) {
                sendJson(res, 400, { ok: false, error: messageOf(error) })
              }
            },
          }),
        `dsh-tool-manage: ${path}`,
      )
    }

    const requirePost = (req: IncomingMessage, res: ServerResponse): boolean => {
      if (req.method === 'POST') return true
      res.statusCode = 405
      res.setHeader('allow', 'POST')
      res.end()
      return false
    }
    const requireGet = (req: IncomingMessage, res: ServerResponse): boolean => {
      if (req.method === 'GET') return true
      res.statusCode = 405
      res.setHeader('allow', 'GET')
      res.end()
      return false
    }

    register(SKILLS_PATH, async (req, res) => {
      if (!requireGet(req, res)) return
      const roots = await allSkillRoots()
      const result = await listSkills(skillRegistryOf(ctx), roots)
      const complete = result.complete
      const issues = skillIssues(
        policy.current(),
        result.skills.map((skill) => skill.name),
        complete,
      )
      sendJson(res, 200, { ok: true, ...result, complete, issues })
    })

    register(SKILL_ROOTS_PATH, async (req, res) => {
      if (req.method === 'GET') {
        const roots = await allSkillRoots()
        sendJson(res, 200, {
          ok: true,
          roots,
          directories: roots.filter((root) => root.custom === true).map((root) => root.path),
        })
        return
      }
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.setHeader('allow', 'GET, POST')
        res.end()
        return
      }
      const body = await readJson(req)
      const directories = typeof body === 'object' && body !== null ? Reflect.get(body, 'directories') : undefined
      await saveCustomSkillDirectories(directories)
      sendJson(res, 200, { ok: true, roots: await allSkillRoots() })
    })

    register(SKILL_RESOURCE_PATH, async (req, res) => {
      if (!requirePost(req, res)) return
      const body = await readJson(req)
      const path = stringOf(body, 'path')
      const resource = stringOf(body, 'resource')
      if (path === undefined || resource === undefined) {
        sendJson(res, 400, { ok: false, error: '缺少 path / resource' })
        return
      }
      sendJson(res, 200, {
        ok: true,
        resource: await readSkillResource(skillRegistryOf(ctx), path, resource, await allSkillRoots()),
      })
    })

    register(SKILL_READ_PATH, async (req, res) => {
      if (!requirePost(req, res)) return
      const body = await readJson(req)
      const path = stringOf(body, 'path')
      const name = stringOf(body, 'name')
      if (path === undefined && name === undefined) {
        sendJson(res, 400, { ok: false, error: '缺少 path / name' })
        return
      }
      sendJson(res, 200, {
        ok: true,
        skill:
          path === undefined
            ? await readRuntimeSkillDocument(skillRegistryOf(ctx), name ?? '')
            : await readSkillDocument(skillRegistryOf(ctx), path, await allSkillRoots()),
      })
    })

    register(SKILL_SAVE_PATH, async (req, res) => {
      if (!requirePost(req, res)) return
      const body = await readJson(req)
      if (typeof body !== 'object' || body === null) {
        sendJson(res, 400, { ok: false, error: '请求体无效' })
        return
      }
      const path = stringOf(body, 'path')
      if (path === undefined) {
        sendJson(res, 400, { ok: false, error: '缺少 path' })
        return
      }
      const content = stringOf(body, 'content')
      const fields = Reflect.get(body, 'fields')
      const bodyText = stringOf(body, 'body')
      const skill = await saveSkillDocument(
        skillRegistryOf(ctx),
        fields === undefined
          ? { path, ...(content === undefined ? {} : { content }) }
          : {
              path,
              fields: fields as {
                name: string
                description: string
                whenToUse: string
                disableModelInvocation: boolean
                userInvocable: boolean
              },
              body: bodyText ?? '',
            },
        await allSkillRoots(),
      )
      sendJson(res, 200, { ok: true, skill })
    })

    register(SKILL_CREATE_PATH, async (req, res) => {
      if (!requirePost(req, res)) return
      const body = await readJson(req)
      if (typeof body !== 'object' || body === null) {
        sendJson(res, 400, { ok: false, error: '请求体无效' })
        return
      }
      const rootKey = stringOf(body, 'rootKey')
      const name = stringOf(body, 'name')
      const description = stringOf(body, 'description')
      if (rootKey === undefined || name === undefined || description === undefined) {
        sendJson(res, 400, { ok: false, error: '缺少 rootKey / name / description' })
        return
      }
      const whenToUse = stringOf(body, 'whenToUse')
      const bodyText = stringOf(body, 'body')
      const skill = await createSkillDocument(
        skillRegistryOf(ctx),
        {
          rootKey,
          name,
          description,
          ...(whenToUse === undefined ? {} : { whenToUse }),
          ...(bodyText === undefined ? {} : { body: bodyText }),
          disableModelInvocation: Reflect.get(body, 'disableModelInvocation') === true,
          userInvocable: Reflect.get(body, 'userInvocable') !== false,
        },
        await allSkillRoots(),
      )
      sendJson(res, 200, { ok: true, skill })
    })

    register(SKILL_DELETE_PATH, async (req, res) => {
      if (!requirePost(req, res)) return
      const body = await readJson(req)
      const path = stringOf(body, 'path')
      if (path === undefined) {
        sendJson(res, 400, { ok: false, error: '缺少 path' })
        return
      }
      await deleteSkillDocument(path, await allSkillRoots())
      sendJson(res, 200, { ok: true })
    })

    register(VARIABLES_PATH, async (req, res) => {
      if (!requireGet(req, res)) return
      sendJson(res, 200, { ok: true, ...(await listVariables(ctx, 'human')) })
    })

    register(VARIABLE_SAVE_PATH, async (req, res) => {
      if (!requirePost(req, res)) return
      const body = await readJson(req)
      const name = stringOf(body, 'name')
      if (name === undefined) {
        sendJson(res, 400, { ok: false, error: '缺少 name' })
        return
      }
      const record = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}
      const variable = await saveVariable(
        ctx,
        {
          name,
          ...(stringOf(body, 'label') === undefined ? {} : { label: stringOf(body, 'label') }),
          ...(stringOf(body, 'description') === undefined ? {} : { description: stringOf(body, 'description') }),
          ...(stringOf(body, 'value') === undefined ? {} : { value: stringOf(body, 'value') }),
          ...(record['permissions'] === undefined
            ? {}
            : { permissions: record['permissions'] as Parameters<typeof saveVariable>[1]['permissions'] }),
        },
        'human',
      )
      sendJson(res, 200, { ok: true, variable })
    })

    register(VARIABLE_DELETE_PATH, async (req, res) => {
      if (!requirePost(req, res)) return
      const body = await readJson(req)
      const name = stringOf(body, 'name')
      if (name === undefined) {
        sendJson(res, 400, { ok: false, error: '缺少 name' })
        return
      }
      await deleteVariable(ctx, name, 'human')
      sendJson(res, 200, { ok: true })
    })

    register(ISSUES_PATH, async (req, res) => {
      if (!requireGet(req, res)) return
      sendJson(res, 200, { ok: true, ...(await listIssues()) })
    })

    register(ISSUE_STATUS_PATH, async (req, res) => {
      if (!requirePost(req, res)) return
      const body = await readJson(req)
      const id = stringOf(body, 'id')
      const status = stringOf(body, 'status')
      if (id === undefined || status === undefined) {
        sendJson(res, 400, { ok: false, error: '缺少 id / status' })
        return
      }
      const issue = await setIssueStatus(id, status as IssueStatus)
      sendJson(res, 200, { ok: true, issue })
    })

    register(ISSUE_STATUS_BATCH_PATH, async (req, res) => {
      if (!requirePost(req, res)) return
      const body = await readJson(req)
      const ids = typeof body === 'object' && body !== null ? Reflect.get(body, 'ids') : undefined
      const status = stringOf(body, 'status')
      if (!Array.isArray(ids) || status === undefined) {
        sendJson(res, 400, { ok: false, error: '缺少 ids / status' })
        return
      }
      const result = await setIssueStatuses(ids as string[], status as IssueStatus)
      sendJson(res, 200, { ok: true, issues: result.issues, missing: result.missing })
    })

    register(ISSUE_SEVERITY_PATH, async (req, res) => {
      if (!requirePost(req, res)) return
      const body = await readJson(req)
      const id = stringOf(body, 'id')
      const severity = stringOf(body, 'severity')
      if (id === undefined || severity === undefined) {
        sendJson(res, 400, { ok: false, error: '缺少 id / severity' })
        return
      }
      const issue = await setIssueSeverity(id, severity as IssueSeverity)
      sendJson(res, 200, { ok: true, issue })
    })

    register(ISSUE_KIND_PATH, async (req, res) => {
      if (!requirePost(req, res)) return
      const body = await readJson(req)
      const id = stringOf(body, 'id')
      const kind = stringOf(body, 'kind')
      if (id === undefined || kind === undefined) {
        sendJson(res, 400, { ok: false, error: '缺少 id / kind' })
        return
      }
      const issue = await setIssueKind(id, kind as IssueTargetKind)
      sendJson(res, 200, { ok: true, issue })
    })

    register(ISSUE_COUNTS_PATH, async (req, res) => {
      if (!requireGet(req, res)) return
      sendJson(res, 200, { ok: true, counts: await countIssues() })
    })

    register(MCP_SERVERS_PATH, async (req, res) => {
      if (!requireGet(req, res)) return
      const result = listMcpServers(ctx)
      const document = deps.groups.current()
      const servers = result.servers.map((server) => {
        const description = mcpDescriptionOf(document, server.name)
        return description === undefined ? server : { ...server, description }
      })
      const issues = mcpIssues(
        policy.current(),
        result.servers.map((server) => server.name),
        result.complete,
      )
      sendJson(res, 200, { ok: true, ...result, servers, issues })
    })

    register(MCP_DESCRIPTION_PATH, async (req, res) => {
      if (!requirePost(req, res)) return
      const body = await readJson(req)
      const name = stringOf(body, 'name')
      const description = stringOf(body, 'description')
      if (name === undefined || description === undefined) {
        sendJson(res, 400, { ok: false, error: '缺少 name / description' })
        return
      }
      const saved = await deps.groups.saveMcpDescription(name, description)
      sendJson(res, 200, { ok: true, ...(saved === undefined ? {} : { description: saved }) })
    })

    register(MCP_DIAGNOSE_PATH, async (req, res) => {
      if (!requirePost(req, res)) return
      const body = await readJson(req)
      const name = stringOf(body, 'name')
      if (name === undefined) {
        sendJson(res, 400, { ok: false, error: '缺少 name' })
        return
      }
      const windowMs = numberOf(body, 'windowMs')
      if (windowMs !== undefined && (windowMs < 0 || windowMs > MAX_DIAGNOSE_WINDOW_MS * 4)) {
        sendJson(res, 400, { ok: false, error: 'windowMs 超出范围' })
        return
      }
      sendJson(res, 200, { ok: true, result: await diagnoseMcpServer(ctx, name, { windowMs }) })
    })

    register(MCP_STATUS_LOG_PATH, async (req, res) => {
      if (!requireGet(req, res)) return
      sendJson(res, 200, { ok: true, servers: deps.statusLog?.read() ?? {} })
    })

    register(DEV_TARGETS_PATH, async (req, res) => {
      if (!requireGet(req, res)) return
      sendJson(res, 200, { ok: true, ...devStore.list() })
    })

    register(DEV_TARGET_SET_PATH, async (req, res) => {
      if (!requirePost(req, res)) return
      const body = await readJson(req)
      const kind = stringOf(body, 'kind')
      const name = stringOf(body, 'name')
      const enabled = typeof body === 'object' && body !== null ? Reflect.get(body, 'enabled') : undefined
      if (kind === undefined || name === undefined || typeof enabled !== 'boolean') {
        sendJson(res, 400, { ok: false, error: '缺少 kind / name / enabled' })
        return
      }
      const protection = deps.protection()
      if (protection.status.error !== undefined) throw new Error(`保护配置不可用：${protection.status.error}`)
      if (kind === 'tool-group') {
        if (!hasToolGroup(deps.groups.current(), name)) throw new Error('分组不存在')
        const locked = name === 'default' || protection.config?.groups[name]?.locked.includes('groupTest') === true
        if (locked) throw new Error('该分组受保护，不能开启组级测试模式')
      }
      if (kind === 'tool') {
        const locked = protection.config?.tools[name]?.locked ?? []
        if (name === 'run_code' || locked.includes('toolTest')) {
          throw new Error('该工具受保护，不能开启测试模式')
        }
      }
      const result = await devStore.set(kind as DevTargetKind, name, enabled)
      sendJson(res, 200, { ok: true, ...result })
    })

    register(ISSUE_SETTINGS_PATH, async (req, res) => {
      if (req.method === 'GET') {
        const read = await readIssueSettings()
        sendJson(res, 200, {
          ok: true,
          promptTemplate: read.settings.promptTemplate,
          defaultTemplate: DEFAULT_ISSUE_PROMPT_TEMPLATE,
          allowMcpDelete: read.settings.allowMcpDelete,
          warnings: read.warnings,
          ...(read.writeBlocked ? { writeBlocked: true } : {}),
        })
        return
      }
      if (!requirePost(req, res)) return
      const body = await readJson(req)
      const promptTemplate = stringOf(body, 'promptTemplate')
      const allowMcpDelete = booleanOf(body, 'allowMcpDelete')
      if (hasField(body, 'promptTemplate') && promptTemplate === undefined) {
        sendJson(res, 400, { ok: false, error: 'promptTemplate 必须是字符串' })
        return
      }
      if (hasField(body, 'allowMcpDelete') && allowMcpDelete === undefined) {
        sendJson(res, 400, { ok: false, error: 'allowMcpDelete 必须是布尔值' })
        return
      }
      if (promptTemplate === undefined && allowMcpDelete === undefined) {
        sendJson(res, 400, { ok: false, error: '缺少 promptTemplate 或 allowMcpDelete' })
        return
      }
      const settings = await updateIssueSettings({
        ...(promptTemplate === undefined ? {} : { promptTemplate }),
        ...(allowMcpDelete === undefined ? {} : { allowMcpDelete }),
      })
      sendJson(res, 200, {
        ok: true,
        promptTemplate: settings.promptTemplate,
        allowMcpDelete: settings.allowMcpDelete,
      })
    })

    register(DESCRIPTION_SETTINGS_PATH, async (req, res) => {
      if (req.method === 'GET') {
        const read = await readDescriptionSettings()
        sendJson(res, 200, {
          ok: true,
          promptTemplate: read.settings.promptTemplate,
          defaultTemplate: DEFAULT_DESCRIPTION_PROMPT_TEMPLATE,
          warnings: read.warnings,
          ...(read.writeBlocked ? { writeBlocked: true } : {}),
        })
        return
      }
      if (!requirePost(req, res)) return
      const body = await readJson(req)
      const promptTemplate = stringOf(body, 'promptTemplate')
      if (promptTemplate === undefined) {
        sendJson(res, 400, { ok: false, error: '缺少 promptTemplate' })
        return
      }
      const settings = await saveDescriptionSettings(promptTemplate)
      sendJson(res, 200, { ok: true, promptTemplate: settings.promptTemplate })
    })

    register(DESCRIPTION_GENERATE_PATH, async (req, res) => {
      if (!requirePost(req, res)) return
      const body = await readJson(req)
      const kind = stringOf(body, 'kind')
      const id = stringOf(body, 'id')?.trim()
      if ((kind !== 'tool-group' && kind !== 'mcp') || id === undefined || id === '') {
        sendJson(res, 400, { ok: false, error: '缺少 kind / id' })
        return
      }
      let targetName: string
      let toolLines: { name: string; description: string }[]
      if (kind === 'mcp') {
        if (!MCP_SERVER_NAME.test(id)) throw new Error('MCP 服务名无效')
        targetName = id
        toolLines = mcpServerTools(ctx, id).map((tool) => ({ name: tool.name, description: tool.description }))
      } else {
        if (!hasToolGroup(deps.groups.current(), id)) throw new Error('分组不存在')
        targetName = id === 'default' ? '默认分组' : (groupNameOf(deps.groups.current(), id) ?? '默认分组')
        toolLines = otherToolsPayload(ctx, policy, deps)
          .tools.filter((tool) => tool.group === id)
          .map((tool) => ({ name: tool.name, description: tool.description }))
      }
      if (toolLines.length === 0) throw new Error('该目标下没有可用工具，无法生成描述')
      const settings = await readDescriptionSettings()
      const prompt = renderDescriptionPrompt(settings.settings.promptTemplate, { name: targetName, tools: toolLines })
      const controller = new AbortController()
      res.on('close', () => {
        if (!res.writableEnded) controller.abort()
      })
      const result = await generateDescription(ctx, prompt, { signal: controller.signal })
      sendJson(res, 200, { ok: true, text: result.text, truncated: result.truncated })
    })

    register(PRESETS_PATH, async (req, res) => {
      if (!requireGet(req, res)) return
      const presets = ctx.get('agentPresets') as HostContext['agentPresets']
      const list = (await presets?.list()) ?? []
      const defaultId = presets?.defaultId
      sendJson(res, 200, {
        ok: true,
        presets: list.map((preset) => ({ ...preset, isDefault: preset.id === defaultId })),
        ...(defaultId === undefined ? {} : { defaultId }),
      })
    })

    register(POLICY_PATH, async (req, res) => {
      if (req.method === 'GET') {
        const status = policy.status()
        const applyError = policy.applyError()
        const protection = deps.protection().status
        sendJson(res, 200, {
          ok: true,
          policy: policy.current(),
          ...(Object.keys(status).length === 0 ? {} : { status }),
          ...(applyError === undefined ? {} : { applyError }),
          ...(protection.error === undefined ? {} : { protection }),
        })
        return
      }
      if (req.method !== 'PUT') {
        res.statusCode = 405
        res.setHeader('allow', 'GET, PUT')
        res.end()
        return
      }
      assertProtectionWritable(deps)
      const body = await readJson(req)
      if (typeof body !== 'object' || body === null) {
        sendJson(res, 400, { ok: false, error: '请求体无效' })
        return
      }
      sendJson(res, 200, { ok: true, policy: await policy.save(Reflect.get(body, 'policy')) })
    })

    register(MCP_TOOLS_PATH, async (req, res) => {
      if (!requireGet(req, res)) return
      sendJson(res, 200, { ok: true, ...groupMcpTools(toolDefinitions(ctx.get('tools'))) })
    })
    register(OTHER_TOOLS_PATH, async (req, res) => {
      if (!requireGet(req, res)) return
      sendJson(res, 200, { ok: true, ...otherToolsPayload(ctx, policy, deps) })
    })

    register(TOOL_GROUPS_PATH, async (req, res) => {
      if (!requireGet(req, res)) return
      const payload = otherToolsPayload(ctx, policy, deps)
      sendJson(res, 200, {
        ok: true,
        groups: payload.groups,
        assignments: payload.assignments,
        ...(payload.protection === undefined ? {} : { protection: payload.protection }),
        issues: payload.issues,
        warnings: payload.warnings,
        denyMode: payload.denyMode,
      })
    })

    register(TOOL_GROUP_SAVE_PATH, async (req, res) => {
      if (!requirePost(req, res)) return
      assertProtectionWritable(deps)
      const body = await readJson(req)
      const name = stringOf(body, 'name')
      const id = stringOf(body, 'id')
      const description = stringOf(body, 'description')
      if (id === undefined) {
        if (name === undefined) {
          sendJson(res, 400, { ok: false, error: '缺少 name' })
          return
        }
        await deps.groups.createGroup(name, description)
      } else {
        if (name === undefined && description === undefined) {
          sendJson(res, 400, { ok: false, error: '缺少 name 或 description' })
          return
        }
        await deps.groups.saveGroup(id, {
          ...(name === undefined ? {} : { name }),
          ...(description === undefined ? {} : { description }),
        })
      }
      policy.reapply()
      sendJson(res, 200, { ok: true, ...otherToolsPayload(ctx, policy, deps) })
    })

    register(TOOL_GROUP_DELETE_PATH, async (req, res) => {
      if (!requirePost(req, res)) return
      assertProtectionWritable(deps)
      const body = await readJson(req)
      const id = stringOf(body, 'id')
      if (id === undefined) {
        sendJson(res, 400, { ok: false, error: '缺少 id' })
        return
      }
      await deps.groups.deleteGroup(id)
      const next = { ...policy.current(), toolGroups: { ...policy.current().toolGroups } }
      if (Object.hasOwn(next.toolGroups, id)) {
        delete next.toolGroups[id]
        await policy.save(next)
      } else {
        policy.reapply()
      }
      if (devStore.list().targets.some((target) => target.kind === 'tool-group' && target.name === id)) {
        try {
          await devStore.set('tool-group', id, false)
        } catch {
          // The group is already gone; a failed mark cleanup must not undo it.
        }
      }
      sendJson(res, 200, { ok: true, ...otherToolsPayload(ctx, policy, deps) })
    })

    register(TOOL_GROUP_ASSIGN_PATH, async (req, res) => {
      if (!requirePost(req, res)) return
      assertProtectionWritable(deps)
      const body = await readJson(req)
      const tool = stringOf(body, 'tool')
      const rawTools = typeof body === 'object' && body !== null ? Reflect.get(body, 'tools') : undefined
      const tools = Array.isArray(rawTools)
        ? rawTools.filter((entry): entry is string => typeof entry === 'string')
        : tool === undefined
          ? []
          : [tool]
      const group = stringOf(body, 'group')
      if (tools.length === 0 || group === undefined) {
        sendJson(res, 400, { ok: false, error: '缺少 tool(s) / group' })
        return
      }
      const known = new Set(collectOtherTools(ctx).tools.map((entry) => entry.name))
      await deps.groups.assignTools(tools.slice(0, 200), group, known)
      policy.reapply()
      sendJson(res, 200, { ok: true, ...otherToolsPayload(ctx, policy, deps) })
    })

    register(CONFIG_ISSUE_DELETE_PATH, async (req, res) => {
      if (!requirePost(req, res)) return
      assertProtectionWritable(deps)
      const body = await readJson(req)
      const source = stringOf(body, 'source')
      const rawItems = typeof body === 'object' && body !== null ? Reflect.get(body, 'items') : undefined
      if ((source !== 'mcp' && source !== 'skill' && source !== 'tool-group') || !Array.isArray(rawItems)) {
        sendJson(res, 400, { ok: false, error: '缺少 source / items' })
        return
      }
      const items = rawItems
        .filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
        .slice(0, 200)
      const payload = otherToolsPayload(ctx, policy, deps)
      const next = {
        ...policy.current(),
        mcp: { ...policy.current().mcp },
        skillInjection: { ...policy.current().skillInjection },
        toolGroups: { ...policy.current().toolGroups },
      }
      let deleted = 0
      let skipped = 0
      let policyChanged = false
      for (const item of items) {
        const owner = typeof item['owner'] === 'string' ? item['owner'] : undefined
        const name = typeof item['name'] === 'string' ? item['name'] : undefined
        if (owner === undefined || name === undefined) {
          skipped++
          continue
        }
        const issue = payload.issues.find(
          (candidate) => candidate.source === source && candidate.owner === owner && candidate.name === name,
        )
        if (issue === undefined) {
          skipped++
          continue
        }
        if (source === 'tool-group') {
          if (issue.owner === issue.name) {
            if (issue.kind !== 'invalid') {
              skipped++
              continue
            }
            delete next.toolGroups[issue.owner]
            policyChanged = true
            deleted++
          } else {
            await deps.groups.clearAssignment(issue.name)
            deleted++
          }
          continue
        }
        if (issue.kind !== 'invalid') {
          skipped++
          continue
        }
        if (source === 'mcp') {
          delete next.mcp[issue.owner]
          policyChanged = true
          deleted++
        } else {
          delete next.skillInjection[issue.owner]
          policyChanged = true
          deleted++
        }
      }
      if (policyChanged) await policy.save(next)
      else policy.reapply()
      sendJson(res, 200, { ok: true, deleted, skipped })
    })
  })
}
