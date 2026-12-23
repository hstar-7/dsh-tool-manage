/**
 * The plugin's own MCP server.
 *
 * The panel and the agent should manage the same things through the same
 * protocol, and the MCP page should list this plugin like any other server.
 * A separate stdio process would lose `ctx.settings`, `ctx.mcpManager`, and
 * the live registry, so the server runs inside the Host on a random loopback
 * port and speaks the Streamable HTTP transport. The plugin then registers the
 * URL with `ctx.mcpManager`, which connects the normal MCP client and publishes
 * the tools as `mcp__dsh-tool-manage__*`.
 *
 * A random path token keeps the loopback endpoint from being addressable by a
 * process that did not receive the URL from the manager; the socket binds to
 * 127.0.0.1 only.
 */
import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

import { OWN_SERVER_NAMES, SERVER_NAME } from '../shared/identity.ts'
import { VERSION } from '../shared/version.ts'
import type { HostContext } from './context.ts'
import type { McpPolicyController } from './policy/index.ts'
import { createToolManagerTools, type ToolManagerToolDeps } from './agent-tools.ts'
import { setRegisteredMcpServerName } from './own-server.ts'
import { ToolError, type ToolDefinitionFace } from './tool-kit.ts'

/** Protocol versions this minimal server echoes back when the client offers one. */
const SUPPORTED_PROTOCOL_VERSIONS = new Set(['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'])
/** Fallback version when the client offers something we do not know. */
const DEFAULT_PROTOCOL_VERSION = '2025-06-18'
/** The advertised MCP server identity. */
const SERVER_INFO = { name: SERVER_NAME, version: VERSION } as const
/** Requests are small tool calls; a body larger than this is a client mistake. */
const MAX_BODY_BYTES = 4_000_000
/** How often an idle SSE channel emits a comment to keep intermediaries awake. */
const SSE_HEARTBEAT_MS = 25_000

/** One JSON-RPC request shape as far as this server needs to read it. */
interface JsonRpcMessage {
  jsonrpc?: unknown
  id?: unknown
  method?: unknown
  params?: unknown
}

/** A JSON-RPC success envelope. */
function success(id: unknown, result: unknown): Record<string, unknown> {
  return { jsonrpc: '2.0', id, result }
}

/** A JSON-RPC error envelope. */
function failure(id: unknown, code: number, message: string): Record<string, unknown> {
  return { jsonrpc: '2.0', id, error: { code, message } }
}

/** Whether a value is a plain data object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Whether a socket address is loopback. */
function isLoopback(address: string | undefined): boolean {
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
}

/** A short message without a stack. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Read a bounded request body. */
async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = chunk as Buffer
    size += buffer.byteLength
    if (size > MAX_BODY_BYTES) throw new Error('request body is too large')
    chunks.push(buffer)
  }
  return Buffer.concat(chunks, size).toString('utf8')
}

/** Write one JSON response. */
function sendJson(res: ServerResponse, status: number, payload: unknown, headers: Record<string, string> = {}): void {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value)
  res.end(JSON.stringify(payload))
}

/** The Host-internal MCP server for the tool manager. */
export class ToolManagerMcpServer {
  private server: Server | undefined
  private readonly token = randomBytes(18).toString('base64url')
  private readonly tools: ToolDefinitionFace[]
  private readonly streams = new Set<ServerResponse>()
  private protocolVersion = DEFAULT_PROTOCOL_VERSION
  private sessionId: string | undefined

  constructor(
    private readonly ctx: HostContext,
    policy: McpPolicyController,
    deps: ToolManagerToolDeps = {},
  ) {
    this.tools = createToolManagerTools(ctx, policy, deps)
  }

  /** The path the MCP client must use; it contains the per-process token. */
  get path(): string {
    return `/mcp/${this.token}`
  }

