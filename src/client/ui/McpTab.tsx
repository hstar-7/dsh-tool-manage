/**
 * MCP tab: the configured `mcp-manager` fleet, edited as forms.
 *
 * Server entries are the `mcp-manager` row's volatile Config; the settings
 * service owns the write queue and the revision check, so this tab never keeps
 * a second source of truth. Runtime statuses stream from the manager's Remote
 * and tool metadata comes from the Host route.
 */
import React from 'react'

import type {
  ConfigIssue,
  McpServerEntry,
  McpServerMap,
  McpServerView,
  McpStatusView,
  McpToolInfo,
  McpToolsResult,
  PolicyStatusInfo,
  VariableSummaryInfo,
} from '../../shared/contracts.js'
import { OWN_SERVER_NAMES } from '../../shared/identity.js'
import { mapEntryStrings, toNativeToken, toSugarToken } from '../../shared/variables.js'
import type { ConfigFormHandle, ConfigFormSnapshot, McpManagerRemote, McpProbeResult, Translator } from '../context.js'
import {
  HostError,
  deleteConfigIssues,
  fetchMcpServers,
  fetchMcpTools,
  fetchPolicy,
  fetchVariables,
  saveMcpDescription,
  savePolicy,
} from '../api.js'
import { AgentInjectionCard } from './AgentInjectionCard.js'
import { DescriptionEditor } from './DescriptionEditor.js'
import { McpDiagnoseDialog, McpStatusDialog } from './McpDiagnosis.js'
import { DevToggle } from './DevToggle.js'
import { InvalidConfigTable } from './InvalidConfigTable.js'
import { useDevMark, useDevTargets } from '../dev-store.js'
import { VariableInput } from './VariablePicker.js'
import { McpGlyph, McpIconButton } from './McpIcon.js'
import { MCP_SERVER_NAME, cloneMcpEntry, coerceMcpEntry, defaultMcpEntry, normalizeMcpEntry } from '../../shared/mcp.js'
import {
  Button,
  Callout,
  EmptyState,
  Field,
  KeyValueEditor,
  HintCard,
  Modal,
  Section,
  Spinner,
  Switch,
  Tag,
  useToast,
  ToastView,
} from './primitives.js'
import {
  AlertIcon,
  ChevronRightIcon,
  GlobeIcon,
  PlusIcon,
  RefreshIcon,
  RestartIcon,
  SearchIcon,
  TerminalIcon,
  TrashIcon,
} from './icons.js'

/** A sentinel selection for the unsaved new-server form. */
const NEW = '__new__'

/** Snapshot used when the settings mirror cannot answer. */
const UNAVAILABLE: ConfigFormSnapshot = {
  status: 'unavailable',
  value: undefined,
  revision: undefined,
  writable: false,
}

