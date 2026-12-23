/**
 * Model-facing management tools: the three action tools must cover the same
 * operations as the panel and share its storage. These checks run against the
 * built artifact, like the other Host tests, and only write inside a temporary
 * DSH home or an in-memory fake.
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import {
  createToolManagerTools,
  defaultMcpEntry,
  emptyPolicy,
  mergeMcpEntry,
  setIssueStatus,
  updateIssueSettings,
} from '../lib/index.js'

/** The policy document shape, inferred from the exported default. */
type PolicyDocument = ReturnType<typeof emptyPolicy>
/** One configured MCP entry, inferred from the exported default. */
type McpEntry = ReturnType<typeof defaultMcpEntry>
/** The stored server map. */
type McpMap = Record<string, McpEntry>
/** The skill document fields these checks read. */
interface SkillDocument {
  path: string
  body: string
  description: string
  userInvocable: boolean
  content: string
}

/** The tool slice the tests call. */
interface Tool {
  name: string
  description: string
  parameters: Record<string, unknown>
  output: {
    schema: Record<string, unknown>
    render(args: unknown, value: unknown): { type: string; text: string }[]
  }
  execute(args: unknown, exec: { signal: AbortSignal; agent?: unknown }): Promise<unknown>
}

/** A host with no services; skill actions only need the filesystem. */
function bareHost(): {
  get(): undefined
  inject(): void
  effect(): void
  on(): () => void
} {
  return {
    get: () => undefined,
    inject: () => undefined,
    effect: () => undefined,
    on: () => () => undefined,
  }
}

/** The plugin's tools over one host and policy controller. */
function toolsFor(
  host: unknown,
  policy: {
    current(): PolicyDocument
    save(input: unknown): Promise<PolicyDocument>
    status(): Record<string, unknown>
  },
): Map<string, Tool> {
  const tools = createToolManagerTools(host as never, policy as never) as unknown as Tool[]
  return new Map(tools.map((tool) => [tool.name, tool]))
}

/** Invoke one tool by name. */
async function run(tools: Map<string, Tool>, name: string, args: unknown, agent?: unknown): Promise<unknown> {
  const tool = tools.get(name)
  assert.ok(tool !== undefined, `${name} is registered`)
  return await tool.execute(args, { signal: new AbortController().signal, ...(agent === undefined ? {} : { agent }) })
}

test('every tool declares a supported object schema and an action enum', () => {
  const tools = createToolManagerTools(
    bareHost() as never,
    {
      current: emptyPolicy,
      save: async (input: unknown) => input as PolicyDocument,
      status: () => ({}),
    } as never,
  )
  assert.deepEqual(
    tools.map((tool) => tool.name),
    ['mcp_manage', 'skill_manage', 'visibility_manage', 'session_visibility_manage', 'variable_manage', 'issue_manage'],
  )
  for (const tool of tools) {
    assert.equal(tool.parameters['type'], 'object')
    const branches = tool.parameters['oneOf'] as Record<string, unknown>[]
    assert.ok(Array.isArray(branches) && branches.length > 0)
    for (const branch of branches) {
      assert.equal(branch['type'], 'object')
      assert.equal(branch['additionalProperties'], false)
      const properties = branch['properties'] as Record<string, Record<string, unknown>>
      assert.equal(typeof properties['action']?.['const'], 'string')
      assert.ok((branch['required'] as string[]).includes('action'))
    }
    assert.deepEqual(tool.output.schema, {})
    assert.deepEqual(tool.output.render({ action: 'sentinel' }, { ok: true }), [
      { type: 'text', text: JSON.stringify({ ok: true }, null, 2) },
    ])
  }
})

