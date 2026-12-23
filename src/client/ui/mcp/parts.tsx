/**
 * MCP tab display pieces moved verbatim from the old McpTab module.
 */
import React from 'react'

import type { McpServerEntry, McpServerView, McpStatusView, McpToolInfo } from '../../../shared/contracts.ts'
import type { ConfigFormSnapshot, Translator } from '../../context.ts'
import { useDevMark } from '../../dev-store.ts'
import { DevToggle } from '../DevToggle.tsx'
import { Callout, Section, Tag } from '../primitives.tsx'
import { ChevronRightIcon } from '../icons.tsx'

/** A sentinel selection for the unsaved new-server form. */
export const NEW = '__new__'

/** Snapshot used when the settings mirror cannot answer. */
export const UNAVAILABLE: ConfigFormSnapshot = {
  status: 'unavailable',
  value: undefined,
  revision: undefined,
  writable: false,
}

/** Describe a Remote failure without assuming one error shape. */
export function remoteMessage(error: unknown): string {
  if (typeof error === 'string') return error
  if (typeof error === 'object' && error !== null) {
    const message = Reflect.get(error, 'message')
    if (typeof message === 'string') return message
  }
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}

/** The short status line and tone for one server. */
export function statusOf(
  view: McpServerView | undefined,
  configured: boolean,
  t: Translator,
  compact = false,
): { label: string; tone: 'ok' | 'warn' | 'danger' | 'quiet' } {
  const status: McpStatusView | undefined = view?.status
  if (status === undefined) {
    return configured
      ? { label: t('mcp.status.starting'), tone: 'quiet' }
      : { label: t('mcp.status.registered'), tone: 'quiet' }
  }
  switch (status.state) {
    case 'connected':
      return {
        label:
          !compact && typeof status.toolCount === 'number'
            ? t(status.toolCount === 1 ? 'mcp.status.connectedTool' : 'mcp.status.connectedTools', {
                count: String(status.toolCount),
              })
            : t('mcp.status.connected'),
        tone: 'ok',
      }
    case 'connecting':
      // A retry loop can sit on "connecting" for a while; the attempt counter is
      // the only progress signal the manager publishes, so surface it here.
      return {
        label:
          typeof status.attempt === 'number' && status.attempt > 0
            ? t('mcp.status.connectingAttempt', { attempt: String(status.attempt) })
            : t('mcp.status.connecting'),
        tone: 'warn',
      }
    case 'reconnecting':
      return {
        // The retry budget is the one number that tells a waiting user whether
        // the server is still trying or about to give up.
        label:
          typeof status.attempt === 'number' && typeof status.maxAttempts === 'number'
            ? t('mcp.status.reconnectingAttempt', {
                attempt: String(status.attempt),
                max: String(status.maxAttempts),
              })
            : t('mcp.status.reconnecting'),
        tone: 'warn',
      }
    case 'waiting-credentials':
      return { label: t('mcp.status.credentials'), tone: 'warn' }
    case 'failed':
      return { label: t('mcp.status.failed'), tone: 'danger' }
    case 'disabled':
      return { label: t('mcp.status.disabled'), tone: 'quiet' }
    case 'closed':
      return { label: t('mcp.status.closed'), tone: 'quiet' }
    default:
      return { label: status.state, tone: 'quiet' }
  }
}

