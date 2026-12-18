/**
 * Description generation helpers: prompt rendering, settings persistence, and
 * one-shot generation through a fake Host model.
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import {
  DEFAULT_DESCRIPTION_PROMPT_TEMPLATE,
  MAX_DESCRIPTION_PROMPT_TEMPLATE,
  ToolError,
  attachToolManagerRoutes,
  clampDescription,
  generateDescription,
  readDescriptionSettings,
  renderDescriptionPrompt,
  saveDescriptionSettings,
} from '../lib/index.js'

const roots: string[] = []
async function scratch(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-description-'))
  roots.push(dir)
  return dir
}
after(async () => {
  await Promise.all(roots.map((dir) => rm(dir, { recursive: true, force: true })))
})

test('renders description prompt placeholders once and keeps injected text inert', () => {
  const prompt = renderDescriptionPrompt('目标 {{name}} 共 {{count}} 个工具\n{{tools}}\n未知 {{other}} 保持不变', {
    name: 'ops',
    tools: [
      { name: 'alpha', description: 'uses {{count}} literal' },
      { name: 'beta', description: '  ' },
    ],
  })
  assert.match(prompt, /目标 ops 共 2 个工具/)
  assert.match(prompt, /- alpha：uses \{\{count\}\} literal/)
  assert.match(prompt, /- beta：（无描述）/)
  assert.match(prompt, /未知 \{\{other\}\} 保持不变/)
  const appended = renderDescriptionPrompt('只用工具：{{name}}', {
    name: 'demo',
    tools: [{ name: 'alpha', description: 'desc' }],
  })
  assert.match(appended, /工具清单：\n- alpha：desc/)
  const fallback = renderDescriptionPrompt('   ', {
    name: 'demo',
    tools: [{ name: 'alpha', description: 'desc' }],
  })
  assert.ok(fallback.includes('目标名称：demo'))
  assert.ok(DEFAULT_DESCRIPTION_PROMPT_TEMPLATE.includes('{{tools}}'))
})

test('caps tool descriptions and tool count by code point without splitting surrogate pairs', () => {
  const long = '😀'.repeat(600)
  const tools = [
    { name: 'alpha', description: long },
    ...Array.from({ length: 200 }, (_, index) => ({ name: `t${String(index)}`, description: 'x' })),
  ]
  const tools2 = tools.slice(0, 1)
  const one = renderDescriptionPrompt('{{tools}}', { name: 'demo', tools: tools2 })
  assert.equal(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(one), false)
  assert.ok(one.includes('…'))
  const over = renderDescriptionPrompt('{{tools}}', { name: 'demo', tools })
  assert.match(over, /- （另有 1 个工具未列入）/)
})

test('clamps generated descriptions to 500 UTF-16 units on a code point boundary', () => {
  const short = clampDescription('  第一句。\r\n第二句。  ')
  assert.deepEqual(short, { text: '第一句。\n第二句。', truncated: false })
  const long = clampDescription('😀'.repeat(300))
  assert.equal(long.truncated, true)
  assert.equal(long.text.length, 500)
  assert.equal(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(long.text), false)
})

test('description prompt settings default, save, validate, and quarantine a damaged file', async () => {
  const dir = await scratch()
  const path = join(dir, 'description-settings.json')
  const initial = await readDescriptionSettings(path)
  assert.equal(initial.settings.promptTemplate, DEFAULT_DESCRIPTION_PROMPT_TEMPLATE)
  assert.equal(initial.writeBlocked, false)
  assert.deepEqual(initial.warnings, [])

  await saveDescriptionSettings('custom {{name}}', path)
  const saved = await readDescriptionSettings(path)
  assert.equal(saved.settings.promptTemplate, 'custom {{name}}')
  await assert.rejects(
    () => saveDescriptionSettings('   ', path),
    (error: unknown) => error instanceof ToolError && error.code === 'invalid_argument',
  )
  await assert.rejects(
    () => saveDescriptionSettings('x'.repeat(MAX_DESCRIPTION_PROMPT_TEMPLATE + 1), path),
    (error: unknown) => error instanceof ToolError && error.code === 'invalid_argument',
  )

  await writeFile(path, '{ not json', 'utf8')
  const damaged = await readDescriptionSettings(path)
  assert.equal(damaged.settings.promptTemplate, DEFAULT_DESCRIPTION_PROMPT_TEMPLATE)
  assert.equal(damaged.warnings.length > 0, true)
  assert.match(damaged.warnings[0] ?? '', /description-settings\.json/)
})

interface FakeChunk {
  type?: string
  text?: string
  reason?: { kind?: string; failure?: { message?: string } }
}

function fakeHost(options: {
  selection?: { provider?: string; model?: string; reasoningEffort?: string } | undefined
  stream: (args: Record<string, unknown>) => AsyncIterable<FakeChunk>
  withLlm?: boolean
}): {
  get(name: string): unknown
} {
  return {
    get(name: string): unknown {
      if (name === 'llm') return options.withLlm === false ? undefined : { stream: options.stream }
      if (name === 'agentDefaultModel') return { currentSelection: () => options.selection }
      return undefined
    },
  }
}

async function* chunksOf(list: readonly FakeChunk[]): AsyncGenerator<FakeChunk> {
  for (const chunk of list) yield chunk
}

test('generates from the current default model and accepts stop and max-tokens endings', async () => {
  const calls: Record<string, unknown>[] = []
  const host = fakeHost({
    selection: { provider: 'p', model: 'm', reasoningEffort: 'high' },
    stream: (args) => {
      calls.push(args)
      return chunksOf([
        { type: 'text-delta', text: '  第一句。' },
        { type: 'text-delta', text: '第二句。  ' },
        { type: 'finish', reason: { kind: 'stop' } },
      ])
    },
  })
  const result = await generateDescription(host, 'prompt')
  assert.deepEqual(result, { text: '第一句。第二句。', truncated: false })
  assert.equal(calls[0]?.['provider'], 'p')
  assert.equal(calls[0]?.['model'], 'm')
  assert.equal(calls[0]?.['reasoningEffort'], 'high')
  assert.deepEqual(calls[0]?.['messages'], [{ role: 'user', content: [{ type: 'text', text: 'prompt' }] }])
  assert.equal(typeof calls[0]?.['signal'], 'object')

  const maxTokens = await generateDescription(
    fakeHost({
      selection: { provider: 'p', model: 'm' },
      stream: () =>
        chunksOf([
          { type: 'text-delta', text: '可用部分' },
          { type: 'finish', reason: { kind: 'max-tokens' } },
        ]),
    }),
    'prompt',
  )
  assert.deepEqual(maxTokens, { text: '可用部分', truncated: false })
})

test('flags over-long model output as truncated at the stored cap', async () => {
  const result = await generateDescription(
    fakeHost({
      selection: { provider: 'p', model: 'm' },
      stream: () =>
        chunksOf([
          { type: 'text-delta', text: '字'.repeat(600) },
          { type: 'finish', reason: { kind: 'stop' } },
        ]),
    }),
    'prompt',
  )
  assert.equal(result.text.length, 500)
  assert.equal(result.truncated, true)
})

test('reports missing model services and stream failures in user-readable text', async () => {
  const noLlm = fakeHost({ stream: () => chunksOf([]), withLlm: false })
  await assert.rejects(() => generateDescription(noLlm, 'prompt'), /没有可用的模型服务/)
  const noModel = fakeHost({ selection: { provider: '', model: 'm' }, stream: () => chunksOf([]) })
  await assert.rejects(() => generateDescription(noModel, 'prompt'), /没有可用的默认模型/)

  const failed = fakeHost({
    selection: { provider: 'p', model: 'm' },
    stream: () =>
      chunksOf([
        { type: 'text-delta', text: '半截' },
        { type: 'finish', reason: { kind: 'error', failure: { message: 'boom' } } },
      ]),
  })
  await assert.rejects(() => generateDescription(failed, 'prompt'), /模型生成失败：boom/)

  const aborted = fakeHost({
    selection: { provider: 'p', model: 'm' },
    stream: () => chunksOf([{ type: 'finish', reason: { kind: 'aborted' } }]),
  })
  await assert.rejects(() => generateDescription(aborted, 'prompt'), /模型生成已取消/)

  const noFinish = fakeHost({
    selection: { provider: 'p', model: 'm' },
    stream: () => chunksOf([{ type: 'text-delta', text: '半截' }]),
  })
  await assert.rejects(() => generateDescription(noFinish, 'prompt'), /模型没有返回结束信号/)

  const thrown = fakeHost({
    selection: { provider: 'p', model: 'm' },
    stream: () => ({
      [Symbol.asyncIterator]: () => ({
        next: () => Promise.reject(new Error('network')),
      }),
    }),
  })
  await assert.rejects(() => generateDescription(thrown, 'prompt'), /模型生成失败：network/)
})

test('times out a hanging stream and rejects empty model output', async () => {
  async function* hanging(): AsyncGenerator<FakeChunk> {
    await new Promise<void>(() => {})
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
  const host = fakeHost({ selection: { provider: 'p', model: 'm' }, stream: () => hanging() })
  await assert.rejects(() => generateDescription(host, 'prompt', { timeoutMs: 20 }), /生成超时/)

  const controller = new AbortController()
  const abortedHost = fakeHost({ selection: { provider: 'p', model: 'm' }, stream: () => hanging() })
  const pending = generateDescription(abortedHost, 'prompt', { signal: controller.signal, timeoutMs: 5000 })
  controller.abort()
  await assert.rejects(() => pending, /模型生成已取消/)

  const empty = fakeHost({
    selection: { provider: 'p', model: 'm' },
    stream: () => chunksOf([{ type: 'finish', reason: { kind: 'stop' } }]),
  })
  await assert.rejects(() => generateDescription(empty, 'prompt'), /模型未返回描述内容/)
})

test('description routes validate, persist settings, and generate from MCP tools', async () => {
  const home = await scratch()
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const routes = new Map<string, (req: unknown, res: unknown) => Promise<void>>()
  const saved: string[][] = []
  const prompts: string[] = []
  const ctx = {
    inject(_names: string[], callback: (child: unknown) => void): void {
      callback({
        effect(run: () => void): void {
          run()
        },
        webServer: {
          register(route: { path: string; handler: (req: unknown, res: unknown) => Promise<void> }) {
            routes.set(route.path, route.handler)
            return () => {}
          },
        },
      })
    },
    get(name: string): unknown {
      if (name === 'tools') {
        return {
          definitions: () => [{ name: 'mcp__demo__lookup', description: '查询记录', parameters: {} }],
        }
      }
      if (name === 'llm') {
        return {
          stream: (options: { messages?: { content?: { text?: string }[] }[] }) => {
            prompts.push(options.messages?.[0]?.content?.[0]?.text ?? '')
            return chunksOf([
              { type: 'text-delta', text: '自动概述' },
              { type: 'finish', reason: { kind: 'stop' } },
            ])
          },
        }
      }
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'p', model: 'm' }) }
      return undefined
    },
  }
  const deps = {
    protection: () => {
      throw new Error('unused')
    },
    groups: {
      saveMcpDescription(name: string, description: string) {
        saved.push([name, description])
        return description.trim() || undefined
      },
    },
  }
  attachToolManagerRoutes(ctx as never, {} as never, {} as never, deps as never)
  const invoke = async (
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ status: number; body: Record<string, unknown> }> => {
    const handler = routes.get(`/dsh-tool-manage${path}`)
    assert.ok(handler, path)
    const req = {
      method,
      async *[Symbol.asyncIterator]() {
        if (body !== undefined) yield Buffer.from(JSON.stringify(body))
      },
    }
    const res = {
      statusCode: 200,
      writableEnded: false,
      body: '',
      setHeader(): void {},
      on(): void {},
      end(text = ''): void {
        this.body = text
        this.writableEnded = true
      },
    }
    await handler(req, res)
    return { status: res.statusCode, body: JSON.parse(res.body) as Record<string, unknown> }
  }
  try {
    const initial = await invoke('GET', '/description/settings')
    assert.equal(initial.status, 200)
    assert.equal(initial.body.defaultTemplate, DEFAULT_DESCRIPTION_PROMPT_TEMPLATE)
    const missingTemplate = await invoke('POST', '/description/settings', {})
    assert.equal(missingTemplate.status, 400)
    assert.match(String(missingTemplate.body.error), /promptTemplate/)
    const customTemplate = '自定义 {{name}}'
    const savedSettings = await invoke('POST', '/description/settings', { promptTemplate: customTemplate })
    assert.equal(savedSettings.body.promptTemplate, customTemplate)

    const savedDescription = await invoke('POST', '/mcp/description', { name: 'demo', description: ' 查询记录 ' })
    assert.equal(savedDescription.status, 200)
    assert.equal(savedDescription.body.description, '查询记录')
    assert.deepEqual(saved[0], ['demo', ' 查询记录 '])
    const missingName = await invoke('POST', '/mcp/description', { description: 'x' })
    assert.equal(missingName.status, 400)

    const generated = await invoke('POST', '/description/generate', { kind: 'mcp', id: 'demo' })
    assert.equal(generated.status, 200)
    assert.equal(generated.body.text, '自动概述')
    assert.equal(generated.body.truncated, false)
    assert.match(prompts[0] ?? '', /^自定义 demo/)
    assert.match(prompts[0] ?? '', /- lookup：查询记录/)

    const invalidKind = await invoke('POST', '/description/generate', { kind: 'skill', id: 'demo' })
    assert.equal(invalidKind.status, 400)
    const noTools = await invoke('POST', '/description/generate', { kind: 'mcp', id: 'empty' })
    assert.equal(noTools.status, 400)
    assert.match(String(noTools.body.error), /没有可用工具/)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(home, { recursive: true, force: true })
  }
})