test('skill_manage replaces and clears custom scan directories', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-tool-manage-roots-'))
  const extra = join(root, 'extra-skills')
  await mkdir(extra, { recursive: true })
  await mkdir(join(root, 'skills'), { recursive: true })
  const previousHome = process.env.DSH_HOME
  const previousAgents = process.env.DSH_AGENTS_HOME
  process.env.DSH_HOME = root
  process.env.DSH_AGENTS_HOME = join(root, 'agents')
  try {
    const tools = toolsFor(bareHost(), {
      current: emptyPolicy,
      save: async (input: unknown) => input as PolicyDocument,
      status: () => ({}),
    })
    const saved = (await run(tools, 'skill_manage', { action: 'set_roots', directories: [extra] })) as {
      roots: { key: string; path: string; custom?: boolean; exists: boolean }[]
    }
    assert.equal(saved.roots.find((entry) => entry.key === 'user-dsh')?.exists, true)
    const custom = saved.roots.find((entry) => entry.custom === true)
    assert.equal(custom?.path, extra)
    assert.equal(custom?.exists, true)
    const cleared = (await run(tools, 'skill_manage', { action: 'set_roots', directories: [] })) as {
      roots: { custom?: boolean }[]
    }
    assert.equal(
      cleared.roots.some((entry) => entry.custom === true),
      false,
    )
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    if (previousAgents === undefined) delete process.env.DSH_AGENTS_HOME
    else process.env.DSH_AGENTS_HOME = previousAgents
    await rm(root, { recursive: true, force: true })
  }
})

test('skill_manage lists, creates, reads, updates, and deletes a skill', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-tool-manage-tools-'))
  const previousHome = process.env.DSH_HOME
  const previousAgents = process.env.DSH_AGENTS_HOME
  process.env.DSH_HOME = root
  process.env.DSH_AGENTS_HOME = join(root, 'agents')
  try {
    const tools = toolsFor(bareHost(), {
      current: emptyPolicy,
      save: async (input: unknown) => input as PolicyDocument,
      status: () => ({}),
    })
    const listed = (await run(tools, 'skill_manage', { action: 'list' })) as {
      roots: { key: string; writable: boolean }[]
      skills: unknown[]
    }
    assert.equal(listed.roots[0]?.key, 'user-dsh')
    assert.equal(listed.roots[0]?.writable, true)
    assert.deepEqual(listed.skills, [])

    const created = (await run(tools, 'skill_manage', {
      action: 'create',
      rootKey: 'user-dsh',
      name: 'demo-skill',
      description: 'A demo skill',
      body: '# Demo\n',
    })) as { skill: SkillDocument }
    assert.equal(created.skill.path, join(root, 'skills', 'demo-skill', 'SKILL.md'))
    assert.equal(created.skill.body.trim(), '# Demo')

    const updated = (await run(tools, 'skill_manage', {
      action: 'update',
      name: 'demo-skill',
      description: 'Edited description',
      body: '# Edited\n',
      userInvocable: false,
    })) as { skill: SkillDocument }
    assert.equal(updated.skill.description, 'Edited description')
    assert.equal(updated.skill.userInvocable, false)
    assert.equal(updated.skill.body.trim(), '# Edited')

    const raw = (await run(tools, 'skill_manage', {
      action: 'update',
      name: 'demo-skill',
      content: '---\nname: demo-skill\ndescription: Raw write\n---\n\n# Raw\n',
    })) as { skill: SkillDocument }
    assert.equal(raw.skill.description, 'Raw write')

    const read = (await run(tools, 'skill_manage', { action: 'get', name: 'demo-skill' })) as {
      skill: SkillDocument
    }
    assert.match(read.skill.content, /description: Raw write/)

    await mkdir(join(root, 'skills', 'demo-skill', 'references'), { recursive: true })
    await writeFile(join(root, 'skills', 'demo-skill', 'references', 'example.md'), '# Example\n', 'utf8')
    const resource = (await run(tools, 'skill_manage', {
      action: 'read_resource',
      name: 'demo-skill',
      resource: 'references/example.md',
    })) as { resource: { content?: string; binary: boolean } }
    assert.equal(resource.resource.content, '# Example\n')
    assert.equal(resource.resource.binary, false)

    await assert.rejects(run(tools, 'skill_manage', { action: 'delete', name: 'demo-skill' }), /confirm/)
    await run(tools, 'skill_manage', { action: 'delete', name: 'demo-skill', confirm: true })
    const after = (await run(tools, 'skill_manage', { action: 'list' })) as { skills: unknown[] }
    assert.deepEqual(after.skills, [])

    await assert.rejects(
      run(tools, 'skill_manage', { action: 'update', name: 'missing', description: 'x' }),
      /unknown skill/,
    )
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    if (previousAgents === undefined) delete process.env.DSH_AGENTS_HOME
    else process.env.DSH_AGENTS_HOME = previousAgents
    await rm(root, { recursive: true, force: true })
  }
})

