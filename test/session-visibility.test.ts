/**
 * Session-level visibility: storage isolation, hidden-group prompt, AI actions,
 * protection priority, and the execute wrapper that binds an MCP call to the
 * calling session.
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
  version: 6,
  toolGroups: { ops: { default: false, presets: {} } },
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

test('session visibility service lists groups, queries hidden tools, and unlocks by tool or group', async () => {
  const { service, host, agent, store, reapplyCount } = await serviceFixture()
  assert.deepEqual(service.list('s1', agent), [
    { id: 'default', name: 'default', toolCount: 1, unlocked: false },
    { id: 'ops', name: 'ops', description: '运维工具', toolCount: 3, unlocked: false },
  ])

  const group = service.groupTools('s1', 'ops', agent)
  assert.equal(group.description, '运维工具')
  assert.deepEqual(group.visible, [])
  assert.deepEqual(
    group.hidden.map((tool) => tool.name),
    ['alpha', 'beta', 'delta'],
  )
  assert.equal(group.hidden[0]?.description.length, 200)
  assert.equal(group.hidden[0]?.descriptionTruncated, true)
  assert.equal(group.hidden[1]?.descriptionTruncated, undefined)

  const details = service.tools('s1', ['alpha', 'gamma', 'missing'], agent)
  assert.deepEqual(details.missing, ['missing'])
  assert.deepEqual(
    details.tools.map((tool) => [tool.name, tool.group, tool.visible]),
    [
      ['alpha', 'ops', false],
      ['gamma', 'default', true],
    ],
  )

  const prompt = service.promptText(agent)
  assert.match(prompt, /当前有 1 个隐藏工具组/)
  assert.match(prompt, /ops/)
  assert.match(prompt, /运维工具/)
  assert.match(prompt, /alpha/)
  assert.match(prompt, /beta/)
  assert.doesNotMatch(prompt, /delta/)
  assert.doesNotMatch(prompt, /gamma/)
  assert.ok(prompt.length <= 4000)

  const unlocked = await service.unlockGroup('s1', 'ops')
  assert.deepEqual(unlocked, { groupId: 'ops', unlockedGroups: ['ops'] })
  assert.equal(reapplyCount(), 1)
  assert.deepEqual(store.state('s1'), { version: 1, unlockedGroups: ['ops'], unlockedTools: [] })
  assert.equal(service.promptText(agent), '')
  assert.deepEqual(service.groupTools('s1', 'ops', agent).visible, [{ name: 'alpha' }, { name: 'beta' }])
  assert.deepEqual(
    service.groupTools('s1', 'ops', agent).hidden.map((tool) => tool.name),
    ['delta'],
  )

  // Another session is independent.
  const other = { ...agent, id: 's2' }
  assert.match(service.promptText(other), /alpha/)
  assert.deepEqual(store.state('s2'), { version: 1, unlockedGroups: [], unlockedTools: [] })

  // The session tool rejects unknown groups, unknown tools, and protected tools.
  await assert.rejects(async () => await service.unlockTool('s1', 'delta'), /受保护/)
  await assert.rejects(async () => await service.unlockTool('s1', 'ghost'), /unknown tool/)
  await assert.rejects(async () => await service.unlockGroup('s1', 'ghost'), /unknown tool group/)
  await assert.rejects(
    async () =>
      await service.tools(
        's1',
        Array.from({ length: 21 }, () => 'alpha'),
      ),
    /at most 20/,
  )

  // Some hidden tools can be individually unlocked while the group stays hidden.
  const fresh = await serviceFixture()
  assert.deepEqual(await fresh.service.unlockTool('s1', 'alpha'), { tool: 'alpha', unlockedTools: ['alpha'] })
  assert.match(fresh.service.promptText(fresh.agent), /beta/)
  assert.doesNotMatch(fresh.service.promptText(fresh.agent), /alpha/)
  assert.deepEqual(fresh.service.groupTools('s1', 'ops', fresh.agent).visible, [{ name: 'alpha' }])
  assert.equal(fresh.host !== undefined, true)
  void host
})

test('MCP servers are groups: hidden prompt, query, unlock, and clean state', async () => {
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
    version: 6,
    mcp: {
      'Context-7': { default: false, presets: {} },
      'Visible-MCP': { default: true, presets: {} },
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

  assert.deepEqual(service.list('s1', agent), [
    { id: 'default', name: 'default', toolCount: 1, unlocked: false },
    {
      id: 'mcp:Context-7',
      name: 'Context-7',
      description: '文档检索工具',
      toolCount: 2,
      unlocked: false,
    },
    { id: 'mcp:Visible-MCP', name: 'Visible-MCP', toolCount: 1, unlocked: false },
  ])
  assert.deepEqual(service.groupTools('s1', 'default', agent).visible, [{ name: 'alpha' }])
  assert.deepEqual(service.groupTools('s1', 'default', agent).hidden, [])
  const group = service.groupTools('s1', 'mcp:Context-7', agent)
  assert.equal(group.description, '文档检索工具')
  assert.deepEqual(
    group.hidden.map((tool) => tool.name),
    ['mcp__Context-7__query-docs', 'mcp__Context-7__resolve-library-id'],
  )
  assert.deepEqual(group.visible, [])
  const prompt = service.promptText(agent)
  assert.match(prompt, /当前有 1 个隐藏工具组/)
  assert.match(prompt, /Context-7/)
  assert.match(prompt, /文档检索工具/)
  assert.match(prompt, /mcp:Context-7/)
  assert.match(prompt, /mcp__Context-7__query-docs/)
  assert.doesNotMatch(prompt, /Visible-MCP/)
  assert.doesNotMatch(prompt, /alpha/)

  assert.deepEqual(
    service
      .tools('s1', ['mcp__Context-7__query-docs', 'mcp__Visible-MCP__ping'], agent)
      .tools.map((tool) => [tool.name, tool.group, tool.visible]),
    [
      ['mcp__Context-7__query-docs', 'mcp:Context-7', false],
      ['mcp__Visible-MCP__ping', 'mcp:Visible-MCP', true],
    ],
  )
  assert.deepEqual(await service.unlockTool('s1', 'mcp__Context-7__query-docs'), {
    tool: 'mcp__Context-7__query-docs',
    unlockedTools: ['mcp__Context-7__query-docs'],
  })
  assert.equal(service.tools('s1', ['mcp__Context-7__query-docs'], agent).tools[0]?.visible, true)
  assert.match(service.promptText(agent), /resolve-library-id/)
  assert.doesNotMatch(service.promptText(agent), /query-docs/)
  assert.deepEqual(await service.unlockGroup('s1', 'mcp:Context-7'), {
    groupId: 'mcp:Context-7',
    unlockedGroups: ['mcp:Context-7'],
  })
  assert.equal(service.promptText(agent), '')
  assert.deepEqual(service.groupTools('s1', 'mcp:Context-7', agent).hidden, [])
  await service.unlockTool('s1', 'alpha')
  assert.deepEqual(store.state('s1'), {
    version: 1,
    unlockedGroups: ['mcp:Context-7'],
    unlockedTools: ['alpha', 'mcp__Context-7__query-docs'],
  })
  await assert.rejects(async () => await service.unlockGroup('s1', 'mcp:Nope'), /unknown tool group/)
  await assert.rejects(async () => await service.unlockTool('s1', 'mcp__Nope__x'), /unknown tool/)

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

test('tool-level protection still blocks an MCP tool from prompt and individual unlock', async () => {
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
    version: 6,
    mcp: { 'Context-7': { default: false, presets: {} } },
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
  await assert.rejects(async () => await service.unlockTool('s1', 'mcp__Context-7__query-docs'), /受保护/)
  const prompt = service.promptText(agent)
  assert.match(prompt, /resolve-library-id/)
  assert.doesNotMatch(prompt, /query-docs/)
  await service.unlockGroup('s1', 'mcp:Context-7')
  assert.deepEqual(
    service.groupTools('s1', 'mcp:Context-7', agent).hidden.map((tool) => tool.name),
    ['mcp__Context-7__query-docs'],
  )
  assert.equal(service.promptText(agent), '')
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
  assert.deepEqual(service.list('s1', agent), [
    { id: 'default', name: 'default', toolCount: 0, unlocked: false },
    { id: 'ops', name: 'ops', description: '运维工具', toolCount: 1, unlocked: false },
  ])
  assert.deepEqual(
    service.groupTools('s1', 'ops', agent).hidden.map((tool) => tool.name),
    ['glob'],
  )
  const prompt = service.promptText(agent)
  assert.match(prompt, /当前有 1 个隐藏工具组/)
  assert.match(prompt, /glob/)
})

test('invalid persisted entries are ignored and cleaned on the next unlock write', async () => {
  const { service, agent, store } = await serviceFixture()
  await store.set('s1', {
    version: 1,
    unlockedGroups: ['ghost', 'ops'],
    unlockedTools: ['ghost-tool'],
  })
  await service.unlockTool('s1', 'alpha')
  assert.deepEqual(store.state('s1'), {
    version: 1,
    unlockedGroups: ['ops'],
    unlockedTools: ['alpha'],
  })
  assert.equal(service.promptText(agent), '')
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
  const listed = await tool.execute({ action: 'list' }, exec)
  const text = tool.output.render({ action: 'list' }, listed)
  assert.match(text[0]?.text ?? '', /工具组（共 2 组/)
  const json = tool.output.render({ action: 'list', format: 'json' }, listed)
  assert.equal(JSON.parse(json[0]?.text ?? '{}').groups.length, 2)
  await assert.rejects(
    async () => await tool.execute({ action: 'list' }, { signal: new AbortController().signal }),
    /live session/,
  )
  const unlocked = await tool.execute({ action: 'unlock_tool', tool: 'alpha' }, exec)
  assert.deepEqual(unlocked, { tool: 'alpha', unlockedTools: ['alpha'] })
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
  assert.match(registered?.text?.({ agent }) ?? '', /当前有 1 个隐藏工具组/)
  assert.match(registered?.text?.({ session: { id: 's1' } }) ?? '', /当前有 1 个隐藏工具组/)
  assert.equal(registered?.text?.({}), '')
})
