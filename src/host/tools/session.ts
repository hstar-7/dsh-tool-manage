/**
 * `session_visibility_manage` actions and text rendering.
 */
import type { VisibilityAgent } from '../sessions/index.ts'
import {
  readEnum,
  renderJson,
  requireEnum,
  requireString,
  ToolError,
  type ToolRunContextFace,
  type ToolTextBlock,
} from '../tool-kit.ts'
import { argsRecord } from './schemas.ts'
import { arrayOf, recordOf, type ToolManagerToolDeps } from './shared.ts'

const SESSION_ACTIONS = ['catalog', 'browse', 'load', 'load_tool'] as const
const SESSION_FORMATS = ['text', 'json'] as const
type SessionFormat = (typeof SESSION_FORMATS)[number]

/** Render one session visibility result as compact model-facing text. */
function renderSessionText(action: string, value: unknown): string {
  const record = recordOf(value)
  if (action === 'catalog') {
    const groups = arrayOf(record['groups'])
    if (groups.length === 0) return '（没有按需隐藏的工具组）'
    const lines = [`按需隐藏的工具组（共 ${String(groups.length)} 组）：`]
    for (const group of groups) {
      const id = typeof group['id'] === 'string' ? group['id'] : ''
      const name = typeof group['name'] === 'string' ? group['name'] : id
      const description =
        typeof group['description'] === 'string' && group['description'] !== '' ? `；${group['description']}` : ''
      lines.push(
        `- ${name === id ? name : `${name}（${id}）`}：${String(group['toolCount'] ?? 0)} 个工具${description}`,
      )
    }
    return lines.join('\n')
  }
  if (action === 'browse') {
    const groupId = typeof record['groupId'] === 'string' ? record['groupId'] : ''
    const name = typeof record['name'] === 'string' ? record['name'] : groupId
    const description =
      typeof record['description'] === 'string' && record['description'] !== ''
        ? `\n描述：${record['description']}`
        : ''
    const tools = arrayOf(record['tools'])
    const lines = [
      `工具组 ${name === groupId ? name : `${name}（${groupId}）`}` +
        `（${typeof record['visibility'] === 'string' ? record['visibility'] : ''}）${description}`,
    ]
    if (tools.length === 0) lines.push('（组内没有工具）')
    for (const tool of tools) {
      const toolName = typeof tool['name'] === 'string' ? tool['name'] : ''
      const toolDescription = typeof tool['description'] === 'string' ? tool['description'] : ''
      lines.push(
        `- ${toolName}（${tool['visible'] === true ? '可见' : '隐藏'}）${toolDescription === '' ? '' : `：${toolDescription}`}` +
          `${tool['descriptionTruncated'] === true ? '（已截断）' : ''}`,
      )
    }
    return lines.join('\n')
  }
  if (action === 'load') {
    if (record['alreadyVisible'] === true) {
      return `工具组 ${typeof record['groupId'] === 'string' ? record['groupId'] : ''} 当前已完全可见。`
    }
    const groups = Array.isArray(record['unlockedGroups'])
      ? record['unlockedGroups'].filter((item): item is string => typeof item === 'string')
      : []
    return `已加载工具组 ${typeof record['groupId'] === 'string' ? record['groupId'] : ''}。\n当前已加载组：${groups.length === 0 ? '（无）' : groups.join(', ')}`
  }
  if (action === 'load_tool') {
    if (record['alreadyVisible'] === true) {
      return `工具 ${typeof record['tool'] === 'string' ? record['tool'] : ''} 当前已可见。`
    }
    const tools = Array.isArray(record['unlockedTools'])
      ? record['unlockedTools'].filter((item): item is string => typeof item === 'string')
      : []
    return `已加载工具 ${typeof record['tool'] === 'string' ? record['tool'] : ''}。\n当前已加载工具：${tools.length === 0 ? '（无）' : tools.join(', ')}`
  }
  return JSON.stringify(value, null, 2)
}

/** Render one session visibility result in the requested format. */
export function renderSessionResult(args: unknown, value: unknown): ToolTextBlock[] {
  let format: SessionFormat = 'text'
  let action = ''
  try {
    const record = argsRecord(args)
    format = readEnum(record, 'format', SESSION_FORMATS) ?? 'text'
    action = typeof record['action'] === 'string' ? record['action'] : ''
  } catch {
    // The action already validated its own arguments; rendering defaults to text.
  }
  if (format === 'json') return renderJson(value)
  return [{ type: 'text', text: renderSessionText(action, value) }]
}

/** Run one session_visibility_manage action in the calling Agent's session. */
export async function runSessionAction(
  args: Record<string, unknown>,
  exec: ToolRunContextFace,
  deps: ToolManagerToolDeps,
): Promise<unknown> {
  readEnum(args, 'format', SESSION_FORMATS)
  const action = requireEnum(args, 'action', SESSION_ACTIONS)
  const service = deps.sessionVisibility
  if (service === undefined) {
    throw new ToolError('read_only', '会话级可见性服务不可用')
  }
  const execAgent = exec.agent as { id?: unknown } | undefined
  const sessionId = typeof execAgent?.id === 'string' ? execAgent.id : deps.sessionCallContext?.current()
  if (sessionId === undefined) {
    throw new ToolError('context_unavailable', 'session_visibility_manage requires a live session context')
  }
  const agent = exec.agent as VisibilityAgent | undefined
  if (action === 'catalog') return service.catalog(sessionId, agent)
  if (action === 'browse') return service.browse(sessionId, requireString(args, 'groupId'), agent)
  if (action === 'load') return await service.load(sessionId, requireString(args, 'groupId'), agent)
  return await service.loadTool(sessionId, requireString(args, 'tool'), agent)
}
