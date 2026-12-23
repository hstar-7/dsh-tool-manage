/**
 * State, effects, handlers, and derived values for the MCP tab.
 *
 * Moved verbatim from the old McpTab module: hook call order and dependency
 * arrays are unchanged.
 */
import React from 'react'

import type {
  ConfigIssue,
  McpServerEntry,
  McpServerMap,
  McpServerView,
  McpToolInfo,
  McpToolsResult,
  PolicyStatusInfo,
  VariableSummaryInfo,
} from '../../../shared/contracts.ts'
import { mapEntryStrings, toNativeToken, toSugarToken } from '../../../shared/variables.ts'
import type {
  ConfigFormHandle,
  ConfigFormSnapshot,
  McpManagerRemote,
  McpProbeResult,
  Translator,
} from '../../context.ts'
import {
  HostError,
  fetchMcpServers,
  fetchMcpTools,
  fetchPolicy,
  fetchVariables,
  saveMcpDescription,
  savePolicy,
} from '../../api.ts'
import { useDevTargets } from '../../dev-store.ts'
import {
  MCP_SERVER_NAME,
  cloneMcpEntry,
  coerceMcpEntry,
  defaultMcpEntry,
  normalizeMcpEntry,
} from '../../../shared/mcp.ts'
import { useToast } from '../primitives.tsx'
import { NEW, UNAVAILABLE, endpointOf, remoteMessage } from './parts.tsx'

/** Props for the MCP tab. */
export interface McpTabProps {
  t: Translator
  configForms: ConfigFormHandle | undefined
  remote: McpManagerRemote | undefined
  onCount?: (count: number) => void
}

export function useMcpTab({ t, configForms, remote, onCount }: McpTabProps) {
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

  return {
    toast,
    issues,
    issuesOpen,
    setIssuesOpen,
    descriptions,
    loadIssues,
    snapshot,
    variables,
    servers,
    serversView,
    views,
    watchError,
    selected,
    setSelected,
    nameDraft,
    setNameDraft,
    draft,
    setDraft,
    draftNonce,
    query,
    setQuery,
    busy,
    formError,
    setFormError,
    probe,
    setProbe,
    deleteTarget,
    setDeleteTarget,
    statusTarget,
    setStatusTarget,
    logTarget,
    setLogTarget,
    devTargets,
    tools,
    toolsError,
    icons,
    policyStatus,
    editingDescription,
    setEditingDescription,
    descriptionValue,
    setDescriptionValue,
    saveIcon,
    saveDescription,
    configured,
    provided,
    current,
    dirty,
    currentEntry,
    allNames,
    filtered,
    totalServers,
    save,
    toggleEnabled,
    runProbe,
    restart,
    remove,
    selectedView,
    availableTools,
  }
}

export type McpTabModel = ReturnType<typeof useMcpTab>
