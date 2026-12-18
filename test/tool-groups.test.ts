/**
 * Tool-group storage and membership: the default group is virtual, deleting a
 * group returns its members to default, and protection fixes `run_code`.
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import {
  ToolGroupStore,
  buildToolGroups,
  emptyPolicy,
  mcpDescriptionOf,
  normalizeToolGroupDocument,
  runCodeTool,
  toolGroupIssues,
} from '../lib/index.js'
import type { ProtectionConfig } from '../lib/index.js'

const roots: string[] = []
async function scratch(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-tool-groups-'))
  roots.push(dir)
  return dir
}
after(async () => {
  await Promise.all(roots.map((dir) => rm(dir, { recursive: true, force: true })))
})

const protection: ProtectionConfig = {
  version: 1,
  groups: { default: { locked: ['rename', 'delete', 'groupTest'], injection: 'configurable' } },
  tools: { run_code: { group: 'default', locked: ['group', 'toolTest', 'config'], injection: 'always' } },
}

test('normalizes groups and assignments; default and bad records are dropped', () => {
  const { document, warnings } = normalizeToolGroupDocument({
    version: 1,
    groups: {
      ops: { name: 'Ops' },
      default: { name: 'Default' },
      'bad id': { name: 'Bad' },
      dup: { name: 'ops' },
    },
    assignments: { bash: 'ops', read: 'default', bad: 'missing id', gone: 'removed' },
  })
  assert.deepEqual(Object.keys(document.groups), ['ops'])
  assert.deepEqual(document.assignments, { bash: 'ops', gone: 'removed' })
  assert.ok(warnings.length >= 3)
})

test('store creates, renames, assigns, and deletes with fallback to default', async () => {
  const path = join(await scratch(), 'tool-groups.json')
  const store = new ToolGroupStore(path, () => protection)
  store.loadSync()
  const created = await store.createGroup('Ops')
  assert.equal(store.current().groups[created.id]?.name, 'Ops')
  await store.renameGroup(created.id, 'Operations')
  assert.equal(store.current().groups[created.id]?.name, 'Operations')
  await store.assignTool('bash', created.id, new Set(['bash', 'read']))
  assert.equal(store.groupOf('bash'), created.id)
  await store.assignTool('bash', 'default', new Set(['bash', 'read']))
  assert.equal(store.groupOf('bash'), 'default')
  await store.assignTool('read', created.id)
  const deleted = await store.deleteGroup(created.id)
  assert.deepEqual(deleted.members, ['read'])
  assert.equal(store.groupOf('read'), 'default')
  const parsed = JSON.parse(await readFile(path, 'utf8')) as { groups: Record<string, unknown> }
  assert.deepEqual(parsed.groups, {})
})

test('batch assignment writes all members in one pass and aborts on a protected tool', async () => {
  const path = join(await scratch(), 'tool-groups.json')
  const store = new ToolGroupStore(path, () => protection)
  store.loadSync()
  const created = await store.createGroup('Batch')
  await store.assignTools(['bash', 'read'], created.id, new Set(['bash', 'read']))
  assert.equal(store.groupOf('bash'), created.id)
  assert.equal(store.groupOf('read'), created.id)
  const before = await readFile(path, 'utf8')
  await assert.rejects(() => store.assignTools(['bash', 'run_code'], created.id), /保护配置固定|受保护/)
  assert.equal(await readFile(path, 'utf8'), before)
})

test('run_code cannot be moved and the default group cannot be deleted', async () => {
  const path = join(await scratch(), 'tool-groups.json')
  const store = new ToolGroupStore(path, () => protection)
  store.loadSync()
  await assert.rejects(() => store.assignTool('run_code', 'default'), /保护配置固定|受保护/)
  await assert.rejects(() => store.deleteGroup('default'), /默认分组不能删除/)
})

test('a damaged document is quarantined and group health stays unknown', async () => {
  const dir = await scratch()
  const path = join(dir, 'tool-groups.json')
  await writeFile(path, '{ not json', 'utf8')
  const store = new ToolGroupStore(path, () => protection)
  store.loadSync()
  assert.equal(store.status().readable, false)
  assert.equal(store.status().writeBlocked, false)
  await store.createGroup('Ops')
  const issues = toolGroupIssues(store.current(), emptyPolicy(), [], { groupsReadable: false, toolsComplete: false })
  assert.equal(issues.length, 0)
})

test('buildToolGroups pins default first and assigns run_code to it', () => {
  const document = {
    version: 1 as const,
    groups: { ops: { name: 'Ops', createdAt: 'x', updatedAt: 'x' } },
    assignments: { bash: 'ops' },
  }
  const groups = buildToolGroups(document, emptyPolicy(), protection, ['bash', 'read', 'run_code'])
  assert.equal(groups[0]?.id, 'default')
  assert.deepEqual(groups[0]?.members, ['read', 'run_code'])
  assert.deepEqual(groups[1]?.members, ['bash'])
  const runCode = runCodeTool(protection)
  assert.equal(runCode.group, 'default')
  assert.equal(runCode.protection?.injection, 'always')
  assert.equal(runCode.enforceable, false)
})

test('group descriptions normalize, persist, update, clear, and reach the wire shape', async () => {
  const normalized = normalizeToolGroupDocument({
    version: 1,
    defaultDescription: 'Default tools',
    groups: {
      ops: { name: 'Ops', description: '  Ops tools  ' },
      broken: { name: 'Broken', description: 'x'.repeat(501) },
    },
    assignments: {},
  })
  assert.equal(normalized.document.defaultDescription, 'Default tools')
  assert.equal(normalized.document.groups['ops']?.description, 'Ops tools')
  assert.equal(normalized.document.groups['broken']?.description, undefined)
  assert.ok(normalized.warnings.some((warning) => warning.includes('描述过长')))

  const path = join(await scratch(), 'tool-groups.json')
  const store = new ToolGroupStore(path, () => protection)
  store.loadSync()
  await store.saveGroup('default', { description: 'Default desc' })
  const created = await store.createGroup('Ops', 'Ops desc')
  assert.equal(store.current().groups[created.id]?.description, 'Ops desc')
  await store.saveGroup(created.id, { name: 'Operations', description: 'New desc' })
  assert.equal(store.current().groups[created.id]?.name, 'Operations')
  assert.equal(store.current().groups[created.id]?.description, 'New desc')
  assert.deepEqual(
    buildToolGroups(store.current(), emptyPolicy(), protection, ['bash']).map((group) => [group.id, group.description]),
    [
      ['default', 'Default desc'],
      [created.id, 'New desc'],
    ],
  )
  await store.saveGroup(created.id, { description: '' })
  assert.equal(store.current().groups[created.id]?.description, undefined)
  await store.saveGroup('default', { description: '' })
  assert.equal(store.current().defaultDescription, undefined)
  await assert.rejects(() => store.saveGroup('default', { name: 'Renamed' }), /默认分组不能改名/)
  await assert.rejects(() => store.saveGroup(created.id, { description: 'x'.repeat(501) }), /不能超过 500/)
})

test('MCP virtual group descriptions normalize, save, update, and clear', async () => {
  const normalized = normalizeToolGroupDocument({
    version: 1,
    mcpDescriptions: {
      'Context-7': '  文档检索工具  ',
      'bad name': 'invalid key',
      Empty: '   ',
      Long: 'x'.repeat(501),
    },
    assignments: {},
  })
  assert.deepEqual(normalized.document.mcpDescriptions, { 'Context-7': '文档检索工具' })
  assert.ok(normalized.warnings.length >= 2)
  const clean = normalizeToolGroupDocument({ version: 1, mcpDescriptions: [], assignments: {} })
  assert.equal(clean.document.mcpDescriptions, undefined)
  assert.ok(clean.warnings.some((warning) => warning.includes('MCP 分组描述无效')))

  const valueWarning = normalizeToolGroupDocument({ version: 1, mcpDescriptions: { Bad: 42 }, assignments: {} })
  assert.equal(valueWarning.document.mcpDescriptions, undefined)
  assert.ok(valueWarning.warnings.some((warning) => warning.includes('描述无效')))

  const path = join(await scratch(), 'tool-groups.json')
  const store = new ToolGroupStore(path, () => protection)
  store.loadSync()
  await store.saveMcpDescription('Context-7', '  文档检索工具  ')
  assert.equal(mcpDescriptionOf(store.current(), 'Context-7'), '文档检索工具')
  assert.equal(mcpDescriptionOf(store.current(), 'missing'), undefined)
  await store.saveMcpDescription('Context-7', '')
  assert.equal(mcpDescriptionOf(store.current(), 'Context-7'), undefined)
  assert.equal(store.current().mcpDescriptions, undefined)
  await assert.rejects(() => store.saveMcpDescription('bad name', 'x'), /MCP 服务名无效/)
  await assert.rejects(() => store.saveMcpDescription('Context-7', 'x'.repeat(501)), /不能超过 500/)
  const parsed = JSON.parse(await readFile(path, 'utf8')) as { mcpDescriptions?: unknown }
  assert.equal(parsed.mcpDescriptions, undefined)
})
