/**
 * Bind one MCP session tool call to the Agent that initiated it.
 *
 * DSH's MCP client sends only the tool name and arguments over HTTP; it does
 * not carry the calling Agent. A `tools/execute` wrapper around this plugin's
 * own session tool serializes those calls and records `exec.agent.id` while
 * the nested MCP request reaches our in-Host server.
 */
import type { HostContext } from './context.ts'

/** The narrow shape read from a `tools/execute` waterfall call. */
interface DispatchShape {
  name?: unknown
  agent?: { id?: unknown }
}

/** The current session of a nested management tool call. */
export class SessionCallContext {
  private active: string | undefined
  private queue: Promise<void> = Promise.resolve()

  /** The session id recorded for the in-flight management call, if any. */
  current(): string | undefined {
    return this.active
  }

  /** Serialize one call and hold its session while the nested call runs. */
  async run<T>(sessionId: string, task: () => Promise<T>): Promise<T> {
    let release!: () => void
    const turn = new Promise<void>((resolve) => {
      release = resolve
    })
    const previous = this.queue
    this.queue = turn
    await previous
    const prior = this.active
    this.active = sessionId
    try {
      return await task()
    } finally {
      this.active = prior
      release()
    }
  }
}

/**
 * Attach the execute wrapper for one dynamic tool name.
 * Only calls to this plugin's own session tool are serialized; every other
 * tool call passes straight through.
 */
export function attachSessionCallContext(
  ctx: HostContext,
  context: SessionCallContext,
  toolName: () => string | undefined,
): void {
  const listener = async (execRaw: unknown, nextRaw: unknown): Promise<unknown> => {
    const next = nextRaw as () => Promise<unknown>
    const exec = execRaw as DispatchShape | undefined
    const expected = toolName()
    if (typeof exec?.name !== 'string' || expected === undefined || exec.name !== expected) {
      return await next()
    }
    const sessionId = typeof exec.agent?.id === 'string' ? exec.agent.id : undefined
    if (sessionId === undefined) return await next()
    return await context.run(sessionId, async () => await next())
  }
  ctx.effect(
    () => ctx.on('tools/execute', listener as (...args: unknown[]) => void),
    'dsh-tool-manage: session call context',
  )
}
