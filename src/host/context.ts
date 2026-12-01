import type { IncomingMessage, ServerResponse } from 'node:http'

import type { AgentPresetInfo } from '../shared/contracts.js'
import type { PolicyAgent } from './policy.js'

/** One HTTP route registered on the Host web server. */
export interface WebRoute {
  kind: 'exact'
  path: string
  /** Admission policy owned by the web server; `required` demands the browser token. */
  auth?: 'anonymous' | 'required' | 'deny'
  handler(req: IncomingMessage, res: ServerResponse): void | Promise<void>
}

/** Services the plugin reaches through `ctx.inject([...])`. */
export interface ChildContext {
  effect(callback: () => void | (() => void), name?: string): void
  webServer: {
    register(route: WebRoute): () => void
  }
  /** Present when the plugin injected the `mcpManager` service. */
  mcpManager?: McpManagerFace
}

/** One server a plugin contributes to the MCP manager for its own lifetime. */
export interface McpManagerRegistrationEntry {
  transport: 'stdio' | 'streamable-http'
  command?: string
  args?: string[]
  env?: Record<string, string>
  cwd?: string
  url?: string
  headers?: Record<string, string>
  toolCallTimeoutMs?: number
  startupTimeoutMs?: number
  closeTimeoutMs?: number
  reconnect?: Record<string, unknown>
  toolLoading?: 'eager' | 'on-demand'
}

/** The MCP manager surface the plugin uses to publish its own server. */
export interface McpManagerFace {
  register(name: string, entry: McpManagerRegistrationEntry): () => void
}

/** The Cordis plugin context surface this Host half uses. */
export interface HostContext {
  effect(callback: () => void | (() => void), name?: string): void
  get(name: string): unknown
  inject(names: string[], callback: (child: ChildContext) => void): void
  on(event: string, listener: (...args: unknown[]) => void): () => void
  logger?: { warn(message: string): void }
  agents?: { list(): readonly PolicyAgent[] }
  tools?: {
    definitions(scope?: unknown): readonly { name: string; description: string; parameters: Record<string, unknown> }[]
  }
  skills?: {
    list(options: {
      scope?: unknown
      cwd?: string
    }): Promise<readonly { name: string; description: string; invocation?: { modelInvocable?: boolean } }[]>
  }
  agentPresets?: {
    list(): Promise<AgentPresetInfo[]>
    readonly defaultId?: string
    acquireScope?(id?: string): Promise<{ key: unknown; [Symbol.asyncDispose]?(): Promise<void> }>
  }
}
