/**
 * In-memory connection-state timeline for the MCP fleet.
 *
 * The manager publishes transitions on `mcp-manager/status` with no history and
 * no timestamps, so a server that sits in `connecting` or loops through
 * `reconnecting` looks opaque from the panel. The Host subscribes once at load
 * time and keeps a small ring per server; the panel reads it on demand to show
 * what actually happened before the user opened the dialog.
 *
 * Nothing is persisted: this is diagnostic context, not configuration, and a
 * Host restart legitimately forgets it.
 */
import type { McpStatusEvent } from '../shared/contracts.js'

/** Transitions retained per server. */
const MAX_PER_SERVER = 40

/** Servers retained; the least recently inserted is dropped first. */
const MAX_SERVERS = 64

/** Read one optional string field from an unknown status payload. */
function textOf(status: object, key: string): string | undefined {
  const value = Reflect.get(status, key)
  return typeof value === 'string' ? value : undefined
}

/** Read one optional finite number field from an unknown status payload. */
function numberOf(status: object, key: string): number | undefined {
  const value = Reflect.get(status, key)
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** Project the manager's status onto the compact event the panel renders. */
export function statusEventOf(status: unknown, at: number): McpStatusEvent | undefined {
  if (typeof status !== 'object' || status === null) return undefined
  const state = textOf(status, 'state')
  if (state === undefined) return undefined
  const attempt = numberOf(status, 'attempt')
  const toolCount = numberOf(status, 'toolCount')
  const lastError = textOf(status, 'lastError')
  const reason = textOf(status, 'reason')
  return {
    at,
    state,
    ...(attempt === undefined ? {} : { attempt }),
    ...(toolCount === undefined ? {} : { toolCount }),
    ...(lastError === undefined ? {} : { lastError }),
    ...(reason === undefined ? {} : { reason }),
  }
}

/** A bounded, in-memory ring of status transitions keyed by server name. */
export class McpStatusLog {
  private readonly byServer = new Map<string, McpStatusEvent[]>()

  /**
   * @param now - clock seam so a check can produce deterministic timestamps.
   */
  constructor(private readonly now: () => number = Date.now) {}

  /**
   * Append one transition, ignoring a repeat of the state the server is already in.
   *
   * A repeated publication with identical facts adds no information; a new
   * `attempt`, error text, or state does, because that is what the user asked
   * the panel to explain.
   * @param name - configured or registered server name.
   * @param status - the status the manager published.
   */
  record(name: string, status: unknown): void {
    const event = statusEventOf(status, this.now())
    if (event === undefined) return
    const list = this.byServer.get(name) ?? []
    const last = list[list.length - 1]
    if (
      last !== undefined &&
      last.state === event.state &&
      last.attempt === event.attempt &&
      last.lastError === event.lastError
    ) {
      return
    }
    list.push(event)
    if (list.length > MAX_PER_SERVER) list.splice(0, list.length - MAX_PER_SERVER)
    this.byServer.set(name, list)
    if (this.byServer.size > MAX_SERVERS) {
      const oldest = this.byServer.keys().next().value
      if (oldest !== undefined) this.byServer.delete(oldest)
    }
  }

  /**
   * Read one server's timeline, or every timeline when no name is given.
   * @param name - configured or registered server name.
   * @returns the retained events, oldest first.
   */
  read(name: string): McpStatusEvent[]
  read(): Record<string, McpStatusEvent[]>
  read(name?: string): McpStatusEvent[] | Record<string, McpStatusEvent[]> {
    if (name !== undefined) return [...(this.byServer.get(name) ?? [])]
    const out: Record<string, McpStatusEvent[]> = {}
    for (const [key, events] of this.byServer) out[key] = [...events]
    return out
  }

  /** Forget one server, or all of them when no name is given. */
  clear(name?: string): void {
    if (name === undefined) this.byServer.clear()
    else this.byServer.delete(name)
  }
}
