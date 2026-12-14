/**
 * The adapter must read both DSH tool service generations: 0.2 definitions/view
 * and 0.3 visible/names/getAll, including 0.3 ambiguous candidates.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { hasVisibleTool, restrictableToolNames, toolDefinitions } from '../lib/index.js'

const alpha = { name: 'alpha', description: 'Alpha', parameters: { type: 'object' } }
const beta = { name: 'beta', description: 'Beta', parameters: { type: 'object' } }
const agent = { id: 'agent-1' }

test('reads 0.2 definitions with the Agent scope', () => {
  const seen: unknown[] = []
  const tools = {
    definitions(scope?: unknown) {
      seen.push(scope)
      return [alpha, { ...beta, parameters: undefined }]
    },
  }
  assert.deepEqual(toolDefinitions(tools, agent), [alpha, { ...beta, parameters: {} }])
  assert.deepEqual(seen, [agent])
})

test('reads 0.3 visible and flattens ambiguous candidates', () => {
  const seen: unknown[] = []
  const tools = {
    visible(scope?: unknown) {
      seen.push(scope)
      return new Map<string, unknown>([
        ['alpha', alpha],
        ['ambiguous', { definitions: [beta] }],
        ['broken', { definitions: [{ description: 'no name' }] }],
      ])
    },
  }
  assert.deepEqual(toolDefinitions(tools, agent), [alpha, beta])
  assert.deepEqual(seen, [agent])
})

test('reads restrictable names from 0.3 names before falling back to 0.2 view', () => {
  const seen: unknown[] = []
  const names = {
    names(scope?: unknown) {
      seen.push(scope)
      return { restrictable: new Set(['alpha', 'beta']), known: new Set(['alpha', 'beta']) }
    },
  }
  assert.deepEqual(restrictableToolNames(names, agent), ['alpha', 'beta'])

  const view = {
    view(scope?: unknown) {
      seen.push(scope)
      return { visible: new Map([['alpha', alpha]]), restrictableNames: new Set(['alpha']) }
    },
  }
  assert.deepEqual(restrictableToolNames(view, agent), ['alpha'])
  assert.deepEqual(toolDefinitions(view, agent), [alpha])
  assert.equal(hasVisibleTool(view, 'alpha', agent), true)
  assert.deepEqual(seen, [agent, agent, agent, agent])
})

test('checks visibility through 0.3 visible, then get, then getAll', () => {
  const card = {
    visible() {
      return new Map<string, unknown>([
        ['alpha', alpha],
        ['shadowed', { definitions: [beta] }],
      ])
    },
  }
  assert.equal(hasVisibleTool(card, 'alpha', agent), true)
  assert.equal(hasVisibleTool(card, 'beta', agent), false)

  const lookup = { get: (name: string) => (name === 'alpha' ? alpha : undefined) }
  assert.equal(hasVisibleTool(lookup, 'alpha', agent), true)
  assert.equal(hasVisibleTool(lookup, 'beta', agent), false)

  const listed = { getAll: () => [alpha, beta] }
  assert.equal(hasVisibleTool(listed, 'beta', agent), true)
  assert.equal(hasVisibleTool(listed, 'gamma', agent), false)
})