test('skill_manage lists and reads path-less virtual runtime skills read-only', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-tool-manage-virtual-'))
  const previousHome = process.env.DSH_HOME
  const previousAgents = process.env.DSH_AGENTS_HOME
  process.env.DSH_HOME = root
  process.env.DSH_AGENTS_HOME = join(root, 'agents')
  try {
    const runtime = {
      name: 'virtual-skill',
      description: 'Registered in memory by a plugin',
      source: 'runtime',
      provider: 'runtime',
      invocation: { modelInvocable: true, userInvocable: true },
    }
    const registry = {
      list: async () => [runtime],
      get: async (name: string) =>
        name === runtime.name ? { ...runtime, content: '# Virtual\n\nFrom memory.' } : undefined,
    }
    const host = {
      ...bareHost(),
      get(name: string): unknown {
        return name === 'skills' ? registry : undefined
      },
    }
    const tools = toolsFor(host, {
      current: emptyPolicy,
      save: async (input: unknown) => input as PolicyDocument,
      status: () => ({}),
    })
    const listed = (await run(tools, 'skill_manage', { action: 'list' })) as {
      skills: { name: string; path?: string; writable: boolean; source: string; sourceLabel: string }[]
    }
    const entry = listed.skills.find((skill) => skill.name === 'virtual-skill')
    assert.ok(entry !== undefined, 'virtual skill is listed')
    assert.equal(entry?.path, undefined)
    assert.equal(entry?.writable, false)
    assert.equal(entry?.source, 'runtime')

    const read = (await run(tools, 'skill_manage', { action: 'get', name: 'virtual-skill' })) as {
      skill: { content: string; path?: string; writable: boolean }
    }
    assert.equal(read.skill.content, '# Virtual\n\nFrom memory.')
    assert.equal(read.skill.path, undefined)
    assert.equal(read.skill.writable, false)
    await assert.rejects(
      run(tools, 'skill_manage', { action: 'update', name: 'virtual-skill', description: 'x' }),
      /read-only/,
    )
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    if (previousAgents === undefined) delete process.env.DSH_AGENTS_HOME
    else process.env.DSH_AGENTS_HOME = previousAgents
    await rm(root, { recursive: true, force: true })
  }
})

