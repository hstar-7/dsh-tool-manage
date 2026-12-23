/**
 * The controller is the runtime half: it must narrow each created Agent,
 * shadow hidden skills, and re-apply when the preset selection or the
 * registry changes.
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { McpPolicyController, emptyPolicy, normalizePolicy } from '../lib/index.js'

interface Call {
  deny: string[]
}

interface Shadow {
  name: string
  invocation: { modelInvocable: boolean; userInvocable: boolean }
}

const definitions = [
  { name: 'mcp__github__search', description: '', parameters: {} },
  { name: 'mcp__github__create_issue', description: '', parameters: {} },
  { name: 'bash', description: '', parameters: {} },
]

function fakeHost(selection?: (session: unknown) => string | null) {
  const listeners = new Map<string, ((...args: unknown[]) => void)[]>()
  const agents: unknown[] = []
  const host = {
    on(event: string, listener: (...args: unknown[]) => void): () => void {
      const list = listeners.get(event) ?? []
      list.push(listener)
      listeners.set(event, list)
      return () => {
        listeners.set(
          event,
          (listeners.get(event) ?? []).filter((item) => item !== listener),
        )
      }
    },
    get(name: string): unknown {
      if (name === 'tools') return { definitions: () => definitions }
      if (name === 'agents') return { list: () => agents }
      if (name === 'agentPresets') {
        return { defaultId: 'standard', ...(selection === undefined ? {} : { presetForSession: selection }) }
      }
      return undefined
    },
  }
  const emit = (event: string, ...args: unknown[]): void => {
    for (const listener of listeners.get(event) ?? []) listener(...args)
  }
  return { host, emit, agents }
}

function fakeAgent(id: string, preset: string | undefined, calls: Call[], shadows: Shadow[], throwOnRestrict = false) {
  const skills = [{ name: 'office-docx', description: 'docx', invocation: { modelInvocable: true } }]
  return {
    id,
    session: { header: preset === undefined ? {} : { agentPreset: preset } },
    ctx: {
      tools: {
        restrict(filter: { deny?: readonly string[] }): () => void {
          if (throwOnRestrict) throw new Error('restrict exploded')
          calls.push({ deny: [...(filter.deny ?? [])] })
          return () => {
            calls.push({ deny: [] })
          }
        },
      },
      skills: {
        async list() {
          return skills
        },
        register(skill: Shadow): () => void {
          shadows.push(skill)
          return () => {}
        },
      },
    },
  }
}

test('a created Agent receives the injection deny and hidden skill shadows', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tm-policy-'))
  const path = join(dir, 'policy.json')
  try {
    const { host, emit, agents } = fakeHost()
    const controller = new McpPolicyController(host, path)
    await controller.start()
    await controller.save(
      normalizePolicy({
        version: 7,
        mcp: { github: { default: 'on-demand', presets: {} } },
        skillInjection: { 'office-docx': { default: false } },
      }),
    )
    const calls: Call[] = []
    const shadows: Shadow[] = []
    const first = fakeAgent('a1', 'review', calls, shadows)
    agents.push(first)
    emit('agent/created', { agent: first })
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.deepEqual(calls, [{ deny: ['mcp__github__create_issue', 'mcp__github__search'] }])
    assert.deepEqual(
      shadows.map((skill) => skill.name),
      ['office-docx'],
    )
    assert.equal(shadows[0]?.invocation.modelInvocable, false)
    assert.equal(shadows[0]?.invocation.userInvocable, false)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a failed restrict keeps the error visible and does not clear it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tm-policy-'))
  const path = join(dir, 'policy.json')
  try {
    const { host, emit, agents } = fakeHost()
    const controller = new McpPolicyController(host, path)
    await controller.start()
    await controller.save(normalizePolicy({ version: 7, mcp: { github: { default: 'on-demand', presets: {} } } }))
    const calls: Call[] = []
    const shadows: Shadow[] = []
    const broken = fakeAgent('broken', 'standard', calls, shadows, true)
    agents.push(broken)
    emit('agent/created', { agent: broken })
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.match(controller.applyError() ?? '', /注入应用失败：restrict exploded/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('reads restrictable tool names from the 0.3 names API with the Agent scope', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tm-policy-'))
  const path = join(dir, 'policy.json')
  try {
    const { host, emit, agents } = fakeHost()
    const controller = new McpPolicyController(host, path)
    await controller.start()
    await controller.save(normalizePolicy({ version: 7, mcp: { github: { default: 'on-demand', presets: {} } } }))
    const calls: Call[] = []
    const shadows: Shadow[] = []
    const base = fakeAgent('a1', 'review', calls, shadows)
    const seenScopes: unknown[] = []
    const first = {
      ...base,
      ctx: {
        ...base.ctx,
        tools: {
          names(scope?: unknown) {
            seenScopes.push(scope)
            return {
              restrictable: new Set(['mcp__github__create_issue', 'mcp__github__search', 'bash']),
              known: new Set(['mcp__github__create_issue', 'mcp__github__search', 'bash']),
            }
          },
          restrict(filter: { deny?: readonly string[] }): () => void {
            calls.push({ deny: [...(filter.deny ?? [])] })
            return () => {
              calls.push({ deny: [] })
            }
          },
        },
      },
    }
    agents.push(first)
    emit('agent/created', { agent: first })
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.deepEqual(seenScopes, [first])
    assert.deepEqual(calls, [{ deny: ['mcp__github__create_issue', 'mcp__github__search'] }])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('captures model-facing tool definitions before applying restrictions', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tm-policy-'))
  const path = join(dir, 'policy.json')
  try {
    const { host, emit, agents } = fakeHost()
    const controller = new McpPolicyController(host, path)
    await controller.start()
    const calls: Call[] = []
    const agent = {
      id: 'a1',
      session: { header: { agentPreset: 'standard' } },
      ctx: {
        tools: {
          names() {
            const names = definitions.map((definition) => definition.name)
            return { restrictable: new Set(names), known: new Set(names) }
          },
          visible() {
            return new Map(definitions.map((definition) => [definition.name, definition]))
          },
          restrict(filter: { deny?: readonly string[] }): () => void {
            calls.push({ deny: [...(filter.deny ?? [])] })
            return () => {}
          },
        },
        skills: {
          async list() {
            return []
          },
          register(): () => void {
            return () => {}
          },
        },
      },
    }
    agents.push(agent)
    emit('agent/created', { agent })
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.deepEqual(
      controller
        .observedToolDefinitions()
        .map((definition) => definition.name)
        .sort(),
      definitions.map((definition) => definition.name).sort(),
    )
    void calls
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('session unlock state is applied to live agents and re-applied on change', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tm-policy-'))
  const path = join(dir, 'policy.json')
  try {
    const { host, agents } = fakeHost()
    const calls: Call[] = []
    const agent = {
      id: 'a1',
      session: { header: { agentPreset: 'standard' } },
      ctx: {
        tools: {
          names() {
            return {
              restrictable: new Set(['bash', 'mcp__github__search']),
              known: new Set(['bash', 'mcp__github__search']),
            }
          },
          restrict(filter: { deny?: readonly string[] }): () => void {
            calls.push({ deny: [...(filter.deny ?? [])] })
            return () => {}
          },
        },
        skills: {
          async list() {
            return []
          },
          register(): () => void {
            return () => {}
          },
        },
      },
    }
    agents.push(agent)
    const controller = new McpPolicyController(host, path)
    controller.setToolContext({
      protection: {
        version: 1,
        groups: {
          default: { locked: [], injection: 'configurable' },
          ops: { locked: [], injection: 'configurable' },
        },
        tools: { run_code: { group: 'default', locked: [], injection: 'always' } },
      },
      protectionStatus: {},
      groupOf: (tool) => (tool === 'bash' ? 'ops' : undefined),
      denyMode: 'restrictable',
    })
    await controller.start()
    await controller.save(
      normalizePolicy({
        version: 7,
        mcp: { github: { default: 'on-demand', presets: {} } },
        toolGroups: { ops: { default: 'on-demand', presets: {} } },
      }),
    )
    assert.deepEqual(calls.at(-1), { deny: ['bash', 'mcp__github__search'] })
    controller.setSessionStateProvider((sessionId) =>
      sessionId === 'a1' ? { unlockedGroups: ['ops'], unlockedTools: [] } : undefined,
    )
    assert.deepEqual(calls.at(-1), { deny: ['mcp__github__search'] })
    controller.setSessionStateProvider((sessionId) =>
      sessionId === 'a1' ? { unlockedGroups: [], unlockedTools: ['bash'] } : undefined,
    )
    assert.deepEqual(calls.at(-1), { deny: ['mcp__github__search'] })
    controller.setSessionStateProvider((sessionId) =>
      sessionId === 'a1' ? { unlockedGroups: ['mcp:github'], unlockedTools: [] } : undefined,
    )
    assert.deepEqual(calls.at(-1), { deny: ['bash'] })
    controller.setSessionStateProvider(undefined)
    assert.deepEqual(calls.at(-1), { deny: ['bash', 'mcp__github__search'] })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a preset switch re-applies through the committed projection', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tm-policy-'))
  const path = join(dir, 'policy.json')
  try {
    let selected = 'review'
    const { host, emit, agents } = fakeHost(() => selected)
    const controller = new McpPolicyController(host, path)
    await controller.start()
    await controller.save(
      normalizePolicy({
        version: 7,
        mcp: { github: { default: 'visible', presets: { review: 'on-demand' } } },
      }),
    )
    const calls: Call[] = []
    const shadows: Shadow[] = []
    const first = fakeAgent('a1', 'standard', calls, shadows)
    agents.push(first)
    emit('agent/created', { agent: first })
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.deepEqual(calls, [{ deny: ['mcp__github__create_issue', 'mcp__github__search'] }])
    selected = 'open'
    calls.length = 0
    emit('agent-preset/selected', 'a1', 'open')
    await new Promise((resolve) => setTimeout(resolve, 20))
    // The old mask is released; the new preset denies nothing.
    assert.deepEqual(calls, [{ deny: [] }])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('saving writes the document as JSON', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tm-policy-'))
  const path = join(dir, 'policy.json')
  try {
    const { host } = fakeHost()
    const controller = new McpPolicyController(host, path)
    await controller.start()
    await controller.save(
      normalizePolicy({ version: 3, presets: { review: { tools: { mode: 'allow-all', rules: [] } } } }),
    )
    const parsed = JSON.parse(await readFile(path, 'utf8')) as { version: number }
    assert.equal(parsed.version, 7)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a broken policy file is isolated and reported instead of silently becoming empty', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tm-policy-'))
  const path = join(dir, 'policy.json')
  try {
    await writeFile(path, '{ not json', 'utf8')
    const { host } = fakeHost()
    const warnings: string[] = []
    Object.assign(host, { logger: { warn: (message: string) => warnings.push(message) } })
    const controller = new McpPolicyController(host, path)
    await controller.start()

    const status = controller.status()
    assert.match(status.error ?? '', /无法读取/)
    assert.ok(status.backupPath !== undefined)
    assert.match(await readFile(status.backupPath, 'utf8'), /not json/)
    assert.deepEqual(controller.current(), emptyPolicy())
    assert.equal(warnings.length, 1)

    // A later save writes a new document and clears the degraded state; the
    // original bytes remain in the backup.
    await controller.save(emptyPolicy())
    assert.deepEqual(controller.status(), {})
    assert.equal((JSON.parse(await readFile(path, 'utf8')) as { version: number }).version, 7)
    assert.match(await readFile(status.backupPath, 'utf8'), /not json/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a missing policy file is a silent first run, not a degraded state', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tm-policy-'))
  const path = join(dir, 'policy.json')
  try {
    const controller = new McpPolicyController(fakeHost().host, path)
    await controller.start()
    assert.deepEqual(controller.status(), {})
    assert.deepEqual(controller.current(), emptyPolicy())
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('an unsupported policy version is kept, write-blocked, and refused on save', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tm-policy-'))
  const path = join(dir, 'policy.json')
  try {
    const original = JSON.stringify({ version: 99, mcp: { github: { default: 'on-demand' } } })
    await writeFile(path, original, 'utf8')
    const { host } = fakeHost()
    const warnings: string[] = []
    Object.assign(host, { logger: { warn: (message: string) => warnings.push(message) } })
    const controller = new McpPolicyController(host, path)
    await controller.start()

    const status = controller.status()
    assert.match(status.error ?? '', /版本 99 不受支持/)
    assert.match(status.error ?? '', /支持 1~7/)
    assert.equal(status.writeBlocked, true)
    assert.equal(status.backupPath, undefined)
    assert.deepEqual(controller.current(), emptyPolicy())
    assert.equal(await readFile(path, 'utf8'), original)
    assert.equal(warnings.length, 1)
    await assert.rejects(controller.save(emptyPolicy()), /拒绝覆盖/)
    assert.equal(await readFile(path, 'utf8'), original)
    assert.deepEqual(await readdir(dir), ['policy.json'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('reset backs up the existing file and writes an empty v7 policy', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tm-policy-'))
  const path = join(dir, 'policy.json')
  try {
    const original = JSON.stringify({ version: 99, mcp: { github: { default: 'on-demand' } } })
    await writeFile(path, original, 'utf8')
    const controller = new McpPolicyController(fakeHost().host, path)
    await controller.start()
    assert.equal(controller.status().writeBlocked, true)

    const next = await controller.reset()
    assert.deepEqual(next, emptyPolicy())
    assert.equal((JSON.parse(await readFile(path, 'utf8')) as { version: number }).version, 7)
    const entries = await readdir(dir)
    const backup = entries.find((entry) => entry.startsWith('policy.json.bak-'))
    assert.ok(backup !== undefined)
    assert.equal(await readFile(join(dir, backup), 'utf8'), original)
    const status = controller.status()
    assert.equal(status.writeBlocked, undefined)
    assert.equal(status.error, undefined)

    await controller.save(emptyPolicy())
    assert.deepEqual(controller.status(), {})
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a policy file without a version migrates to v7 on load', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tm-policy-'))
  const path = join(dir, 'policy.json')
  try {
    await writeFile(path, JSON.stringify({ mcp: { github: { default: false, presets: { review: true } } } }), 'utf8')
    const controller = new McpPolicyController(fakeHost().host, path)
    await controller.start()
    assert.deepEqual(controller.current(), {
      version: 7,
      mcp: { github: { default: 'on-demand', presets: { review: 'visible' } } },
      skillInjection: {},
      toolGroups: {},
      icons: {},
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('off rules stay masked under session unlocks while visible tools stay open', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tm-policy-'))
  const path = join(dir, 'policy.json')
  try {
    const { host, agents } = fakeHost()
    const calls: Call[] = []
    const agent = {
      id: 'a1',
      session: { header: { agentPreset: 'standard' } },
      ctx: {
        tools: {
          names() {
            return {
              restrictable: new Set(['bash', 'read', 'mcp__github__search']),
              known: new Set(['bash', 'read', 'mcp__github__search']),
            }
          },
          restrict(filter: { deny?: readonly string[] }): () => void {
            calls.push({ deny: [...(filter.deny ?? [])] })
            return () => {}
          },
        },
        skills: {
          async list() {
            return []
          },
          register(): () => void {
            return () => {}
          },
        },
      },
    }
    agents.push(agent)
    const controller = new McpPolicyController(host, path)
    controller.setToolContext({
      protection: {
        version: 1,
        groups: {
          default: { locked: [], injection: 'configurable' },
          ops: { locked: [], injection: 'configurable' },
        },
        tools: { run_code: { group: 'default', locked: [], injection: 'always' } },
      },
      protectionStatus: {},
      groupOf: (tool) => (tool === 'bash' ? 'ops' : undefined),
      denyMode: 'restrictable',
    })
    await controller.start()
    await controller.save(
      normalizePolicy({
        version: 7,
        mcp: { github: { default: 'off', presets: {} } },
        toolGroups: { ops: { default: 'off', presets: {} } },
      }),
    )
    assert.deepEqual(calls.at(-1), { deny: ['bash', 'mcp__github__search'] })
    controller.setSessionStateProvider((sessionId) =>
      sessionId === 'a1'
        ? { unlockedGroups: ['ops', 'mcp:github'], unlockedTools: ['bash', 'mcp__github__search', 'read'] }
        : undefined,
    )
    assert.deepEqual(calls.at(-1), { deny: ['bash', 'mcp__github__search'] })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
