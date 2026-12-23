/**
 * MCP server, preset, policy, and MCP-tool metadata routes.
 */
import { mcpIssues } from '../config-health.ts'
import type { HostContext } from '../context.ts'
import { listMcpServers } from '../mcp-config.ts'
import { MAX_DIAGNOSE_WINDOW_MS, diagnoseMcpServer } from '../mcp-diagnose.ts'
import { groupMcpTools } from '../mcp-tools.ts'
import type { McpPolicyController } from '../policy/index.ts'
import { toolDefinitions } from '../tool-registry.ts'
import { mcpDescriptionOf } from '../groups/index.ts'
import {
  numberOf,
  readJson,
  requireGet,
  requirePost,
  sendJson,
  stringOf,
  type RouteRegister,
  type ToolManagerRouteDeps,
} from './http.ts'
import { assertProtectionWritable } from './payload.ts'
import {
  MCP_DESCRIPTION_PATH,
  MCP_DIAGNOSE_PATH,
  MCP_SERVERS_PATH,
  MCP_STATUS_LOG_PATH,
  MCP_TOOLS_PATH,
  POLICY_PATH,
  PRESETS_PATH,
} from './paths.ts'

/** Register every MCP, preset, policy, and MCP-tool route. */
export function registerMcpRoutes(
  register: RouteRegister,
  ctx: HostContext,
  policy: McpPolicyController,
  deps: ToolManagerRouteDeps,
): void {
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
}
