/**
 * Injection-policy semantics are load-bearing: a wrong deny list either leaks
 * every tool or hides tools the preset asked to keep. The policy document no
 * longer carries per-preset mask lists; version 7 stores three-state visibility
 * for tools, MCP servers, and tool groups, while Skills stay boolean.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  compileSkillHides,
  compileToolDeny,
  normalizePolicy,
  POLICY_VERSION,
  policyPath,
  resolveMcpServer,
  resolveServerProtection,
} from '../lib/index.js'

const names = ['mcp__github__search', 'mcp__github__create_issue', 'bash', 'mnemon_recall', 'run_code']

test('every older document becomes a v7 document without preset masks', () => {
  const v1 = normalizePolicy({ version: 1, presets: { review: { github: ['search'] } } })
  assert.equal(v1.version, 7)
  assert.equal(Object.hasOwn(v1, 'presets'), false)
  assert.deepEqual(v1.mcp, {})

  const v2 = normalizePolicy({ version: 2, presets: {} })
  assert.equal(v2.version, 7)

  const v3 = normalizePolicy({ version: 3, presets: { review: { tools: { mode: 'deny-all', rules: [] } } } })
  assert.equal(v3.version, 7)
  assert.deepEqual(v3, { version: 7, mcp: {}, skillInjection: {}, toolGroups: {}, icons: {} })

  const v4 = normalizePolicy({
    version: 4,
    presets: { review: { tools: { mode: 'deny-all', rules: [] } } },
    mcp: { github: { default: false, presets: { review: true } } },
    icons: { github: 'GH' },
  })
  assert.equal(v4.version, 7)
  assert.equal(Object.hasOwn(v4, 'presets'), false)
  assert.deepEqual(v4.mcp['github'], { default: 'on-demand', presets: { review: 'visible' } })
  assert.deepEqual(v4.icons, { github: 'GH' })
})

test('v6 boolean rules migrate to three-state and skills keep booleans', () => {
  assert.equal(POLICY_VERSION, 7)
  const policy = normalizePolicy({
    version: 6,
    mcp: {
      github: { default: false, presets: { review: true } },
      pager: { default: true, presets: {} },
    },
    toolGroups: { ops: { default: false, presets: { review: true } } },
    skillInjection: { office: { default: false, presets: { review: true } } },
  })
  assert.equal(policy.version, 7)
  assert.deepEqual(policy.mcp['github'], { default: 'on-demand', presets: { review: 'visible' } })
  assert.deepEqual(policy.mcp['pager'], { default: 'visible', presets: {} })
  assert.deepEqual(policy.toolGroups['ops'], { default: 'on-demand', presets: { review: 'visible' } })
  assert.deepEqual(policy.skillInjection['office'], { default: false, presets: { review: true } })

  // A document without a version field is treated as the last legacy schema (6).
  const missingVersion = normalizePolicy({ mcp: { github: { default: false } } })
  assert.equal(missingVersion.version, 7)
  assert.deepEqual(missingVersion.mcp['github'], { default: 'on-demand', presets: {} })
})

test('MCP injection defaults and per-preset overrides deny whole servers', () => {
  const policy = normalizePolicy({
    version: 7,
    mcp: { github: { default: 'on-demand', presets: { review: 'visible' } } },
  })
  assert.deepEqual(compileToolDeny(policy, 'standard', names), ['mcp__github__create_issue', 'mcp__github__search'])
  assert.deepEqual(compileToolDeny(policy, 'review', names), [])
  assert.deepEqual(compileToolDeny(policy, undefined, names), [])
})

test('three-state visibility and session unlocks apply only to on-demand', () => {
  const policy = normalizePolicy({
    version: 7,
    mcp: {
      github: { default: 'off', presets: {} },
      ondemand: { default: 'on-demand', presets: {} },
    },
    toolGroups: {
      ops: { default: 'off', presets: {} },
      lazy: { default: 'on-demand', presets: {} },
      open: { default: 'visible', presets: {} },
    },
  })
  const groupOf = (name: string): string | undefined => {
    if (name === 'off-tool') return 'ops'
    if (name === 'lazy-tool') return 'lazy'
    if (name === 'open-tool') return 'open'
    return undefined
  }
  const toolNames = ['off-tool', 'lazy-tool', 'open-tool', 'mcp__github__x', 'mcp__ondemand__y']
  assert.deepEqual(compileToolDeny(policy, 'standard', toolNames, { groupOf }), [
    'lazy-tool',
    'mcp__github__x',
    'mcp__ondemand__y',
    'off-tool',
  ])
  // Visible rules are never hidden; on-demand unlocks work by group or tool;
  // an `off` group or server cannot be unlocked for the session.
  assert.deepEqual(
    compileToolDeny(policy, 'standard', toolNames, {
      groupOf,
      session: {
        unlockedGroups: ['lazy', 'ops', 'mcp:github'],
        unlockedTools: ['off-tool', 'lazy-tool', 'mcp__ondemand__y'],
      },
    }),
    ['mcp__github__x', 'off-tool'],
  )
  assert.deepEqual(
    compileToolDeny(policy, 'standard', ['mcp__ondemand__y'], {
      session: { unlockedTools: ['mcp__ondemand__y'] },
    }),
    [],
  )
  assert.deepEqual(
    compileToolDeny(policy, 'standard', ['off-tool'], {
      groupOf,
      session: { unlockedGroups: ['ops'], unlockedTools: ['off-tool'] },
    }),
    ['off-tool'],
  )
})

test('own tools are protected by the protection document, not a name exemption', () => {
  const policy = normalizePolicy({
    version: 7,
    mcp: {
      'dsh-tool-manage': { default: 'off', presets: { review: 'off' } },
      'dsh-tool-manage-local': { default: 'off', presets: {} },
    },
  })
  const primary = [
    'mcp__dsh-tool-manage__issue_manage',
    'mcp__dsh-tool-manage__session_visibility_manage',
    'mcp__dsh-tool-manage__visibility_manage',
    'bash',
  ]
  // Without protection rules, switching the server off hides every own tool.
  assert.deepEqual(compileToolDeny(policy, 'standard', primary), [
    'mcp__dsh-tool-manage__issue_manage',
    'mcp__dsh-tool-manage__session_visibility_manage',
    'mcp__dsh-tool-manage__visibility_manage',
  ])
  const protection = {
    version: 1 as const,
    groups: { default: { locked: [], injection: 'configurable' as const } },
    tools: {
      run_code: { group: 'default', locked: [], injection: 'always' as const },
    },
    serverTools: {
      issue_manage: { group: 'default', locked: [], injection: 'always' as const },
      session_visibility_manage: { group: 'default', locked: [], injection: 'always' as const },
    },
  }
  const resolved = resolveServerProtection(protection, 'dsh-tool-manage')
  assert.deepEqual(compileToolDeny(policy, 'standard', primary, { protection: resolved }), [
    'mcp__dsh-tool-manage__visibility_manage',
  ])
  // A direct protection entry can hide even the report tool; nothing is exempt by name.
  const hostile = {
    version: 1 as const,
    groups: { default: { locked: [], injection: 'configurable' as const } },
    tools: { 'mcp__dsh-tool-manage__issue_manage': { locked: [], injection: 'never' as const } },
  }
  assert.deepEqual(
    compileToolDeny(policy, 'standard', ['mcp__dsh-tool-manage__issue_manage'], { protection: hostile }),
    ['mcp__dsh-tool-manage__issue_manage'],
  )
})

test('without an injection rule no tool is denied', () => {
  const policy = normalizePolicy({ version: 7 })
  assert.deepEqual(compileToolDeny(policy, 'review', names), [])
})

test('the longest MCP server name wins when names share a prefix', () => {
  const policy = normalizePolicy({
    version: 7,
    mcp: {
      a: { default: 'on-demand', presets: {} },
      a__b: { default: 'visible', presets: {} },
    },
  })
  assert.deepEqual(compileToolDeny(policy, 'p', ['mcp__a__b__x', 'mcp__a__y']), ['mcp__a__y'])
})

test('skill injection hides by skill name and honours overrides', () => {
  const policy = normalizePolicy({
    version: 7,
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
  assert.throws(() => normalizePolicy({ version: 7, skillInjection: { 'Bad Name': {} } }), /invalid skill name/)
  assert.throws(
    () => normalizePolicy({ version: 7, skillInjection: { demo: { default: 'no' } } }),
    /default must be a boolean/,
  )
})

test('per-server text icons survive normalization and stay optional', () => {
  const policy = normalizePolicy({ version: 7, icons: { github: 'GH', jira: '🛠️', empty: '  ' } })
  assert.deepEqual(policy.icons, { github: 'GH', jira: '🛠️' })
  assert.deepEqual(normalizePolicy({ version: 7 }).icons, {})
  assert.deepEqual(normalizePolicy({ version: 3 }).icons, {})
})

test('invalid icon documents are rejected', () => {
  assert.throws(() => normalizePolicy({ version: 7, icons: [] }), /icons.*must be an object/)
  assert.throws(() => normalizePolicy({ version: 7, icons: { github: 1 } }), /must be a string/)
  assert.throws(() => normalizePolicy({ version: 7, icons: { 'bad server': 'X' } }), /invalid MCP server/)
  assert.throws(() => normalizePolicy({ version: 7, icons: { github: '123456789' } }), /too long/)
})

test('invalid MCP injection documents are rejected', () => {
  assert.throws(() => normalizePolicy({ version: 7, mcp: { 'bad server': {} } }), /invalid MCP server/)
  assert.throws(
    () => normalizePolicy({ version: 7, mcp: { github: { default: 'yes' } } }),
    /default must be visible, on-demand, or off/,
  )
  assert.throws(
    () => normalizePolicy({ version: 7, mcp: { github: { presets: { review: 1 } } } }),
    /preset "review" must be visible, on-demand, or off/,
  )
  // A v7 rule without a default is fully visible.
  assert.deepEqual(normalizePolicy({ version: 7, mcp: { github: {} } }).mcp['github'], {
    default: 'visible',
    presets: {},
  })
})

test('unsupported versions and the policy path', () => {
  assert.throws(() => normalizePolicy({ version: 0, presets: {} }), /unsupported version/)
  assert.throws(() => normalizePolicy({ version: 99, presets: {} }), /unsupported version/)
  assert.equal(policyPath({ DSH_HOME: '/tmp/dsh-home' }, '/home/x'), '/tmp/dsh-home/dsh-tool-manage/policy.json')
  assert.equal(policyPath({}, '/home/x'), '/home/x/.dsh/dsh-tool-manage/policy.json')
})

test('the plugin server rule and icon follow the renamed server', () => {
  const policy = normalizePolicy({
    version: 7,
    mcp: { 'tool-manager': { default: 'on-demand', presets: { review: 'visible' } } },
    icons: { 'tool-manager': 'T' },
  })
  assert.deepEqual(policy.mcp['dsh-tool-manage'], { default: 'on-demand', presets: { review: 'visible' } })
  assert.equal(Object.hasOwn(policy.mcp, 'tool-manager'), false)
  assert.equal(policy.icons['dsh-tool-manage'], 'T')
  assert.equal(Object.hasOwn(policy.icons, 'tool-manager'), false)
})

test('when both server names have a rule, the legacy key is kept instead of dropped', () => {
  const policy = normalizePolicy({
    version: 7,
    mcp: {
      'tool-manager': { default: 'on-demand', presets: { review: 'visible' } },
      'dsh-tool-manage': { default: 'visible', presets: {} },
    },
    icons: { 'tool-manager': 'T', 'dsh-tool-manage': 'D' },
  })
  assert.deepEqual(policy.mcp['dsh-tool-manage'], { default: 'visible', presets: {} })
  assert.deepEqual(policy.mcp['tool-manager'], { default: 'on-demand', presets: { review: 'visible' } })
  assert.equal(policy.icons['dsh-tool-manage'], 'D')
  assert.equal(policy.icons['tool-manager'], 'T')
})

test('v6 tool groups deny by effective group and migrate v5 without them', () => {
  const policy = normalizePolicy({
    version: 6,
    toolGroups: { ops: { default: false, presets: { review: true } } },
  })
  assert.deepEqual(policy.toolGroups['ops'], { default: 'on-demand', presets: { review: 'visible' } })
  const groupOf = (name: string): string | undefined => (name === 'bash' ? 'ops' : undefined)
  assert.deepEqual(compileToolDeny(policy, 'standard', ['bash', 'read'], { groupOf }), ['bash'])
  assert.deepEqual(compileToolDeny(policy, 'review', ['bash', 'read'], { groupOf }), [])
  const v5 = normalizePolicy({ version: 5, mcp: {} })
  assert.deepEqual(v5.toolGroups, {})
  assert.throws(() => normalizePolicy({ version: 7, toolGroups: { 'Bad ID': {} } }), /invalid tool group id/)
  assert.throws(
    () => normalizePolicy({ version: 7, toolGroups: { ops: { default: 'sometimes' } } }),
    /default must be visible, on-demand, or off/,
  )
})

test('protection always/never outranks group policy, and run_code is never denied', () => {
  const policy = normalizePolicy({
    version: 7,
    toolGroups: {
      ops: { default: 'on-demand', presets: {} },
      default: { default: 'on-demand', presets: {} },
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

test('a group-level always overrides an on-demand policy rule', () => {
  const policy = normalizePolicy({ version: 7, toolGroups: { ops: { default: 'on-demand', presets: {} } } })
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

test('protection always on a tool still overrides an off group; never overrides visible', () => {
  const policy = normalizePolicy({
    version: 7,
    toolGroups: {
      ops: { default: 'off', presets: {} },
      open: { default: 'visible', presets: {} },
    },
  })
  const protection = {
    version: 1 as const,
    groups: {},
    tools: {
      bash: { group: 'ops', locked: [], injection: 'always' as const },
      read: { group: 'open', locked: [], injection: 'never' as const },
    },
  }
  const groupOf = (name: string): string => (name === 'bash' ? 'ops' : 'open')
  assert.deepEqual(
    compileToolDeny(policy, 'standard', ['bash', 'read'], {
      groupOf,
      protection,
      session: { unlockedGroups: ['ops'] },
    }),
    ['read'],
  )
})

test('session unlocks override an on-demand group unless protection forbids it', () => {
  const policy = normalizePolicy({
    version: 7,
    toolGroups: { ops: { default: 'on-demand', presets: {} } },
  })
  const protection = {
    version: 1 as const,
    groups: { default: { locked: [], injection: 'configurable' as const } },
    tools: {
      bash: { locked: [], injection: 'never' as const },
    },
  }
  const groupOf = (): string => 'ops'
  assert.deepEqual(
    compileToolDeny(policy, 'standard', ['bash', 'read'], {
      groupOf,
      protection,
      session: { unlockedGroups: ['ops'] },
    }),
    ['bash'],
  )
  assert.deepEqual(
    compileToolDeny(policy, 'standard', ['bash', 'read'], {
      groupOf,
      protection,
      session: { unlockedTools: ['read'] },
    }),
    ['bash'],
  )
})
test('session unlocks override on-demand MCP server groups and tools unless protection forbids it', () => {
  const policy = normalizePolicy({
    version: 7,
    mcp: { github: { default: 'on-demand', presets: {} } },
  })
  const names = ['mcp__github__search', 'mcp__github__create_issue']
  assert.deepEqual(compileToolDeny(policy, 'standard', names, { session: { unlockedGroups: ['mcp:github'] } }), [])
  assert.deepEqual(
    compileToolDeny(policy, 'standard', names, { session: { unlockedTools: ['mcp__github__search'] } }),
    ['mcp__github__create_issue'],
  )
  const protection = {
    version: 1 as const,
    groups: { default: { locked: [], injection: 'configurable' as const } },
    tools: { mcp__github__search: { locked: [], injection: 'never' as const } },
  }
  assert.deepEqual(
    compileToolDeny(policy, 'standard', names, {
      protection,
      session: { unlockedGroups: ['mcp:github'], unlockedTools: ['mcp__github__search'] },
    }),
    ['mcp__github__search'],
  )
})

test('MCP server resolution keeps actual servers with shared prefixes distinct', () => {
  const policy = normalizePolicy({
    version: 7,
    mcp: { a: { default: 'on-demand', presets: {} } },
  })
  const known = ['a', 'a__b']
  const mcpServerOf = (name: string) => resolveMcpServer(name, known)
  // The tool belongs to server a__b, which has no rule; rule a must not hide it.
  assert.deepEqual(compileToolDeny(policy, 'standard', ['mcp__a__b__x', 'mcp__a__y'], { mcpServerOf }), ['mcp__a__y'])
  assert.deepEqual(
    compileToolDeny(policy, 'standard', ['mcp__a__b__x', 'mcp__a__y'], {
      mcpServerOf,
      session: { unlockedGroups: ['mcp:a__b'] },
    }),
    ['mcp__a__y'],
  )
})

test('an mcp:-typed group from groupOf is still handled by the MCP branch', () => {
  const policy = normalizePolicy({
    version: 7,
    mcp: { github: { default: 'on-demand', presets: {} } },
    toolGroups: { ops: { default: 'visible', presets: {} } },
  })
  assert.deepEqual(
    compileToolDeny(policy, 'standard', ['mcp__github__search'], {
      groupOf: () => 'mcp:github',
    }),
    ['mcp__github__search'],
  )
  assert.deepEqual(
    compileToolDeny(policy, 'standard', ['mcp__github__search'], {
      groupOf: () => 'mcp:github',
      session: { unlockedGroups: ['mcp:github'] },
    }),
    [],
  )
})
