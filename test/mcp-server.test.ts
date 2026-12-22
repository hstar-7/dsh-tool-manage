/**
 * The plugin's in-Host MCP server speaks the Streamable HTTP subset the MCP
 * client needs: initialize, tools/list, and tools/call. These checks talk to it
 * over HTTP exactly as the manager's client does, without importing the MCP SDK.
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { emptyPolicy, ToolManagerMcpServer } from '../lib/index.js'

/** The tool-fake host used before; only reads that the management tools touch. */
function host(): {
  get(name: string): unknown
  inject(): void
  effect(): void
  on(): () => void
} {
  return {
    get(name: string): unknown {
      if (name === 'agentPresets') {
        return {
          list: async () => [{ id: 'standard' }],
          defaultId: 'standard',
        }
      }
      if (name === 'tools') return { definitions: () => [] }
      if (name === 'agents') return { list: () => [] }
      return undefined
    },
    inject: () => undefined,
    effect: () => undefined,
    on: () => () => undefined,
  }
}

/** A policy controller stand-in with the two methods the tools call. */
function policy(): {
  value: ReturnType<typeof emptyPolicy>
  current(): ReturnType<typeof emptyPolicy>
  save(input: unknown): Promise<ReturnType<typeof emptyPolicy>>
} {
  return {
    value: emptyPolicy(),
    current() {
      return this.value
    },
    async save(input: unknown) {
      this.value = input as ReturnType<typeof emptyPolicy>
      return this.value
    },
  }
}

/** One JSON-RPC exchange with the running server. */
async function rpc(
  url: string,
  payload: unknown,
  path?: string,
): Promise<{ status: number; body: Record<string, unknown>; session: string | null }> {
  const endpoint = new URL(url)
  const response = await fetch(`http://127.0.0.1:${endpoint.port}${path ?? endpoint.pathname}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const text = await response.text()
  return {
    status: response.status,
    body: text === '' ? {} : (JSON.parse(text) as Record<string, unknown>),
    session: response.headers.get('mcp-session-id'),
  }
}

test('MCP server negotiates, lists the six tools, and calls them', async () => {
  process.env.DSH_HOME = await mkdtemp(join(tmpdir(), 'dsh-mcp-issues-'))
  const server = new ToolManagerMcpServer(host() as never, policy() as never)
  const { url } = await server.start()
  try {
    const initialized = await rpc(url, {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } },
    })
    assert.equal(initialized.status, 200)
    const initResult = initialized.body['result'] as {
      protocolVersion?: string
      serverInfo?: { name?: string; version?: string }
    }
    const pkg = JSON.parse(await readFile(join(process.cwd(), 'package.json'), 'utf8')) as { version: string }
    assert.equal(initResult.protocolVersion, '2025-06-18')
    assert.equal(initResult.serverInfo?.name, 'dsh-tool-manage')
    assert.equal(initResult.serverInfo?.version, pkg.version)
    assert.ok(initialized.session !== null)

    const noted = await rpc(url, { jsonrpc: '2.0', method: 'notifications/initialized' })
    assert.equal(noted.status, 202)

    const listed = await rpc(url, { jsonrpc: '2.0', id: 2, method: 'tools/list' })
    const tools = (
      listed.body['result'] as {
        tools: { name: string; inputSchema: { type: string; oneOf?: { required?: string[] }[] } }[]
      }
    ).tools
    assert.deepEqual(
      tools.map((tool) => tool.name),
      [
        'mcp_manage',
        'skill_manage',
        'visibility_manage',
        'session_visibility_manage',
        'variable_manage',
        'issue_manage',
      ],
    )
    assert.equal(tools[0]?.inputSchema.type, 'object')
    assert.ok(Array.isArray(tools[0]?.inputSchema.oneOf))

    const presets = await rpc(url, {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'visibility_manage', arguments: { action: 'presets' } },
    })
    const presetsResult = presets.body['result'] as { content: { text?: string }[]; isError?: boolean }
    assert.match(presetsResult.content[0]?.text ?? '', /"standard"/)
    assert.equal(presetsResult.isError, undefined)

    const missing = await rpc(url, {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'skill_manage', arguments: { action: 'get', name: 'missing' } },
    })
    const missingResult = missing.body['result'] as { content: { text?: string }[]; isError?: boolean }
    assert.equal(missingResult.isError, true)
    assert.match(missingResult.content[0]?.text ?? '', /unknown skill/)

    const unknown = await rpc(url, {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'nope', arguments: {} },
    })
    assert.equal((unknown.body['error'] as { code?: number } | undefined)?.code, -32602)

    const reported = await rpc(url, {
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: {
        name: 'issue_manage',
        arguments: {
          action: 'report',
          target: { kind: 'unbound', name: 'mystery tool' },
          title: 'fails on empty input',
          detail: 'It exits 1.',
          severity: 'severe',
        },
      },
    })
    const reportedResult = reported.body['result'] as { content: { text?: string }[]; isError?: boolean }
    assert.match(reportedResult.content[0]?.text ?? '', /"created": true/)
    assert.match(reportedResult.content[0]?.text ?? '', /"severity": "severe"/)
    assert.equal(reportedResult.isError, undefined)

    const environment = await rpc(url, {
      jsonrpc: '2.0',
      id: 61,
      method: 'tools/call',
      params: {
        name: 'issue_manage',
        arguments: {
          action: 'report',
          target: { kind: 'unbound' },
          title: 'slow startup',
          detail: 'The first turn takes 20s.',
        },
      },
    })
    const environmentResult = environment.body['result'] as { content: { text?: string }[]; isError?: boolean }
    assert.equal(environmentResult.isError, undefined)

    const issues = await rpc(url, {
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'issue_manage', arguments: { action: 'list' } },
    })
    const issuesResult = issues.body['result'] as { content: { text?: string }[] }
    assert.match(issuesResult.content[0]?.text ?? '', /fails on empty input/)
    assert.match(issuesResult.content[0]?.text ?? '', /"severity": "severe"/)

    const badTarget = await rpc(url, {
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: {
        name: 'issue_manage',
        arguments: {
          action: 'report',
          target: { kind: 'tool', name: 'nope' },
          title: 't',
          detail: 'd',
        },
      },
    })
    const badTargetResult = badTarget.body['result'] as { content: { text?: string }[]; isError?: boolean }
    assert.equal(badTargetResult.isError, true)
    assert.match(badTargetResult.content[0]?.text ?? '', /unknown tool/)

    const wrongPath = await rpc(url, { jsonrpc: '2.0', id: 9, method: 'ping' }, '/mcp/wrong-token')
    assert.equal(wrongPath.status, 404)
  } finally {
    await server.close()
    if (process.env.DSH_HOME !== undefined) await rm(process.env.DSH_HOME, { recursive: true, force: true })
  }
})
