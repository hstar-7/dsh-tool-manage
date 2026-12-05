/**
 * Shared DEV marks for detail pages.
 *
 * One module-level snapshot keeps every open detail page in sync; the panel
 * never fetches the mark list once per row.
 */
import React from 'react'

import type { DevTarget, DevTargetKind } from '../shared/dev.js'
import { fetchDevTargets, setDevTarget } from './api.js'

const EMPTY: DevTarget[] = []
let snapshot: DevTarget[] | null = null
let inflight: Promise<readonly DevTarget[]> | null = null
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshot(): DevTarget[] {
  return snapshot ?? EMPTY
}

/** Load once; a failed load stays retryable on the next mount. */
async function ensureLoaded(): Promise<readonly DevTarget[]> {
  if (snapshot !== null) return snapshot
  if (inflight !== null) return await inflight
  inflight = (async () => {
    try {
      const result = await fetchDevTargets()
      // A detail-page toggle may have written a newer snapshot while this
      // initial read was in flight; never overwrite it with the stale read.
      if (snapshot === null) {
        snapshot = result.targets
        emit()
      }
      return snapshot
    } finally {
      inflight = null
    }
  })()
  return await inflight
}

/** All current marks, subscribed. */
export function useDevTargets(): readonly DevTarget[] {
  const targets = React.useSyncExternalStore(subscribe, getSnapshot)
  React.useEffect(() => {
    void ensureLoaded().catch(() => undefined)
  }, [])
  return targets
}

/** One target's mark plus a setter; failures are thrown to the caller. */
export function useDevMark(
  kind: DevTargetKind,
  name: string,
): { marked: boolean; set: (enabled: boolean) => Promise<void> } {
  const targets = useDevTargets()
  const marked = targets.some((target) => target.kind === kind && target.name === name)
  const set = React.useCallback(
    async (enabled: boolean): Promise<void> => {
      const result = await setDevTarget(kind, name, enabled)
      snapshot = result.targets
      emit()
    },
    [kind, name],
  )
  return { marked, set }
}
