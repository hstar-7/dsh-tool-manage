/**
 * Shared open-issue count for the panel tab and the sidebar entry.
 *
 * The sidebar entry is mounted even while the panel is closed, so the first
 * subscriber owns the lightweight `/issue/counts` polling. The issues tab
 * publishes its fresher count after each full-list read or status change, and
 * a poll that started before such a write is discarded instead of overwriting
 * it.
 */
import React from 'react'

import { fetchIssueCounts } from './api.ts'

/** How often the sidebar badge re-reads counts while mounted. */
const POLL_MS = 30_000

let openCount: number | null = null
/** Bumped by an authoritative local count so an older in-flight poll cannot land. */
let revision = 0
let inflight: Promise<void> | null = null
let timer: ReturnType<typeof setInterval> | null = null
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

function apply(next: number): void {
  if (openCount === next) return
  openCount = next
  emit()
}

function onFocus(): void {
  void refreshOpenIssueCount()
}

function onVisibilityChange(): void {
  if (typeof document !== 'undefined' && document.visibilityState === 'visible') void refreshOpenIssueCount()
}

function startPolling(): void {
  void refreshOpenIssueCount()
  if (typeof window === 'undefined' || timer !== null) return
  timer = setInterval(() => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
    void refreshOpenIssueCount()
  }, POLL_MS)
  window.addEventListener('focus', onFocus)
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibilityChange)
}

function stopPolling(): void {
  if (timer !== null) {
    clearInterval(timer)
    timer = null
  }
  if (typeof window === 'undefined') return
  window.removeEventListener('focus', onFocus)
  if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibilityChange)
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (listeners.size === 1) startPolling()
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) stopPolling()
  }
}

/** Current open count, or null before the first answer. */
export function openIssueCountSnapshot(): number | null {
  return openCount
}

/** Publish a count already derived from a full issue-list read or mutation. */
export function setOpenIssueCount(next: number): void {
  revision += 1
  apply(next)
}

/** Refresh the lightweight counts endpoint; failures stay retryable. */
export async function refreshOpenIssueCount(): Promise<void> {
  if (inflight !== null) return await inflight
  const started = revision
  inflight = (async () => {
    try {
      const counts = await fetchIssueCounts()
      if (revision === started) apply(counts.open)
    } catch {
      // The next focus, visibility change, or poll retries; the badge has no error state.
    } finally {
      inflight = null
    }
  })()
  return await inflight
}

/** Subscribe a component to the open-issue count; the first listener starts polling. */
export function useOpenIssueCount(): number | null {
  return React.useSyncExternalStore(subscribe, openIssueCountSnapshot)
}