test('mcp_manage creates, reads, updates, tests, restarts, enables, labels, and deletes an entry', async () => {
  let revision = 1
  let servers: McpMap = {}
  const settings = {
    describe: () => [{ ns: 'mcp-manager', revision, value: { servers } }],
    replace: async (_ns: string, section: object) => {
      servers = (section as { servers: McpMap }).servers
      revision += 1
    },
  }
  const manager = {
    config: { servers: { get: () => servers } },
    list: () =>
      Object.entries(servers).map(([name, entry]) => ({
        name,
        configured: true,
        status: { state: entry.enabled ? 'connected' : 'disabled' },
      })),
    probe: async () => ({ ok: true, toolNames: ['echo'], durationMs: 1 }),
    restart: async () => undefined,
  }
  const ctx = {
    ...bareHost(),
    get(name: string): unknown {
      if (name === 'settings') return settings
      if (name === 'mcpManager') return manager
      if (name === 'tools') {
        return { definitions: () => [{ name: 'mcp__demo__echo', description: 'Echo', parameters: {} }] }
      }
      return undefined
    },
  }
  const policy = {
    value: emptyPolicy(),
    current(): PolicyDocument {
      return this.value
    },
    async save(input: unknown): Promise<PolicyDocument> {
      this.value = input as PolicyDocument
      return this.value
    },
    status(): Record<string, unknown> {
      return {}
    },
  }
  const tools = toolsFor(ctx, policy)

  const empty = (await run(tools, 'mcp_manage', { action: 'list' })) as { servers: unknown[] }
  assert.deepEqual(empty.servers, [])

  const created = (await run(tools, 'mcp_manage', {
    action: 'create',
    name: 'demo',
    entry: { transport: 'stdio', command: 'npx', args: ['-y', 'demo-server'], headers: { ignored: 'yes' } },
  })) as { entry: { command: string; headers: Record<string, string>; enabled: boolean } }
  assert.equal(created.entry.command, 'npx')
  assert.deepEqual(created.entry.headers, {})
  assert.equal(created.entry.enabled, true)
  await assert.rejects(
    run(tools, 'mcp_manage', { action: 'create', name: 'demo', entry: { transport: 'stdio', command: 'npx' } }),
    /already exists/,
  )

  const listed = (await run(tools, 'mcp_manage', { action: 'list' })) as {
    servers: { name: string; tools: string[]; status: { state: string } }[]
  }
  assert.equal(listed.servers[0]?.name, 'demo')
  assert.deepEqual(listed.servers[0]?.tools, ['echo'])
  assert.equal(listed.servers[0]?.status.state, 'connected')

  const detail = (await run(tools, 'mcp_manage', { action: 'get', name: 'demo' })) as {
    server: { entry: { command: string } }
    tools: { name: string }[]
  }
  assert.equal(detail.server.entry.command, 'npx')
  assert.deepEqual(
    detail.tools.map((tool) => tool.name),
    ['echo'],
  )

  const updated = (await run(tools, 'mcp_manage', {
    action: 'update',
    name: 'demo',
    entry: { args: ['--flag'] },
  })) as { entry: { args: string[] } }
  assert.deepEqual(updated.entry.args, ['--flag'])

  const probe = (await run(tools, 'mcp_manage', { action: 'test', name: 'demo' })) as {
    result: { ok: boolean }
  }
  assert.equal(probe.result.ok, true)
  await run(tools, 'mcp_manage', { action: 'restart', name: 'demo' })

  const disabled = (await run(tools, 'mcp_manage', { action: 'disable', name: 'demo' })) as {
    entry: { enabled: boolean }
  }
  assert.equal(disabled.entry.enabled, false)
  const disabledList = (await run(tools, 'mcp_manage', { action: 'list' })) as {
    servers: { status: { state: string } }[]
  }
  assert.equal(disabledList.servers[0]?.status.state, 'disabled')
  await run(tools, 'mcp_manage', { action: 'enable', name: 'demo' })

  const labelled = (await run(tools, 'mcp_manage', { action: 'set_icon', name: 'demo', icon: 'D' })) as {
    icon: string
  }
  assert.equal(labelled.icon, 'D')
  assert.equal(policy.value.icons['demo'], 'D')
  await run(tools, 'mcp_manage', { action: 'set_icon', name: 'demo', icon: '' })
  assert.deepEqual(policy.value.icons, {})

  await assert.rejects(run(tools, 'mcp_manage', { action: 'delete', name: 'demo' }), /confirm/)
  await run(tools, 'mcp_manage', { action: 'delete', name: 'demo', confirm: true })
  assert.deepEqual(servers, {})
  await assert.rejects(
    run(tools, 'mcp_manage', { action: 'create', name: 'bad name', entry: { transport: 'stdio', command: 'x' } }),
    /server name/,
  )
})

