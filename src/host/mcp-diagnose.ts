/**
 * One-shot diagnostic capture for a configured stdio MCP server.
 *
 * The MCP client's stdio transport inherits the child's stderr into the Host
 * process, so the panel can never see the live child's terminal output: a
 * crashing `npx …` prints its stack trace to a supervisor log the user is not
 * looking at, and the panel only shows "connecting" or a generic failure. The
 * only way to surface real output from inside a plugin is to run the configured
 * command once more with both channels collected.
 *
 * The capture is deliberately narrow:
 * - one configured stdio entry, never a plugin-registered one (no command here),
 * - a bounded window, then the managed process range is terminated,
 * - bounded output, redacted with every resolved credential and secret-shaped
 *   environment value,
 * - no MCP handshake. This reproduces "what the process prints on its own",
 *   which is exactly the question the panel cannot answer; the existing probe
 *   answers "does the handshake work".
 */
import type { McpDiagnoseResult, McpDiagnoseStream, McpServerEntry } from '../shared/contracts.ts'
import type { HostContext } from './context.ts'
import { findMcpEntry } from './mcp-config.ts'
import { credentialsOf } from './variables.ts'

/** Credential template a stored entry keeps in place of a value. */
const CREDENTIAL_TEMPLATE = /\$\{credential:([^}]+)\}/g

/** Default capture window: long enough for an `npx` cold start to say something. */
export const DEFAULT_DIAGNOSE_WINDOW_MS = 5_000

/** Longest window a caller may ask for. */
export const MAX_DIAGNOSE_WINDOW_MS = 20_000

/** Shortest window worth running. */
const MIN_DIAGNOSE_WINDOW_MS = 800

/** In-memory cap per collected stream. */
const OUTPUT_CAP_BYTES = 64 * 1024

/** Grace the provider gets to terminate the managed process range. */
const TERMINATE_GRACE_MS = 2_000

/** Environment keys whose values are always treated as secrets in captured text. */
const SECRET_KEY = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH|COOKIE)/i

/** Values shorter than this are too likely to appear in ordinary log text. */
const MIN_REDACT_LENGTH = 4

/** One collected output reader from the Host subprocess service. */
interface CollectedReaderFace {
  readFrom(fromByte: number): { text: string; nextOffset: number; lossy: boolean }
}

/** The subprocess handle slice this module uses. */
interface SubprocessHandleFace {
  readonly collected: {
    stdout?: CollectedReaderFace
    stderr?: CollectedReaderFace
  }
  readonly done: Promise<{ exitCode: number | null; signal: string | null }>
  terminate(): void
}

/** The subprocess spawn request slice this module builds. */
interface SpawnSpecFace {
  argv: readonly string[]
  cwd: string
  stdio: {
    stdin: 'pipe'
    stdout: { maxBytes: number }
    stderr: { maxBytes: number }
  }
  graceMs: number
  signal: AbortSignal
  env?: Record<string, string>
}

/** The Host subprocess service surface this module uses. */
interface SubprocessFace {
  resolveExecutable?(command: string, env?: Record<string, string>): Promise<string>
  spawn(spec: SpawnSpecFace): SubprocessHandleFace
}

/**
 * Resolve one text field's credential templates against the Host credential store.
 *
 * A resolution is cached per name for the whole entry: the same template can
 * appear in the command, an argument, and an environment value, and each of
 * those fields is expanded independently.
 */
class TemplateExpander {
  private readonly values = new Map<string, string | undefined>()
  private readonly secrets: string[] = []

  /**
   * @param resolve - credential lookup; absent means templates cannot be expanded.
   */
  constructor(private readonly resolve?: (ref: string) => Promise<string | undefined>) {}

  /**
   * Replace every `${credential:NAME}` with its value.
   * @param text - one entry field.
   * @returns the expanded text; an unresolvable template stays verbatim.
   */
  async expand(text: string): Promise<string> {
    const names = [...text.matchAll(CREDENTIAL_TEMPLATE)].map((match) => match[1] ?? '')
    if (names.length === 0) return text
    let out = text
    for (const name of names) {
      if (name === '') continue
      if (!this.values.has(name)) {
        const resolved = this.resolve === undefined ? undefined : await this.resolve(name).catch(() => undefined)
        this.values.set(name, resolved)
        if (resolved !== undefined) this.secrets.push(resolved)
      }
      const value = this.values.get(name)
      if (value === undefined) continue
      out = out.split(`\${credential:${name}}`).join(value)
    }
    return out
  }

