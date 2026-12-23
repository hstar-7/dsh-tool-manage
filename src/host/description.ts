/**
 * One-shot description generation through the Host's current default model.
 *
 * The plugin does not hold an LLM client of its own: it reads the live
 * `llm` and `agentDefaultModel` services at call time, so the generation
 * follows whatever model the user configured.
 */
import { clampDescription } from '../shared/description-prompt.ts'

/** Minimal shape of one streamed LLM chunk the collector reads. */
interface LlmChunkLike {
  type?: unknown
  text?: unknown
  reason?: { kind?: unknown; failure?: { message?: unknown; code?: unknown } }
}

/** Minimal shape of the Host `llm` service. */
export interface LlmFace {
  stream(options: Record<string, unknown>): AsyncIterable<LlmChunkLike>
}

/** Minimal shape of the Host `agentDefaultModel` service. */
export interface DefaultModelFace {
  currentSelection?(): { provider?: unknown; model?: unknown; reasoningEffort?: unknown }
}

/** Minimal host surface needed for generation. */
export interface DescriptionHost {
  get(name: string): unknown
}

/** One generated description plus whether it hit the stored length cap. */
export interface GeneratedDescription {
  text: string
  truncated: boolean
}

/** Default budget for one one-shot generation. */
export const DESCRIPTION_GENERATION_TIMEOUT_MS = 90_000

/** Optional cancellation and timeout override. */
export interface GenerateDescriptionOptions {
  signal?: AbortSignal
  timeoutMs?: number
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function llmOf(host: DescriptionHost): LlmFace {
  const candidate = host.get('llm')
  if (typeof candidate !== 'object' || candidate === null) throw new Error('当前宿主没有可用的模型服务')
  const stream = Reflect.get(candidate, 'stream')
  if (typeof stream !== 'function') throw new Error('当前宿主没有可用的模型服务')
  return candidate as LlmFace
}

function selectionOf(host: DescriptionHost): { provider: string; model: string; reasoningEffort?: string } {
  const candidate = host.get('agentDefaultModel')
  if (typeof candidate !== 'object' || candidate === null) {
    throw new Error('当前宿主没有可用的默认模型，无法生成描述')
  }
  const service = candidate as DefaultModelFace
  const selection = typeof service.currentSelection === 'function' ? service.currentSelection() : undefined
  const provider = selection?.provider
  const model = selection?.model
  if (typeof provider !== 'string' || provider === '' || typeof model !== 'string' || model === '') {
    throw new Error('当前宿主没有可用的默认模型，无法生成描述')
  }
  const reasoningEffort = selection?.reasoningEffort
  return {
    provider,
    model,
    ...(typeof reasoningEffort === 'string' && reasoningEffort !== '' ? { reasoningEffort } : {}),
  }
}

function finishError(reason: { kind?: unknown; failure?: { message?: unknown; code?: unknown } } | undefined): Error {
  const kind = reason?.kind
  if (kind === 'aborted') return new Error('模型生成已取消')
  const message = reason?.failure?.message
  const detail = typeof message === 'string' && message !== '' ? `：${message}` : ''
  return new Error(`模型生成失败${detail}`)
}

/** Collect text deltas until the stream reaches its terminal finish chunk. */
export async function collectDescriptionText(stream: AsyncIterable<LlmChunkLike>): Promise<string> {
  let text = ''
  let finished = false
  try {
    for await (const chunk of stream) {
      if (typeof chunk !== 'object' || chunk === null) continue
      if (chunk.type === 'text-delta' && typeof chunk.text === 'string') {
        text += chunk.text
        continue
      }
      if (chunk.type === 'finish' && !finished) {
        finished = true
        const kind = chunk.reason?.kind
        if (kind === 'error' || kind === 'aborted') throw finishError(chunk.reason)
      }
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('模型生成')) throw error
    throw new Error(`模型生成失败：${messageOf(error)}`)
  }
  if (!finished) throw new Error('模型没有返回结束信号')
  return text
}

/**
 * Generate one description from a rendered prompt.
 * @param host - plugin host context exposing `llm` and `agentDefaultModel`.
 * @param prompt - rendered prompt text.
 * @param options - optional cancellation and timeout override.
 */
export async function generateDescription(
  host: DescriptionHost,
  prompt: string,
  options: GenerateDescriptionOptions = {},
): Promise<GeneratedDescription> {
  const llm = llmOf(host)
  const selection = selectionOf(host)
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const external = options.signal
  let resolveCancelled: (() => void) | undefined
  const cancelled = new Promise<{ kind: 'cancelled' }>((resolve) => {
    resolveCancelled = () => {
      resolve({ kind: 'cancelled' })
    }
  })
  const onAbort = (): void => {
    controller.abort()
    resolveCancelled?.()
  }
  if (external?.aborted === true) throw new Error('模型生成已取消')
  external?.addEventListener('abort', onAbort, { once: true })
  const timeoutMs = options.timeoutMs ?? DESCRIPTION_GENERATION_TIMEOUT_MS
  let source: AsyncIterable<LlmChunkLike>
  try {
    source = llm.stream({
      provider: selection.provider,
      model: selection.model,
      ...(selection.reasoningEffort === undefined ? {} : { reasoningEffort: selection.reasoningEffort }),
      messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
      signal: controller.signal,
    })
  } catch (error) {
    external?.removeEventListener('abort', onAbort)
    throw new Error(`模型生成失败：${messageOf(error)}`)
  }
  try {
    const consumption = collectDescriptionText(source).then(
      (text) => ({ kind: 'text' as const, text }),
      (error: unknown) => ({ kind: 'error' as const, error }),
    )
    const timeout = new Promise<{ kind: 'timeout' }>((resolve) => {
      timer = setTimeout(() => {
        controller.abort()
        resolve({ kind: 'timeout' })
      }, timeoutMs)
    })
    const outcome = await Promise.race([consumption, timeout, cancelled])
    if (outcome.kind === 'timeout') throw new Error('生成超时，请稍后重试')
    if (outcome.kind === 'cancelled') throw new Error('模型生成已取消')
    if (outcome.kind === 'error') throw outcome.error
    const clamped = clampDescription(outcome.text)
    if (clamped.text === '') throw new Error('模型未返回描述内容')
    return clamped
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    external?.removeEventListener('abort', onAbort)
  }
}
