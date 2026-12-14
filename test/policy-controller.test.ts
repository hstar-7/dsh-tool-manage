/**
 * The controller is the runtime half: it must narrow each created Agent,
 * shadow hidden skills, and re-apply when the preset selection or the
 * registry changes.
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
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
        version: 5,
        mcp: { github: { default: false } },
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
    await controller.save(normalizePolicy({ version: 5, mcp: { github: { default: false } } }))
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
    await controller.save(normalizePolicy({ version: 6, mcp: { github: { default: false } } }))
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
        version: 5,
        mcp: { github: { default: true, presets: { review: false } } },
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
    assert.equal(parsed.version, 6)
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
    assert.equal((JSON.parse(await readFile(path, 'utf8')) as { version: number }).version, 6)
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
