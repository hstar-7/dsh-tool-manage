/**
 * Invalid versus unknown is a data-safety boundary: unknown is read-only, and
 * a partial inventory must never produce a removable invalid row.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { emptyPolicy, mcpIssues, skillIssues, toolGroupIssues } from '../lib/index.js'

const policy = emptyPolicy()
policy.toolGroups = {
  default: { default: 'on-demand', presets: {} },
  gone: { default: 'on-demand', presets: {} },
}
policy.mcp = { gone: { default: 'on-demand', presets: {} }, live: { default: 'visible', presets: {} } }
policy.skillInjection = { gone: { default: false, presets: {} }, live: { default: true, presets: {} } }

test('default group rules are never invalid; a removed group is invalid', () => {
  const document = { version: 1 as const, groups: {}, assignments: {} }
  const issues = toolGroupIssues(document, policy, [], { groupsReadable: true, toolsComplete: true })
  assert.deepEqual(
    issues.map((issue) => `${issue.kind}:${issue.owner}`),
    ['invalid:gone'],
  )
})

test('a missing tool is unknown; an existing group with a live tool is clean', () => {
  const document = {
    version: 1 as const,
    groups: { ops: { name: 'Ops', createdAt: 'x', updatedAt: 'x' } },
    assignments: { bash: 'ops', read: 'ops' },
  }
  const issues = toolGroupIssues(document, emptyPolicy(), ['read'], {
    groupsReadable: true,
    toolsComplete: false,
  })
  assert.deepEqual(
    issues.map((issue) => `${issue.kind}:${issue.owner}:${issue.name}`),
    ['unknown:ops:bash'],
  )
})

test('partial MCP/Skill inventories turn every rule unknown', () => {
  const mcp = mcpIssues(policy, ['live'], false)
  assert.ok(mcp.every((issue) => issue.kind === 'unknown'))
  assert.deepEqual(mcp.map((issue) => issue.owner).sort(), ['gone', 'live'])
  const skills = skillIssues(policy, ['live'], false)
  assert.ok(skills.every((issue) => issue.kind === 'unknown'))
  const completeMcp = mcpIssues(policy, ['live'], true)
  assert.deepEqual(
    completeMcp.map((issue) => `${issue.kind}:${issue.owner}`),
    ['invalid:gone'],
  )
  const completeSkills = skillIssues(policy, ['live'], true)
  assert.deepEqual(
    completeSkills.map((issue) => `${issue.kind}:${issue.owner}`),
    ['invalid:gone'],
  )
})
