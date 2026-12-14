/**
 * Host-side checks for the MCP connection diagnostics: the transition timeline
 * and the startup-log capture, both driven through a stub subprocess so no real
 * child process is spawned here.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { McpStatusLog, diagnoseMcpServer, redactDiagnostic, statusEventOf } from '../lib/index.js'

/** A resolved-handle stub: fixed streams, fixed exit facts, recorded termination. */
function fakeSubprocess(
  streams: { stdout: string; stderr: string },
  outcome: { exitCode: number | null; signal: string | null } = { exitCode: 0, signal: null },
) {
  const spawned: Record<string, unknown>[] = []
  let terminated = false
  return {
    spawned,
    get terminated() {
      return terminated
    },
    spawn(spec: Record<string, unknown>) {
      spawned.push(spec)
      return {
        collected: {
          stdout: { readFrom: () => ({ text: streams.stdout, nextOffset: streams.stdout.length, lossy: false }) },
          stderr: { readFrom: () => ({ text: streams.stderr, nextOffset: streams.stderr.length, lossy: false }) },
        },
        done: Promise.resolve(outcome),
        terminate() {
          terminated = true
        },
      }
    },
  }
}

/** Build the Host surface diagnoseMcpServer reads: settings, subprocess, credentials. */
function fakeHost(entry: Record<string, unknown>, subprocess: unknown, credentials?: unknown) {
  return {
    get(name: string): unknown {
      if (name === 'settings') {
        return {
          describe: () => [{ ns: 'mcp-manager', revision: 3, value: { servers: { demo: entry } } }],
        }
      }
      if (name === 'subprocess') return subprocess
      if (name === 'credentials') return credentials
      return undefined
    },
  }
}

/** A credential store that resolves one name and rejects another. */
function fakeCredentials() {
  return {
    resolve: async (ref: string) => (ref === 'DEMO_TOKEN' ? { value: 'sk-live-secret', source: 'file' } : undefined),
    describe: async () => ({ configured: true, writable: true }),
    set: async () => {},
    unset: async () => {},
  }
}

test('captures both channels, expands credentials, and redacts secret values', async () => {
  const subprocess = fakeSubprocess(
    {
      stdout: '',
      stderr: 'Error: failed with sk-live-secret\n  at main (index.js:1:1)',
    },
    { exitCode: 1, signal: null },
  )
  const entry = {
    transport: 'stdio',
    command: 'npx',
    args: ['-y', 'some-mcp', '--token', '${credential:DEMO_TOKEN}'],
    env: { DEMO_TOKEN: '${credential:DEMO_TOKEN}', LOG_LEVEL: 'debug' },
    cwd: '',
    url: '',
    headers: {},
    enabled: true,
    startupTimeoutMs: 30000,
    reconnect: { enabled: true, initialDelayMs: 500, maxDelayMs: 30000, maxAttempts: 10 },
  }
  const result = await diagnoseMcpServer(
    fakeHost(entry, subprocess, fakeCredentials()) as unknown as Parameters<typeof diagnoseMcpServer>[0],
    'demo',
    { windowMs: 800 },
  )

  assert.equal(result.name, 'demo')
  assert.match(result.commandLine, /^npx -y some-mcp --token \[redacted\]$/)
  assert.deepEqual(result.credentials, ['DEMO_TOKEN'])
  assert.deepEqual(result.missingCredentials, [])
  assert.deepEqual(result.envKeys.sort(), ['DEMO_TOKEN', 'LOG_LEVEL'])
  assert.equal(result.exitCode, 1)
  assert.equal(result.timedOut, false)
  assert.match(result.stderr.text, /\[redacted\]/)
  assert.equal(result.stderr.text.includes('sk-live-secret'), false)
  // Bytes describe the captured stream; redaction only shortens the rendered text.
  assert.equal(result.stderr.bytes, 'Error: failed with sk-live-secret\n  at main (index.js:1:1)'.length)
  assert.equal(result.stdout.bytes, 0)
  assert.ok(result.notes.some((note) => note.includes('退出码 1')))

  // The spawn request keeps stdin open, bounds both channels, and passes the
  // expanded environment on top of the Host's scrubbed base.
  const spec = subprocess.spawned[0] as {
    argv: string[]
    cwd: string
    stdio: { stdin: string; stdout: { maxBytes: number } }
    env: Record<string, string>
  }
  assert.deepEqual(spec.argv.slice(0, 2), ['npx', '-y'])
  assert.equal(spec.argv[4], 'sk-live-secret')
  assert.equal(spec.cwd, process.cwd())
  assert.equal(spec.stdio.stdin, 'pipe')
  assert.equal(spec.env['DEMO_TOKEN'], 'sk-live-secret')
})

