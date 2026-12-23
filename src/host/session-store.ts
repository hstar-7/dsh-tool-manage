/**
 * Per-session sidecar storage.
 *
 * Each file is named from the session id and holds only explicit unlock lists.
 * Startup loads the whole directory synchronously so prompt and deny
 * compilation stay synchronous; writes go through one queue and atomically
 * replace the file. A corrupt file is moved aside; if that move fails, writes
 * for that session are refused rather than overwriting the evidence.
 */
import { readdirSync, readFileSync, renameSync } from 'node:fs'
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

import {
  emptySessionVisibilityState,
  normalizeSessionVisibilityState,
  SESSION_VISIBILITY_VERSION,
  type SessionVisibilityState,
} from '../shared/session-visibility.ts'
import { stateDir } from './state.ts'
import { decodeVersionedText, unsupportedMessage, type VersionedCodec } from './state-schema.ts'

const SUFFIX = '.json'

/** Versioned codec for one session sidecar document. */
export const SESSION_VISIBILITY_CODEC: VersionedCodec<SessionVisibilityState> = {
  minVersion: SESSION_VISIBILITY_VERSION,
  currentVersion: SESSION_VISIBILITY_VERSION,
  versionOf: (document) => document['version'],
  steps: {},
  normalize: (document) => normalizeSessionVisibilityState(document),
}

/** The directory holding all session sidecar files. */
export function sessionsDir(environment: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  return join(stateDir(environment, home), 'sessions')
}

/** The file path for one session id. */
export function sessionStatePath(
  sessionId: string,
  environment: NodeJS.ProcessEnv = process.env,
  home = homedir(),
): string {
  return join(sessionsDir(environment, home), `${encodeURIComponent(sessionId)}${SUFFIX}`)
}

function isNotFound(error: unknown): boolean {
  return typeof error === 'object' && error !== null && Reflect.get(error, 'code') === 'ENOENT'
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function cloneState(state: SessionVisibilityState): SessionVisibilityState {
  return {
    version: 1,
    unlockedGroups: [...state.unlockedGroups],
    unlockedTools: [...state.unlockedTools],
  }
}

/** Load, read, quarantine, and reconcile session sidecars. */
export class SessionVisibilityStore {
  private readonly states = new Map<string, SessionVisibilityState>()
  private readonly blocked = new Map<string, string>()
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly dir: string = sessionsDir(),
    private readonly logger?: { warn(message: string): void },
  ) {}

  private filePath(sessionId: string): string {
    return join(this.dir, `${encodeURIComponent(sessionId)}${SUFFIX}`)
  }

  /** Load the startup snapshot synchronously. */
  loadSync(): void {
    let entries: string[]
    try {
      entries = readdirSync(this.dir)
    } catch (error) {
      if (!isNotFound(error))
        this.logger?.warn(`dsh-tool-manage: could not read session state directory: ${messageOf(error)}`)
      return
    }
    for (const entry of entries) {
      if (!entry.endsWith(SUFFIX)) continue
      const encoded = entry.slice(0, -SUFFIX.length)
      let sessionId: string
      try {
        sessionId = decodeURIComponent(encoded)
      } catch {
        this.logger?.warn(`dsh-tool-manage: ignored session file with invalid name: ${entry}`)
        continue
      }
      if (sessionId === '') continue
      const path = join(this.dir, entry)
      let text: string
      try {
        text = readFileSync(path, 'utf8')
      } catch (error) {
        if (!isNotFound(error)) {
          this.blocked.set(sessionId, `无法读取会话状态文件：${sessionId}`)
          this.logger?.warn(`dsh-tool-manage: could not read session state ${path}: ${messageOf(error)}`)
        }
        continue
      }
      const decoded = decodeVersionedText(text, SESSION_VISIBILITY_CODEC)
      if (decoded.ok) {
        this.states.set(sessionId, decoded.value)
        continue
      }
      if (decoded.kind === 'unsupported') {
        const reason = unsupportedMessage(entry, decoded.foundVersion, decoded.minVersion, decoded.currentVersion)
        this.blocked.set(sessionId, reason)
        this.logger?.warn(`dsh-tool-manage: ${reason}`)
        continue
      }
      this.quarantineSync(sessionId, path, new Error(decoded.message))
    }
  }

  private quarantineSync(sessionId: string, path: string, error: unknown): void {
    this.states.delete(sessionId)
    const reason = messageOf(error)
    const backup = `${path}.corrupt-${String(Date.now())}`
    try {
      renameSync(path, backup)
      this.logger?.warn(`dsh-tool-manage: session state ${path} was unreadable (${reason}); moved to ${backup}`)
    } catch (renameError) {
      if (isNotFound(renameError)) return
      this.blocked.set(sessionId, `会话状态文件损坏且无法隔离：${sessionId}`)
      this.logger?.warn(
        `dsh-tool-manage: session state ${path} was unreadable (${reason}); could not move it aside (${messageOf(renameError)}), writes disabled`,
      )
    }
  }

  /** The in-memory state for one session; never returned by reference. */
  state(sessionId: string): SessionVisibilityState {
    const state = this.states.get(sessionId)
    return state === undefined ? emptySessionVisibilityState() : cloneState(state)
  }

  /** Replace one session's state after a successful write. */
  async set(sessionId: string, state: SessionVisibilityState): Promise<void> {
    const blockedReason = this.blocked.get(sessionId)
    if (blockedReason !== undefined) throw new Error(blockedReason)
    const next = cloneState(state)
    const run = this.queue.then(async () => {
      const path = this.filePath(sessionId)
      await mkdir(dirname(path), { recursive: true, mode: 0o700 })
      const temporary = `${path}.${String(process.pid)}.${Math.random().toString(36).slice(2)}.tmp`
      await writeFile(temporary, `${JSON.stringify(next, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
      await rename(temporary, path)
      this.states.set(sessionId, next)
    })
    this.queue = run.catch(() => undefined)
    await run
  }

  /** Drop one session's in-memory state (used when the cleanup removes its sidecar). */
  forget(sessionId: string): void {
    this.states.delete(sessionId)
    this.blocked.delete(sessionId)
  }

  /** Remove sidecars whose session no longer exists; returns removed session ids. */
  async reconcile(existing: ReadonlySet<string>): Promise<string[]> {
    let entries: string[]
    try {
      entries = readdirSync(this.dir)
    } catch (error) {
      if (isNotFound(error)) return []
      throw error
    }
    const removed: string[] = []
    for (const entry of entries) {
      if (!entry.endsWith(SUFFIX)) continue
      const encoded = entry.slice(0, -SUFFIX.length)
      let sessionId: string
      try {
        sessionId = decodeURIComponent(encoded)
      } catch {
        continue
      }
      if (sessionId === '' || existing.has(sessionId)) continue
      // A blocked session whose file could not be read or uses an unsupported
      // version is preserved rather than deleted as an orphan.
      if (this.blocked.has(sessionId)) continue
      const path = join(this.dir, entry)
      try {
        await unlink(path)
      } catch (error) {
        if (!isNotFound(error)) {
          this.logger?.warn(`dsh-tool-manage: could not remove orphan session state ${path}: ${messageOf(error)}`)
          continue
        }
      }
      this.states.delete(sessionId)
      this.blocked.delete(sessionId)
      removed.push(sessionId)
    }
    return removed
  }
}
