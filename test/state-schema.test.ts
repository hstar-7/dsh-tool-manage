/**
 * D-018 state schema channel: policy migration chain, unsupported-version
 * preservation, and the write-blocked behavior of the state stores.
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import {
  McpPolicyController,
  normalizePolicy,
  readCustomSkillDirectories,
  readIssueDocument,
  readSkillRootsWithStatus,
  readVariableDocument,
  saveCustomSkillDirectories,
  saveVariable,
  SessionVisibilityStore,
  skillRootsPath,
  ToolError,
  ToolGroupStore,
  variablesPath,
} from '../lib/index.js'

const roots: string[] = []
const previousHome = process.env.DSH_HOME
async function scratch(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-state-schema-'))
  roots.push(dir)
  return dir
}
async function tempHome(): Promise<string> {
  const dir = await scratch()
  process.env.DSH_HOME = dir
  return join(dir, 'dsh-tool-manage')
}
after(async () => {
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  await Promise.all(roots.map((dir) => rm(dir, { recursive: true, force: true })))
})

test('policy schema versions 1/3/4/5/6 migrate step by step to v7', () => {
  for (const version of [1, 3]) {
    const policy = normalizePolicy({
      version,
      mcp: { github: { default: true } },
      skillInjection: { demo: { default: false } },
      icons: { github: 'GH' },
    })
    assert.equal(policy.version, 7)
    assert.deepEqual(policy.mcp, {})
    assert.deepEqual(policy.skillInjection, {})
    assert.deepEqual(policy.icons, {})
    assert.deepEqual(policy.toolGroups, {})
  }
  const v4 = normalizePolicy({
    version: 4,
    mcp: { github: { default: true, presets: { review: false } } },
    skillInjection: { demo: { default: false } },
    icons: { github: 'GH' },
  })
  assert.deepEqual(v4.mcp, { github: { default: 'visible', presets: { review: 'on-demand' } } })
  assert.deepEqual(v4.skillInjection, { demo: { default: false, presets: {} } })
  assert.deepEqual(v4.icons, { github: 'GH' })
  assert.deepEqual(v4.toolGroups, {})
  const v5 = normalizePolicy({ version: 5, mcp: { github: { default: false, presets: { review: true } } } })
  assert.deepEqual(v5.mcp, { github: { default: 'on-demand', presets: { review: 'visible' } } })
  assert.deepEqual(v5.toolGroups, {})
  const v6 = normalizePolicy({
    version: 6,
    mcp: { github: { default: true } },
    toolGroups: { ops: { default: false, presets: { review: true } } },
    skillInjection: { demo: { default: false } },
  })
  assert.equal(v6.version, 7)
  assert.deepEqual(v6.mcp, { github: { default: 'visible', presets: {} } })
  assert.deepEqual(v6.toolGroups, { ops: { default: 'on-demand', presets: { review: 'visible' } } })
  assert.deepEqual(v6.skillInjection, { demo: { default: false, presets: {} } })
})

test('unsupported policy versions reject migration and are kept on disk', async () => {
  assert.throws(() => normalizePolicy({ version: 0, mcp: {} }), /unsupported version/)
  assert.throws(() => normalizePolicy({ version: 8, mcp: {} }), /unsupported version/)
  const dir = await scratch()
  const path = join(dir, 'policy.json')
  const original = JSON.stringify({ version: 99, mcp: {} })
  await writeFile(path, original, 'utf8')
  const warnings: string[] = []
  const host = {
    on: () => () => {},
    get: () => undefined,
    logger: { warn: (message: string) => warnings.push(message) },
  }
  const controller = new McpPolicyController(host, path)
  await controller.start()
  assert.equal(controller.status().writeBlocked, true)
  assert.match(controller.status().error ?? '', /1~7|支持/)
  assert.equal(await readFile(path, 'utf8'), original)
  assert.deepEqual(await readdir(dir), ['policy.json'])
  await assert.rejects(() => controller.save({ version: 7, mcp: {} }), /禁止|拒绝|不支持/)
  assert.equal(await readFile(path, 'utf8'), original)
})

test('an unsupported tool-groups document is preserved and blocks writes', async () => {
  const dir = await scratch()
  const path = join(dir, 'tool-groups.json')
  const original = JSON.stringify({ version: 2, groups: {}, assignments: {} })
  await writeFile(path, original, 'utf8')
  const store = new ToolGroupStore(path)
  store.loadSync()
  assert.equal(store.status().writeBlocked, true)
  assert.equal(store.status().readable, false)
  assert.match(store.status().warnings.join(' '), /1~1/)
  await assert.rejects(
    () => store.createGroup('Ops'),
    (error: unknown) => error instanceof ToolError && error.code === 'read_only' && /1~1/.test(error.message),
  )
  assert.equal(await readFile(path, 'utf8'), original)
  assert.deepEqual(await readdir(dir), ['tool-groups.json'])
})

test('a missing version on issues.json is unsupported, preserved, and blocks writes', async () => {
  const dir = await tempHome()
  await mkdir(dir, { recursive: true })
  const path = join(dir, 'issues.json')
  const original = JSON.stringify({ issues: [] })
  await writeFile(path, original, 'utf8')
  const read = await readIssueDocument()
  assert.equal(read.writeBlocked, true)
  assert.match(read.warnings.join(' '), /1~1/)
  assert.equal(await readFile(path, 'utf8'), original)
  assert.deepEqual(await readdir(dir), ['issues.json'])
})

test('variables unsupported versions and corrupt JSON are preserved and block reads and writes', async () => {
  const dir = await tempHome()
  await mkdir(dir, { recursive: true })
  const path = variablesPath()
  const credentials = {
    async resolve(): Promise<undefined> {
      return undefined
    },
    async describe(): Promise<{ configured: boolean; writable: boolean }> {
      return { configured: false, writable: true }
    },
    async set(): Promise<void> {},
    async unset(): Promise<void> {},
  }
  const host = { get: (name: string) => (name === 'credentials' ? credentials : undefined) }
  const unsupported = JSON.stringify({ version: 2, variables: {} })
  await writeFile(path, unsupported, 'utf8')
  await assert.rejects(
    () => readVariableDocument(),
    (error: unknown) => error instanceof ToolError && error.code === 'read_only' && /1~1/.test(error.message),
  )
  await assert.rejects(
    () => saveVariable(host, { name: 'token' }, 'human'),
    (error: unknown) => error instanceof ToolError && error.code === 'read_only' && /1~1/.test(error.message),
  )
  assert.equal(await readFile(path, 'utf8'), unsupported)
  assert.deepEqual(await readdir(dir), ['variables.json'])

  const damaged = '{ not json'
  await writeFile(path, damaged, 'utf8')
  await assert.rejects(
    () => readVariableDocument(),
    (error: unknown) => error instanceof ToolError && error.code === 'read_only',
  )
  await assert.rejects(
    () => saveVariable(host, { name: 'token' }, 'human'),
    (error: unknown) => error instanceof ToolError && error.code === 'read_only',
  )
  assert.equal(await readFile(path, 'utf8'), damaged)
  assert.deepEqual(await readdir(dir), ['variables.json'])
})

test('skill-roots unsupported versions and corrupt JSON are preserved and block saves', async () => {
  const dir = await tempHome()
  await mkdir(dir, { recursive: true })
  const path = skillRootsPath()
  const unsupported = JSON.stringify({ version: 2, directories: ['/tmp/example'] })
  await writeFile(path, unsupported, 'utf8')
  assert.deepEqual(await readCustomSkillDirectories(), [])
  const status = await readSkillRootsWithStatus()
  assert.equal(status.writeBlocked, true)
  assert.match(status.warnings.join(' '), /1~1/)
  await assert.rejects(
    () => saveCustomSkillDirectories(['/tmp/other']),
    (error: unknown) => error instanceof ToolError && error.code === 'read_only' && /1~1/.test(error.message),
  )
  assert.equal(await readFile(path, 'utf8'), unsupported)

  const damaged = '{ not json'
  await writeFile(path, damaged, 'utf8')
  assert.deepEqual(await readCustomSkillDirectories(), [])
  await assert.rejects(
    () => saveCustomSkillDirectories(['/tmp/other']),
    (error: unknown) => error instanceof ToolError && error.code === 'read_only',
  )
  assert.equal(await readFile(path, 'utf8'), damaged)

  await writeFile(path, JSON.stringify({ directories: ['/tmp/legacy'] }), 'utf8')
  assert.deepEqual(await readCustomSkillDirectories(), ['/tmp/legacy'])
  await saveCustomSkillDirectories(['/tmp/next'])
  assert.deepEqual(await readCustomSkillDirectories(), ['/tmp/next'])
  assert.equal((JSON.parse(await readFile(path, 'utf8')) as { version: number }).version, 1)
})

test('an unsupported session sidecar is kept, blocks writes, and is not quarantined', async () => {
  const dir = await scratch()
  const path = join(dir, `${encodeURIComponent('s1')}.json`)
  const original = JSON.stringify({ version: 2, unlockedGroups: [], unlockedTools: [] })
  await writeFile(path, original, 'utf8')
  const store = new SessionVisibilityStore(dir)
  store.loadSync()
  await assert.rejects(() => store.set('s1', { version: 1, unlockedGroups: ['ops'], unlockedTools: [] }), /1~1/)
  assert.equal(await readFile(path, 'utf8'), original)
  assert.deepEqual(await readdir(dir), [`${encodeURIComponent('s1')}.json`])
})
