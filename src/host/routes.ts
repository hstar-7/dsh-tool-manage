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
import type { IssueSeverity, IssueStatus } from '../shared/issues.js'
import type { DevTargetKind } from '../shared/dev.js'
import { DEFAULT_ISSUE_PROMPT_TEMPLATE } from '../shared/issue-prompt.js'
import type { HostContext } from './context.js'
import type { McpPolicyController } from './policy.js'
import { countIssues, listIssues, setIssueSeverity, setIssueStatus, setIssueStatuses } from './issues.js'
import { readIssueSettings, saveIssueSettings } from './issue-settings.js'
import { listMcpServers } from './mcp-config.js'
import type { DevTargetStore } from './dev-targets.js'
import {
  createSkillDocument,
  deleteSkillDocument,
  listSkills,
  readSkillDocument,
  readSkillResource,
  saveSkillDocument,
  skillRegistryOf,
} from './skills.js'
import { groupMcpTools } from './mcp-tools.js'
import { collectOtherTools } from './other-tools.js'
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
/** Status counts for the panel tab badge. */
export const ISSUE_COUNTS_PATH = `${BASE}/issue/counts`
/** Read or replace the prompt template. */
export const ISSUE_SETTINGS_PATH = `${BASE}/issue/settings`
/** List configured, registered, and retained MCP servers. */
export const MCP_SERVERS_PATH = `${BASE}/mcp/servers`
/** Read every DEV mark. */
export const DEV_TARGETS_PATH = `${BASE}/dev-targets`
/** Add or remove one DEV mark. */
export const DEV_TARGET_SET_PATH = `${BASE}/dev-target/set`

/** Read cap: a skill is a document, and an 8 MB body is already generous. */
const MAX_BODY_BYTES = 4_000_000

/** The tools service face this route reads. */
interface ToolsFace {
  definitions(): readonly {
    name: string
    description: string
    parameters: Record<string, unknown>
  }[]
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

/** Register every dsh-tool-manage route on the Host web server. */
export function attachToolManagerRoutes(ctx: HostContext, policy: McpPolicyController, devStore: DevTargetStore): void {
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
      sendJson(res, 200, { ok: true, ...(await listSkills(skillRegistryOf(ctx), roots)) })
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
      if (path === undefined) {
        sendJson(res, 400, { ok: false, error: '缺少 path' })
        return
      }
      sendJson(res, 200, {
        ok: true,
        skill: await readSkillDocument(skillRegistryOf(ctx), path, await allSkillRoots()),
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

    register(ISSUE_COUNTS_PATH, async (req, res) => {
      if (!requireGet(req, res)) return
      sendJson(res, 200, { ok: true, counts: await countIssues() })
    })

    register(MCP_SERVERS_PATH, async (req, res) => {
      if (!requireGet(req, res)) return
      sendJson(res, 200, { ok: true, ...listMcpServers(ctx) })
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
      const settings = await saveIssueSettings(promptTemplate)
      sendJson(res, 200, { ok: true, promptTemplate: settings.promptTemplate })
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
        sendJson(res, 200, {
          ok: true,
          policy: policy.current(),
          ...(Object.keys(status).length === 0 ? {} : { status }),
        })
        return
      }
      if (req.method !== 'PUT') {
        res.statusCode = 405
        res.setHeader('allow', 'GET, PUT')
        res.end()
        return
      }
      const body = await readJson(req)
      if (typeof body !== 'object' || body === null) {
        sendJson(res, 400, { ok: false, error: '请求体无效' })
        return
      }
      sendJson(res, 200, { ok: true, policy: await policy.save(Reflect.get(body, 'policy')) })
    })

    register(MCP_TOOLS_PATH, async (req, res) => {
      if (!requireGet(req, res)) return
      const value = ctx.get('tools')
      const tools =
        typeof value === 'object' && value !== null && typeof Reflect.get(value, 'definitions') === 'function'
          ? (value as ToolsFace)
          : undefined
      sendJson(res, 200, { ok: true, ...groupMcpTools(tools?.definitions() ?? []) })
    })
    register(OTHER_TOOLS_PATH, async (req, res) => {
      if (!requireGet(req, res)) return
      const { tools, warnings } = collectOtherTools(ctx)
      sendJson(res, 200, { ok: true, tools, warnings })
    })
  })
}
