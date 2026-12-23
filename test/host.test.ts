/**
 * Host-half checks for @hcstar/dsh-tool-manage.
 *
 * Run against the built artifact (`lib/index.js`) so the checks exercise what ships:
 *
 *   pnpm test            # builds, then runs these checks
 *
 * Skill checks write only inside a temporary `$DSH_HOME`; the running Harness and the real
 * `~/.dsh/skills` are untouched.
 */
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import {
  apply,
  applySkillFields,
  coerceMcpEntry,
  createSkillContent,
  createSkillDocument,
  defaultSkillRoots,
  deleteSkillDocument,
  groupMcpTools,
  isInside,
  listSkills,
  parseSkillDocument,
  readSkillDocument,
  readRuntimeSkillDocument,
  saveSkillDocument,
} from '../lib/index.js'

/** A representative SKILL.md: quoted description, unknown key, invocation flags. */
const DOCUMENT = `---
name: demo-skill
description: "Use when the demo needs a deterministic check: one, two"
whenToUse: 'The task mentions demos'
disable-model-invocation: true
user-invocable: false
metadata:
  owner: platform
  tags:
    - demo
    - check
---

# Demo

Body paragraph.
`

test('parses the owned frontmatter and keeps the body', () => {
  const parsed = parseSkillDocument(DOCUMENT, 'fallback')
  assert.equal(parsed.name, 'demo-skill')
  assert.equal(parsed.description, 'Use when the demo needs a deterministic check: one, two')
  assert.equal(parsed.whenToUse, 'The task mentions demos')
  assert.equal(parsed.disableModelInvocation, true)
  assert.equal(parsed.userInvocable, false)
  assert.equal(parsed.valid, true)
  assert.equal(parsed.body.trim(), '# Demo\n\nBody paragraph.')
})

test('reports why a file would not load instead of throwing', () => {
  const invalid = parseSkillDocument('---\nname: Bad_Name\ndescription: ""\n---\nbody', 'fallback')
  assert.equal(invalid.valid, false)
  assert.equal(invalid.name, 'Bad_Name')
  assert.match(invalid.issue ?? '', /name|description/)
})

test('rewrites owned keys and preserves unknown frontmatter blocks', () => {
  const next = applySkillFields(
    DOCUMENT,
    {
      name: 'demo-skill',
      description: 'A new description',
      whenToUse: '',
      disableModelInvocation: false,
      userInvocable: true,
    },
    '# Replaced\n\nNew body.',
  )
  assert.match(next, /^---\n/)
  assert.match(next, /name: "?demo-skill"?/)
  assert.match(next, /description: "A new description"/)
  assert.doesNotMatch(next, /disable-model-invocation/)
  assert.doesNotMatch(next, /user-invocable/)
  assert.doesNotMatch(next, /whenToUse/)
  assert.match(next, /metadata:\n {2}owner: platform\n {2}tags:\n {4}- demo\n {4}- check/)
  assert.match(next, /# Replaced\n\nNew body\.\n?$/)
})

test('creates frontmatter that the parser accepts', () => {
  for (const disableModelInvocation of [false, true]) {
    const content = createSkillContent({
      name: 'made-up-name',
      description: 'Contains "quotes" and a colon: fine',
      whenToUse: 'Only on Tuesdays',
      disableModelInvocation,
      userInvocable: !disableModelInvocation,
      body: '# Made\n',
    })
    const parsed = parseSkillDocument(content, 'x')
    assert.equal(parsed.name, 'made-up-name')
    assert.equal(parsed.description, 'Contains "quotes" and a colon: fine')
    assert.equal(parsed.whenToUse, 'Only on Tuesdays')
    assert.equal(parsed.disableModelInvocation, disableModelInvocation)
    assert.equal(parsed.userInvocable, !disableModelInvocation)
    assert.equal(parsed.valid, true)
  }
})

test('rejects paths outside the skill roots', async () => {
  assert.equal(isInside('/root/.dsh/skills', '/root/.dsh/skills/a/SKILL.md'), true)
  assert.equal(isInside('/root/.dsh/skills', '/root/.dsh/skills/../secret'), false)
  assert.equal(isInside('/root/.dsh/skills', '/root/.dsh/skills-evil/a'), false)
  await assert.rejects(readSkillDocument(undefined, '/etc/passwd'))
})

test('creates, lists, edits, and deletes a skill in a temporary DSH_HOME', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-tool-manage-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    const roots = defaultSkillRoots(process.env, home)
    assert.equal(roots[0]?.path, join(home, 'skills'))
    assert.equal(roots[0]?.writable, true)

    const created = await createSkillDocument(undefined, {
      rootKey: 'user-dsh',
      name: 'round-trip',
      description: 'Round trip check',
      body: '# Round trip\n\nFirst body.',
      disableModelInvocation: false,
      userInvocable: true,
    })
    assert.equal(created.path, join(home, 'skills', 'round-trip', 'SKILL.md'))
    assert.equal(created.writable, true)
    assert.equal(created.body.trim(), '# Round trip\n\nFirst body.')

    const listed = await listSkills(undefined)
    const entry = listed.skills.find((skill) => skill.name === 'round-trip')
    assert.ok(entry !== undefined, 'created skill is listed')
    assert.equal(entry?.valid, true)

    const saved = await saveSkillDocument(undefined, {
      path: created.path,
      fields: {
        name: 'round-trip',
        description: 'Edited description',
        whenToUse: '',
        disableModelInvocation: true,
        userInvocable: false,
      },
      body: '# Edited\n\nSecond body.',
    })
    assert.equal(saved.description, 'Edited description')
    assert.equal(saved.modelInvocable, false)
    assert.equal(saved.userInvocable, false)
    assert.match(saved.content, /# Edited\n\nSecond body\.\n?$/)

    const raw = `---\nname: round-trip\ndescription: Raw write\n---\n\n# Raw\n`
    const rawsaved = await saveSkillDocument(undefined, { path: created.path, content: raw })
    assert.equal(rawsaved.description, 'Raw write')
    assert.equal(await readFile(created.path, 'utf8'), raw)

    await deleteSkillDocument(created.path)
    await assert.rejects(stat(created.path))
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(home, { recursive: true, force: true })
  }
})