test('reports unresolved templates instead of silently spawning a placeholder', async () => {
  const subprocess = fakeSubprocess({ stdout: '', stderr: 'waiting' })
  const entry = {
    transport: 'stdio',
    command: 'demo-server',
    args: ['--key', '${credential:MISSING_KEY}'],
    env: {},
    cwd: '',
    url: '',
    headers: {},
    enabled: true,
    startupTimeoutMs: 30000,
    reconnect: { enabled: true, initialDelayMs: 500, maxDelayMs: 30000, maxAttempts: 10 },
  }
  const result = await diagnoseMcpServer(
    fakeHost(entry, subprocess, fakeCredentials()) as unknown as Parameters<typeof diagnoseMcpServer>[0],
    'demo',
    { windowMs: 800 },
  )
  assert.deepEqual(result.missingCredentials, ['MISSING_KEY'])
  assert.ok(result.notes.some((note) => note.includes('MISSING_KEY')))
  assert.equal(result.commandLine.includes('${credential:MISSING_KEY}'), true)
})

test('refuses non-stdio and unknown servers with an actionable message', async () => {
  const httpEntry = {
    transport: 'streamable-http',
    command: '',
    args: [],
    env: {},
    cwd: '',
    url: 'https://example.test/mcp',
    headers: {},
    enabled: true,
    startupTimeoutMs: 30000,
    reconnect: { enabled: true, initialDelayMs: 500, maxDelayMs: 30000, maxAttempts: 10 },
  }
  const host = fakeHost(httpEntry, fakeSubprocess({ stdout: '', stderr: '' }), fakeCredentials())
  await assert.rejects(
    diagnoseMcpServer(host as unknown as Parameters<typeof diagnoseMcpServer>[0], 'demo'),
    /只有 stdio 服务有终端输出/,
  )
  await assert.rejects(
    diagnoseMcpServer(host as unknown as Parameters<typeof diagnoseMcpServer>[0], 'nope'),
    /未找到可诊断的 MCP 服务/,
  )
})

test('keeps a bounded transition timeline and skips unchanged republishes', () => {
  let now = 1_000
  const log = new McpStatusLog(() => now)
  log.record('demo', { state: 'connecting', attempt: 0 })
  now += 10
  log.record('demo', { state: 'connecting', attempt: 0 })
  now += 10
  log.record('demo', { state: 'reconnecting', attempt: 1, maxAttempts: 10, lastError: 'boom' })
  now += 10
  log.record('demo', { state: 'connected', toolCount: 4 })

  const events = log.read('demo')
  assert.deepEqual(
    events.map((event) => event.state),
    ['connecting', 'reconnecting', 'connected'],
  )
  assert.equal(events[1]?.lastError, 'boom')
  assert.equal(events[2]?.toolCount, 4)

  for (let index = 0; index < 60; index += 1) {
    now += 1
    log.record('demo', { state: `state-${String(index)}` })
  }
  const capped = log.read('demo')
  assert.equal(capped.length, 40)
  assert.equal(capped[39]?.state, 'state-59')
})

test('projects manager status onto the compact event and drops garbage', () => {
  assert.equal(statusEventOf(undefined, 1), undefined)
  assert.equal(statusEventOf({ state: 42 }, 1), undefined)
  assert.deepEqual(statusEventOf({ state: 'failed', reason: 'gave-up', attempt: 3, noise: true }, 7), {
    at: 7,
    state: 'failed',
    attempt: 3,
    reason: 'gave-up',
  })
})

test('redacts longest secrets first and ignores values too short to be meaningful', () => {
  assert.equal(redactDiagnostic('a secret-value and secret', ['secret', 'secret-value']), 'a [redacted] and [redacted]')
  assert.equal(redactDiagnostic('abc', ['abc']), 'abc')
})
