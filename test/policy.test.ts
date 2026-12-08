/**
 * Injection-policy semantics are load-bearing: a wrong deny list either leaks
 * every tool or hides tools the preset asked to keep. The policy document no
 * longer carries per-preset mask lists (version 5); these checks pin the
 * migration and the two remaining layers.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { compileSkillHides, compileToolDeny, normalizePolicy, policyPath } from '../lib/index.js'

const names = ['mcp__github__search', 'mcp__github__create_issue', 'bash', 'mnemon_recall', 'run_code']

test('every older document becomes a v6 document without preset masks', () => {
  const v1 = normalizePolicy({ version: 1, presets: { review: { github: ['search'] } } })
  assert.equal(v1.version, 6)
  assert.equal(Object.hasOwn(v1, 'presets'), false)
  assert.deepEqual(v1.mcp, {})

  const v3 = normalizePolicy({ version: 3, presets: { review: { tools: { mode: 'deny-all', rules: [] } } } })
  assert.equal(v3.version, 6)
  assert.deepEqual(v3, { version: 6, mcp: {}, skillInjection: {}, toolGroups: {}, icons: {} })

  const v4 = normalizePolicy({
    version: 4,
    presets: { review: { tools: { mode: 'deny-all', rules: [] } } },
    mcp: { github: { default: false, presets: { review: true } } },
    icons: { github: 'GH' },
  })
  assert.equal(v4.version, 6)
  assert.equal(Object.hasOwn(v4, 'presets'), false)
  assert.deepEqual(v4.mcp['github'], { default: false, presets: { review: true } })
  assert.deepEqual(v4.icons, { github: 'GH' })
})

test('MCP injection defaults and per-preset overrides deny whole servers', () => {
  const policy = normalizePolicy({ version: 5, mcp: { github: { default: false, presets: { review: true } } } })
  assert.deepEqual(compileToolDeny(policy, 'standard', names), ['mcp__github__create_issue', 'mcp__github__search'])
  assert.deepEqual(compileToolDeny(policy, 'review', names), [])
  assert.deepEqual(compileToolDeny(policy, undefined, names), [])
})

test('without an injection rule no tool is denied', () => {
  const policy = normalizePolicy({ version: 5 })
  assert.deepEqual(compileToolDeny(policy, 'review', names), [])
})

test('the longest MCP server name wins when names share a prefix', () => {
  const policy = normalizePolicy({
    version: 5,
    mcp: {
      a: { default: false, presets: {} },
      a__b: { default: true, presets: {} },
    },
  })
  assert.deepEqual(compileToolDeny(policy, 'p', ['mcp__a__b__x', 'mcp__a__y']), ['mcp__a__y'])
})

test('skill injection hides by skill name and honours overrides', () => {
  const policy = normalizePolicy({
    version: 5,
    skillInjection: { office: { default: false, presets: { review: true } } },
  })
  const skills = [
    { name: 'office', description: 'office', invocation: { modelInvocable: true } },
    { name: 'demo', description: 'demo', invocation: { modelInvocable: true } },
  ]
  assert.deepEqual(
    compileSkillHides(policy, 'standard', skills).map((skill) => skill.name),
    ['office'],
  )
  assert.deepEqual(compileSkillHides(policy, 'review', skills), [])
  assert.deepEqual(compileSkillHides(policy, undefined, skills), [])
})

test('invalid skill injection documents are rejected', () => {
  assert.throws(() => normalizePolicy({ version: 5, skillInjection: { 'Bad Name': {} } }), /invalid skill name/)
  assert.throws(
    () => normalizePolicy({ version: 5, skillInjection: { demo: { default: 'no' } } }),
    /default must be a boolean/,
  )
})

test('per-server text icons survive normalization and stay optional', () => {
  const policy = normalizePolicy({ version: 5, icons: { github: 'GH', jira: '🛠️', empty: '  ' } })
  assert.deepEqual(policy.icons, { github: 'GH', jira: '🛠️' })
  assert.deepEqual(normalizePolicy({ version: 5 }).icons, {})
  assert.deepEqual(normalizePolicy({ version: 3 }).icons, {})
})

test('invalid icon documents are rejected', () => {
  assert.throws(() => normalizePolicy({ version: 5, icons: [] }), /icons.*must be an object/)
  assert.throws(() => normalizePolicy({ version: 5, icons: { github: 1 } }), /must be a string/)
  assert.throws(() => normalizePolicy({ version: 5, icons: { 'bad server': 'X' } }), /invalid MCP server/)
  assert.throws(() => normalizePolicy({ version: 5, icons: { github: '123456789' } }), /too long/)
})

test('invalid MCP injection documents are rejected', () => {
  assert.throws(() => normalizePolicy({ version: 5, mcp: { 'bad server': {} } }), /invalid MCP server/)
  assert.throws(() => normalizePolicy({ version: 5, mcp: { github: { default: 'yes' } } }), /default must be a boolean/)
  assert.throws(() => normalizePolicy({ version: 5, mcp: { github: { presets: { review: 1 } } } }), /must be a boolean/)
})

test('unsupported versions and the policy path', () => {
  assert.throws(() => normalizePolicy({ version: 2, presets: {} }), /unsupported version/)
  assert.equal(policyPath({ DSH_HOME: '/tmp/dsh-home' }, '/home/x'), '/tmp/dsh-home/dsh-tool-manage/policy.json')
  assert.equal(policyPath({}, '/home/x'), '/home/x/.dsh/dsh-tool-manage/policy.json')
})

test('the plugin server rule and icon follow the renamed server', () => {
  const policy = normalizePolicy({
    version: 5,
    mcp: { 'tool-manager': { default: false, presets: { review: true } } },
    icons: { 'tool-manager': 'T' },
  })
  assert.deepEqual(policy.mcp['dsh-tool-manage'], { default: false, presets: { review: true } })
  assert.equal(Object.hasOwn(policy.mcp, 'tool-manager'), false)
  assert.equal(policy.icons['dsh-tool-manage'], 'T')
  assert.equal(Object.hasOwn(policy.icons, 'tool-manager'), false)
})

test('when both server names have a rule, the legacy key is kept instead of dropped', () => {
  const policy = normalizePolicy({
    version: 5,
    mcp: {
      'tool-manager': { default: false, presets: { review: true } },
      'dsh-tool-manage': { default: true, presets: {} },
    },
    icons: { 'tool-manager': 'T', 'dsh-tool-manage': 'D' },
  })
  assert.deepEqual(policy.mcp['dsh-tool-manage'], { default: true, presets: {} })
  assert.deepEqual(policy.mcp['tool-manager'], { default: false, presets: { review: true } })
  assert.equal(policy.icons['dsh-tool-manage'], 'D')
  assert.equal(policy.icons['tool-manager'], 'T')
})

test('v6 tool groups deny by effective group and migrate v5 without them', () => {
  const policy = normalizePolicy({
    version: 6,
    toolGroups: { ops: { default: false, presets: { review: true } } },
  })
  assert.deepEqual(policy.toolGroups['ops'], { default: false, presets: { review: true } })
  const groupOf = (name: string): string | undefined => (name === 'bash' ? 'ops' : undefined)
  assert.deepEqual(compileToolDeny(policy, 'standard', ['bash', 'read'], { groupOf }), ['bash'])
  assert.deepEqual(compileToolDeny(policy, 'review', ['bash', 'read'], { groupOf }), [])
  const v5 = normalizePolicy({ version: 5, mcp: {} })
  assert.deepEqual(v5.toolGroups, {})
  assert.throws(() => normalizePolicy({ version: 6, toolGroups: { 'Bad ID': {} } }), /invalid tool group id/)
})

test('protection always/never outranks group policy, and run_code is never denied', () => {
  const policy = normalizePolicy({
    version: 6,
    toolGroups: {
      ops: { default: false, presets: {} },
      default: { default: false, presets: {} },
    },
  })
  const protection = {
    version: 1 as const,
    groups: { ops: { locked: [], injection: 'always' as const } },
    tools: {
      bash: { group: 'ops', locked: [], injection: 'never' as const },
      read: { group: 'ops', locked: [], injection: 'always' as const },
      run_code: { group: 'default', locked: [], injection: 'always' as const },
    },
  }
  const groupOf = (name: string): string => protection.tools[name as keyof typeof protection.tools]?.group ?? 'default'
  const deny = compileToolDeny(policy, 'standard', ['bash', 'read', 'run_code'], { groupOf, protection })
  assert.deepEqual(deny, ['bash'])
})

test('a group-level always overrides a false policy rule', () => {
  const policy = normalizePolicy({ version: 6, toolGroups: { ops: { default: false, presets: {} } } })
  const protection = {
    version: 1 as const,
    groups: { ops: { locked: [], injection: 'always' as const } },
    tools: {},
  }
  const deny = compileToolDeny(policy, 'standard', ['bash'], {
    groupOf: () => 'ops',
    protection,
  })
  assert.deepEqual(deny, [])
})