test('refuses to overwrite an existing directory bundle', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-tool-manage-dup-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    await mkdir(join(home, 'skills', 'taken'), { recursive: true })
    await writeFile(
      join(home, 'skills', 'taken', 'SKILL.md'),
      '---\nname: taken\ndescription: Existing\n---\n\n# Existing\n',
      'utf8',
    )
    await assert.rejects(
      createSkillDocument(undefined, { rootKey: 'user-dsh', name: 'taken', description: 'Second' }),
      /已存在/,
    )
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(home, { recursive: true, force: true })
  }
})

test('lists and reads path-less virtual runtime skills as read-only', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-tool-manage-virtual-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    const runtime = {
      name: 'virtual-skill',
      description: 'Registered in memory by a plugin',
      source: 'runtime',
      provider: 'runtime',
      invocation: { modelInvocable: true, userInvocable: false },
    }
    const registry = {
      list: async () => [runtime],
      get: async (name: string) =>
        name === runtime.name ? { ...runtime, content: '# Virtual\n\nFrom memory.' } : undefined,
    }
    const listed = await listSkills(registry)
    const entry = listed.skills.find((skill) => skill.name === 'virtual-skill')
    assert.ok(entry !== undefined, 'virtual skill is listed')
    assert.equal(entry?.path, undefined)
    assert.equal(entry?.writable, false)
    assert.equal(entry?.modelInvocable, true)
    assert.equal(entry?.userInvocable, false)
    assert.equal(entry?.bytes, 0)
    assert.equal(listed.complete, true)

    const document = await readRuntimeSkillDocument(registry, 'virtual-skill')
    assert.equal(document.path, undefined)
    assert.equal(document.writable, false)
    assert.equal(document.description, runtime.description)
    assert.equal(document.content, '# Virtual\n\nFrom memory.')
    assert.equal(document.body, document.content)
    assert.ok(document.bytes > 0)
    await assert.rejects(readRuntimeSkillDocument(registry, 'missing'))
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(home, { recursive: true, force: true })
  }
})

test('groups only namespaced MCP tools and keeps the raw name', () => {
  const grouped = groupMcpTools([
    { name: 'mcp__github__create_issue', description: 'Create an issue', parameters: { type: 'object' } },
    { name: 'mcp__github__search', description: 'Search', parameters: {} },
    { name: 'mcp__filesystem__read', description: 'Read', parameters: {} },
    { name: 'bash_tool', description: 'Not MCP', parameters: {} },
    { name: 'mcp__broken', description: 'No separator', parameters: {} },
  ])
  assert.deepEqual(
    grouped.servers.github?.map((tool) => tool.name),
    ['create_issue', 'search'],
  )
  assert.deepEqual(
    grouped.servers.filesystem?.map((tool) => tool.name),
    ['read'],
  )
  assert.equal(grouped.servers.broken, undefined)
  assert.equal(Object.keys(grouped.servers).length, 2)
})

test('every management route delegates admission to the web server', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-tool-manage-routes-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const injected: string[][] = []
  const routes: Array<{ path: string; auth?: string; kind: string }> = []
  const ctx = {
    effect(callback: () => void | (() => void)): void {
      callback()
    },
    get(): undefined {
      return undefined
    },
    inject(names: string[], callback: (child: unknown) => void): void {
      injected.push(names)
      callback({
        effect(callback: () => void | (() => void)): void {
          callback()
        },
        webServer: {
          register(route: { path: string; auth?: string; kind: string }): () => void {
            routes.push(route)
            return () => {}
          },
        },
      })
    },
    on(): () => void {
      return () => {}
    },
    logger: { warn(): void {} },
  }
  try {
    apply(ctx as unknown as Parameters<typeof apply>[0])
    assert.deepEqual(injected, [['systemPrompt'], ['sessionQuery'], ['webServer'], ['mcpManager']])
    assert.equal(routes.length, 37)
    for (const route of routes) {
      assert.equal(route.kind, 'exact')
      assert.equal(route.auth, 'required')
      assert.match(route.path, /^\/dsh-tool-manage\//)
    }
  } finally {
    await new Promise((resolve) => setTimeout(resolve, 20))
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(home, { recursive: true, force: true })
  }
})

test('coerces a partial stored MCP entry into the full form shape', () => {
  const entry = coerceMcpEntry({
    transport: 'streamable-http',
    url: 'https://example.test/mcp',
    headers: { Authorization: 'Bearer x' },
    enabled: false,
  })
  assert.equal(entry.transport, 'streamable-http')
  assert.equal(entry.url, 'https://example.test/mcp')
  assert.deepEqual(entry.headers, { Authorization: 'Bearer x' })
  assert.equal(entry.enabled, false)
  assert.deepEqual(entry.reconnect, {
    enabled: true,
    initialDelayMs: 500,
    maxDelayMs: 30_000,
    maxAttempts: 10,
  })
  assert.equal(entry.startupTimeoutMs, 30_000)

  // Garbage still yields a usable form instead of throwing during render.
  const fallback = coerceMcpEntry({ transport: 'nope', args: [1, 'ok'], reconnect: { maxAttempts: -1 } })
  assert.equal(fallback.transport, 'stdio')
  assert.deepEqual(fallback.args, ['ok'])
  assert.equal(fallback.reconnect.maxAttempts, 10)
})