test('mcp entry merge clears the other transport and respects explicit nulls', () => {
  const base = {
    ...defaultMcpEntry(),
    command: 'node',
    url: 'https://old',
    headers: { a: 'b' },
    toolCallTimeoutMs: 5000,
  }
  const next = mergeMcpEntry(base, {
    transport: 'streamable-http',
    url: 'https://example.test/mcp',
    toolCallTimeoutMs: null,
  })
  assert.equal(next.command, '')
  assert.deepEqual(next.args, [])
  assert.deepEqual(next.env, {})
  assert.equal(next.url, 'https://example.test/mcp')
  assert.equal(next.toolCallTimeoutMs, undefined)
  assert.throws(() => mergeMcpEntry(undefined, { transport: 'stdio' }), /requires a non-empty command/)
})

test('mcp reads normalize a hand-written entry before it reaches the panel or the model', async () => {
  const raw = { transport: 'stdio', command: 'node', args: ['server.js'] }
  const settings = {
    describe: () => [{ ns: 'mcp-manager', revision: 7, value: { servers: { hand: raw } } }],
    replace: async () => undefined,
  }
  const manager = {
    config: { servers: { get: () => ({ hand: raw }) } },
    list: () => [{ name: 'hand', configured: true, status: { state: 'connected' } }],
  }
  const ctx = {
    ...bareHost(),
    get(name: string): unknown {
      if (name === 'settings') return settings
      if (name === 'mcpManager') return manager
      return undefined
    },
  }
  const tools = toolsFor(ctx, {
    current: emptyPolicy,
    save: async (input: unknown) => input as PolicyDocument,
    status: () => ({}),
  })
  const detail = (await run(tools, 'mcp_manage', { action: 'get', name: 'hand' })) as {
    server: { entry: { enabled: boolean; args: string[]; reconnect: Record<string, number | boolean> } }
  }
  assert.equal(detail.server.entry.enabled, true)
  assert.deepEqual(detail.server.entry.args, ['server.js'])
  assert.equal(detail.server.entry.reconnect['enabled'], true)
  assert.equal(detail.server.entry.reconnect['maxAttempts'], 10)
})

test('a plugin-registered server reports the live disabled state instead of assuming enabled', async () => {
  const settings = {
    describe: () => [{ ns: 'mcp-manager', revision: 1, value: { servers: {} } }],
    replace: async () => undefined,
  }
  const manager = {
    config: { servers: { get: () => ({}) } },
    list: () => [{ name: 'provided', configured: false, status: { state: 'disabled' } }],
  }
  const ctx = {
    ...bareHost(),
    get(name: string): unknown {
      if (name === 'settings') return settings
      if (name === 'mcpManager') return manager
      return undefined
    },
  }
  const tools = toolsFor(ctx, {
    current: emptyPolicy,
    save: async (input: unknown) => input as PolicyDocument,
    status: () => ({}),
  })
  const listed = (await run(tools, 'mcp_manage', { action: 'list' })) as {
    servers: { name: string; enabled: boolean; registered: boolean }[]
  }
  assert.deepEqual(
    listed.servers.map(({ name, enabled, registered }) => ({ name, enabled, registered })),
    [{ name: 'provided', enabled: false, registered: true }],
  )
})

test('a nested HMR transaction becomes an actionable tool error, not an internal one', async () => {
  const settings = {
    describe: () => [{ ns: 'mcp-manager', revision: 1, value: { servers: {} } }],
    replace: async () => {
      throw new Error('HMR transactions cannot be nested')
    },
  }
  const ctx = {
    ...bareHost(),
    get(name: string): unknown {
      if (name === 'settings') return settings
      if (name === 'mcpManager') return { config: { servers: { get: () => ({}) } }, list: () => [] }
      return undefined
    },
  }
  const tools = toolsFor(ctx, {
    current: emptyPolicy,
    save: async (input: unknown) => input as PolicyDocument,
    status: () => ({}),
  })
  await assert.rejects(
    run(tools, 'mcp_manage', {
      action: 'create',
      name: 'nested',
      entry: { transport: 'stdio', command: 'node' },
    }),
    (error: unknown) =>
      error instanceof Error &&
      (error as { code?: string }).code === 'unavailable' &&
      /HMR transactions cannot be nested/.test(error.message) &&
      /面板/.test(error.message),
  )
})

