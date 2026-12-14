/**
 * The "other" catalog merges the Host global registry with every live Agent's
 * scoped view, then drops the MCP namespace that the MCP tab owns.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { collectOtherTools } from '../lib/index.js'

interface Definition {
  name: string
  description: string
  parameters: Record<string, unknown>
}

function definition(name: string): Definition {
  return { name, description: `${name} does things`, parameters: { type: 'object', properties: {} } }
}

function agent(tools: Definition[], session: unknown): unknown {
  return { session, ctx: { tools: { definitions: () => tools } } }
}

test('merges global and agent scopes and filters the MCP namespace', () => {
  const host = {
    get(name: string): unknown {
      if (name === 'tools') return { definitions: () => [definition('bash'), definition('mcp__demo__echo')] }
      if (name === 'agents') {
        return {
          list: () => [
            agent([definition('bash'), definition('task_list'), definition('run_code')], {
              header: { agentPreset: 'cordis' },
            }),
            agent([definition('schedule_list')], { header: { agentPreset: 'ptc' } }),
          ],
        }
      }
      return undefined
    },
  }

  const { tools, warnings } = collectOtherTools(host)
  assert.deepEqual(
    tools.map((tool) => tool.name),
    ['bash', 'schedule_list', 'task_list'],
  )
  assert.deepEqual(warnings, [])
  const bash = tools.find((tool) => tool.name === 'bash')
  assert.ok(bash)
  assert.equal(bash.global, true)
  assert.deepEqual(bash.presets.sort(), ['cordis'])
  const task = tools.find((tool) => tool.name === 'task_list')
  assert.ok(task)
  assert.equal(task.global, false)
  assert.deepEqual(task.presets, ['cordis'])
})

test('prefers the committed preset projection over the creation header', () => {
  const host = {
    get(name: string): unknown {
      if (name === 'tools') return { definitions: () => [] }
      if (name === 'agents') {
        return {
          list: () => [
            agent([definition('bash')], { header: { agentPreset: 'standard' } }),
            agent([definition('bash')], { header: { agentPreset: 'standard' } }),
          ],
        }
      }
      if (name === 'agentPresets') {
        return {
          presetForSession(session: unknown): string | null {
            const header = (session as { header?: { agentPreset?: string } }).header?.agentPreset
            return header === 'standard' ? 'cordis' : null
          },
        }
      }
      return undefined
    },
  }

  const { tools } = collectOtherTools(host)
  assert.deepEqual(
    tools.map((tool) => tool.name),
    ['bash'],
  )
  assert.deepEqual(tools[0]?.presets, ['cordis'])
})

test('a failing global registry is reported without losing agent tools', () => {
  const host = {
    get(name: string): unknown {
      if (name === 'tools') {
        return {
          definitions(): Definition[] {
            throw new Error('registry offline')
          },
        }
      }
      if (name === 'agents') {
        return { list: () => [agent([definition('bash')], { header: { agentPreset: 'standard' } })] }
      }
      return undefined
    },
  }

  const { tools, warnings } = collectOtherTools(host)
  assert.deepEqual(
    tools.map((tool) => tool.name),
    ['bash'],
  )
  assert.equal(warnings.length, 1)
  assert.match(warnings[0] ?? '', /registry offline/)
})

test('reads 0.3 visible maps and passes the Agent, not its ctx, as the scope', () => {
  const seen: unknown[] = []
  const scopedAgent = {
    session: { header: { agentPreset: 'cordis' } },
    ctx: {
      tools: {
        visible(scope?: unknown) {
          seen.push(scope)
          return new Map<string, unknown>([
            ['bash', definition('bash')],
            ['task_list', { definitions: [definition('task_list')] }],
            ['run_code', definition('run_code')],
          ])
        },
      },
    },
  }
  const host = {
    get(name: string): unknown {
      if (name === 'tools') {
        return {
          visible(scope?: unknown) {
            seen.push(scope)
            return new Map<string, unknown>([
              ['bash', definition('bash')],
              ['mcp__demo__echo', definition('mcp__demo__echo')],
            ])
          },
        }
      }
      if (name === 'agents') return { list: () => [scopedAgent] }
      return undefined
    },
  }

  const { tools, warnings } = collectOtherTools(host)
  assert.deepEqual(
    tools.map((tool) => tool.name),
    ['bash', 'task_list'],
  )
  assert.deepEqual(warnings, [])
  assert.deepEqual(seen, [undefined, scopedAgent])
  assert.deepEqual(tools.find((tool) => tool.name === 'task_list')?.presets, ['cordis'])
})
