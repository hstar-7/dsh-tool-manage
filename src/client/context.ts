import type { ComponentType } from 'react'

import type { McpServerView } from '../shared/contracts.js'

/** Locale-bound translator injected into page slots. */
export type Translator = (key: string, vars?: Record<string, string>) => string

/** One Slot registration option bag; the renderer owns the strict shape. */
export interface SlotRegistration {
  name: string
  id?: string
  key?: string
  order?: number
  label?: () => string
  locale?: string
  inject?: () => Record<string, unknown>
  children?: Record<string, unknown>
  store?: unknown
}

/** The slot service face this panel uses. */
export interface SlotService {
  inject(ownerKey: string, callback: () => void | (() => void) | Generator<unknown, void, unknown>): void
  register(options: SlotRegistration, component: ComponentType<never>): () => void
}

/** Locale service face. */
export interface LocaleService {
  register(namespace: string, dictionaries: { zh: Record<string, string>; en: Record<string, string> }): () => void
  bind(namespace: string): Translator
}

/** One config write operation accepted by the settings mirror. */
export interface ConfigMutation {
  op: 'set' | 'delete'
  path: string[]
  value?: unknown
}

/** The settings service's shared write handle for one Loader row. */
export interface ConfigFormSnapshot {
  status: string
  value?: { servers?: Record<string, unknown> }
  revision?: number
  writable: boolean
}

/** The settings form service for the `mcp-manager` row. */
export interface ConfigFormHandle {
  subscribe(listener: () => void): () => void
  getSnapshot(): ConfigFormSnapshot
  set(path: string, value: unknown): Promise<boolean>
  mutate(operations: ConfigMutation[], revision: number | undefined): Promise<boolean>
}

/** The settings form service face. */
export interface ConfigFormsService {
  get(entryId: string): ConfigFormHandle | undefined
  describe(): { ensure(): Promise<void> }
}

/** One MCP probe outcome, mirrored from the mcp-client public shape. */
export type McpProbeResult =
  | {
      ok: true
      serverInfo?: { name: string; version: string }
      toolNames: string[]
      truncated: boolean
      durationMs: number
    }
  | { ok: false; stage: 'connect' | 'list'; message: string; durationMs: number }

/** A Remote call result. */
export type RemoteResult<T> = { ok: true; value: T } | { ok: false; error: unknown }

/** The MCP manager's Remote face. */
export interface McpManagerRemote {
  watch(signal?: AbortSignal): AsyncIterable<McpServerView[]> & { dispose(): void }
  probe(name: string, signal?: AbortSignal): Promise<RemoteResult<McpProbeResult>>
  restart(name: string): Promise<RemoteResult<void>>
}

/** The subset of workspace navigation the fix flow uses. */
export interface UiWorkspaceFace {
  startSession(
    workspaceId?: string,
    options?: {
      prompt?: string
      agentPreset?: string
      whenDraftExists?: 'replace' | 'append' | 'keep'
    },
  ): void
}

/** The workspace fields the one-click modal shows. */
export interface WorkspaceSummary {
  workspaceId: string
  title: string
  path: string
}

/** The Workspace list snapshot fields this panel reads. */
export interface WorkspaceSnapshot {
  items: readonly WorkspaceSummary[]
  state?: 'idle' | 'loading' | 'error'
}

/** The client Workspace service face used to list targets. */
export interface WorkspacesFace {
  list: {
    getSnapshot(): WorkspaceSnapshot
    subscribe?(listener: () => void): () => void
  }
}

/** The browser plugin context surface this plugin uses. */
export interface ClientContext {
  effect(callback: () => void | (() => void), name?: string): void
  get(name: string): unknown
  locale: LocaleService
  slots: SlotService
  configForms?: ConfigFormsService
  /** Panel selection. Used only for the phone layout's explicit close affordance. */
  layout?: { selectPanel(id: string | null): void }
  remote?: { mcpManager?: McpManagerRemote }
}