test('visibility_manage reads presets and the registry without writing policy', async () => {
  const ctx = {
    ...bareHost(),
    get(name: string): unknown {
      if (name === 'agentPresets') {
        return {
          list: async () => [
            { id: 'standard', name: 'Standard' },
            { id: 'cordis', name: 'Cordis' },
          ],
          defaultId: 'standard',
          presetForSession: () => 'cordis',
        }
      }
      if (name === 'tools') {
        return {
          definitions: () => [
            { name: 'bash', description: 'Run a command', parameters: { type: 'object', properties: {} } },
            { name: 'mcp__demo__echo', description: 'Echo', parameters: { type: 'object', properties: {} } },
            { name: 'run_code', description: 'Internal', parameters: { type: 'object', properties: {} } },
          ],
        }
      }
      if (name === 'agents') return { list: () => [] }
      return undefined
    },
  }
  const tools = toolsFor(ctx, {
    current: emptyPolicy,
    save: async (input: unknown) => input as PolicyDocument,
    status: () => ({}),
  })

  const presets = (await run(tools, 'visibility_manage', { action: 'presets' }, { session: {} })) as {
    presets: { id: string; isDefault: boolean }[]
    defaultId: string
    currentPreset: string
  }
  assert.deepEqual(
    presets.presets.map((preset) => preset.id),
    ['standard', 'cordis'],
  )
  assert.equal(presets.presets[0]?.isDefault, true)
  assert.equal(presets.defaultId, 'standard')
  assert.equal(presets.currentPreset, 'cordis')

  const list = (await run(tools, 'visibility_manage', { action: 'tools' })) as {
    tools: { name: string }[]
  }
  assert.deepEqual(
    list.tools.map((tool) => tool.name),
    ['bash'],
  )

  const one = (await run(tools, 'visibility_manage', { action: 'tool', name: 'bash' })) as {
    tool: { parameters: unknown }
  }
  assert.deepEqual(one.tool.parameters, { type: 'object', properties: {} })
  await assert.rejects(run(tools, 'visibility_manage', { action: 'tool', name: 'missing' }), /unknown tool/)
})

