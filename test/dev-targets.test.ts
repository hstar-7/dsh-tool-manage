/**
 * DEV mark storage and matching: atomic set, quarantine, server shadowing,
 * Skill/tool targets, and reminder text.
 */
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import { DevTargetStore, devNoticeText, matchDevTarget, readDevTargets, ToolError } from '../lib/index.js'

const roots: string[] = []
async function scratch(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-dev-targets-'))
  roots.push(dir)
  return dir
}
after(async () => {
  await Promise.all(roots.map((dir) => rm(dir, { recursive: true, force: true })))
})

test('store adds, replaces, and removes one mark atomically', async () => {
  const path = join(await scratch(), 'dev-targets.json')
  const store = new DevTargetStore(path)
  assert.deepEqual(store.list().targets, [])
  await store.set('skill', 'dev-loop', true)
  await store.set('mcp-server', 'demo', true)
  assert.deepEqual(store.list().targets, [
    { kind: 'skill', name: 'dev-loop' },
    { kind: 'mcp-server', name: 'demo' },
  ])
  await store.set('skill', 'dev-loop', true)
  assert.equal(store.list().targets.length, 2)
  await store.set('skill', 'dev-loop', false)
  assert.deepEqual(store.list().targets, [{ kind: 'mcp-server', name: 'demo' }])
  const onDisk = JSON.parse(await readFile(path, 'utf8')) as { version: number; targets: unknown[] }
  assert.equal(onDisk.version, 1)
  assert.equal(onDisk.targets.length, 1)
})

test('a damaged document is quarantined and stays writable', async () => {
  const dir = await scratch()
  const path = join(dir, 'dev-targets.json')
  await writeFile(path, '{not json', 'utf8')
  const read = await readDevTargets(path)
  assert.deepEqual(read.targets, [])
  assert.equal(read.warnings.length, 1)
  const store = new DevTargetStore(path)
  await store.load()
  await store.set('tool', 'run_code', true)
  assert.deepEqual(store.list().targets, [{ kind: 'tool', name: 'run_code' }])
  const files = await readdir(dir)
  assert.ok(files.some((name) => name.startsWith('dev-targets.json.corrupt-')))
})

test('an unsupported version refuses writes', async () => {
  const path = join(await scratch(), 'dev-targets.json')
  await writeFile(path, JSON.stringify({ version: 99, targets: [] }), 'utf8')
  const store = new DevTargetStore(path)
  const loaded = await store.load()
  assert.equal(loaded.writeBlocked, true)
  await assert.rejects(
    () => store.set('tool', 'run_code', true),
    (error: unknown) => error instanceof ToolError && error.code === 'read_only',
  )
})

test('server marks shadow tool marks', () => {
  const targets = [
    { kind: 'mcp-server' as const, name: 'demo' },
    { kind: 'mcp-tool' as const, name: 'mcp__demo__search' },
  ]
  const match = matchDevTarget(targets, 'mcp__demo__search', {})
  assert.equal(match?.key, 'mcp-server:demo')
  assert.deepEqual(match?.target, { kind: 'mcp', name: 'mcp__demo__search' })
  assert.equal(matchDevTarget(targets, 'mcp__demo__other', {})?.key, 'mcp-server:demo')
})

test('server names containing __ match by longest prefix', () => {
  const targets = [{ kind: 'mcp-server' as const, name: 'my__server' }]
  assert.equal(matchDevTarget(targets, 'mcp__my__server__run', {})?.key, 'mcp-server:my__server')
  assert.equal(matchDevTarget(targets, 'mcp__my__servery__run', {}), undefined)
})

test('tool marks match only exact public names', () => {
  const targets = [{ kind: 'mcp-tool' as const, name: 'mcp__demo__search' }]
  assert.equal(matchDevTarget(targets, 'mcp__demo__search', {})?.key, 'mcp-tool:mcp__demo__search')
  assert.equal(matchDevTarget(targets, 'mcp__demo__search_2', {}), undefined)
})

test('Skill and tool marks derive their report targets from the call', () => {
  const skill = matchDevTarget([{ kind: 'skill', name: 'dev-loop' }], 'skill', { name: 'dev-loop' })
  assert.deepEqual(skill?.target, { kind: 'skill', name: 'dev-loop' })
  assert.equal(matchDevTarget([{ kind: 'skill', name: 'dev-loop' }], 'skill', { name: 7 }), undefined)
  const tool = matchDevTarget([{ kind: 'tool', name: 'run_code' }], 'run_code', {})
  assert.deepEqual(tool?.target, { kind: 'tool', name: 'run_code' })
})

test('reminder text is short and carries the exact target and issue tool', () => {
  const text = devNoticeText(
    { key: 'mcp-server:demo', label: 'MCP 服务 demo', target: { kind: 'mcp', name: 'mcp__demo__search' } },
    'mcp__dsh-tool-manage__issue_manage',
  )
  assert.match(text, /测试模式/)
  assert.match(text, /mcp__dsh-tool-manage__issue_manage/)
  assert.match(text, /"kind":"mcp","name":"mcp__demo__search"/)
  assert.ok(text.length < 160)
  assert.doesNotMatch(text, /参数|severity|title/)
})

test('a group mark covers current members and wins over a per-tool mark', () => {
  const targets = [
    { kind: 'tool-group' as const, name: 'ops' },
    { kind: 'tool' as const, name: 'bash' },
  ]
  const resolve = (tool: string): string | undefined => (tool === 'bash' ? 'ops' : undefined)
  const match = matchDevTarget(targets, 'bash', {}, resolve)
  assert.equal(match?.key, 'tool-group:ops')
  assert.deepEqual(match?.target, { kind: 'tool', name: 'bash' })
  // A member added later is covered by the same mark.
  assert.equal(matchDevTarget(targets, 'read', {}, () => 'ops')?.key, 'tool-group:ops')
  // MCP and the skill dispatcher are not group members.
  assert.equal(matchDevTarget(targets, 'mcp__demo__search', {}, resolve), undefined)
  assert.equal(
    matchDevTarget(targets, 'skill', {}, () => 'ops'),
    undefined,
  )
})