/** Describe a Remote failure without assuming one error shape. */
function remoteMessage(error: unknown): string {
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
function statusOf(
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
function StatusTag({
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
function ToolCountTag({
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
function endpointOf(entry: McpServerEntry): string {
  if (entry.transport === 'streamable-http') return entry.url
  return [entry.command, ...entry.args].filter(Boolean).join(' ')
}

/** Props for the MCP tab. */
export interface McpTabProps {
  t: Translator
  configForms: ConfigFormHandle | undefined
  remote: McpManagerRemote | undefined
  onCount?: (count: number) => void
}

/** Render the MCP servers master/detail surface. */
export function McpTab({ t, configForms, remote, onCount }: McpTabProps): React.JSX.Element {
  const toast = useToast()
  const [issues, setIssues] = React.useState<ConfigIssue[]>([])
  const [issuesOpen, setIssuesOpen] = React.useState(false)
  const [descriptions, setDescriptions] = React.useState<Record<string, string>>({})
  const loadIssues = React.useCallback(async (signal?: AbortSignal): Promise<void> => {
    try {
      const result = await fetchMcpServers(signal)
      setIssues(result.issues)
      const next: Record<string, string> = {}
      for (const server of result.servers) {
        if (server.description !== undefined) next[server.name] = server.description
      }
      setDescriptions(next)
    } catch {
      // The MCP tab already reports connection/config problems; issue discovery
      // must not add a second competing error banner.
    }
  }, [])
  React.useEffect(() => {
    const controller = new AbortController()
    void loadIssues(controller.signal)
    return () => controller.abort()
  }, [loadIssues])
  const [snapshot, setSnapshot] = React.useState<ConfigFormSnapshot>(() => {
    try {
      return configForms?.getSnapshot() ?? UNAVAILABLE
    } catch {
      return UNAVAILABLE
    }
  })
  React.useEffect(() => {
    if (configForms === undefined) return
    const read = (): void => {
      try {
        setSnapshot(configForms.getSnapshot())
      } catch {
        setSnapshot(UNAVAILABLE)
      }
    }
    read()
    return configForms.subscribe(read)
  }, [configForms])

  const [variables, setVariables] = React.useState<VariableSummaryInfo[]>([])

  // The settings mirror can hand back an entry written by an older release,
  // by hand, or by another surface. Normalize before any consumer reads a
  // nested field, so one incomplete row cannot crash the whole panel.
  const servers = React.useMemo((): McpServerMap => {
    const out: McpServerMap = {}
    for (const [name, entry] of Object.entries(snapshot.value?.servers ?? {})) {
      out[name] = coerceMcpEntry(entry)
    }
    return out
  }, [snapshot.value])
  const names = Object.keys(servers).sort()
  const namesKey = names.join('|')
  const known = React.useMemo(() => new Set(variables.map((variable) => variable.name)), [variables])
  // The stored entry keeps the native `${credential:NAME}` template; the
  // editor and the list always show `{{name}}`.
  const serversView = React.useMemo(() => {
    const out: McpServerMap = {}
    for (const [name, entry] of Object.entries(servers)) {
      out[name] = mapEntryStrings(entry, (value) => toSugarToken(value, (variable) => known.has(variable)))
    }
    return out
  }, [servers, known])

  const [views, setViews] = React.useState<Record<string, McpServerView>>({})
  const [watchError, setWatchError] = React.useState<string | null>(null)
  React.useEffect(() => {
    if (remote === undefined) return
    const controller = new AbortController()
    let cancelled = false
    try {
      const handle = remote.watch(controller.signal)
      void (async () => {
        try {
          for await (const rows of handle) {
            if (cancelled) break
            const next: Record<string, McpServerView> = {}
            for (const row of rows) next[row.name] = row
            setViews(next)
          }
        } catch (error) {
          if (!cancelled) setWatchError(remoteMessage(error))
        }
      })()
      return () => {
        cancelled = true
        controller.abort()
        handle.dispose()
      }
    } catch (error) {
      setWatchError(remoteMessage(error))
      return undefined
    }
  }, [remote])

  const [selected, setSelected] = React.useState<string | null>(null)
  const [nameDraft, setNameDraft] = React.useState('')
  const [draft, setDraft] = React.useState<McpServerEntry>(defaultMcpEntry)
  /** Bumped when the draft is re-seeded from the Host, so local row editors reset. */
  const [draftNonce, setDraftNonce] = React.useState(0)
  const [query, setQuery] = React.useState('')
  const [busy, setBusy] = React.useState<'save' | 'test' | 'restart' | 'delete' | 'description' | null>(null)
  const [formError, setFormError] = React.useState<string | null>(null)
  const [probe, setProbe] = React.useState<
    { phase: 'running' } | { phase: 'done'; result: McpProbeResult } | { phase: 'error'; message: string } | null
  >(null)
  const [deleteTarget, setDeleteTarget] = React.useState<string | null>(null)
  /** The server whose connection detail is open; the status tag opens it. */
  const [statusTarget, setStatusTarget] = React.useState<string | null>(null)
  /** The server whose startup log is being captured. */
  const [logTarget, setLogTarget] = React.useState<string | null>(null)
  const devTargets = useDevTargets()
  const [tools, setTools] = React.useState<Record<string, McpToolInfo[]>>({})
  const [toolsError, setToolsError] = React.useState<string | null>(null)
  const [icons, setIcons] = React.useState<Record<string, string>>({})
  const [policyStatus, setPolicyStatus] = React.useState<PolicyStatusInfo | undefined>(undefined)
  const [editingDescription, setEditingDescription] = React.useState(false)
  const [descriptionValue, setDescriptionValue] = React.useState('')

  const viewNamesKey = Object.keys(views).sort().join('|')

  // Keep a selection that still exists; otherwise pick the first configured entry.
  React.useEffect(() => {
    if (selected === NEW) return
    if (selected !== null && (Object.hasOwn(servers, selected) || Object.hasOwn(views, selected))) return
    setSelected(names[0] ?? null)
    // The keys capture membership, not object identity.
  }, [namesKey, viewNamesKey, selected])

  // Re-seed the draft from the Host's resolved entry on selection or revision changes.
  React.useEffect(() => {
    setFormError(null)
    if (selected === NEW) {
      setDraft(defaultMcpEntry())
      setNameDraft('')
      setProbe(null)
      return
    }
    if (selected === null) return
    const entry = serversView[selected]
    if (entry === undefined) return
    setDraft(cloneMcpEntry(coerceMcpEntry(entry)))
    setDraftNonce((previous) => previous + 1)
    setNameDraft(selected)
    setProbe(null)
    // `serversView` changes when the variable list arrives after the first
    // seed: without it the draft would keep the raw `${credential:NAME}`
    // form while `current` is the `{{name}}` view, and the panel would stay
    // permanently dirty. The resolved entry can also change without
    // membership changing (a save from another window), hence revision.
  }, [selected, snapshot.revision, serversView])

  React.useEffect(() => {
    setEditingDescription(false)
    setDescriptionValue('')
  }, [selected])

  const refreshTools = React.useCallback(async (): Promise<void> => {
    try {
      const result: McpToolsResult = await fetchMcpTools()
      setTools(result.servers)
      setToolsError(null)
    } catch (error) {
      setToolsError(error instanceof Error ? error.message : String(error))
    }
  }, [])
  React.useEffect(() => {
    void refreshTools()
  }, [refreshTools, snapshot.revision])

  // Icons live in the policy document, so they are shared across browsers and
  // editable by the Agent through `mcp_manage set_icon`.
  React.useEffect(() => {
    let cancelled = false
    void fetchPolicy()
      .then((document) => {
        if (cancelled) return
        setIcons(document.policy.icons ?? {})
        setPolicyStatus(document.status)
      })
      .catch(() => {
        // An older Host may not expose icons yet; the derived glyph still works.
      })
    return () => {
      cancelled = true
    }
  }, [])

  // Variable names are enough to render `{{name}}`; values never reach the browser.
  React.useEffect(() => {
    let cancelled = false
    void fetchVariables()
      .then((result) => {
        if (!cancelled) setVariables(result.variables)
      })
      .catch(() => {
        // A Host without the variables route renders native templates as they are.
      })
    return () => {
      cancelled = true
    }
  }, [snapshot.revision])

  const saveIcon = async (server: string, value: string): Promise<void> => {
    const document = (await fetchPolicy()).policy
    const next = { ...(document.icons ?? {}) }
    const glyph = Array.from(value.trim()).slice(0, 8).join('')
    if (glyph === '') delete next[server]
    else next[server] = glyph
    const saved = await savePolicy({ ...document, icons: next })
    setIcons(saved.icons ?? {})
  }

  const saveDescription = async (server: string): Promise<void> => {
    setBusy('description')
    try {
      const saved = await saveMcpDescription(server, descriptionValue.trim())
      setDescriptions((previous) => {
        const next = { ...previous }
        if (saved === undefined) delete next[server]
        else next[server] = saved
        return next
      })
      setEditingDescription(false)
      setDescriptionValue('')
      toast.show(t('mcp.description.saved'), 'success')
    } catch (caught) {
      toast.show(caught instanceof HostError ? caught.message : String(caught), 'error')
    } finally {
      setBusy(null)
    }
  }

  const configured = selected !== null && selected !== NEW && Object.hasOwn(servers, selected)
  const provided = selected !== null && selected !== NEW && !configured && views[selected] !== undefined
  const current = configured && selected !== null ? serversView[selected] : undefined
  const dirty = selected === NEW ? true : current !== undefined && JSON.stringify(draft) !== JSON.stringify(current)
  const currentEntry = selected === null || selected === NEW ? undefined : servers[selected]

  const providedNames = Object.keys(views)
    .filter((name) => !Object.hasOwn(servers, name))
    .sort()
  const allNames = [...names, ...providedNames].sort((a, b) => a.localeCompare(b))
  const filtered = allNames.filter((name) => {
    if (query.trim() === '') return true
    const entry = serversView[name]
    const haystack = `${name} ${entry === undefined ? '' : endpointOf(entry)}`.toLowerCase()
    return haystack.includes(query.trim().toLowerCase())
  })
  const totalServers = allNames.length
  React.useEffect(() => {
    onCount?.(totalServers)
    // The parent only needs the active tab's count; configured and plugin-provided both count.
  }, [totalServers, onCount])

  const writeServers = async (next: McpServerMap): Promise<boolean> => {
    if (configForms === undefined) {
      setFormError(t('mcp.error.noSettings'))
      return false
    }
    try {
      const accepted = await configForms.set('servers', next)
      if (!accepted) {
        setFormError(t('mcp.error.refused'))
        return false
      }
      return true
    } catch (error) {
      setFormError(`${t('mcp.error.write')}${remoteMessage(error)}`)
      return false
    }
  }

  const save = async (): Promise<boolean> => {
    if (selected === null) return false
    setFormError(null)
    const name = selected === NEW ? nameDraft.trim() : selected
    if (!MCP_SERVER_NAME.test(name)) {
      setFormError(t('mcp.error.name'))
      return false
    }
    if (Object.hasOwn(servers, name) && selected === NEW) {
      setFormError(t('mcp.error.duplicate'))
      return false
    }
    const next = normalizeMcpEntry(draft)
    if (next.transport === 'stdio' && next.command.trim() === '') {
      setFormError(t('mcp.error.command'))
      return false
    }
    if (next.transport === 'streamable-http' && next.url.trim() === '') {
      setFormError(t('mcp.error.url'))
      return false
    }
    const stored = mapEntryStrings(next, (value) => toNativeToken(value, (variable) => known.has(variable)))
    setBusy('save')
    const accepted = await writeServers({ ...servers, [name]: stored })
    setBusy(null)
    if (!accepted) return false
    setDraft(cloneMcpEntry(mapEntryStrings(next, (value) => toSugarToken(value, (variable) => known.has(variable)))))
    if (selected !== name) setSelected(name)
    toast.show(t('common.saved'))
    return true
  }

  const toggleEnabled = async (name: string, enabled: boolean): Promise<void> => {
    const entry = servers[name]
    if (entry === undefined) return
    setFormError(null)
    const accepted = await writeServers({ ...servers, [name]: { ...entry, enabled } })
    if (accepted) toast.show(enabled ? t('mcp.toast.enabled') : t('mcp.toast.disabled'), 'info')
  }

  const runProbe = async (): Promise<void> => {
    if (remote === undefined || selected === null || selected === NEW) return
    if (dirty && !(await save())) return
    setProbe({ phase: 'running' })
    setBusy('test')
    try {
      const result = await remote.probe(selected)
      setProbe(
        result.ok ? { phase: 'done', result: result.value } : { phase: 'error', message: remoteMessage(result.error) },
      )
    } catch (error) {
      setProbe({ phase: 'error', message: remoteMessage(error) })
    } finally {
      setBusy(null)
      window.setTimeout(() => {
        void refreshTools()
      }, 400)
    }
  }

  const restart = async (): Promise<void> => {
    if (remote === undefined || selected === null || selected === NEW) return
    setBusy('restart')
    try {
      const result = await remote.restart(selected)
      if (result.ok) toast.show(t('mcp.toast.restarted'))
      else toast.show(`${t('mcp.error.restart')}${remoteMessage(result.error)}`, 'error')
    } catch (error) {
      toast.show(`${t('mcp.error.restart')}${remoteMessage(error)}`, 'error')
    } finally {
      setBusy(null)
      window.setTimeout(() => {
        void refreshTools()
      }, 400)
    }
  }

  const remove = async (): Promise<void> => {
    if (deleteTarget === null || configForms === undefined) return
    setBusy('delete')
    const next = { ...servers }
    delete next[deleteTarget]
    const accepted = await writeServers(next)
    setBusy(null)
    setDeleteTarget(null)
    if (accepted) {
      toast.show(t('mcp.toast.deleted'))
      if (selected === deleteTarget) setSelected(null)
    }
  }

  const selectedView = selected === null ? undefined : views[selected]
  const availableTools = selected === null ? [] : (tools[selected] ?? [])

  const renderDescription = (name: string): React.JSX.Element => {
    const saved = descriptions[name]
    return (
      <Section title={t('mcp.description.title')} hint={t('mcp.description.hint')}>
        {editingDescription ? (
          <DescriptionEditor
            t={t}
            kind="mcp"
            id={name}
            value={descriptionValue}
            busy={busy === 'description'}
            onChange={setDescriptionValue}
            onSave={() => {
              void saveDescription(name)
            }}
            onCancel={() => {
              setEditingDescription(false)
              setDescriptionValue('')
            }}
            onGenerated={(result) => {
              setDescriptionValue(result.text)
              if (result.truncated) toast.show(t('description.truncated'), 'info')
            }}
            onError={(message) => toast.show(message, 'error')}
          />
        ) : (
          <div className="tm-descDisplay">
            {saved === undefined ? (
              <p className="tm-muted">{t('mcp.description.empty')}</p>
            ) : (
              <p className="tm-descText">{saved}</p>
            )}
            <Button
              variant="secondary"
              size="sm"
              disabled={busy !== null}
              onClick={() => {
                setDescriptionValue(saved ?? '')
                setEditingDescription(true)
              }}
            >
              {t('mcp.description.edit')}
            </Button>
          </div>
        )}
      </Section>
    )
  }

  const renderProbe = (): React.ReactNode => {
    if (probe === null) return null
    if (probe.phase === 'running') {
      return (
        <div className="tm-probe" data-tone="running">
          <Spinner size={15} />
          <span>{t('mcp.probe.running')}</span>
        </div>
      )
    }
    if (probe.phase === 'error') {
      return (
        <div className="tm-probe" data-tone="error">
          <AlertIcon size={15} />
          <span>{probe.message}</span>
        </div>
      )
    }
    const result = probe.result
    if (result.ok) {
      return (
        <div className="tm-probe" data-tone="ok">
          <span className="tm-probeDot" />
          <span>
            {t('mcp.probe.ok', { ms: String(result.durationMs) })}
            {result.serverInfo === undefined ? '' : ` · ${result.serverInfo.name} ${result.serverInfo.version}`}
            {` · ${t(result.toolNames.length === 1 ? 'mcp.probe.tool' : 'mcp.probe.tools', {
              count: String(result.toolNames.length),
            })}`}
            {result.truncated ? ` ${t('mcp.probe.truncated')}` : ''}
          </span>
        </div>
      )
    }
    return (
      <div className="tm-probe" data-tone="error">
        <AlertIcon size={15} />
        <span>
          {result.stage === 'connect' ? t('mcp.probe.stage.connect') : t('mcp.probe.stage.list')}
          {' · '}
          {result.message}
          {' · '}
          {String(result.durationMs)}ms
        </span>
      </div>
    )
  }

  const hasTestingTool = (name: string): boolean =>
    devTargets.some(
      (target) =>
        (target.kind === 'mcp-server' && target.name === name) ||
        (target.kind === 'mcp-tool' && target.name.startsWith(`mcp__${name}__`)),
    )

  const renderListRow = (name: string, entry: McpServerEntry | undefined): React.JSX.Element => {
    const isProvided = entry === undefined
    return (
      <div
        key={name}
        role="button"
        tabIndex={0}
        className="tm-row"
        data-selected={selected === name}
        title={entry === undefined ? t('mcp.registeredHint') : endpointOf(entry)}
        onClick={() => {
          setSelected(name)
          setProbe(null)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            setSelected(name)
            setProbe(null)
          }
        }}
      >
        <span className="tm-rowIcon" data-transport={isProvided ? 'provided' : entry.transport} aria-hidden="true">
          <McpGlyph name={name} icon={icons[name]} size={30} />
        </span>
        <div className="tm-rowMain">
          <div className="tm-rowTitle">
            <span className="tm-rowName">{name}</span>
          </div>
          <div className="tm-rowTags">
            <StatusTag view={views[name]} configured={!isProvided} t={t} onOpen={() => setStatusTarget(name)} />
            <Tag tone={isProvided ? 'quiet' : 'brand'}>{isProvided ? t('mcp.provided') : t('mcp.configured')}</Tag>
            <ToolCountTag view={views[name]} t={t} />
            {hasTestingTool(name) ? (
              <Tag tone="dev" title={t('dev.listTagHint')}>
                DEV
              </Tag>
            ) : null}
          </div>
        </div>
        {entry === undefined ? (
          <ChevronRightIcon size={15} className="tm-rowChevron" />
        ) : (
          <span className="tm-rowSwitch" onClick={(event) => event.stopPropagation()}>
            <Switch
              checked={entry.enabled}
              label={entry.enabled ? t('mcp.disable') : t('mcp.enable')}
              onChange={(next) => {
                void toggleEnabled(name, next)
              }}
            />
          </span>
        )}
      </div>
    )
  }

  if (configForms === undefined) {
    return (
      <div className="tm-paneFill">
        <Callout tone="error" title={t('mcp.error.noSettingsTitle')}>
          {t('mcp.error.noSettings')}
        </Callout>
      </div>
    )
  }

  return (
    <div className="tm-tabBody">
      {watchError === null ? null : (
        <Callout tone="error" title={t('mcp.error.statusTitle')}>
          {watchError}
        </Callout>
      )}
      {policyStatus?.error === undefined ? null : (
        <Callout tone="warn" title={t('mcp.error.policyTitle')}>
          {policyStatus.backupPath === undefined
            ? policyStatus.error
            : `${policyStatus.error}（已备份到 ${policyStatus.backupPath}；保存会写入一份新策略）`}
        </Callout>
      )}
      {snapshot.status === 'unavailable' ? (
        <Callout tone="warn" title={t('mcp.error.unavailableTitle')}>
          {t('mcp.error.unavailable')}
        </Callout>
      ) : null}

      <div className="tm-split">
        <aside className="tm-card tm-listCard">
          <div className="tm-listHead">
            <span className="tm-listTitle">{t('mcp.listTitle')}</span>
            <span className="tm-listCount">{allNames.length}</span>
          </div>
          <div className="tm-listSearch">
            <div className="tm-search">
              <SearchIcon size={15} className="tm-searchIcon" />
              <input
                className="tm-searchInput"
                value={query}
                placeholder={t('mcp.searchPlaceholder')}
                onChange={(event) => setQuery(event.target.value)}
                aria-label={t('mcp.searchPlaceholder')}
              />
            </div>
          </div>
          <div className="tm-issueBar">
            <button
              type="button"
              className="tm-issueLink"
              disabled={issues.length === 0}
              onClick={() => setIssuesOpen(true)}
            >
              <AlertIcon size={13} />
              <span>{t('issues.badge', { count: String(issues.length) })}</span>
            </button>
          </div>
          {filtered.length === 0 ? (
            <div className="tm-listEmpty">
              <p>{query.trim() === '' ? t('mcp.emptyList') : t('common.noMatch')}</p>
            </div>
          ) : (
            <div className="tm-rows">{filtered.map((name) => renderListRow(name, serversView[name]))}</div>
          )}
          <div className="tm-listFoot">
            <Button
              variant="primary"
              size="sm"
              icon={<PlusIcon size={14} />}
              onClick={() => {
                setSelected(NEW)
                setProbe(null)
              }}
            >
              {t('mcp.new')}
            </Button>
          </div>
        </aside>

        <section className="tm-card tm-detailCard">
          {selected === null ? (
            <EmptyState
              icon={<SlidersMark />}
              title={t('mcp.emptyTitle')}
              hint={t('mcp.emptyHint')}
              action={
                <Button variant="primary" icon={<PlusIcon size={15} />} onClick={() => setSelected(NEW)}>
                  {t('mcp.new')}
                </Button>
              }
            />
          ) : provided ? (
            <div className="tm-detailScroll">
              <div className="tm-detailHead">
                <div className="tm-detailTitleRow">
                  <McpIconButton
                    key={selected}
                    name={selected}
                    icon={icons[selected]}
                    t={t}
                    onSave={(value) => saveIcon(selected, value)}
                  />
                  <div className="tm-detailTitleText">
                    <h2>{selected}</h2>
                    <div className="tm-detailTags">
                      <StatusTag
                        view={selectedView}
                        configured={false}
                        t={t}
                        onOpen={() => setStatusTarget(selected)}
                      />
                      <Tag tone="brand">{t('mcp.provided')}</Tag>
                      <ToolCountTag view={selectedView} tools={availableTools} t={t} />
                    </div>
                  </div>
                </div>
                <div className="tm-saveCluster">
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={<RefreshIcon size={14} />}
                    disabled={busy !== null}
                    onClick={() => {
                      void runProbe()
                    }}
                  >
                    {t('mcp.test')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={<RestartIcon size={14} />}
                    disabled={busy !== null}
                    onClick={() => {
                      void restart()
                    }}
                  >
                    {t('mcp.restart')}
                  </Button>
                </div>
              </div>
              <HintCard>{t('mcp.providedHint')}</HintCard>
              {OWN_SERVER_NAMES.includes(selected) ? <HintCard>{t('mcp.ownIssueHint')}</HintCard> : null}
              {renderProbe()}
              <AgentInjectionCard key={selected} target={selected} kind="mcp" t={t} />
              {renderDescription(selected)}
              <ToolList tools={availableTools} error={toolsError} t={t} server={selected} />
            </div>
          ) : (
            <div className="tm-detailScroll">
              <div className="tm-detailHead">
                <div className="tm-detailTitleRow">
                  {selected === NEW ? (
                    <div className="tm-detailMark" data-transport={draft.transport}>
                      <McpGlyph name={t('mcp.newTitle')} size={40} />
                    </div>
                  ) : (
                    <McpIconButton
                      key={selected}
                      name={selected}
                      icon={icons[selected]}
                      t={t}
                      onSave={(value) => saveIcon(selected, value)}
                    />
                  )}
                  <div className="tm-detailTitleText">
                    <h2>{selected === NEW ? t('mcp.newTitle') : selected}</h2>
                    <div className="tm-detailTags">
                      {selected === NEW ? (
                        <Tag tone="warn">{t('common.unsaved')}</Tag>
                      ) : (
                        <StatusTag view={selectedView} configured t={t} onOpen={() => setStatusTarget(selected)} />
                      )}
                      <Tag tone="quiet">{draft.transport === 'stdio' ? 'stdio' : 'HTTP'}</Tag>
                      {selected === NEW ? null : <ToolCountTag view={selectedView} tools={availableTools} t={t} />}
                      {selected === NEW ? null : (
                        <Tag tone={dirty ? 'warn' : 'quiet'}>{dirty ? t('common.unsaved') : t('mcp.synced')}</Tag>
                      )}
                    </div>
                  </div>
                </div>
                <div className="tm-saveCluster tm-saveCluster--wide">
                  {selected === NEW || dirty ? (
                    <div className="tm-detailEditActions">
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={!dirty || busy !== null}
                        onClick={() => {
                          if (selected === NEW) {
                            setDraft(defaultMcpEntry())
                            setNameDraft('')
                          } else if (current !== undefined) {
                            setDraft(cloneMcpEntry(current))
                          }
                        }}
                      >
                        {t('common.reset')}
                      </Button>
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={busy !== null || (!dirty && selected !== NEW)}
                        onClick={() => {
                          void save()
                        }}
                      >
                        {busy === 'save' ? <Spinner size={14} /> : null}
                        {busy === 'save' ? t('common.saving') : t('common.saveChanges')}
                      </Button>
                    </div>
                  ) : null}
                  {selected === NEW ? null : (
                    <div className="tm-detailPersistentActions">
                      {draft.transport === 'stdio' ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          icon={<TerminalIcon size={14} />}
                          disabled={busy !== null}
                          onClick={() => setLogTarget(selected)}
                        >
                          {t('mcp.log.button')}
                        </Button>
                      ) : null}
                      <Button
                        variant="ghost"
                        size="sm"
                        icon={<SlidersMark size={14} />}
                        disabled={busy !== null}
                        onClick={() => {
                          void runProbe()
                        }}
                      >
                        {t('mcp.test')}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        icon={<RestartIcon size={14} />}
                        disabled={busy !== null || currentEntry?.enabled === false}
                        onClick={() => {
                          void restart()
                        }}
                      >
                        {t('mcp.restart')}
                      </Button>
                      <Button
                        variant="danger"
                        size="sm"
                        icon={<TrashIcon size={14} />}
                        disabled={busy !== null}
                        onClick={() => {
                          if (selected !== null && selected !== NEW) setDeleteTarget(selected)
                        }}
                      >
                        {t('common.delete')}
                      </Button>
                    </div>
                  )}
                </div>
              </div>
              {selected === NEW ? <HintCard>{t('mcp.newHint')}</HintCard> : null}

              {renderProbe()}
              {formError === null ? null : (
                <Callout tone="error" onDismiss={() => setFormError(null)}>
                  {formError}
                </Callout>
              )}
              {selected === NEW ? null : <AgentInjectionCard key={selected} target={selected} kind="mcp" t={t} />}
              {selected === NEW ? null : renderDescription(selected)}

              <Section title={t('mcp.section.connection')} hint={t('mcp.section.connectionHint')}>
                {selected === NEW ? (
                  <Field label={t('mcp.field.name')} hint={t('mcp.field.nameHint')}>
                    <input
                      className="tm-input tm-input--mono"
                      value={nameDraft}
                      placeholder="github"
                      spellCheck={false}
                      autoFocus
                      onChange={(event) => setNameDraft(event.target.value)}
                    />
                  </Field>
                ) : (
                  <div className="tm-readonlyRow">
                    <span className="tm-readonlyLabel">{t('mcp.field.name')}</span>
                    <code className="tm-code">{selected}</code>
                    <span className="tm-readonlyHint">{t('mcp.field.nameLocked')}</span>
                  </div>
                )}
                <div className="tm-grid2">
                  <Field label={t('mcp.field.transport')} hint={t('mcp.field.transportHint')}>
                    <div className="tm-segment">
                      <button
                        type="button"
                        className="tm-segmentBtn"
                        data-active={draft.transport === 'stdio'}
                        onClick={() => setDraft({ ...draft, transport: 'stdio' })}
                      >
                        <TerminalIcon size={14} /> stdio
                      </button>
                      <button
                        type="button"
                        className="tm-segmentBtn"
                        data-active={draft.transport === 'streamable-http'}
                        onClick={() => setDraft({ ...draft, transport: 'streamable-http' })}
                      >
                        <GlobeIcon size={14} /> HTTP
                      </button>
                    </div>
                  </Field>
                  <Field label={t('mcp.field.enabled')} hint={t('mcp.field.enabledHint')}>
                    <div className="tm-switchRow">
                      <Switch
                        checked={draft.enabled}
                        label={t('mcp.field.enabled')}
                        onChange={(next) => setDraft({ ...draft, enabled: next })}
                      />
                      <span>{draft.enabled ? t('common.on') : t('common.off')}</span>
                    </div>
                  </Field>
                </div>

                {draft.transport === 'stdio' ? (
                  <>
                    <Field label={t('mcp.field.command')} hint={t('mcp.field.commandHint')}>
                      <VariableInput
                        t={t}
                        variables={variables}
                        value={draft.command}
                        placeholder="npx"
                        spellCheck={false}
                        onChange={(command) => setDraft({ ...draft, command })}
                      />
                    </Field>
                    <Field label={t('mcp.field.args')} hint={t('mcp.field.argsHint')}>
                      <VariableInput
                        t={t}
                        variables={variables}
                        multiline
                        rows={3}
                        className="tm-textarea"
                        value={draft.args.join('\n')}
                        placeholder={'-y\n@modelcontextprotocol/server-filesystem\n/workspace'}
                        spellCheck={false}
                        onChange={(args) => setDraft({ ...draft, args: args.split('\n') })}
                      />
                    </Field>
                    <Field label={t('mcp.field.cwd')} hint={t('mcp.field.cwdHint')}>
                      <VariableInput
                        t={t}
                        variables={variables}
                        value={draft.cwd}
                        placeholder="/code"
                        spellCheck={false}
                        onChange={(cwd) => setDraft({ ...draft, cwd })}
                      />
                    </Field>
                    <Field label={t('mcp.field.env')} hint={t('mcp.field.envHint')}>
                      <KeyValueEditor
                        value={draft.env}
                        onChange={(env) => setDraft({ ...draft, env })}
                        resetKey={`${selected}:env:${draftNonce}`}
                        keyPlaceholder="TOKEN"
                        valuePlaceholder="Bearer {{github}}"
                        variables={variables}
                        addLabel={t('common.addRow')}
                        emptyHint={t('mcp.field.kvEmpty')}
                        t={t}
                      />
                    </Field>
                  </>
                ) : (
                  <>
                    <Field label={t('mcp.field.url')} hint={t('mcp.field.urlHint')}>
                      <VariableInput
                        t={t}
                        variables={variables}
                        value={draft.url}
                        placeholder="https://mcp.example.com/mcp"
                        spellCheck={false}
                        onChange={(url) => setDraft({ ...draft, url })}
                      />
                    </Field>
                    <Field label={t('mcp.field.headers')} hint={t('mcp.field.headersHint')}>
                      <KeyValueEditor
                        value={draft.headers}
                        onChange={(headers) => setDraft({ ...draft, headers })}
                        resetKey={`${selected}:headers:${draftNonce}`}
                        keyPlaceholder="Authorization"
                        valuePlaceholder="Bearer {{token}}"
                        variables={variables}
                        addLabel={t('common.addRow')}
                        emptyHint={t('mcp.field.kvEmpty')}
                        t={t}
                      />
                    </Field>
                  </>
                )}
              </Section>

              <details className="tm-advanced">
                <summary>{t('mcp.advanced')}</summary>
                <div className="tm-advancedBody">
                  <div className="tm-grid2">
                    <Field label={t('mcp.field.startupTimeout')} hint={t('mcp.field.timeoutHint')}>
                      <input
                        className="tm-input tm-input--mono"
                        type="number"
                        min={1}
                        value={draft.startupTimeoutMs}
                        onChange={(event) => setDraft({ ...draft, startupTimeoutMs: Number(event.target.value) })}
                      />
                    </Field>
                    <Field label={t('mcp.field.toolTimeout')} hint={t('mcp.field.timeoutHint')}>
                      <input
                        className="tm-input tm-input--mono"
                        type="number"
                        min={1}
                        value={draft.toolCallTimeoutMs ?? ''}
                        placeholder={t('mcp.field.optional')}
                        onChange={(event) => {
                          const value = event.target.value.trim()
                          setDraft({ ...draft, toolCallTimeoutMs: value === '' ? undefined : Number(value) })
                        }}
                      />
                    </Field>
                  </div>
                  <div className="tm-grid2">
                    <Field label={t('mcp.field.reconnect')} hint={t('mcp.field.reconnectHint')}>
                      <div className="tm-switchRow">
                        <Switch
                          checked={draft.reconnect.enabled}
                          label={t('mcp.field.reconnect')}
                          onChange={(next) => setDraft({ ...draft, reconnect: { ...draft.reconnect, enabled: next } })}
                        />
                        <span>{draft.reconnect.enabled ? t('common.on') : t('common.off')}</span>
                      </div>
                    </Field>
                    <Field label={t('mcp.field.maxAttempts')} hint={t('mcp.field.maxAttemptsHint')}>
                      <input
                        className="tm-input tm-input--mono"
                        type="number"
                        min={1}
                        value={draft.reconnect.maxAttempts}
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            reconnect: { ...draft.reconnect, maxAttempts: Number(event.target.value) },
                          })
                        }
                      />
                    </Field>
                  </div>
                </div>
              </details>

              {selected === NEW ? null : <ToolList tools={availableTools} error={toolsError} t={t} server={selected} />}
            </div>
          )}
        </section>
      </div>

      {statusTarget === null ? null : (
        <McpStatusDialog
          name={statusTarget}
          view={views[statusTarget]}
          entry={serversView[statusTarget]}
          t={t}
          onClose={() => setStatusTarget(null)}
          onOpenLog={
            serversView[statusTarget]?.transport === 'stdio'
              ? () => {
                  setLogTarget(statusTarget)
                  setStatusTarget(null)
                }
              : undefined
          }
        />
      )}
      {logTarget === null ? null : <McpDiagnoseDialog name={logTarget} t={t} onClose={() => setLogTarget(null)} />}
      {deleteTarget === null ? null : (
        <div
          className="tm-overlay"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setDeleteTarget(null)
          }}
        >
          <div className="tm-modal tm-modal--sm" role="dialog" aria-modal="true" aria-label={t('mcp.deleteTitle')}>
            <div className="tm-modalHead">
              <div>
                <h2 className="tm-modalTitle">{t('mcp.deleteTitle')}</h2>
                <p className="tm-modalSubtitle">{t('mcp.deleteText', { name: deleteTarget })}</p>
              </div>
            </div>
            <div className="tm-modalBody">
              <Callout tone="warn">{t('mcp.deleteHint')}</Callout>
            </div>
            <div className="tm-modalFoot">
              <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="danger"
                disabled={busy !== null}
                onClick={() => {
                  void remove()
                }}
              >
                {busy === 'delete' ? <Spinner size={14} /> : <TrashIcon size={14} />}
                {t('common.delete')}
              </Button>
            </div>
          </div>
        </div>
      )}

      {issuesOpen ? (
        <Modal title={t('issues.title')} onClose={() => setIssuesOpen(false)} width={860}>
          <InvalidConfigTable
            t={t}
            source="mcp"
            issues={issues}
            embedded
            onBack={() => setIssuesOpen(false)}
            onDelete={async (items) => {
              await deleteConfigIssues({ source: 'mcp', items })
              await loadIssues()
            }}
          />
        </Modal>
      ) : null}
      {toast.toast === null ? null : <ToastView toast={toast.toast} onClose={toast.clear} />}
    </div>
  )
}

/** The tool list of one server: an expandable table with a server test switch. */
function ToolList({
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
function SlidersMark({ size = 20 }: { size?: number }): React.JSX.Element {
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