test('visibility_manage patches one policy slice at a time', async () => {
  const policy = {
    value: emptyPolicy(),
    current(): PolicyDocument {
      return this.value
    },
    async save(input: unknown): Promise<PolicyDocument> {
      this.value = input as PolicyDocument
      return this.value
    },
    status(): Record<string, unknown> {
      return {}
    },
  }
  const tools = toolsFor(bareHost(), policy)

  const before = (await run(tools, 'visibility_manage', { action: 'get' })) as { policy: PolicyDocument }
  assert.deepEqual(before.policy, emptyPolicy())

  await run(tools, 'visibility_manage', {
    action: 'set_injection',
    kind: 'mcp',
    name: 'demo',
    default: 'on-demand',
    presets: { cordis: 'visible' },
  })
  assert.deepEqual(policy.value.mcp['demo'], { default: 'on-demand', presets: { cordis: 'visible' } })

  await run(tools, 'visibility_manage', {
    action: 'set_injection',
    kind: 'mcp',
    name: 'demo',
    default: 'visible',
  })
  assert.deepEqual(policy.value.mcp['demo'], { default: 'visible', presets: { cordis: 'visible' } })

  await run(tools, 'visibility_manage', {
    action: 'set_injection',
    kind: 'tool-group',
    name: 'ops',
    default: 'on-demand',
    presets: { standard: 'off' },
  })
  assert.deepEqual(policy.value.toolGroups['ops'], { default: 'on-demand', presets: { standard: 'off' } })

  await run(tools, 'visibility_manage', {
    action: 'set_injection',
    kind: 'tool-group',
    name: 'ops',
    default: 'off',
  })
  assert.deepEqual(policy.value.toolGroups['ops'], { default: 'off', presets: { standard: 'off' } })

  await run(tools, 'visibility_manage', {
    action: 'set_injection',
    kind: 'skill',
    name: 'office',
    default: false,
  })
  assert.deepEqual(policy.value.skillInjection['office'], { default: false, presets: {} })

  await run(tools, 'visibility_manage', { action: 'remove_injection', kind: 'mcp', name: 'demo' })
  assert.equal(Object.hasOwn(policy.value.mcp, 'demo'), false)
  assert.equal(Object.hasOwn(policy.value.skillInjection, 'office'), true)
  assert.equal(Object.hasOwn(policy.value.toolGroups, 'ops'), true)

  await run(tools, 'visibility_manage', { action: 'remove_injection', kind: 'tool-group', name: 'ops' })
  assert.equal(Object.hasOwn(policy.value.toolGroups, 'ops'), false)
  assert.equal(Object.hasOwn(policy.value.skillInjection, 'office'), true)

  await run(tools, 'visibility_manage', { action: 'remove_injection', kind: 'skill', name: 'office' })
  assert.equal(Object.hasOwn(policy.value.skillInjection, 'office'), false)

  await assert.rejects(
    run(tools, 'visibility_manage', {
      action: 'set_injection',
      kind: 'mcp',
      name: 'demo',
      default: false,
    }),
    /must be visible, on-demand, or off/,
  )
  await assert.rejects(
    run(tools, 'visibility_manage', {
      action: 'set_injection',
      kind: 'mcp',
      name: 'demo',
      default: 'on-demand',
      presets: { standard: 'yes' },
    }),
    /"presets\.standard" must be visible, on-demand, or off/,
  )
  await assert.rejects(
    run(tools, 'visibility_manage', {
      action: 'set_injection',
      kind: 'tool-group',
      name: 'ops',
      default: 'maybe',
    }),
    /must be visible, on-demand, or off/,
  )

  await assert.rejects(
    run(tools, 'visibility_manage', {
      action: 'set_injection',
      kind: 'skill',
      name: 'office',
      default: false,
      presets: { standard: 'yes' },
    }),
    /boolean/,
  )
})

test('the visibility tools expose only the D-018 actions and three-state kinds', () => {
  const tools = toolsFor(bareHost(), {
    current: emptyPolicy,
    save: async (input: unknown) => input as PolicyDocument,
    status: () => ({}),
  })
  const actionsOf = (name: string): string[] => {
    const tool = tools.get(name)
    assert.ok(tool !== undefined, `${name} is registered`)
    const branches = tool.parameters['oneOf'] as {
      properties?: Record<string, { const?: string }>
    }[]
    return branches.map((branch) => branch.properties?.['action']?.const ?? '')
  }
  assert.deepEqual(actionsOf('session_visibility_manage'), ['catalog', 'browse', 'load', 'load_tool'])
  assert.deepEqual(actionsOf('visibility_manage'), [
    'get',
    'set_injection',
    'remove_injection',
    'tools',
    'tool',
    'presets',
  ])
  const visibilityTool = tools.get('visibility_manage')
  assert.ok(visibilityTool !== undefined)
  const visibilityBranches = visibilityTool.parameters['oneOf'] as {
    properties?: Record<string, Record<string, unknown>>
  }[]
  for (const action of ['set_injection', 'remove_injection']) {
    const branch = visibilityBranches.find((candidate) => candidate.properties?.['action']?.['const'] === action)
    assert.ok(branch !== undefined)
    assert.deepEqual(branch.properties?.['kind']?.['enum'], ['mcp', 'skill', 'tool-group'])
  }
})