  /** Credential template names the entry referenced. */
  used(): string[] {
    return [...this.values.keys()]
  }

  /** Referenced templates that did not resolve. */
  unresolved(): string[] {
    return this.used().filter((name) => this.values.get(name) === undefined)
  }

  /** Resolved values, redacted from every captured text. */
  secretValues(): string[] {
    return [...this.secrets]
  }
}

/** Read the Host subprocess service when the composition mounts one. */
function subprocessOf(ctx: HostContext): SubprocessFace | undefined {
  const value = ctx.get('subprocess')
  if (typeof value !== 'object' || value === null) return undefined
  if (typeof Reflect.get(value, 'spawn') !== 'function') return undefined
  return value as SubprocessFace
}

/** Clamp a caller-supplied window onto the supported range. */
function windowOf(requested: number | undefined): number {
  if (requested === undefined || !Number.isFinite(requested)) return DEFAULT_DIAGNOSE_WINDOW_MS
  return Math.min(MAX_DIAGNOSE_WINDOW_MS, Math.max(MIN_DIAGNOSE_WINDOW_MS, Math.round(requested)))
}

/** Replace every known secret value in one captured text. */
export function redactDiagnostic(text: string, secrets: readonly string[]): string {
  let out = text
  for (const secret of [...secrets]
    .filter((value) => value.length >= MIN_REDACT_LENGTH)
    .sort((a, b) => b.length - a.length)) {
    out = out.split(secret).join('[redacted]')
  }
  return out
}

/** Read one collected stream after settlement. */
function readStream(reader: CollectedReaderFace | undefined): McpDiagnoseStream {
  if (reader === undefined) return { text: '', bytes: 0, truncated: false }
  const read = reader.readFrom(0)
  return { text: read.text, bytes: read.nextOffset, truncated: read.lossy }
}

/** Resolve after `ms`; used to bound a settlement wait. */
function delay(ms: number): Promise<undefined> {
  return new Promise((resolve) => {
    setTimeout(() => resolve(undefined), ms)
  })
}

/** Build the notes that turn a capture into a readable conclusion. */
function noteOfCapture(result: Omit<McpDiagnoseResult, 'notes'>, envSecrets: readonly string[]): string[] {
  const notes: string[] = []
  if (result.error !== undefined) {
    notes.push(`命令无法启动：${result.error}`)
    return notes
  }
  if (result.missingCredentials.length > 0) {
    notes.push(`未解析的凭据模板：${result.missingCredentials.join('、')}（已按原样保留）`)
  }
  if (result.timedOut) {
    notes.push(`进程在 ${String(result.windowMs)}ms 内没有退出，已终止；以上是这段时间的输出。`)
  } else if (result.signal !== null) {
    notes.push(`进程被信号 ${result.signal} 终止。`)
  } else {
    notes.push(`进程已退出，退出码 ${String(result.exitCode ?? '未知')}。`)
  }
  if (result.stdout.bytes > 0) {
    notes.push('标准输出有内容：stdio MCP 的 stdout 就是 JSON-RPC 通道，打印其他内容会让握手失败。')
  }
  if (result.stderr.bytes === 0 && result.stdout.bytes === 0) {
    notes.push(
      '两个通道都没有输出：stdio 服务通常只在收到 MCP initialize 后才打印日志，这里只复现到“进程启动后保持静默”。',
    )
  }
  if (envSecrets.length > 0) notes.push('已从输出中遮盖环境变量里的密钥值。')
  return notes
}

/**
 * Run one configured stdio server's command with both channels collected.
 * @param ctx - Host services (subprocess, credentials).
 * @param name - configured `servers` key.
 * @param options - optional capture window in milliseconds.
 * @returns the captured streams and the facts that explain them.
 * @throws when the server is unknown, plugin-provided, not stdio, or the composition has no subprocess service.
 */
