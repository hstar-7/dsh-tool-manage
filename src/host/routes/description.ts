/**
 * Description settings and generation routes.
 */
import { DEFAULT_DESCRIPTION_PROMPT_TEMPLATE, renderDescriptionPrompt } from '../../shared/description-prompt.ts'
import { MCP_SERVER_NAME } from '../../shared/mcp.ts'
import type { HostContext } from '../context.ts'
import { generateDescription } from '../description.ts'
import { readDescriptionSettings, saveDescriptionSettings } from '../description-settings.ts'
import { mcpServerTools } from '../mcp-config.ts'
import type { McpPolicyController } from '../policy/index.ts'
import { groupNameOf, hasToolGroup } from '../groups/index.ts'
import { readJson, requirePost, sendJson, stringOf, type RouteRegister, type ToolManagerRouteDeps } from './http.ts'
import { otherToolsPayload } from './payload.ts'
import { DESCRIPTION_GENERATE_PATH, DESCRIPTION_SETTINGS_PATH } from './paths.ts'

/** Register every description route. */
export function registerDescriptionRoutes(
  register: RouteRegister,
  ctx: HostContext,
  policy: McpPolicyController,
  deps: ToolManagerRouteDeps,
): void {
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
}
