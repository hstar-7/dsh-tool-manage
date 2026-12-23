/**
 * Session-level visibility: storage isolation, on-demand group catalog and
 * prompt, browse/load/load_tool actions, protection priority, and the execute
 * wrapper that binds an MCP call to the calling session.
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import {
  attachSessionCallContext,
  attachSessionVisibilityPrompt,
  createToolManagerTools,
  MAX_SESSION_TOOL_ENTRIES,
  normalizePolicy,
  normalizeSessionVisibilityState,
  SessionCallContext,
  sessionsDir,
  SessionVisibilityService,
  SessionVisibilityStore,
  setRegisteredMcpServerName,
  ToolGroupStore,
} from '../lib/index.js'

const roots: string[] = []
const previousHome = process.env.DSH_HOME
async function scratch(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-session-visibility-'))
  roots.push(dir)
  return dir
}
after(async () => {
  setRegisteredMcpServerName(undefined)
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  await Promise.all(roots.map((dir) => rm(dir, { recursive: true, force: true })))
})

interface ToolDef {
  name: string
  description: string
  parameters: Record<string, unknown>
}

function toolFace(defs: ToolDef[]) {
  return {
    names(): { restrictable: string[]; known: string[] } {
      const names = defs.map((definition) => definition.name)
      return { restrictable: names, known: names }
    },
    visible(): Map<string, ToolDef> {
      return new Map(defs.map((definition) => [definition.name, definition]))
    },
    get(name: string): ToolDef | undefined {
      return defs.find((definition) => definition.name === name)
    },
    restrict(): () => void {
      return () => {}
    },
  }
}

const protection = {
  version: 1 as const,
  groups: {
    default: { locked: [], injection: 'configurable' as const },
    ops: { locked: [], injection: 'configurable' as const },
  },
  tools: {
    run_code: { group: 'default', locked: [], injection: 'always' as const },
    delta: { locked: [], injection: 'never' as const },
  },
  serverTools: {
    issue_manage: { group: 'default', locked: [], injection: 'always' as const },
    session_visibility_manage: { group: 'default', locked: [], injection: 'always' as const },
  },
}

const policy = normalizePolicy({
  version: 7,
  toolGroups: { ops: { default: 'on-demand', presets: {} } },
})

const longDescription = 'A'.repeat(260)

function makeHost(defs: ToolDef[], agentId = 's1', agentTools = toolFace(defs)) {
  const agent = {
    id: agentId,
    session: { header: { agentPreset: 'standard' } },
    ctx: { tools: agentTools },
  }
  const host = {
    get(name: string): unknown {
      if (name === 'tools') return toolFace(defs)
      if (name === 'agents') {
        return {
          get(id: string) {
            return id === agentId ? agent : undefined
          },
          list() {
            return [agent]
          },
        }
      }
      if (name === 'agentPresets') return { defaultId: 'standard' }
      return undefined
    },
  }
  return { host, agent }
}

async function serviceFixture() {
  const root = await scratch()
  const groupPath = join(root, 'tool-groups.json')
  const groups = new ToolGroupStore(groupPath, () => protection)
  await groups.load()
  const created = await groups.createGroup('ops', '运维工具')
  const defs: ToolDef[] = [
    { name: 'alpha', description: longDescription, parameters: { type: 'object' } },
    { name: 'beta', description: 'beta desc', parameters: { type: 'object' } },
    { name: 'delta', description: 'delta desc', parameters: { type: 'object' } },
    { name: 'gamma', description: 'gamma desc', parameters: { type: 'object' } },
  ]
  await groups.assignTools(['alpha', 'beta', 'delta'], created.id, new Set(defs.map((definition) => definition.name)))
  const store = new SessionVisibilityStore(join(root, 'sessions'))
  store.loadSync()
  const { host, agent } = makeHost(defs)
  let reapplied = 0
  const policyStub = {
    current: () => policy,
    reapply: () => {
      reapplied++
    },
  }
  const service = new SessionVisibilityService(host as never, policyStub as never, groups, store, {
    groupOf: (tool) => (tool.startsWith('mcp__') || tool === 'skill' ? undefined : groups.groupOf(tool)),
    protection: () => protection,
  })
  setRegisteredMcpServerName('dsh-tool-manage')
  return {
    root,
    defs,
    groups,
    store,
    service,
    host,
    agent,
    reapplyCount: () => reapplied,
  }
}

test('session visibility service catalogs on-demand groups, browses tools, and loads by tool or group', async () => {
  const { service, agent, store, reapplyCount } = await serviceFixture()
  assert.deepEqual(service.catalog('s1', agent), {
    groups: [{ id: 'ops', name: 'ops', description: '运维工具', toolCount: 2 }],
  })

  const group = service.browse('s1', 'ops', agent)
  assert.equal(group.groupId, 'ops')
  assert.equal(group.name, 'ops')
  assert.equal(group.description, '运维工具')
  assert.equal(group.visibility, 'on-demand')
  assert.deepEqual(
    group.tools.map((tool) => [tool.name, tool.visible]),
    [
      ['alpha', false],
      ['beta', false],
      ['delta', false],
    ],
  )
  assert.equal(group.tools[0]?.description.length, 200)
  assert.equal(group.tools[0]?.descriptionTruncated, true)
  assert.equal(group.tools[1]?.descriptionTruncated, undefined)

  const defaultGroup = service.browse('s1', 'default', agent)
  assert.equal(defaultGroup.visibility, 'visible')
  assert.deepEqual(
    defaultGroup.tools.map((tool) => [tool.name, tool.visible]),
    [['gamma', true]],
  )

  const prompt = service.promptText(agent)
  assert.match(prompt, /## 当前会话按需工具组/)
  assert.match(prompt, /ops/)
  assert.match(prompt, /运维工具/)
  assert.match(prompt, /2 个工具/)
  assert.doesNotMatch(prompt, /alpha|beta|delta|gamma/)

  const unlocked = await service.load('s1', 'ops')
  assert.deepEqual(unlocked, { groupId: 'ops', unlockedGroups: ['ops'] })
  assert.equal(reapplyCount(), 1)
  assert.deepEqual(store.state('s1'), { version: 1, unlockedGroups: ['ops'], unlockedTools: [] })
  assert.equal(service.promptText(agent), '')
  assert.deepEqual(service.catalog('s1', agent), { groups: [] })
  assert.deepEqual(
    service.browse('s1', 'ops', agent).tools.map((tool) => [tool.name, tool.visible]),
    [
      ['alpha', true],
      ['beta', true],
      ['delta', false],
    ],
  )

  // Visible groups report alreadyVisible instead of writing an unlock entry.
  assert.deepEqual(await service.load('s1', 'default'), {
    groupId: 'default',
    unlockedGroups: ['ops'],
    alreadyVisible: true,
  })
  assert.deepEqual(await service.loadTool('s1', 'gamma'), {
    tool: 'gamma',
    unlockedTools: [],
    alreadyVisible: true,
  })

  // Another session is independent.
  const other = { ...agent, id: 's2' }
  assert.deepEqual(service.catalog('s2', other), {
    groups: [{ id: 'ops', name: 'ops', description: '运维工具', toolCount: 2 }],
  })
  assert.deepEqual(store.state('s2'), { version: 1, unlockedGroups: [], unlockedTools: [] })

  // The session tool rejects unknown groups, unknown tools, and protected tools.
  await assert.rejects(async () => await service.loadTool('s1', 'delta'), /受保护/)
  await assert.rejects(async () => await service.loadTool('s1', 'ghost'), /unknown tool/)
  await assert.rejects(async () => await service.load('s1', 'ghost'), /unknown tool group/)

  // Some hidden tools can be individually loaded while the group stays hidden.
  const fresh = await serviceFixture()
  assert.deepEqual(await fresh.service.loadTool('s1', 'alpha'), { tool: 'alpha', unlockedTools: ['alpha'] })
  assert.deepEqual(fresh.service.catalog('s1', fresh.agent), {
    groups: [{ id: 'ops', name: 'ops', description: '运维工具', toolCount: 1 }],
  })
  const freshPrompt = fresh.service.promptText(fresh.agent)
  assert.match(freshPrompt, /ops/)
  assert.match(freshPrompt, /1 个工具/)
  assert.doesNotMatch(freshPrompt, /alpha|beta|delta/)
  assert.deepEqual(
    fresh.service.browse('s1', 'ops', fresh.agent).tools.map((tool) => [tool.name, tool.visible]),
    [
      ['alpha', true],
      ['beta', false],
      ['delta', false],
    ],
  )
})

test('MCP servers are groups: on-demand catalog, browse, load, and clean state', async () => {
  const root = await scratch()
  const groups = new ToolGroupStore(join(root, 'tool-groups.json'), () => protection)
  await groups.load()
  await groups.saveMcpDescription('Context-7', '文档检索工具')
  const defs: ToolDef[] = [
    { name: 'alpha', description: 'alpha desc', parameters: { type: 'object' } },
    { name: 'mcp__Context-7__query-docs', description: 'query docs', parameters: { type: 'object' } },
    {
      name: 'mcp__Context-7__resolve-library-id',
      description: 'resolve library',
      parameters: { type: 'object' },
    },
    { name: 'mcp__Visible-MCP__ping', description: 'ping', parameters: { type: 'object' } },
  ]
  const agentTools = toolFace(defs)
  const agent = {
    id: 's1',
    session: { header: { agentPreset: 'standard' } },
    ctx: { tools: agentTools },
  }
  const host = {
    get(name: string): unknown {
      if (name === 'tools') return toolFace(defs)
      if (name === 'agents') {
        return {
          get: (id: string) => (id === 's1' ? agent : undefined),
          list: () => [agent],
        }
      }
      if (name === 'agentPresets') return { defaultId: 'standard' }
      return undefined
    },
  }
  const mcpPolicy = normalizePolicy({
    version: 7,
    mcp: {
      'Context-7': { default: 'on-demand', presets: {} },
      'Visible-MCP': { default: 'visible', presets: {} },
    },
  })
  const store = new SessionVisibilityStore(join(root, 'sessions'))
  store.loadSync()
  const service = new SessionVisibilityService(
    host as never,
    { current: () => mcpPolicy, reapply: () => {} } as never,
    groups,
    store,
    {
      groupOf: (tool) => (tool.startsWith('mcp__') ? undefined : 'default'),
      protection: () => protection,
      observedTools: () => defs,
    },
  )
  setRegisteredMcpServerName('dsh-tool-manage')

  assert.deepEqual(service.catalog('s1', agent), {
    groups: [
      {
        id: 'mcp:Context-7',
        name: 'Context-7',
        description: '文档检索工具',
        toolCount: 2,
      },
    ],
  })
  const defaultBrowse = service.browse('s1', 'default', agent)
  assert.equal(defaultBrowse.visibility, 'visible')
  assert.deepEqual(
    defaultBrowse.tools.map((tool) => [tool.name, tool.visible]),
    [['alpha', true]],
  )
  const group = service.browse('s1', 'mcp:Context-7', agent)
  assert.equal(group.description, '文档检索工具')
  assert.equal(group.visibility, 'on-demand')
  assert.deepEqual(
    group.tools.map((tool) => [tool.name, tool.visible]),
    [
      ['mcp__Context-7__query-docs', false],
      ['mcp__Context-7__resolve-library-id', false],
    ],
  )
  const visibleGroup = service.browse('s1', 'mcp:Visible-MCP', agent)
  assert.equal(visibleGroup.visibility, 'visible')
  assert.deepEqual(
    visibleGroup.tools.map((tool) => [tool.name, tool.visible]),
    [['mcp__Visible-MCP__ping', true]],
  )
  const prompt = service.promptText(agent)
  assert.match(prompt, /## 当前会话按需工具组/)
  assert.match(prompt, /Context-7/)
  assert.match(prompt, /文档检索工具/)
  assert.match(prompt, /mcp:Context-7/)
  assert.match(prompt, /2 个工具/)
  assert.doesNotMatch(prompt, /mcp__Context-7__query-docs/)
  assert.doesNotMatch(prompt, /Visible-MCP/)
  assert.doesNotMatch(prompt, /alpha/)

  assert.deepEqual(await service.loadTool('s1', 'mcp__Context-7__query-docs'), {
    tool: 'mcp__Context-7__query-docs',
    unlockedTools: ['mcp__Context-7__query-docs'],
  })
  assert.deepEqual(service.catalog('s1', agent), {
    groups: [
      {
        id: 'mcp:Context-7',
        name: 'Context-7',
        description: '文档检索工具',
        toolCount: 1,
      },
    ],
  })
  assert.match(service.promptText(agent), /Context-7/)
  assert.match(service.promptText(agent), /1 个工具/)
  assert.doesNotMatch(service.promptText(agent), /query-docs|resolve-library-id/)
  assert.equal(
    service.browse('s1', 'mcp:Context-7', agent).tools.find((tool) => tool.name === 'mcp__Context-7__query-docs')
      ?.visible,
    true,
  )

  assert.deepEqual(await service.load('s1', 'mcp:Context-7'), {
    groupId: 'mcp:Context-7',
    unlockedGroups: ['mcp:Context-7'],
  })
  assert.equal(service.promptText(agent), '')
  assert.deepEqual(service.catalog('s1', agent), { groups: [] })
  assert.deepEqual(
    service.browse('s1', 'mcp:Context-7', agent).tools.map((tool) => [tool.name, tool.visible]),
    [
      ['mcp__Context-7__query-docs', true],
      ['mcp__Context-7__resolve-library-id', true],
    ],
  )
  assert.deepEqual(await service.loadTool('s1', 'alpha'), {
    tool: 'alpha',
    unlockedTools: ['mcp__Context-7__query-docs'],
    alreadyVisible: true,
  })
  assert.deepEqual(store.state('s1'), {
    version: 1,
    unlockedGroups: ['mcp:Context-7'],
    unlockedTools: ['mcp__Context-7__query-docs'],
  })
  await assert.rejects(async () => await service.load('s1', 'mcp:Nope'), /unknown tool group/)
  await assert.rejects(async () => await service.loadTool('s1', 'mcp__Nope__x'), /unknown tool/)

  assert.deepEqual(
    normalizeSessionVisibilityState({
      version: 1,
      unlockedGroups: ['mcp:Context-7'],
      unlockedTools: ['mcp__Context-7__query-docs'],
    }),
    {
      version: 1,
      unlockedGroups: ['mcp:Context-7'],
      unlockedTools: ['mcp__Context-7__query-docs'],
    },
  )
  assert.throws(
    () => normalizeSessionVisibilityState({ version: 1, unlockedGroups: ['mcp:bad name'], unlockedTools: [] }),
    /invalid entry/,
  )
})

test('tool-level protection still blocks an MCP tool from the catalog and individual load', async () => {
  const root = await scratch()
  const groups = new ToolGroupStore(join(root, 'tool-groups.json'), () => protection)
  await groups.load()
  const defs: ToolDef[] = [
    { name: 'mcp__Context-7__query-docs', description: 'query docs', parameters: { type: 'object' } },
    {
      name: 'mcp__Context-7__resolve-library-id',
      description: 'resolve library',
      parameters: { type: 'object' },
    },
  ]
  const agentTools = toolFace(defs)
  const agent = {
    id: 's1',
    session: { header: { agentPreset: 'standard' } },
    ctx: { tools: agentTools },
  }
  const host = {
    get(name: string): unknown {
      if (name === 'tools') return toolFace(defs)
      if (name === 'agents') {
        return {
          get: (id: string) => (id === 's1' ? agent : undefined),
          list: () => [agent],
        }
      }
      if (name === 'agentPresets') return { defaultId: 'standard' }
      return undefined
    },
  }
  const mcpPolicy = normalizePolicy({
    version: 7,
    mcp: { 'Context-7': { default: 'on-demand', presets: {} } },
  })
  const protectedTool = {
    ...protection,
    tools: {
      ...protection.tools,
      'mcp__Context-7__query-docs': { locked: [], injection: 'never' as const },
    },
  }
  const store = new SessionVisibilityStore(join(root, 'sessions'))
  store.loadSync()
  const service = new SessionVisibilityService(
    host as never,
    { current: () => mcpPolicy, reapply: () => {} } as never,
    groups,
    store,
    {
      groupOf: () => undefined,
      protection: () => protectedTool,
      observedTools: () => defs,
    },
  )
  setRegisteredMcpServerName('dsh-tool-manage')
  await assert.rejects(async () => await service.loadTool('s1', 'mcp__Context-7__query-docs'), /受保护/)
  assert.deepEqual(service.catalog('s1', agent), {
    groups: [{ id: 'mcp:Context-7', name: 'Context-7', toolCount: 1 }],
  })
  const prompt = service.promptText(agent)
  assert.match(prompt, /Context-7/)
  assert.match(prompt, /1 个工具/)
  assert.doesNotMatch(prompt, /query-docs|resolve-library-id/)
  assert.deepEqual(await service.loadTool('s1', 'mcp__Context-7__resolve-library-id'), {
    tool: 'mcp__Context-7__resolve-library-id',
    unlockedTools: ['mcp__Context-7__resolve-library-id'],
  })
  assert.equal(service.promptText(agent), '')
  await service.load('s1', 'mcp:Context-7')
  assert.deepEqual(
    service.browse('s1', 'mcp:Context-7', agent).tools.map((tool) => [tool.name, tool.visible]),
    [
      ['mcp__Context-7__query-docs', false],
      ['mcp__Context-7__resolve-library-id', true],
    ],
  )
})

test('on-demand catalog excludes visible and off rules; off groups cannot be browsed or loaded', async () => {
  const root = await scratch()
  const groups = new ToolGroupStore(join(root, 'tool-groups.json'), () => protection)
  await groups.load()
  const lazy = await groups.createGroup('lazy', '按需组')
  const secret = await groups.createGroup('secret', '完全不可见组')
  const open = await groups.createGroup('open', '可见组')
  const defs: ToolDef[] = [
    { name: 'lazy-tool', description: 'lazy', parameters: { type: 'object' } },
    { name: 'secret-tool', description: 'secret', parameters: { type: 'object' } },
    { name: 'open-tool', description: 'open', parameters: { type: 'object' } },
    { name: 'plain', description: 'plain', parameters: { type: 'object' } },
    { name: 'mcp__Lazy-MCP__run', description: 'lazy mcp', parameters: { type: 'object' } },
    { name: 'mcp__Off-MCP__run', description: 'off mcp', parameters: { type: 'object' } },
    { name: 'mcp__Visible-MCP__ping', description: 'visible mcp', parameters: { type: 'object' } },
  ]
  const known = new Set(defs.map((definition) => definition.name))
  await groups.assignTools(['lazy-tool'], lazy.id, known)
  await groups.assignTools(['secret-tool'], secret.id, known)
  await groups.assignTools(['open-tool'], open.id, known)
  const { host, agent } = makeHost(defs)
  const store = new SessionVisibilityStore(join(root, 'sessions'))
  store.loadSync()
  const rules = normalizePolicy({
    version: 7,
    toolGroups: {
      [lazy.id]: { default: 'on-demand', presets: {} },
      [secret.id]: { default: 'off', presets: {} },
      [open.id]: { default: 'visible', presets: {} },
    },
    mcp: {
      'Lazy-MCP': { default: 'on-demand', presets: {} },
      'Off-MCP': { default: 'off', presets: {} },
      'Visible-MCP': { default: 'visible', presets: {} },
    },
  })
  let reapplied = 0
  const service = new SessionVisibilityService(
    host as never,
    {
      current: () => rules,
      reapply: () => {
        reapplied++
      },
    } as never,
    groups,
    store,
    {
      groupOf: (tool) => (tool.startsWith('mcp__') ? undefined : (groups.groupOf(tool) ?? 'default')),
      protection: () => protection,
      observedTools: () => defs,
    },
  )
  setRegisteredMcpServerName('dsh-tool-manage')

  assert.deepEqual(service.catalog('s1', agent), {
    groups: [
      { id: 'lazy', name: 'lazy', description: '按需组', toolCount: 1 },
      { id: 'mcp:Lazy-MCP', name: 'Lazy-MCP', toolCount: 1 },
    ],
  })
  const prompt = service.promptText(agent)
  assert.match(prompt, /lazy/)
  assert.match(prompt, /Lazy-MCP/)
  assert.match(prompt, /mcp:Lazy-MCP/)
  assert.doesNotMatch(prompt, /secret|open-tool|lazy-tool|Off-MCP|Visible-MCP/)

  assert.equal(service.browse('s1', 'lazy', agent).visibility, 'on-demand')
  const openBrowse = service.browse('s1', 'open', agent)
  assert.equal(openBrowse.visibility, 'visible')
  assert.deepEqual(
    openBrowse.tools.map((tool) => [tool.name, tool.visible]),
    [['open-tool', true]],
  )
  const visibleMcp = service.browse('s1', 'mcp:Visible-MCP', agent)
  assert.equal(visibleMcp.visibility, 'visible')
  assert.deepEqual(
    visibleMcp.tools.map((tool) => [tool.name, tool.visible]),
    [['mcp__Visible-MCP__ping', true]],
  )
  await assert.rejects(async () => service.browse('s1', 'secret', agent), /unknown tool group/)
  await assert.rejects(async () => service.browse('s1', 'mcp:Off-MCP', agent), /unknown tool group/)
  await assert.rejects(async () => await service.load('s1', 'secret'), /unknown tool group/)
  await assert.rejects(async () => await service.load('s1', 'mcp:Off-MCP'), /unknown tool group/)
  await assert.rejects(async () => await service.loadTool('s1', 'secret-tool'), /unknown tool/)
  await assert.rejects(async () => await service.loadTool('s1', 'mcp__Off-MCP__run'), /unknown tool/)

  // Visible groups and tools answer alreadyVisible; off tools are refused above.
  assert.deepEqual(await service.load('s1', 'open'), {
    groupId: 'open',
    unlockedGroups: [],
    alreadyVisible: true,
  })
  assert.deepEqual(await service.load('s1', 'mcp:Visible-MCP'), {
    groupId: 'mcp:Visible-MCP',
    unlockedGroups: [],
    alreadyVisible: true,
  })
  assert.deepEqual(await service.loadTool('s1', 'open-tool'), {
    tool: 'open-tool',
    unlockedTools: [],
    alreadyVisible: true,
  })
  assert.deepEqual(await service.loadTool('s1', 'mcp__Visible-MCP__ping'), {
    tool: 'mcp__Visible-MCP__ping',
    unlockedTools: [],
    alreadyVisible: true,
  })
  assert.equal(reapplied, 0)
  assert.deepEqual(store.state('s1'), { version: 1, unlockedGroups: [], unlockedTools: [] })

  assert.deepEqual(await service.load('s1', 'lazy'), { groupId: 'lazy', unlockedGroups: ['lazy'] })
  assert.deepEqual(await service.loadTool('s1', 'mcp__Lazy-MCP__run'), {
    tool: 'mcp__Lazy-MCP__run',
    unlockedTools: ['mcp__Lazy-MCP__run'],
  })
  assert.deepEqual(service.catalog('s1', agent), { groups: [] })
  assert.equal(service.promptText(agent), '')
})

test('protection group never blocks group load, always reports alreadyVisible, and missing protection is read_only', async () => {
  const root = await scratch()
  const groups = new ToolGroupStore(join(root, 'tool-groups.json'), () => protection)
  await groups.load()
  const created = await groups.createGroup('ops', '运维工具')
  const defs: ToolDef[] = [
    { name: 'alpha', description: 'alpha desc', parameters: { type: 'object' } },
    { name: 'beta', description: 'beta desc', parameters: { type: 'object' } },
  ]
  const known = new Set(defs.map((definition) => definition.name))
  await groups.assignTools(['alpha', 'beta'], created.id, known)
  const { host, agent } = makeHost(defs)
  const store = new SessionVisibilityStore(join(root, 'sessions'))
  store.loadSync()
  const policyStub = { current: () => policy, reapply: () => {} }
  const options = {
    groupOf: (tool: string) => (tool.startsWith('mcp__') ? undefined : groups.groupOf(tool)),
    observedTools: () => defs,
  }
  setRegisteredMcpServerName('dsh-tool-manage')

  const neverProtection = {
    ...protection,
    groups: {
      ...protection.groups,
      ops: { locked: [], injection: 'never' as const },
    },
  }
  const locked = new SessionVisibilityService(host as never, policyStub as never, groups, store, {
    ...options,
    protection: () => neverProtection,
  })
  await assert.rejects(async () => await locked.load('s1', 'ops'), /受保护/)
  await assert.rejects(async () => await locked.loadTool('s1', 'alpha'), /受保护/)

  const alwaysProtection = {
    ...protection,
    tools: {
      ...protection.tools,
      alpha: { locked: [], injection: 'always' as const },
    },
  }
  const always = new SessionVisibilityService(host as never, policyStub as never, groups, store, {
    ...options,
    protection: () => alwaysProtection,
  })
  assert.deepEqual(await always.loadTool('s1', 'alpha'), {
    tool: 'alpha',
    unlockedTools: [],
    alreadyVisible: true,
  })

  const unavailable = new SessionVisibilityService(host as never, policyStub as never, groups, store, {
    ...options,
    protection: () => undefined,
  })
  await assert.rejects(async () => await unavailable.load('s1', 'ops'), /保护配置不可用/)
  await assert.rejects(async () => await unavailable.loadTool('s1', 'alpha'), /保护配置不可用/)
  assert.equal(unavailable.promptText(agent), '')
})

test('the prompt lists every on-demand group without expanding tools or truncating the total', async () => {
  const root = await scratch()
  const groupRecords: Record<string, { name: string; description?: string; createdAt: string; updatedAt: string }> = {}
  const assignments: Record<string, string> = {}
  const defs: ToolDef[] = []
  for (let index = 0; index < 24; index++) {
    const id = `g${String(index).padStart(2, '0')}`
    groupRecords[id] = {
      name: id,
      description: `${id}-description-${'D'.repeat(150)}`,
      createdAt: 'x',
      updatedAt: 'x',
    }
    const tool = `${id}-tool`
    defs.push({ name: tool, description: `${tool} desc`, parameters: { type: 'object' } })
    assignments[tool] = id
  }
  groupRecords['bulk'] = { name: 'bulk', description: '批量工具组', createdAt: 'x', updatedAt: 'x' }
  for (let index = 0; index < 20; index++) {
    const tool = `bulk-tool-${String(index).padStart(2, '0')}`
    defs.push({ name: tool, description: `${tool} desc`, parameters: { type: 'object' } })
    assignments[tool] = 'bulk'
  }
  await writeFile(
    join(root, 'tool-groups.json'),
    JSON.stringify({ version: 1, groups: groupRecords, assignments }),
    'utf8',
  )
  const groups = new ToolGroupStore(join(root, 'tool-groups.json'), () => protection)
  await groups.load()
  const toolGroups: Record<string, unknown> = {}
  for (const id of Object.keys(groupRecords)) toolGroups[id] = { default: 'on-demand', presets: {} }
  const bulkPolicy = normalizePolicy({ version: 7, toolGroups })
  const { host, agent } = makeHost(defs)
  const store = new SessionVisibilityStore(join(root, 'sessions'))
  store.loadSync()
  const service = new SessionVisibilityService(
    host as never,
    { current: () => bulkPolicy, reapply: () => {} } as never,
    groups,
    store,
    {
      groupOf: (tool) => (tool.startsWith('mcp__') ? undefined : (groups.groupOf(tool) ?? 'default')),
      protection: () => protection,
      observedTools: () => defs,
    },
  )
  setRegisteredMcpServerName('dsh-tool-manage')

  const catalog = service.catalog('s1', agent)
  assert.equal(catalog.groups.length, 25)
  assert.equal(catalog.groups.find((group) => group.id === 'bulk')?.toolCount, 20)
  const prompt = service.promptText(agent)
  assert.ok(prompt.length > 4000, `prompt should not be truncated at 4000 chars: ${String(prompt.length)}`)
  assert.match(prompt, /## 当前会话按需工具组/)
  assert.match(prompt, /g00/)
  assert.match(prompt, /g23/)
  assert.match(prompt, /bulk/)
  assert.match(prompt, /20 个工具/)
  assert.doesNotMatch(prompt, /bulk-tool-00/)
  assert.doesNotMatch(prompt, /g00-tool/)
})

test('hidden tool metadata stays in the inventory when the registry hides restricted tools', async () => {
  const root = await scratch()
  const groups = new ToolGroupStore(join(root, 'tool-groups.json'), () => protection)
  await groups.load()
  const created = await groups.createGroup('ops', '运维工具')
  const hiddenTool: ToolDef = { name: 'glob', description: 'glob desc', parameters: { type: 'object' } }
  await groups.assignTools(['glob'], created.id, new Set(['glob']))
  const store = new SessionVisibilityStore(join(root, 'sessions'))
  store.loadSync()
  // Before restrictions the agent's registry offered glob; afterwards only the
  // restrictable names remain, so metadata must come from the observed catalog.
  const agentTools = {
    names: () => ({ restrictable: ['glob'], known: ['glob'] }),
    visible: () => new Map(),
    get: () => undefined,
  }
  const agent = {
    id: 's1',
    session: { header: { agentPreset: 'standard' } },
    ctx: { tools: agentTools },
  }
  const host = {
    get(name: string): unknown {
      if (name === 'tools') return { names: () => ({ restrictable: [], known: [] }), getAll: () => [] }
      if (name === 'agents') {
        return {
          get: (id: string) => (id === 's1' ? agent : undefined),
          list: () => [agent],
        }
      }
      if (name === 'agentPresets') return { defaultId: 'standard' }
      return undefined
    },
  }
  const policyStub = { current: () => policy, reapply: () => {} }
  const service = new SessionVisibilityService(host as never, policyStub as never, groups, store, {
    groupOf: (tool) => groups.groupOf(tool) ?? 'default',
    protection: () => protection,
    observedTools: () => [hiddenTool],
  })
  setRegisteredMcpServerName('dsh-tool-manage')
  assert.deepEqual(service.catalog('s1', agent), {
    groups: [{ id: 'ops', name: 'ops', description: '运维工具', toolCount: 1 }],
  })
  assert.deepEqual(
    service.browse('s1', 'ops', agent).tools.map((tool) => [tool.name, tool.visible]),
    [['glob', false]],
  )
  const prompt = service.promptText(agent)
  assert.match(prompt, /ops/)
  assert.match(prompt, /1 个工具/)
  assert.doesNotMatch(prompt, /glob/)
})

test('invalid persisted entries are ignored and cleaned on the next unlock write', async () => {
  const { service, agent, store } = await serviceFixture()
  await store.set('s1', {
    version: 1,
    unlockedGroups: ['ghost', 'ops'],
    unlockedTools: ['ghost-tool'],
  })
  await service.loadTool('s1', 'alpha')
  assert.deepEqual(store.state('s1'), {
    version: 1,
    unlockedGroups: ['ops'],
    unlockedTools: ['alpha'],
  })
  assert.equal(service.promptText(agent), '')
})

test('session visibility state validates version, names, and entry limits', () => {
  assert.deepEqual(normalizeSessionVisibilityState({ version: 1, unlockedGroups: ['ops'], unlockedTools: [] }), {
    version: 1,
    unlockedGroups: ['ops'],
    unlockedTools: [],
  })
  assert.throws(
    () => normalizeSessionVisibilityState({ version: 2, unlockedGroups: [], unlockedTools: [] }),
    /unsupported version/,
  )
  assert.throws(
    () => normalizeSessionVisibilityState({ version: 1, unlockedGroups: ['bad name'], unlockedTools: [] }),
    /invalid entry/,
  )
  const many = Array.from({ length: MAX_SESSION_TOOL_ENTRIES + 1 }, (_, index) => `tool-${String(index)}`)
  assert.throws(
    () => normalizeSessionVisibilityState({ version: 1, unlockedGroups: [], unlockedTools: many }),
    /too many entries/,
  )
})

test('session state files load, quarantine corruption, and reconcile orphans', async () => {
  const root = await scratch()
  const env = { DSH_HOME: root }
  const dir = sessionsDir(env, join(root, 'home'))
  await mkdir(dir, { recursive: true })
  const corrupt = join(dir, `${encodeURIComponent('s1')}.json`)
  await writeFile(corrupt, '{not-json', 'utf8')
  const store = new SessionVisibilityStore(dir)
  store.loadSync()
  assert.deepEqual(store.state('s1'), { version: 1, unlockedGroups: [], unlockedTools: [] })
  const entries = await readdir(dir)
  assert.ok(entries.some((entry) => entry.includes('.corrupt-')))

  await store.set('s1', { version: 1, unlockedGroups: ['ops'], unlockedTools: [] })
  const second = new SessionVisibilityStore(dir)
  second.loadSync()
  assert.deepEqual(second.state('s1'), { version: 1, unlockedGroups: ['ops'], unlockedTools: [] })
  assert.ok((await readFile(join(dir, `${encodeURIComponent('s1')}.json`), 'utf8')).includes('ops'))

  assert.deepEqual(await second.reconcile(new Set(['s1'])), [])
  assert.deepEqual(await second.reconcile(new Set()), ['s1'])
  assert.deepEqual(
    await readdir(dir),
    entries.filter((entry) => entry.includes('.corrupt-')),
  )
})

test('session tool returns text by default, JSON on request, and requires a live context', async () => {
  const { service, host } = await serviceFixture()
  const tools = createToolManagerTools(host as never, { current: () => policy, reapply: () => {} } as never, {
    sessionVisibility: service,
  })
  const tool = tools.find((candidate) => candidate.name === 'session_visibility_manage')
  assert.ok(tool !== undefined)
  const exec = { signal: new AbortController().signal, agent: { id: 's1' } }
  const listed = await tool.execute({ action: 'catalog' }, exec)
  const text = tool.output.render({ action: 'catalog' }, listed)
  assert.match(text[0]?.text ?? '', /按需隐藏的工具组（共 1 组）/)
  const json = tool.output.render({ action: 'catalog', format: 'json' }, listed)
  assert.equal(JSON.parse(json[0]?.text ?? '{}').groups.length, 1)
  await assert.rejects(
    async () => await tool.execute({ action: 'catalog' }, { signal: new AbortController().signal }),
    /live session/,
  )

  const browsed = await tool.execute({ action: 'browse', groupId: 'ops' }, exec)
  const browseText = tool.output.render({ action: 'browse' }, browsed)
  assert.match(browseText[0]?.text ?? '', /工具组 ops/)
  assert.match(browseText[0]?.text ?? '', /alpha/)
  const browseJson = tool.output.render({ action: 'browse', format: 'json' }, browsed)
  assert.equal(JSON.parse(browseJson[0]?.text ?? '{}').groupId, 'ops')

  const loadedTool = await tool.execute({ action: 'load_tool', tool: 'alpha' }, exec)
  assert.deepEqual(loadedTool, { tool: 'alpha', unlockedTools: ['alpha'] })
  const loadToolText = tool.output.render({ action: 'load_tool' }, loadedTool)
  assert.match(loadToolText[0]?.text ?? '', /已加载工具 alpha/)
  const visibleTool = await tool.execute({ action: 'load_tool', tool: 'gamma' }, exec)
  const visibleToolText = tool.output.render({ action: 'load_tool' }, visibleTool)
  assert.match(visibleToolText[0]?.text ?? '', /当前已可见/)

  const loadedGroup = await tool.execute({ action: 'load', groupId: 'ops' }, exec)
  assert.deepEqual(loadedGroup, { groupId: 'ops', unlockedGroups: ['ops'] })
  const loadGroupText = tool.output.render({ action: 'load' }, loadedGroup)
  assert.match(loadGroupText[0]?.text ?? '', /已加载工具组 ops/)
  const visibleLoad = await tool.execute({ action: 'load', groupId: 'default' }, exec)
  const visibleLoadText = tool.output.render({ action: 'load' }, visibleLoad)
  assert.match(visibleLoadText[0]?.text ?? '', /当前已完全可见/)

  // The old action surface is gone.
  await assert.rejects(
    async () => await tool.execute({ action: 'list' }, exec),
    /must be one of catalog, browse, load, load_tool/,
  )
  await assert.rejects(
    async () => await tool.execute({ action: 'unlock_tool', tool: 'alpha' }, exec),
    /must be one of catalog, browse, load, load_tool/,
  )
})

test('execute wrapper serializes only the session tool and holds the caller session', async () => {
  const listeners = new Map<string, (...args: unknown[]) => unknown>()
  const ctx = {
    effect(callback: () => void | (() => void)): void {
      callback()
    },
    on(event: string, listener: (...args: unknown[]) => void): () => void {
      listeners.set(event, listener)
      return () => {}
    },
  }
  const context = new SessionCallContext()
  const target = 'mcp__dsh-tool-manage__session_visibility_manage'
  attachSessionCallContext(ctx as never, context, () => target)
  const listener = listeners.get('tools/execute') as (exec: unknown, next: () => Promise<unknown>) => Promise<unknown>
  assert.ok(listener !== undefined)

  let seen = ''
  const result = await listener({ name: target, agent: { id: 's1' } }, async () => {
    await new Promise((resolve) => setTimeout(resolve, 10))
    seen = context.current() ?? ''
    return 'ok'
  })
  assert.equal(result, 'ok')
  assert.equal(seen, 's1')
  assert.equal(context.current(), undefined)

  let pass = ''
  await listener({ name: 'other', agent: { id: 's1' } }, async () => {
    pass = context.current() ?? 'none'
  })
  assert.equal(pass, 'none')

  let openGate!: () => void
  const gate = new Promise<void>((resolve) => {
    openGate = resolve
  })
  const events: string[] = []
  const first = listener({ name: target, agent: { id: 'first' } }, async () => {
    events.push(`start:${context.current()}`)
    await gate
    events.push(`end:${context.current()}`)
  })
  await new Promise((resolve) => setTimeout(resolve, 0))
  const second = listener({ name: target, agent: { id: 'second' } }, async () => {
    events.push(`start:${context.current()}`)
    events.push(`end:${context.current()}`)
  })
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(events, ['start:first'])
  openGate()
  await Promise.all([first, second])
  assert.deepEqual(events, ['start:first', 'end:first', 'start:second', 'end:second'])
  assert.equal(context.current(), undefined)
})

test('prompt attachment registers one dynamic systemPrompt context', async () => {
  const { service, agent } = await serviceFixture()
  let registered: { name?: string; order?: number; required?: boolean; text?: (context: unknown) => string } | undefined
  const injected: string[][] = []
  const fakeCtx = {
    inject(names: string[], callback: (child: unknown) => void): void {
      injected.push(names)
      callback({
        effect(run: () => (() => void) | void): void {
          run()
        },
        systemPrompt: {
          context(input: typeof registered): () => void {
            registered = input
            return () => {}
          },
        },
      })
    },
  }
  attachSessionVisibilityPrompt(fakeCtx as never, service)
  assert.deepEqual(injected, [['systemPrompt']])
  assert.equal(registered?.name, 'dsh-tool-manage:hidden-tool-groups')
  assert.equal(registered?.order, 300)
  assert.equal(registered?.required, true)
  const prompt = registered?.text?.({ agent }) ?? ''
  assert.match(prompt, /## 当前会话按需工具组/)
  assert.match(prompt, /ops/)
  assert.match(prompt, /运维工具/)
  assert.match(prompt, /2 个工具/)
  assert.doesNotMatch(prompt, /alpha|beta|delta|gamma/)
  assert.match(registered?.text?.({ session: { id: 's1' } }) ?? '', /## 当前会话按需工具组/)
  assert.equal(registered?.text?.({}), '')
})
