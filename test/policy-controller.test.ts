/**
 * The controller is the runtime half: it must narrow each created Agent,
 * shadow hidden skills, and re-apply when the preset selection or the
 * registry changes.
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { McpPolicyController, normalizePolicy } from '../lib/index.js'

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

function fakeAgent(id: string, preset: string | undefined, calls: Call[], shadows: Shadow[]) {
  const skills = [{ name: 'office-docx', description: 'docx', invocation: { modelInvocable: true } }]
  return {
    id,
    session: { header: preset === undefined ? {} : { agentPreset: preset } },
    ctx: {
      tools: {
        restrict(filter: { deny?: readonly string[] }): () => void {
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
    assert.equal(parsed.version, 5)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