export async function diagnoseMcpServer(
  ctx: HostContext,
  name: string,
  options: { windowMs?: number } = {},
): Promise<McpDiagnoseResult> {
  const entry: McpServerEntry | undefined = findMcpEntry(ctx, name)
  if (entry === undefined) {
    throw new Error(`未找到可诊断的 MCP 服务「${name}」：它可能由插件提供，面板没有它的命令`)
  }
  if (entry.transport !== 'stdio') {
    throw new Error('只有 stdio 服务有终端输出；HTTP 服务的日志在服务端或网络层，面板无法代抓')
  }
  const subprocess = subprocessOf(ctx)
  if (subprocess === undefined) {
    throw new Error('当前组合没有挂载 subprocess 服务，无法抓取启动日志')
  }
  const windowMs = windowOf(options.windowMs)
  const credentials = credentialsOf(ctx)
  const expander = new TemplateExpander(
    credentials === undefined
      ? undefined
      : async (ref: string) => {
          const resolved = await credentials.resolve(ref)
          return resolved?.value
        },
  )

  const command = await expander.expand(entry.command)
  const args: string[] = []
  for (const arg of entry.args) args.push(await expander.expand(arg))
  const cwdText = await expander.expand(entry.cwd)
  const cwd = cwdText.trim() === '' ? process.cwd() : cwdText
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(entry.env)) env[key] = await expander.expand(value)
  const envSecrets = Object.entries(env)
    .filter(([key]) => SECRET_KEY.test(key))
    .map(([, value]) => value)
    .filter((value) => value.trim() !== '')
  const secrets = [...new Set([...expander.secretValues(), ...envSecrets])]
  const commandLine = redactDiagnostic([command, ...args].join(' '), secrets)

  let executable = command
  let error: string | undefined
  try {
    if (subprocess.resolveExecutable !== undefined) executable = await subprocess.resolveExecutable(command)
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause)
  }

  const base: Omit<
    McpDiagnoseResult,
    'notes' | 'stdout' | 'stderr' | 'durationMs' | 'timedOut' | 'exitCode' | 'signal'
  > = {
    name,
    commandLine,
    cwd,
    envKeys: Object.keys(env),
    credentials: expander.used(),
    missingCredentials: expander.unresolved(),
    windowMs,
    ...(error === undefined ? {} : { error }),
  }
  if (error !== undefined) {
    const empty: McpDiagnoseStream = { text: '', bytes: 0, truncated: false }
    const failed: Omit<McpDiagnoseResult, 'notes'> = {
      ...base,
      durationMs: 0,
      timedOut: false,
      exitCode: null,
      signal: null,
      stdout: empty,
      stderr: empty,
    }
    return { ...failed, notes: noteOfCapture(failed, envSecrets) }
  }

  const startedAt = Date.now()
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, windowMs)

  let handle: SubprocessHandleFace | undefined
  try {
    handle = subprocess.spawn({
      argv: [executable, ...args],
      cwd,
      stdio: {
        // Keep stdin open: an EOF can end some servers before they log anything,
        // and this capture should reproduce a process waiting for its client.
        stdin: 'pipe',
        stdout: { maxBytes: OUTPUT_CAP_BYTES },
        stderr: { maxBytes: OUTPUT_CAP_BYTES },
      },
      graceMs: TERMINATE_GRACE_MS,
      signal: controller.signal,
      ...(Object.keys(env).length === 0 ? {} : { env }),
    })
  } catch (cause) {
    clearTimeout(timer)
    error = cause instanceof Error ? cause.message : String(cause)
    const empty: McpDiagnoseStream = { text: '', bytes: 0, truncated: false }
    const failed: Omit<McpDiagnoseResult, 'notes'> = {
      ...base,
      error,
      durationMs: Date.now() - startedAt,
      timedOut: false,
      exitCode: null,
      signal: null,
      stdout: empty,
      stderr: empty,
    }
    return { ...failed, notes: noteOfCapture(failed, envSecrets) }
  }

  const settlement = await Promise.race([
    handle.done.then((outcome) => ({ outcome })),
    delay(windowMs + TERMINATE_GRACE_MS).then(() => undefined),
  ])
  clearTimeout(timer)
  if (settlement === undefined) {
    // The window elapsed without a confirmed exit; terminate and report what we have.
    timedOut = true
    handle.terminate()
  }
  const durationMs = Date.now() - startedAt
  const stdout = readStream(handle.collected.stdout)
  const stderr = readStream(handle.collected.stderr)
  stdout.text = redactDiagnostic(stdout.text, secrets)
  stderr.text = redactDiagnostic(stderr.text, secrets)
  const captured: Omit<McpDiagnoseResult, 'notes'> = {
    ...base,
    durationMs,
    timedOut,
    exitCode: settlement === undefined ? null : settlement.outcome.exitCode,
    signal: settlement === undefined ? null : settlement.outcome.signal,
    stdout,
    stderr,
  }
  return { ...captured, notes: noteOfCapture(captured, envSecrets) }
}