test('issue_manage gives the Agent parity with a person except archiving', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-issue-tool-'))
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    const tools = toolsFor(bareHost(), {
      current: emptyPolicy,
      save: async (input: unknown) => input as PolicyDocument,
      status: () => ({}),
    })
    const reported = (await run(tools, 'issue_manage', {
      action: 'report',
      target: { kind: 'unbound', name: 'mystery tool' },
      title: 'fails on empty input',
      detail: 'It exits 1.',
    })) as { issue: { id: string } }
    const id = reported.issue.id

    const listed = (await run(tools, 'issue_manage', { action: 'list', status: 'open' })) as {
      issues: { id: string; status: string }[]
    }
    assert.equal(listed.issues[0]?.id, id)

    const resolved = (await run(tools, 'issue_manage', {
      action: 'resolve',
      id,
      resolution: 'fixed the empty-input guard',
    })) as { issue: { status: string; resolution?: string; resolvedBy?: string; resolvedAt?: string } }
    assert.equal(resolved.issue.status, 'resolved')
    assert.equal(resolved.issue.resolution, 'fixed the empty-input guard')
    assert.equal(resolved.issue.resolvedBy, 'agent')
    assert.ok(resolved.issue.resolvedAt !== undefined)

    const full = (await run(tools, 'issue_manage', { action: 'get', id })) as {
      issue: { detail: string; resolution?: string }
    }
    assert.equal(full.issue.detail, 'It exits 1.')
    assert.equal(full.issue.resolution, 'fixed the empty-input guard')

    const updated = (await run(tools, 'issue_manage', {
      action: 'update',
      id,
      status: 'open',
      severity: 'severe',
      kind: 'tool',
    })) as { issue: { status: string; severity: string; target: { kind: string } } }
    assert.equal(updated.issue.status, 'open')
    assert.equal(updated.issue.severity, 'severe')
    assert.equal(updated.issue.target.kind, 'tool')

    await assert.rejects(
      run(tools, 'issue_manage', { action: 'update', id, status: 'archived' }),
      /"status" must be one of/,
    )
    await assert.rejects(run(tools, 'issue_manage', { action: 'resolve', id }), /"resolution" is required/)

    await run(tools, 'issue_manage', { action: 'resolve', id, resolution: 're-fixed' })
    await setIssueStatus(id, 'archived')
    const archived = (await run(tools, 'issue_manage', { action: 'list', status: 'archived' })) as {
      issues: { id: string; status: string }[]
      counts: { archived: number; open: number }
    }
    assert.equal(archived.issues.length, 1)
    assert.equal(archived.issues[0]?.status, 'archived')
    assert.equal(archived.counts.archived, 1)
    assert.equal(archived.counts.open, 0)
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await rm(home, { recursive: true, force: true })
  }
})

test('issue_manage description explains reporting and test mode; delete is permission-gated', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-issue-delete-'))
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    const tools = toolsFor(bareHost(), {
      current: emptyPolicy,
      save: async (input: unknown) => input as PolicyDocument,
      status: () => ({}),
    })
    const tool = tools.get('issue_manage')
    assert.ok(tool !== undefined)
    assert.match(tool.description, /confirm it actually exists/i)
    assert.match(tool.description, /no reproduction steps or evidence are required/i)
    assert.match(tool.description, /Test mode:/i)
    assert.doesNotMatch(tool.description, /dogfood|developing a plugin/i)

    const branches = tool.parameters['oneOf'] as {
      properties?: Record<string, { const?: string }>
    }[]
    const deleteBranch = branches.find((branch) => branch.properties?.['action']?.const === 'delete')
    assert.ok(deleteBranch !== undefined)

    const reported = (await run(tools, 'issue_manage', {
      action: 'report',
      target: { kind: 'unbound', name: 'demo' },
      title: 'delete test',
      detail: 'can be removed after enabling deletion',
    })) as { issue: { id: string } }
    const id = reported.issue.id

    await assert.rejects(
      run(tools, 'issue_manage', { action: 'delete', id }),
      /Allow MCP tools to delete issues|deletion is disabled/,
    )
    assert.equal(((await run(tools, 'issue_manage', { action: 'get', id })) as { issue: { id: string } }).issue.id, id)

    await updateIssueSettings({ allowMcpDelete: true })
    const deleted = await run(tools, 'issue_manage', { action: 'delete', id })
    assert.deepEqual(deleted, { deleted: id })
    await assert.rejects(run(tools, 'issue_manage', { action: 'get', id }), /unknown issue/)
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await rm(home, { recursive: true, force: true })
  }
})