  /** Start on a random loopback port; returns the URL registered with the manager. */
  async start(): Promise<{ port: number; url: string }> {
    if (this.server !== undefined) throw new Error('MCP server is already started')
    const server = createServer((req, res) => {
      void this.handle(req, res).catch((error: unknown) => {
        if (!res.headersSent) sendJson(res, 500, failure(null, -32603, messageOf(error)))
        else res.end()
      })
    })
    this.server = server
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error): void => {
        server.off('listening', onListening)
        reject(error)
      }
      const onListening = (): void => {
        server.off('error', onError)
        resolve()
      }
      server.once('error', onError)
      server.once('listening', onListening)
      server.listen(0, '127.0.0.1')
    })
    const address = server.address() as AddressInfo
    return { port: address.port, url: `http://127.0.0.1:${address.port}${this.path}` }
  }

  /** End open streams and close the listener. */
  async close(): Promise<void> {
    for (const stream of this.streams) {
      try {
        stream.end()
      } catch {
        // The peer already closed the stream.
      }
    }
    this.streams.clear()
    const server = this.server
    this.server = undefined
    if (server === undefined) return
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections?.()
    })
  }

  /** Dispatch one HTTP request. */
  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!isLoopback(req.socket.remoteAddress)) {
      sendJson(res, 403, failure(null, -32000, 'loopback access only'))
      return
    }
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (url.pathname !== this.path) {
      sendJson(res, 404, failure(null, -32000, 'not found'))
      return
    }
    if (req.method === 'GET') {
      this.openStream(req, res)
      return
    }
    if (req.method === 'DELETE') {
      res.statusCode = 405
      res.setHeader('allow', 'POST, GET, DELETE')
      res.end()
      return
    }
    if (req.method !== 'POST') {
      res.statusCode = 405
      res.setHeader('allow', 'POST, GET, DELETE')
      res.end()
      return
    }
    const contentType = String(req.headers['content-type'] ?? '')
    if (!contentType.toLowerCase().includes('application/json')) {
      sendJson(res, 415, failure(null, -32000, 'content-type must be application/json'))
      return
    }
    let payload: unknown
    try {
      payload = JSON.parse(await readBody(req))
    } catch (error) {
      sendJson(res, 400, failure(null, -32700, messageOf(error)))
      return
    }
    const messages = Array.isArray(payload) ? payload : [payload]
    const controller = new AbortController()
    res.once('close', () => controller.abort())
    const responses: unknown[] = []
    for (const message of messages) {
      const response = await this.handleMessage(message, controller.signal)
      if (response !== undefined) responses.push(response)
    }
    if (responses.length === 0) {
      res.statusCode = 202
      res.end()
      return
    }
    const headers: Record<string, string> = { 'mcp-protocol-version': this.protocolVersion }
    if (this.sessionId !== undefined) headers['mcp-session-id'] = this.sessionId
    sendJson(res, 200, Array.isArray(payload) ? responses : responses[0], headers)
  }

  /** Keep a Streamable HTTP GET channel open for server-initiated messages. */
  private openStream(req: IncomingMessage, res: ServerResponse): void {
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      connection: 'keep-alive',
    })
    res.write(': connected\n\n')
    this.streams.add(res)
    const timer = setInterval(() => {
      if (!res.writableEnded) res.write(': ping\n\n')
    }, SSE_HEARTBEAT_MS)
    timer.unref?.()
    req.once('close', () => {
      clearInterval(timer)
      this.streams.delete(res)
      try {
        res.end()
      } catch {
        // Already ended.
      }
    })
  }

  /** Answer one JSON-RPC message; notifications produce no response. */
  private async handleMessage(message: unknown, signal: AbortSignal): Promise<unknown | undefined> {
    if (!isRecord(message)) return failure(null, -32600, 'invalid request')
    const request = message as JsonRpcMessage
    const { id, method } = request
    if (typeof method !== 'string') return undefined
    if (id === undefined) {
      // notifications/initialized, notifications/cancelled, progress, ...
      return undefined
    }
    if (method === 'initialize') return this.initialize(id, request.params)
    if (method === 'ping') return success(id, {})
    if (method === 'tools/list') return success(id, { tools: this.toolList() })
    if (method === 'tools/call') return await this.callTool(id, request.params, signal)
    if (method === 'resources/list') return success(id, { resources: [] })
    if (method === 'resources/templates/list') return success(id, { resourceTemplates: [] })
    if (method === 'prompts/list') return success(id, { prompts: [] })
    return failure(id, -32601, `method not found: ${method}`)
  }

  /** Answer the MCP handshake and retain the negotiated protocol version. */
  private initialize(id: unknown, params: unknown): unknown {
    const offered = isRecord(params) && typeof params['protocolVersion'] === 'string' ? params['protocolVersion'] : ''
    const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.has(offered) ? offered : DEFAULT_PROTOCOL_VERSION
    this.protocolVersion = protocolVersion
    this.sessionId = randomBytes(18).toString('base64url')
    return success(id, {
      protocolVersion,
      capabilities: { tools: {} },
      serverInfo: SERVER_INFO,
      instructions:
        'Manage this DeepSeek Harness profile: MCP servers, Agent Skill files and scan roots, per-preset visibility/injection policy, and read-only tool/preset catalogs.',
    })
  }

  /** Project the management tools onto the MCP tools/list shape. */
  private toolList(): Record<string, unknown>[] {
    return this.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.parameters,
    }))
  }

  /** Execute one management tool and map its result to MCP content. */
  private async callTool(id: unknown, params: unknown, signal: AbortSignal): Promise<unknown> {
    if (!isRecord(params) || typeof params['name'] !== 'string') {
      return failure(id, -32602, 'tools/call requires a tool name')
    }
    const name = params['name']
    const tool = this.tools.find((candidate) => candidate.name === name)
    if (tool === undefined) return failure(id, -32602, `unknown tool: ${name}`)
    const args = params['arguments'] === undefined ? {} : params['arguments']
    try {
      const value = await tool.execute(args, { signal })
      const content = tool.output.render(args, value).map((block) => ({ type: 'text', text: block.text }))
      return success(id, { content })
    } catch (error) {
      const failure =
        error instanceof ToolError
          ? { ok: false, error: { code: error.code, message: error.message } }
          : { ok: false, error: { code: 'internal', message: messageOf(error) } }
      return success(id, { content: [{ type: 'text', text: JSON.stringify(failure) }], isError: true })
    }
  }
}

