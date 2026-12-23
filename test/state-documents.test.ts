/**
 * D-018 state document probe, export, and reset routes.
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import {
  attachToolManagerRoutes,
  DEFAULT_DESCRIPTION_PROMPT_TEMPLATE,
  DEFAULT_ISSUE_PROMPT_TEMPLATE,
  DevTargetStore,
  descriptionSettingsPath,
  devTargetsPath,
  exportStateDocument,
  issueSettingsPath,
  issuesPath,
  listStateDocuments,
  McpPolicyController,
  policyPath,
  probeStateDocument,
  resetStateDocument,
  skillRootsPath,
  STATE_DOCUMENTS_PATH,
  STATE_DOCUMENT_EXPORT_PATH,
  STATE_DOCUMENT_RESET_PATH,
  ToolGroupStore,
  toolGroupsPath,
  variablesPath,
} from '../lib/index.js'

const roots: string[] = []
const previousHome = process.env.DSH_HOME
async function scratch(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-state-docs-'))
  roots.push(dir)
  return dir
}
async function tempHome(): Promise<string> {
  const dir = await scratch()
  process.env.DSH_HOME = dir
  const state = join(dir, 'dsh-tool-manage')
  await mkdir(state, { recursive: true })
  return state
}
after(async () => {
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  await Promise.all(roots.map((dir) => rm(dir, { recursive: true, force: true })))
})

function fakePolicyHost() {
  return {
    on: () => () => {},
    get: () => undefined,
    logger: { warn: () => {} },
  }
}

test('state documents probe ok, unsupported, corrupt, and missing files', async () => {
  const state = await tempHome()
  await writeFile(
    join(state, 'policy.json'),
    JSON.stringify({ version: 4, mcp: {}, skillInjection: {}, icons: {} }),
    'utf8',
  )
  await writeFile(join(state, 'tool-groups.json'), JSON.stringify({ version: 9, groups: {}, assignments: {} }), 'utf8')
  await writeFile(join(state, 'issues.json'), '{ not json', 'utf8')
  await writeFile(join(state, 'variables.json'), JSON.stringify({ variables: {} }), 'utf8')
  await writeFile(join(state, 'skill-roots.json'), JSON.stringify({ version: 1, directories: [] }), 'utf8')

  const policy = await probeStateDocument('policy.json')
  assert.equal(policy?.status, 'ok')
  assert.equal(policy?.foundVersion, 4)
  assert.equal(policy?.currentVersion, 7)
  assert.equal(policy?.minVersion, 1)
  assert.match(policy?.raw ?? '', /"version":4/)

  const groups = await probeStateDocument('tool-groups.json')
  assert.equal(groups?.status, 'unsupported')
  assert.equal(groups?.foundVersion, 9)
  assert.match(groups?.reason ?? '', /1~1/)
  assert.match(groups?.raw ?? '', /"version":9/)

  const issues = await probeStateDocument('issues.json')
  assert.equal(issues?.status, 'corrupt')
  assert.equal(issues?.raw, '{ not json')
  assert.ok((issues?.reason ?? '') !== '')

  const variables = await probeStateDocument('variables.json')
  assert.equal(variables?.status, 'ok')
  assert.equal(variables?.foundVersion, 1)

  const missing = await probeStateDocument('dev-targets.json')
  assert.equal(missing?.status, 'ok')
  assert.equal(missing?.raw, undefined)

  const listed = await listStateDocuments()
  assert.deepEqual(
    listed.documents.map((document) => document.id),
    [
      'policy.json',
      'tool-groups.json',
      'issues.json',
      'issue-settings.json',
      'description-settings.json',
      'dev-targets.json',
      'variables.json',
      'skill-roots.json',
    ],
  )
  assert.ok(listed.documents.every((document) => document.file === document.id))
  assert.equal(listed.documents.find((document) => document.id === 'issues.json')?.status, 'corrupt')
  const exported = await exportStateDocument('issues.json')
  assert.equal(exported.raw, '{ not json')
  await assert.rejects(() => exportStateDocument('unknown.json'), /未知状态文档/)
  assert.equal(await probeStateDocument('unknown.json'), undefined)
})

test('reset backs up every document and writes an empty current-version document', async () => {
  const state = await tempHome()
  const originals: Record<string, string> = {
    'policy.json': JSON.stringify({ version: 99, mcp: {} }),
    'tool-groups.json': JSON.stringify({ version: 2, groups: {}, assignments: {} }),
    'issues.json': JSON.stringify({ version: 2, issues: [] }),
    'issue-settings.json': JSON.stringify({ version: 2, promptTemplate: 'old' }),
    'description-settings.json': JSON.stringify({ version: 2, promptTemplate: 'old' }),
    'dev-targets.json': JSON.stringify({ version: 2, targets: [] }),
    'variables.json': JSON.stringify({ version: 2, variables: {} }),
    'skill-roots.json': JSON.stringify({ version: 2, directories: [] }),
  }
  for (const [file, content] of Object.entries(originals)) {
    await writeFile(join(state, file), content, 'utf8')
  }
  const groups = new ToolGroupStore(toolGroupsPath())
  groups.loadSync()
  const devStore = new DevTargetStore(devTargetsPath())
  await devStore.load()
  const policy = new McpPolicyController(fakePolicyHost(), policyPath())
  await policy.start()
  const deps = { policy, groups, devStore }
  const resetFiles = [
    'policy.json',
    'tool-groups.json',
    'issues.json',
    'issue-settings.json',
    'description-settings.json',
    'dev-targets.json',
    'variables.json',
    'skill-roots.json',
  ]
  for (const file of resetFiles) {
    const result = await resetStateDocument(file, deps)
    assert.equal(result.status, 'ok')
    const entries = await readdir(state)
    const backups = entries.filter((entry) => entry.startsWith(`${file}.bak-`))
    assert.ok(backups.length >= 1, `${file} backup`)
    const backupContents = await Promise.all(backups.map((name) => readFile(join(state, name), 'utf8')))
    assert.ok(backupContents.includes(originals[file] ?? ''), `${file} backup content`)
  }
  assert.equal(policy.current().version, 7)
  assert.equal(policy.status().writeBlocked, undefined)
  assert.deepEqual(Object.keys(groups.current().groups), [])
  assert.deepEqual(devStore.list().targets, [])
  assert.equal(JSON.parse(await readFile(issueSettingsPath(), 'utf8')).promptTemplate, DEFAULT_ISSUE_PROMPT_TEMPLATE)
  assert.equal(
    JSON.parse(await readFile(descriptionSettingsPath(), 'utf8')).promptTemplate,
    DEFAULT_DESCRIPTION_PROMPT_TEMPLATE,
  )
  assert.deepEqual(JSON.parse(await readFile(issuesPath(), 'utf8')), { version: 1, issues: [] })
  assert.deepEqual(JSON.parse(await readFile(variablesPath(), 'utf8')), { version: 1, variables: {} })
  assert.deepEqual(JSON.parse(await readFile(skillRootsPath(), 'utf8')), { version: 1, directories: [] })
})

test('the state-document routes list, export, and require confirmation to reset', async () => {
  await tempHome()
  await writeFile(issuesPath(), JSON.stringify({ version: 2, issues: [] }), 'utf8')
  const routes = new Map<string, (req: unknown, res: unknown) => Promise<void>>()
  const ctx = {
    inject(_names: unknown, callback: (child: unknown) => void): void {
      callback({
        effect(run: () => unknown): void {
          run()
        },
        webServer: {
          register(route: { path: string; handler: (req: unknown, res: unknown) => Promise<void> }): () => void {
            routes.set(route.path, route.handler)
            return () => {}
          },
        },
      })
    },
    get(): undefined {
      return undefined
    },
    on(): () => void {
      return () => {}
    },
  }
  const policy = new McpPolicyController(fakePolicyHost(), policyPath())
  const groups = new ToolGroupStore(toolGroupsPath())
  const devStore = new DevTargetStore(devTargetsPath())
  attachToolManagerRoutes(ctx as never, policy, devStore, {
    protection: () => ({ status: {} }),
    groups,
  })
  const invoke = async (
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ status: number; body: Record<string, unknown> }> => {
    const handler = routes.get(path)
    assert.ok(handler, path)
    const req = {
      method,
      async *[Symbol.asyncIterator]() {
        if (body !== undefined) yield Buffer.from(JSON.stringify(body))
      },
    }
    const res = {
      statusCode: 200,
      writableEnded: false,
      body: '',
      setHeader(): void {},
      on(): void {},
      end(text = ''): void {
        this.body = text
        this.writableEnded = true
      },
    }
    await handler(req, res)
    return { status: res.statusCode, body: JSON.parse(res.body) as Record<string, unknown> }
  }

  const listed = await invoke('GET', STATE_DOCUMENTS_PATH)
  assert.equal(listed.status, 200)
  const documents = listed.body['documents'] as { id: string; status: string }[]
  assert.equal(documents.find((document) => document.id === 'issues.json')?.status, 'unsupported')

  const exported = await invoke('POST', STATE_DOCUMENT_EXPORT_PATH, { file: 'issues.json' })
  assert.equal(exported.status, 200)
  const document = exported.body['document'] as { status: string; raw?: string }
  assert.equal(document.status, 'unsupported')
  assert.match(document.raw ?? '', /"version":2/)

  const refused = await invoke('POST', STATE_DOCUMENT_RESET_PATH, { file: 'issues.json' })
  assert.equal(refused.status, 400)
  const missing = await invoke('POST', STATE_DOCUMENT_RESET_PATH, { file: 'unknown.json', confirm: true })
  assert.equal(missing.status, 400)
  const reset = await invoke('POST', STATE_DOCUMENT_RESET_PATH, { file: 'issues.json', confirm: true })
  assert.equal(reset.status, 200)
  const resetDoc = reset.body['document'] as { status: string }
  assert.equal(resetDoc.status, 'ok')
  const entries = await readdir(join(process.env.DSH_HOME ?? '', 'dsh-tool-manage'))
  assert.ok(entries.some((entry) => entry.startsWith('issues.json.bak-')))
  const unsupportedExport = await invoke('POST', STATE_DOCUMENT_EXPORT_PATH, { file: 'unknown.json' })
  assert.equal(unsupportedExport.status, 400)
})
