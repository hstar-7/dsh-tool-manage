/**
 * D-018 session sidecar cleanup: durable 24h marker, single-flight, session
 * reconciliation, empty sidecar removal, leftover expiry, and TTL/count fallback.
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import {
  CLEANUP_INTERVAL_MS,
  CLEANUP_MARKER,
  CORRUPT_MAX_AGE_MS,
  MAX_SIDECARS,
  SIDECAR_TTL_MS,
  SidecarCleanup,
  TMP_MAX_AGE_MS,
} from '../lib/index.js'

const roots: string[] = []
async function scratch(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-sidecar-cleanup-'))
  roots.push(dir)
  return dir
}
after(async () => {
  await Promise.all(roots.map((dir) => rm(dir, { recursive: true, force: true })))
})

function sidecarName(sessionId: string): string {
  return `${encodeURIComponent(sessionId)}.json`
}

const NON_EMPTY = JSON.stringify({ version: 1, unlockedGroups: ['ops'], unlockedTools: [] })
const EMPTY = JSON.stringify({ version: 1, unlockedGroups: [], unlockedTools: [] })

async function writeSidecar(dir: string, sessionId: string, content: string = NON_EMPTY): Promise<string> {
  const path = join(dir, sidecarName(sessionId))
  await writeFile(path, content, 'utf8')
  return path
}

test('the cleanup runs once per 24 hours, keeps a durable marker, and is single-flight', async () => {
  const dir = await scratch()
  await writeSidecar(dir, 's1')
  let currentNow = Date.now()
  let release: (() => void) | undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let listCalls = 0
  const cleanup = new SidecarCleanup({
    dir,
    now: () => currentNow,
    listSessions: async () => {
      listCalls++
      await gate
      return new Set(['s1'])
    },
  })
  const first = cleanup.maybeRun()
  const second = cleanup.maybeRun()
  await new Promise((resolve) => setTimeout(resolve, 0))
  release?.()
  const [left, right] = await Promise.all([first, second])
  assert.equal(listCalls, 1)
  assert.equal(left.ran, true)
  assert.deepEqual(right, left)
  const marker = JSON.parse(await readFile(join(dir, CLEANUP_MARKER), 'utf8')) as { lastCleanupAt: string }
  assert.equal(Date.parse(marker.lastCleanupAt), currentNow)

  let secondCalls = 0
  const restarted = new SidecarCleanup({
    dir,
    now: () => currentNow,
    listSessions: () => {
      secondCalls++
      return new Set(['s1'])
    },
  })
  assert.equal((await restarted.maybeRun()).ran, false)
  currentNow += CLEANUP_INTERVAL_MS
  assert.equal((await restarted.maybeRun()).ran, false)
  assert.equal(secondCalls, 0)
  currentNow += 1
  assert.equal((await restarted.maybeRun()).ran, true)
  assert.equal(secondCalls, 1)
  restarted.dispose()
  cleanup.dispose()
})

test('session reconciliation removes orphans and empty sidecars, and expires old leftovers', async () => {
  const dir = await scratch()
  await writeSidecar(dir, 's1')
  await writeSidecar(dir, 'orphan')
  await writeSidecar(dir, 'empty', EMPTY)
  const unsupportedPath = join(dir, sidecarName('future'))
  const unsupported = JSON.stringify({ version: 2, unlockedGroups: ['ops'], unlockedTools: [] })
  await writeFile(unsupportedPath, unsupported, 'utf8')
  const oldCorrupt = join(dir, 's1.json.corrupt-old')
  const freshCorrupt = join(dir, 's1.json.corrupt-fresh')
  const oldTmp = join(dir, 's1.json.1.old.tmp')
  const freshTmp = join(dir, 's1.json.1.fresh.tmp')
  for (const path of [oldCorrupt, freshCorrupt, oldTmp, freshTmp]) await writeFile(path, 'x', 'utf8')
  const now = Date.now()
  await utimes(oldCorrupt, new Date(now - CORRUPT_MAX_AGE_MS - 1000), new Date(now - CORRUPT_MAX_AGE_MS - 1000))
  await utimes(oldTmp, new Date(now - TMP_MAX_AGE_MS - 1000), new Date(now - TMP_MAX_AGE_MS - 1000))
  const removed: string[] = []
  const cleanup = new SidecarCleanup({
    dir,
    now: () => now,
    listSessions: () => new Set(['s1', 'empty', 'future']),
    onRemoved: (sessionId) => removed.push(sessionId),
  })
  const result = await cleanup.maybeRun()
  assert.equal(result.ran, true)
  assert.deepEqual(result.removedOrphans, ['orphan'])
  assert.deepEqual(result.removedEmpty, ['empty'])
  assert.deepEqual(result.removedCorrupt, ['s1.json.corrupt-old'])
  assert.deepEqual(result.removedTmp, ['s1.json.1.old.tmp'])
  assert.deepEqual(removed.sort(), ['empty', 'orphan'])
  const entries = await readdir(dir)
  assert.ok(entries.includes(sidecarName('s1')))
  assert.ok(entries.includes('s1.json.corrupt-fresh'))
  assert.ok(entries.includes('s1.json.1.fresh.tmp'))
  assert.ok(entries.includes(CLEANUP_MARKER))
  assert.equal(await readFile(unsupportedPath, 'utf8'), unsupported)
  assert.equal(
    entries.some((entry) => entry.includes('corrupt-') && entry === 's1.json.corrupt-old'),
    false,
  )
})

test('without listSessions the cleanup falls back to TTL and the 500-sidecar cap', async () => {
  const dir = await scratch()
  const ids: string[] = []
  for (let index = 0; index <= MAX_SIDECARS; index++) ids.push(`f${String(index)}`)
  await Promise.all(ids.map((id) => writeSidecar(dir, id)))
  const oldPath = await writeSidecar(dir, 'ttl-old')
  const now = Date.now()
  for (const [index, id] of ids.entries()) {
    const time = new Date(now - 100_000 + index * 100)
    await utimes(join(dir, sidecarName(id)), time, time)
  }
  const oldTime = new Date(now - SIDECAR_TTL_MS - 1000)
  await utimes(oldPath, oldTime, oldTime)
  const cleanup = new SidecarCleanup({ dir, now: () => now, listSessions: () => undefined })
  const result = await cleanup.maybeRun()
  assert.deepEqual(result.removedByTtl, ['ttl-old'])
  assert.deepEqual(result.removedByLimit, ['f0'])
  const entries = (await readdir(dir)).filter((entry) => entry !== CLEANUP_MARKER)
  assert.equal(entries.length, MAX_SIDECARS)
  assert.equal(entries.includes(sidecarName('f0')), false)
  assert.equal(entries.includes(sidecarName('f500')), true)
})

test('a failing session list is logged and falls back without throwing', async () => {
  const dir = await scratch()
  await writeSidecar(dir, 'old')
  const now = Date.now()
  const path = join(dir, sidecarName('old'))
  await utimes(path, new Date(now - SIDECAR_TTL_MS - 1000), new Date(now - SIDECAR_TTL_MS - 1000))
  const warnings: string[] = []
  const cleanup = new SidecarCleanup({
    dir,
    now: () => now,
    logger: { warn: (message: string) => warnings.push(message) },
    listSessions: async () => {
      throw new Error('session query offline')
    },
  })
  const result = await cleanup.maybeRun()
  assert.equal(result.ran, true)
  assert.deepEqual(result.removedByTtl, ['old'])
  assert.ok(warnings.some((warning) => warning.includes('session query offline')))
  await assert.rejects(() => stat(path))
})