/**
 * Start the in-Host MCP server and register it with the MCP manager.
 *
 * Registration makes the server visible on the MCP page as a plugin-provided
 * entry and publishes its tools as `mcp__<serverName>__*`. A profile that has
 * no MCP manager simply gets no server: the panel's routes still work.
 */
export { issueManagePublicName, sessionVisibilityPublicName } from './own-server.ts'

export interface AttachMcpServerOptions {
  toolDeps?: ToolManagerToolDeps
  /** Called after the registration name is set or cleared, so protection can re-expand. */
  onRegistrationChange?: (name: string | undefined) => void
}

export function attachMcpServer(
  ctx: HostContext,
  policy: McpPolicyController,
  options: AttachMcpServerOptions = {},
): void {
  ctx.inject(['mcpManager'], (child) => {
    const manager = child.mcpManager
    if (manager === undefined || typeof manager.register !== 'function') return
    const server = new ToolManagerMcpServer(ctx, policy, options.toolDeps)
    let disposeRegistration: (() => void) | undefined
    let disposed = false
    child.effect(
      () => () => {
        disposed = true
        setRegisteredMcpServerName(undefined)
        options.onRegistrationChange?.(undefined)
        try {
          disposeRegistration?.()
        } catch {
          // The manager already released the registration.
        }
        void server.close()
      },
      'dsh-tool-manage: MCP server',
    )
    void server
      .start()
      .then(({ url }) => {
        if (disposed) {
          void server.close()
          return
        }
        let lastError: unknown
        for (const name of OWN_SERVER_NAMES) {
          try {
            disposeRegistration = manager.register(name, {
              transport: 'streamable-http',
              url,
              startupTimeoutMs: 10_000,
              toolLoading: 'eager',
            })
            setRegisteredMcpServerName(name)
            options.onRegistrationChange?.(name)
            return
          } catch (error) {
            lastError = error
          }
        }
        ctx.logger?.warn(`dsh-tool-manage: could not register its MCP server: ${String(lastError)}`)
        void server.close()
      })
      .catch((error: unknown) => {
        ctx.logger?.warn(`dsh-tool-manage: could not start its MCP server: ${messageOf(error)}`)
        void server.close()
      })
  })
}
