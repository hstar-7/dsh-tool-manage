/**
 * Shared HTTP plumbing for the tool manager routes.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'

import type { ProtectionConfig, ProtectionStatusInfo } from '../../shared/protection.ts'
import type { ChildContext } from '../context.ts'
import type { McpStatusLog } from '../mcp-status-log.ts'
import type { ToolGroupStore } from '../groups/index.ts'

/** Read cap: a skill is a document, and an 8 MB body is already generous. */
const MAX_BODY_BYTES = 4_000_000

/** Host services the new routes need beyond the policy controller. */
export interface ToolManagerRouteDeps {
  protection: () => { config?: ProtectionConfig; status: ProtectionStatusInfo }
  groups: ToolGroupStore
  /** Connection-state history recorded at the Host; absent in checks that only mount routes. */
  statusLog?: McpStatusLog
}

/** One route handler. */
export type RouteHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void>

/** Register one exact authenticated route path. */
export type RouteRegister = (path: string, handler: RouteHandler) => void

/** Answer with JSON and no caching. */
export function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

/** Read a bounded JSON body; undefined when it is absent, oversized, or not JSON. */
export async function readJson(req: IncomingMessage): Promise<unknown> {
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
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Read a string field from an unknown request body. */
export function stringOf(body: unknown, key: string): string | undefined {
  if (typeof body !== 'object' || body === null) return undefined
  const value = Reflect.get(body, key)
  return typeof value === 'string' ? value : undefined
}

/** Read a boolean field from an unknown request body. */
export function booleanOf(body: unknown, key: string): boolean | undefined {
  if (typeof body !== 'object' || body === null) return undefined
  const value = Reflect.get(body, key)
  return typeof value === 'boolean' ? value : undefined
}

/** Whether an unknown request body carries a key at all. */
export function hasField(body: unknown, key: string): boolean {
  return typeof body === 'object' && body !== null && Object.hasOwn(body, key)
}

/** Read a finite number field from an unknown request body. */
export function numberOf(body: unknown, key: string): number | undefined {
  if (typeof body !== 'object' || body === null) return undefined
  const value = Reflect.get(body, key)
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** Build the route registrar bound to one injected web server child. */
export function createRouteRegister(child: ChildContext): RouteRegister {
  return (path, handler) => {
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
}

/** Reject non-POST requests with 405 and an `allow` header. */
export function requirePost(req: IncomingMessage, res: ServerResponse): boolean {
  if (req.method === 'POST') return true
  res.statusCode = 405
  res.setHeader('allow', 'POST')
  res.end()
  return false
}

/** Reject non-GET requests with 405 and an `allow` header. */
export function requireGet(req: IncomingMessage, res: ServerResponse): boolean {
  if (req.method === 'GET') return true
  res.statusCode = 405
  res.setHeader('allow', 'GET')
  res.end()
  return false
}
