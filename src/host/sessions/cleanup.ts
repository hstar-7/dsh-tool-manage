/**
 * 24-hour session sidecar cleanup (D-018 §3).
 *
 * The cleanup keeps a durable marker under `sessions/.last-cleanup` so it runs
 * at most once per day across restarts. It reconciles sidecars against
 * `sessionQuery.listSessions()` when available, and falls back to a TTL plus a
 * sidecar count cap when the query service is absent. Concurrent checks share
 * one in-flight run; failures are logged and never thrown.
 */
import { mkdir, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { SessionVisibilityState } from '../../shared/session-visibility.ts'
import { decodeVersionedText } from '../state-schema.ts'
import { SESSION_VISIBILITY_CODEC } from '../session-store.ts'

/** Minimum delay between real cleanups. */
export const CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000
/** Fallback TTL for a sidecar when `listSessions()` is unavailable. */
export const SIDECAR_TTL_MS = 30 * 24 * 60 * 60 * 1000
/** @deprecated alias kept for tests; same value as {@link SIDECAR_TTL_MS}. */
export const TTL_MS = SIDECAR_TTL_MS
/** Fallback maximum number of sidecars kept when `listSessions()` is unavailable. */
export const MAX_SIDECARS = 500
/** Age after which a leftover `.tmp` file is removed. */
export const TMP_MAX_AGE_MS = 60 * 60 * 1000
/** Age after which a `.corrupt-*` quarantine file is removed. */
export const CORRUPT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000
/** Durable cleanup timestamp marker kept in the sessions directory. */
export const CLEANUP_MARKER = '.last-cleanup'

/** Logger face used by the cleanup. */
export interface CleanupLogger {
  warn(message: string): void
}

/** Injected dependencies for one cleanup instance. */
export interface SidecarCleanupOptions {
  /** Sessions sidecar directory. */
  dir: string
  /** Clock, injectable for tests. */
  now?: () => number
  /** Failure sink; cleanup failures never throw. */
  logger?: CleanupLogger
  /**
   * Resolve the live session ids. Return `undefined` when `sessionQuery` is
   * unavailable so the TTL/count fallback runs instead.
   */
  listSessions?: () => Promise<ReadonlySet<string> | undefined> | ReadonlySet<string> | undefined
  /** Called after a session sidecar is removed so memory can drop the session. */
  onRemoved?: (sessionId: string) => void
}

/** What one cleanup pass removed. */
export interface CleanupResult {
  ran: boolean
  removedOrphans: string[]
  removedEmpty: string[]
  removedByTtl: string[]
  removedByLimit: string[]
  removedCorrupt: string[]
  removedTmp: string[]
}

/** A sidecar that decoded cleanly at the current version. */
interface ValidSidecar {
  sessionId: string
  path: string
  mtimeMs: number
  state: SessionVisibilityState
}

function emptyResult(ran: boolean): CleanupResult {
  return {
    ran,
    removedOrphans: [],
    removedEmpty: [],
    removedByTtl: [],
    removedByLimit: [],
    removedCorrupt: [],
    removedTmp: [],
  }
}

function isNotFound(error: unknown): boolean {
  return typeof error === 'object' && error !== null && Reflect.get(error, 'code') === 'ENOENT'
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Parse the durable marker; accept `{lastCleanupAt}` or a raw timestamp/date. */
export function parseCleanupMarker(text: string): number | undefined {
  const trimmed = text.trim()
  if (trimmed === '') return undefined
  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (typeof parsed === 'number' && Number.isFinite(parsed)) return parsed
    if (typeof parsed === 'string') {
      const time = Date.parse(parsed)
      return Number.isNaN(time) ? undefined : time
    }
    if (typeof parsed === 'object' && parsed !== null) {
      const value = Reflect.get(parsed, 'lastCleanupAt')
      if (typeof value === 'number' && Number.isFinite(value)) return value
      if (typeof value === 'string') {
        const time = Date.parse(value)
        return Number.isNaN(time) ? undefined : time
      }
    }
    return undefined
  } catch {
    const time = Date.parse(trimmed)
    return Number.isNaN(time) ? undefined : time
  }
}

/** Whether a real cleanup is due at `now`. */
export function isCleanupDue(lastCleanupAt: number | undefined, now: number): boolean {
  if (lastCleanupAt === undefined) return true
  return now - lastCleanupAt > CLEANUP_INTERVAL_MS
}

/** One single-flight, durable-marker sidecar cleanup. */
export class SidecarCleanup {
  private readonly now: () => number
  private timer: ReturnType<typeof setInterval> | undefined
  private inFlight: Promise<CleanupResult> | undefined

  constructor(private readonly options: SidecarCleanupOptions) {
    this.now = options.now ?? Date.now
  }

  /**
   * Trigger the startup check and the 24-hour unref timer. Returns a disposer
   * that stops the timer.
   */
  start(): () => void {
    void this.maybeRun()
    this.timer = setInterval(() => {
      void this.maybeRun()
    }, CLEANUP_INTERVAL_MS)
    this.timer.unref?.()
    return () => this.dispose()
  }

  /** Stop the timer. */
  dispose(): void {
    if (this.timer !== undefined) clearInterval(this.timer)
    this.timer = undefined
  }

  /**
   * Run the cleanup when due. Concurrent callers share the same in-flight run;
   * failures are logged and resolved with `ran: false`.
   */
  async maybeRun(): Promise<CleanupResult> {
    if (this.inFlight !== undefined) return this.inFlight
    const run = this.runOnce()
      .catch((error: unknown) => {
        this.options.logger?.warn(`dsh-tool-manage: session sidecar cleanup failed: ${messageOf(error)}`)
        return emptyResult(false)
      })
      .finally(() => {
        this.inFlight = undefined
      })
    this.inFlight = run
    return run
  }

  private markerPath(): string {
    return join(this.options.dir, CLEANUP_MARKER)
  }

  private async readLastCleanup(): Promise<number | undefined> {
    try {
      return parseCleanupMarker(await readFile(this.markerPath(), 'utf8'))
    } catch (error) {
      if (isNotFound(error)) return undefined
      this.options.logger?.warn(`dsh-tool-manage: could not read session cleanup marker: ${messageOf(error)}`)
      return undefined
    }
  }

  private async writeMarker(now: number): Promise<void> {
    const path = this.markerPath()
    await mkdir(this.options.dir, { recursive: true })
    await writeFile(path, `${JSON.stringify({ lastCleanupAt: new Date(now).toISOString() })}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    })
  }

  private async runOnce(): Promise<CleanupResult> {
    const now = this.now()
    const last = await this.readLastCleanup()
    if (!isCleanupDue(last, now)) return emptyResult(false)
    const result = emptyResult(true)
    let entries: string[]
    try {
      entries = await readdir(this.options.dir)
    } catch (error) {
      if (!isNotFound(error)) throw error
      entries = []
    }
    const tmp: string[] = []
    const corrupt: string[] = []
    const sidecars: string[] = []
    for (const entry of entries) {
      if (entry === CLEANUP_MARKER) continue
      if (entry.includes('.corrupt-')) corrupt.push(entry)
      else if (entry.endsWith('.tmp')) tmp.push(entry)
      else if (entry.endsWith('.json') && !entry.startsWith('.')) sidecars.push(entry)
    }
    await this.removeExpired(tmp, TMP_MAX_AGE_MS, now, result.removedTmp)
    await this.removeExpired(corrupt, CORRUPT_MAX_AGE_MS, now, result.removedCorrupt)
    const valid = await this.readValidSidecars(sidecars)
    const remaining: ValidSidecar[] = []
    for (const sidecar of valid) {
      if (sidecar.state.unlockedGroups.length === 0 && sidecar.state.unlockedTools.length === 0) {
        await this.removeSidecar(sidecar, result.removedEmpty)
      } else {
        remaining.push(sidecar)
      }
    }
    const existing = await this.listSessions()
    if (existing !== undefined) {
      for (const sidecar of remaining) {
        if (!existing.has(sidecar.sessionId)) {
          await this.removeSidecar(sidecar, result.removedOrphans)
        }
      }
    } else {
      await this.fallbackCleanup(remaining, now, result)
    }
    try {
      await this.writeMarker(now)
    } catch (error) {
      this.options.logger?.warn(`dsh-tool-manage: could not write session cleanup marker: ${messageOf(error)}`)
    }
    return result
  }

  private async listSessions(): Promise<ReadonlySet<string> | undefined> {
    if (this.options.listSessions === undefined) return undefined
    try {
      return await this.options.listSessions()
    } catch (error) {
      this.options.logger?.warn(`dsh-tool-manage: session list unavailable for sidecar cleanup: ${messageOf(error)}`)
      return undefined
    }
  }

  private async readValidSidecars(entries: readonly string[]): Promise<ValidSidecar[]> {
    const valid: ValidSidecar[] = []
    for (const entry of entries) {
      const encoded = entry.slice(0, -'.json'.length)
      let sessionId: string
      try {
        sessionId = decodeURIComponent(encoded)
      } catch {
        continue
      }
      if (sessionId === '') continue
      const path = join(this.options.dir, entry)
      let text: string
      let mtimeMs: number
      try {
        const [fileText, info] = await Promise.all([readFile(path, 'utf8'), stat(path)])
        text = fileText
        mtimeMs = info.mtimeMs
      } catch (error) {
        if (!isNotFound(error)) {
          this.options.logger?.warn(`dsh-tool-manage: could not read session sidecar ${path}: ${messageOf(error)}`)
        }
        continue
      }
      const decoded = decodeVersionedText(text, SESSION_VISIBILITY_CODEC)
      if (!decoded.ok) continue
      valid.push({ sessionId, path, mtimeMs, state: decoded.value })
    }
    return valid
  }

  private async removeExpired(
    entries: readonly string[],
    maxAge: number,
    now: number,
    removed: string[],
  ): Promise<void> {
    for (const entry of entries) {
      const path = join(this.options.dir, entry)
      try {
        const info = await stat(path)
        if (now - info.mtimeMs <= maxAge) continue
        await unlink(path)
        removed.push(entry)
      } catch (error) {
        if (!isNotFound(error)) {
          this.options.logger?.warn(`dsh-tool-manage: could not remove leftover ${path}: ${messageOf(error)}`)
        }
      }
    }
  }

  private async removeSidecar(sidecar: ValidSidecar, bucket: string[]): Promise<boolean> {
    try {
      await unlink(sidecar.path)
    } catch (error) {
      if (!isNotFound(error)) {
        this.options.logger?.warn(
          `dsh-tool-manage: could not remove session sidecar ${sidecar.path}: ${messageOf(error)}`,
        )
      }
      return false
    }
    bucket.push(sidecar.sessionId)
    try {
      this.options.onRemoved?.(sidecar.sessionId)
    } catch (error) {
      this.options.logger?.warn(
        `dsh-tool-manage: session cleanup callback failed for ${sidecar.sessionId}: ${messageOf(error)}`,
      )
    }
    return true
  }

  private async fallbackCleanup(remaining: ValidSidecar[], now: number, result: CleanupResult): Promise<void> {
    const survivors: ValidSidecar[] = []
    for (const sidecar of remaining) {
      if (now - sidecar.mtimeMs > SIDECAR_TTL_MS) {
        await this.removeSidecar(sidecar, result.removedByTtl)
      } else {
        survivors.push(sidecar)
      }
    }
    if (survivors.length <= MAX_SIDECARS) return
    const ordered = [...survivors].sort((left, right) => left.mtimeMs - right.mtimeMs)
    const excess = survivors.length - MAX_SIDECARS
    for (const sidecar of ordered.slice(0, excess)) {
      await this.removeSidecar(sidecar, result.removedByLimit)
    }
  }
}