/** The same status as a compact tag, for a detail header. */
export function StatusTag({
  view,
  configured,
  t,
  onOpen,
}: {
  view: McpServerView | undefined
  configured: boolean
  t: Translator
  onOpen?: () => void
}): React.JSX.Element {
  const status = statusOf(view, configured, t, true)
  const content = (
    <>
      <span className="tm-tagDot" />
      {status.label}
    </>
  )
  if (onOpen === undefined) {
    return (
      <span className="tm-tag" data-tone={status.tone} title={view?.status.lastError}>
        {content}
      </span>
    )
  }
  // The one-word state is the entry point to the timeline, retry schedule, and
  // last error; keep the row's own click from firing underneath it.
  return (
    <button
      type="button"
      className="tm-tag tm-tag--action"
      data-tone={status.tone}
      title={view?.status.lastError ?? t('mcp.statusDetail.button')}
      onClick={(event) => {
        event.stopPropagation()
        onOpen()
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      {content}
    </button>
  )
}

/** The live tool count as a tag; hidden until the fleet reports one. */
export function ToolCountTag({
  view,
  tools,
  t,
}: {
  view: McpServerView | undefined
  tools?: McpToolInfo[]
  t: Translator
}): React.JSX.Element | null {
  const known = tools ?? []
  const count =
    typeof view?.status.toolCount === 'number' ? view.status.toolCount : known.length > 0 ? known.length : undefined
  if (count === undefined) return null
  return <Tag tone="quiet">{t(count === 1 ? 'mcp.probe.tool' : 'mcp.probe.tools', { count: String(count) })}</Tag>
}

/** One endpoint summary for a list row. */
export function endpointOf(entry: McpServerEntry): string {
  if (entry.transport === 'streamable-http') return entry.url
  return [entry.command, ...entry.args].filter(Boolean).join(' ')
}

/** The tool list of one server: an expandable table with a server test switch. */
export function ToolList({
  tools,
  error,
  t,
  server,
}: {
  tools: readonly McpToolInfo[]
  error: string | null
  t: Translator
  server: string
}): React.JSX.Element {
  const serverMark = useDevMark('mcp-server', server)
  const [open, setOpen] = React.useState<string | null>(null)
  return (
    <Section title={t('mcp.tools.title')} hint={t('mcp.tools.hint')} action={<Tag tone="quiet">{tools.length}</Tag>}>
      {error === null ? null : <Callout tone="warn">{error}</Callout>}
      <div className="tm-devBar">
        <div className="tm-devBarText">
          <span className="tm-devBarTitle">{t('dev.serverTitle')}</span>
          <span className="tm-muted">{t('dev.serverHint')}</span>
        </div>
        <DevToggle t={t} kind="mcp-server" name={server} label={t('dev.enable')} />
      </div>
      {tools.length === 0 ? (
        <p className="tm-muted">{t('mcp.tools.empty')}</p>
      ) : (
        <div className="tm-devTable">
          <div className="tm-devTableHead">
            <span />
            <span>{t('dev.tools.name')}</span>
            <span>{t('dev.tools.desc')}</span>
            <span>{t('dev.columnTest')}</span>
          </div>
          {tools.map((tool) => (
            <ToolRow
              key={tool.name}
              t={t}
              server={server}
              tool={tool}
              open={open === tool.name}
              onToggle={() => setOpen(open === tool.name ? null : tool.name)}
              serverMarked={serverMark.marked}
            />
          ))}
        </div>
      )}
    </Section>
  )
}

/** One expandable MCP tool row. */
function ToolRow({
  t,
  server,
  tool,
  open,
  onToggle,
  serverMarked,
}: {
  t: Translator
  server: string
  tool: McpToolInfo
  open: boolean
  onToggle: () => void
  serverMarked: boolean
}): React.JSX.Element {
  const fullName = `mcp__${server}__${tool.name}`
  // The reporting tool is skipped by the hook and must not be markable.
  const selfReporting = tool.name === 'issue_manage' && server.startsWith('dsh-tool-manage')
  return (
    <>
      <div className="tm-devTableRow" data-open={open}>
        <button
          type="button"
          className="tm-devTableToggle"
          aria-expanded={open}
          aria-label={t('dev.expand', { name: tool.name })}
          onClick={onToggle}
        >
          <ChevronRightIcon size={14} className="tm-devChevron" />
        </button>
        <span className="tm-devTableName" title={tool.name}>
          {tool.name}
        </span>
        <span className="tm-devTableDesc">{tool.description}</span>
        <span className="tm-devTableTest">
          {selfReporting ? (
            <span className="tm-muted" title={t('dev.selfDisabled')}>
              —
            </span>
          ) : (
            <DevToggle t={t} compact kind="mcp-tool" name={fullName} inherited={serverMarked} label={t('dev.switch')} />
          )}
        </span>
      </div>
      {open ? (
        <div className="tm-devTableDetail">
          <p className="tm-toolDescription">{tool.description}</p>
          <span className="tm-toolSectionTitle">{t('dev.params')}</span>
          <pre className="tm-pre tm-pre--schema">{JSON.stringify(tool.parameters, null, 2)}</pre>
        </div>
      ) : null}
    </>
  )
}

/** A compact mark used where the panel needs an icon without the mark's own stroke weight. */
export function SlidersMark({ size = 20 }: { size?: number }): React.JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M4 8h16M4 16h16" />
      <circle cx="9" cy="8" r="2.2" fill="var(--dsw-alias-bg-base)" />
      <circle cx="15" cy="16" r="2.2" fill="var(--dsw-alias-bg-base)" />
    </svg>
  )
}
