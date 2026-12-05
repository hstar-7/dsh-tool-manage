/**
 * DEV test-mode reminder injection.
 *
 * A single around-dispatch hook appends one notice after a marked tool call.
 * The reminder is an `additionalContexts` user message, so it reaches the
 * next model step without rewriting the tool result itself.
 */
import { randomUUID } from 'node:crypto'

import type { HostContext } from './context.js'
import type { DevTargetStore } from './dev-targets.js'
import { devNoticeText } from './dev-targets.js'
import { issueManagePublicName } from './mcp-server.js'

/** Error codes that mean the tool never actually ran. */
const SKIP_CODES = new Set(['POLICY_DENIED', 'ABORTED', 'CANCELLED', 'UNKNOWN_TOOL'])

/** One executed call, reduced to what this hook inspects. */
interface ExecShape {
  name: string
  arguments: unknown
  agent?: object
}

/** The downstream result, reduced to the fields this hook extends. */
interface ResultShape {
  isError?: boolean
  error?: { info?: { code?: string } }
  additionalContexts?: unknown
}

/** Whether the result is a real execution worth inviting a report on. */
function executed(result: ResultShape): boolean {
  if (result.isError !== true) return true
  const code = result.error?.info?.code
  return code === undefined || !SKIP_CODES.has(code)
}

/** Register the reminder hook; disposed with the plugin scope. */
export function attachDevMode(ctx: HostContext, store: DevTargetStore): void {
  const seen = new WeakMap<object, Set<string>>()
  let warnedMissing = false

  const listener = async (execRaw: unknown, _resultRaw: unknown, nextRaw: unknown): Promise<unknown> => {
    const next = nextRaw as () => Promise<unknown>
    const downstream = (await next()) as ResultShape
    const exec = execRaw as ExecShape
    if (typeof exec.name !== 'string') return downstream
    if (exec.agent === undefined) return downstream
    const issueTool = issueManagePublicName()
    if (issueTool === undefined) {
      if (!warnedMissing) {
        warnedMissing = true
        ctx.logger?.warn('dsh-tool-manage: DEV marks exist but issue_manage is not registered')
      }
      return downstream
    }
    if (exec.name === issueTool) return downstream
    const match = store.match(exec.name, exec.arguments)
    if (match === undefined) return downstream
    if (!executed(downstream)) return downstream
    // The reminder is useless when the preset hides issue_manage from this agent.
    const tools = ctx.get('tools') as { get(name: string, scope?: unknown): unknown } | undefined
    if (tools?.get(issueTool, exec.agent) === undefined) return downstream

    let agentSeen = seen.get(exec.agent)
    if (agentSeen === undefined) {
      agentSeen = new Set()
      seen.set(exec.agent, agentSeen)
    }
    if (agentSeen.has(match.key)) return downstream
    agentSeen.add(match.key)

    const reminder = {
      id: randomUUID(),
      role: 'user',
      content: [{ type: 'text', text: devNoticeText(match, issueTool) }],
      source: {
        kind: 'dsh-tool-manage-dev',
        form: 'notice',
        summary: `测试模式提醒：${match.label}`,
      },
    }
    const existing = Array.isArray(downstream.additionalContexts) ? downstream.additionalContexts : []
    return { ...downstream, additionalContexts: [reminder, ...existing] }
  }

  ctx.effect(
    () => ctx.on('tools/post-execute', listener as (...args: unknown[]) => void),
    'dsh-tool-manage: DEV test mode',
  )
}
