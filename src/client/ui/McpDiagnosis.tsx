/**
 * Two dialogs that answer "what is this MCP server actually doing?".
 *
 * The card's one-word status hides everything the manager knows: the attempt
 * counter, the retry schedule, the last failure, and — for stdio servers — the
 * child's own terminal output, which the MCP client inherits into the Host and
 * the panel can never see live. The status dialog reads the Host's transition
 * timeline; the log dialog re-runs the configured command once with both
 * channels collected, which is the only way a plugin can show that output.
 */
import React from 'react'

import type { McpDiagnoseResult, McpServerEntry, McpServerView, McpStatusEvent } from '../../shared/contracts.ts'
import type { Translator } from '../context.ts'
import { diagnoseMcpServer, fetchMcpStatusLog } from '../api.ts'
import { AlertIcon, CopyIcon, RefreshIcon, TerminalIcon } from './icons.tsx'
import { Button, Callout, Modal, Spinner } from './primitives.tsx'

/** Describe a thrown value without assuming one error shape. */
function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}

/** A local `HH:MM:SS` for one epoch timestamp. */
function clockOf(at: number): string {
  const date = new Date(at)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/** The localized label of one manager state, falling back to the raw state. */
function stateLabel(state: string, t: Translator): string {
  const known: Record<string, string> = {
    connected: 'mcp.status.connected',
    connecting: 'mcp.status.connecting',
    reconnecting: 'mcp.status.reconnecting',
    'waiting-credentials': 'mcp.status.credentials',
    'waiting-authorization': 'mcp.status.authorization',
    failed: 'mcp.status.failed',
    disabled: 'mcp.status.disabled',
    closed: 'mcp.status.closed',
  }
  const key = known[state]
  return key === undefined ? state : t(key)
}

/** One labeled fact row inside the status dialog. */
function Fact({ label, children }: { label: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="tm-fact">
      <span className="tm-factLabel">{label}</span>
      <span className="tm-factValue">{children}</span>
    </div>
  )
}

/** Connection detail: current state, retry schedule, last error, and the Host's timeline. */
export function McpStatusDialog({
  name,
  view,
  entry,
  t,
  onClose,
  onOpenLog,
}: {
  name: string
  view: McpServerView | undefined
  entry: McpServerEntry | undefined
  t: Translator
  onClose: () => void
  onOpenLog?: (() => void) | undefined
}): React.JSX.Element {
  const status = view?.status
  const [events, setEvents] = React.useState<McpStatusEvent[] | undefined>(undefined)
  const [logError, setLogError] = React.useState<string | null>(null)
  const [now, setNow] = React.useState(() => Date.now())

  React.useEffect(() => {
    const controller = new AbortController()
    void fetchMcpStatusLog(controller.signal)
      .then((servers) => {
        if (!controller.signal.aborted) setEvents(servers[name] ?? [])
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setEvents([])
          setLogError(messageOf(error))
        }
      })
    return () => controller.abort()
  }, [name])

  // A retry schedule is only useful as a countdown; tick only while one is pending.
  const retryAt = status?.nextRetryAtMs
  React.useEffect(() => {
    if (retryAt === undefined) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [retryAt])

  const retrySeconds = retryAt === undefined ? undefined : Math.max(0, Math.ceil((retryAt - now) / 1000))
  const lastError = status?.lastError
  const timeline = events ?? []

  return (
    <Modal
      title={t('mcp.statusDetail.title', { name })}
      subtitle={t('mcp.statusDetail.hint')}
      onClose={onClose}
      width={620}
      footer={
        <>
          {onOpenLog === undefined ? null : (
            <Button variant="ghost" icon={<TerminalIcon size={14} />} onClick={onOpenLog}>
              {t('mcp.log.button')}
            </Button>
          )}
          <Button variant="primary" onClick={onClose}>
            {t('mcp.statusDetail.close')}
          </Button>
        </>
      }
    >
      <div className="tm-facts">
        <Fact label={t('mcp.statusDetail.state')}>{stateLabel(status?.state ?? 'closed', t)}</Fact>
        {typeof status?.attempt === 'number' ? (
          <Fact label={t('mcp.statusDetail.attempt')}>
            {t('mcp.statusDetail.attemptValue', { count: String(status.attempt) })}
            {typeof status.maxAttempts === 'number' ? ` / ${String(status.maxAttempts)}` : ''}
          </Fact>
        ) : null}
        {retrySeconds === undefined ? null : (
          <Fact label={t('mcp.statusDetail.nextRetry')}>
            {retrySeconds > 0
              ? t('mcp.statusDetail.nextRetryIn', { seconds: String(retrySeconds) })
              : t('mcp.statusDetail.retrySoon')}
          </Fact>
        )}
        {typeof status?.connectedAt === 'number' ? (
          <Fact label={t('mcp.statusDetail.connectedAt')}>{clockOf(status.connectedAt)}</Fact>
        ) : null}
        {typeof status?.toolCount === 'number' ? (
          <Fact label={t('mcp.statusDetail.tools')}>{String(status.toolCount)}</Fact>
        ) : null}
        {entry === undefined ? null : (
          <Fact label={t('mcp.statusDetail.endpoint')}>
            <code className="tm-code">
              {entry.transport === 'stdio' ? [entry.command, ...entry.args].filter(Boolean).join(' ') : entry.url}
            </code>
          </Fact>
        )}
      </div>

      {lastError === undefined ? null : (
        <Callout tone="error" title={t('mcp.statusDetail.error')}>
          <code className="tm-code tm-code--wrap">{lastError}</code>
        </Callout>
      )}

      <div className="tm-timelineHead">{t('mcp.statusDetail.timeline')}</div>
      {logError === null ? null : <Callout tone="warn">{logError}</Callout>}
      {timeline.length === 0 ? (
        <p className="tm-timelineEmpty">{t('mcp.statusDetail.timelineEmpty')}</p>
      ) : (
        <ol className="tm-timeline">
          {timeline.map((event, index) => (
            <li key={`${String(event.at)}-${String(index)}`} className="tm-timelineRow" data-state={event.state}>
              <span className="tm-timelineTime">{clockOf(event.at)}</span>
              <span className="tm-timelineState">{stateLabel(event.state, t)}</span>
              <span className="tm-timelineDetail">
                {typeof event.attempt === 'number' && event.attempt > 0
                  ? t('mcp.statusDetail.attemptValue', { count: String(event.attempt) })
                  : ''}
                {event.lastError === undefined ? '' : ` ${event.lastError}`}
              </span>
            </li>
          ))}
        </ol>
      )}
    </Modal>
  )
}

/** One captured stream pane; an empty stream still gets a visible placeholder. */
function StreamPane({
  label,
  text,
  bytes,
  truncated,
  empty,
  tone,
}: {
  label: string
  text: string
  bytes: number
  truncated: boolean
  empty: string
  tone: 'err' | 'out'
}): React.JSX.Element {
  return (
    <div className="tm-logPane" data-tone={tone}>
      <div className="tm-logHead">
        <span>{label}</span>
        <span className="tm-logMeta">
          {bytes === 0 ? '' : `${String(bytes)} B`}
          {truncated ? ' · truncated' : ''}
        </span>
      </div>
      {text.trim() === '' ? <p className="tm-logEmpty">{empty}</p> : <pre className="tm-log">{text}</pre>}
    </div>
  )
}

/** Format one capture as the text the copy button puts on the clipboard. */
function captureText(result: McpDiagnoseResult): string {
  const lines = [`$ ${result.commandLine}`, `cwd: ${result.cwd}`]
  lines.push(
    result.error === undefined
      ? `${result.timedOut ? 'timed out' : 'exit'} ${String(result.exitCode ?? result.signal ?? '?')} · ${String(result.durationMs)}ms`
      : `error: ${result.error}`,
  )
  if (result.envKeys.length > 0) lines.push(`env: ${result.envKeys.join(', ')}`)
  lines.push('', '--- stderr ---', result.stderr.text)
  lines.push('', '--- stdout ---', result.stdout.text)
  for (const note of result.notes) lines.push('', `# ${note}`)
  return lines.join('\n')
}

/** Startup log: re-run the command once and show what it prints. */
export function McpDiagnoseDialog({
  name,
  t,
  onClose,
}: {
  name: string
  t: Translator
  onClose: () => void
}): React.JSX.Element {
  const [state, setState] = React.useState<
    { phase: 'running' } | { phase: 'done'; result: McpDiagnoseResult } | { phase: 'error'; message: string }
  >({ phase: 'running' })
  const [copied, setCopied] = React.useState(false)
  const controllerRef = React.useRef<AbortController | null>(null)

  const run = React.useCallback(async (): Promise<void> => {
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    setState({ phase: 'running' })
    setCopied(false)
    try {
      const result = await diagnoseMcpServer(name, 5000, controller.signal)
      if (!controller.signal.aborted) setState({ phase: 'done', result })
    } catch (error) {
      if (!controller.signal.aborted) setState({ phase: 'error', message: messageOf(error) })
    }
  }, [name])

  React.useEffect(() => {
    void run()
    return () => controllerRef.current?.abort()
  }, [run])

  const copy = (result: McpDiagnoseResult): void => {
    const clipboard = navigator.clipboard
    if (clipboard === undefined) return
    clipboard.writeText(captureText(result)).then(
      () => setCopied(true),
      () => setCopied(false),
    )
  }

  const result = state.phase === 'done' ? state.result : undefined

  return (
    <Modal
      title={t('mcp.log.title', { name })}
      subtitle={t('mcp.log.subtitle')}
      onClose={onClose}
      width={720}
      footer={
        <>
          {result === undefined ? null : (
            <Button variant="ghost" icon={<CopyIcon size={14} />} onClick={() => copy(result)}>
              {copied ? t('mcp.log.copied') : t('mcp.log.copy')}
            </Button>
          )}
          <Button
            variant="ghost"
            icon={<RefreshIcon size={14} />}
            disabled={state.phase === 'running'}
            onClick={() => {
              void run()
            }}
          >
            {t('mcp.log.rerun')}
          </Button>
          <Button variant="primary" onClick={onClose}>
            {t('mcp.statusDetail.close')}
          </Button>
        </>
      }
    >
      {state.phase === 'running' ? (
        <div className="tm-probe" data-tone="running">
          <Spinner size={15} />
          <span>{t('mcp.log.running')}</span>
        </div>
      ) : null}
      {state.phase === 'error' ? (
        <Callout tone="error" title={t('mcp.log.errorTitle')}>
          {state.message}
        </Callout>
      ) : null}
      {result === undefined ? null : (
        <>
          <div className="tm-logCommand">
            <TerminalIcon size={14} />
            <code className="tm-code tm-code--wrap">$ {result.commandLine}</code>
          </div>
          <div className="tm-facts">
            <Fact label={t('mcp.log.cwd')}>
              <code className="tm-code">{result.cwd}</code>
            </Fact>
            <Fact label={t('mcp.log.outcome')}>
              {result.error === undefined
                ? result.timedOut
                  ? t('mcp.log.timeout', { seconds: String(Math.round(result.windowMs / 1000)) })
                  : `${t('mcp.log.exit', { code: String(result.exitCode ?? '?') })}${
                      result.signal === null ? '' : ` · ${t('mcp.log.signal', { signal: result.signal })}`
                    }`
                : result.error}
            </Fact>
            <Fact label={t('mcp.log.duration')}>{`${String(result.durationMs)}ms`}</Fact>
            <Fact label={t('mcp.log.envKeys')}>
              {result.envKeys.length === 0 ? t('mcp.log.noenv') : result.envKeys.join(', ')}
            </Fact>
          </div>
          {result.notes.length === 0 ? null : (
            <ul className="tm-logNotes">
              {result.notes.map((note) => (
                <li key={note}>
                  <AlertIcon size={13} />
                  <span>{note}</span>
                </li>
              ))}
            </ul>
          )}
          <StreamPane
            label={t('mcp.log.stderr')}
            text={result.stderr.text}
            bytes={result.stderr.bytes}
            truncated={result.stderr.truncated}
            empty={t('mcp.log.empty')}
            tone="err"
          />
          <StreamPane
            label={t('mcp.log.stdout')}
            text={result.stdout.text}
            bytes={result.stdout.bytes}
            truncated={result.stdout.truncated}
            empty={t('mcp.log.empty')}
            tone="out"
          />
        </>
      )}
    </Modal>
  )
}
