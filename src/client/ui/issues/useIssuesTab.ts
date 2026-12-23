/** State, effects and handlers for the issues tab. */
import React from 'react'

import type { IssueCounts, IssueRecord, IssueSeverity, IssueStatus, IssueTargetKind } from '../../../shared/issues.ts'
import { DEFAULT_ISSUE_PROMPT_TEMPLATE, renderIssuePrompt } from '../../../shared/issue-prompt.ts'
import type { Translator, UiWorkspaceFace, WorkspaceSummary, WorkspacesFace } from '../../context.ts'
import {
  HostError,
  fetchIssueSettings,
  fetchIssues,
  fetchPresets,
  setIssueSeverity,
  setIssueKind,
  setIssueStatus,
  setIssueStatuses,
} from '../../api.ts'
import { setOpenIssueCount } from '../../issue-count-store.ts'
import { useToast } from '../primitives.tsx'
import { useMediaQuery } from '../hooks.ts'
import { MAX_HANDLE_ISSUES, SEVERITY_RANK, copyText, markdownOf, promptLabels, recount, statusRank } from './helpers.ts'
import type { KindFilter, SeverityFilter, StatusFilter } from './helpers.ts'

/** Props for the issues tab. */
export interface IssuesTabProps {
  t: Translator
  /** Loads only when the tab is visible; hidden tabs keep their state. */
  active: boolean
  /** Resolved at click time so the tab works even if the workspace UI mounts later. */
  getUiWorkspace?: () => UiWorkspaceFace | undefined
  /** Resolved at click time so the workspace list is optional. */
  getWorkspaces?: () => WorkspacesFace | undefined
}

export function useIssuesTab({ t, active, getUiWorkspace, getWorkspaces }: IssuesTabProps) {
  const { toast, show, clear } = useToast()
  const [issues, setIssues] = React.useState<IssueRecord[] | null>(null)
  const [warnings, setWarnings] = React.useState<string[]>([])
  const [writeBlocked, setWriteBlocked] = React.useState(false)
  const [loading, setLoading] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [query, setQuery] = React.useState('')
  const [statusFilter, setStatusFilter] = React.useState<StatusFilter>('open')
  const [kindFilter, setKindFilter] = React.useState<KindFilter>('all')
  const [severityFilter, setSeverityFilter] = React.useState<SeverityFilter>('all')
  const [selectedId, setSelectedId] = React.useState<string | null>(null)
  const [narrowView, setNarrowView] = React.useState<'list' | 'detail'>('list')
  const narrow = useMediaQuery('(max-width: 980px)')
  const [checked, setChecked] = React.useState<ReadonlySet<string>>(new Set())
  const [bulkBusy, setBulkBusy] = React.useState(false)
  const [busyId, setBusyId] = React.useState<string | null>(null)

  const [templateUsed, setTemplateUsed] = React.useState(DEFAULT_ISSUE_PROMPT_TEMPLATE)

  const [handleOpen, setHandleOpen] = React.useState(false)
  const [pendingIssues, setPendingIssues] = React.useState<IssueRecord[]>([])
  const [extra, setExtra] = React.useState('')
  const [workspaceId, setWorkspaceId] = React.useState('')
  const [workspaceItems, setWorkspaceItems] = React.useState<readonly WorkspaceSummary[]>([])
  const [presets, setPresets] = React.useState<readonly { id: string; name?: string }[]>([])
  const [presetId, setPresetId] = React.useState('')
  const [workspaceState, setWorkspaceState] = React.useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [templateWarning, setTemplateWarning] = React.useState<string | null>(null)

  const applyResult = React.useCallback((next: IssueRecord[], nextCounts: IssueCounts) => {
    setIssues(next)
    setOpenIssueCount(nextCounts.open)
  }, [])

  const load = React.useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true)
      setError(null)
      try {
        const result = await fetchIssues(signal)
        applyResult(result.issues, result.counts)
        setWarnings(result.warnings)
        setWriteBlocked(result.writeBlocked === true)
      } catch (caught) {
        if (signal?.aborted === true) return
        setError(caught instanceof HostError ? caught.message : t('issues.error'))
      } finally {
        if (signal?.aborted !== true) setLoading(false)
      }
    },
    [applyResult, t],
  )

  React.useEffect(() => {
    if (!active || issues !== null) return
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [active, issues, load])

  React.useEffect(() => {
    if (!narrow) setNarrowView('list')
  }, [narrow])

  React.useEffect(() => {
    if (issues === null || selectedId === null) return
    if (!issues.some((issue) => issue.id === selectedId)) setSelectedId(null)
  }, [issues, selectedId])

  React.useEffect(() => {
    if (narrow && narrowView === 'detail' && selectedId === null) setNarrowView('list')
  }, [narrow, narrowView, selectedId])

  const needle = query.trim().toLowerCase()
  const filtered = React.useMemo(
    () =>
      (issues ?? [])
        .filter((issue) => {
          if (statusFilter !== 'all' && issue.status !== statusFilter) return false
          if (kindFilter !== 'all' && issue.target.kind !== kindFilter) return false
          if (severityFilter !== 'all' && issue.severity !== severityFilter) return false
          if (needle === '') return true
          return (
            issue.title.toLowerCase().includes(needle) ||
            issue.detail.toLowerCase().includes(needle) ||
            issue.target.name.toLowerCase().includes(needle)
          )
        })
        .sort((left, right) => {
          const byStatus = statusRank(left.status) - statusRank(right.status)
          if (byStatus !== 0) return byStatus
          const bySeverity = SEVERITY_RANK[right.severity] - SEVERITY_RANK[left.severity]
          if (bySeverity !== 0) return bySeverity
          return Date.parse(right.lastSeen) - Date.parse(left.lastSeen)
        }),
    [issues, kindFilter, needle, severityFilter, statusFilter],
  )

  const checkedIssues = React.useMemo(() => (issues ?? []).filter((issue) => checked.has(issue.id)), [checked, issues])
  const selected = React.useMemo(() => (issues ?? []).find((issue) => issue.id === selectedId), [issues, selectedId])
  const labels = React.useMemo(() => promptLabels(t), [t])
  const promptPreview = React.useMemo(
    () => renderIssuePrompt(templateUsed, pendingIssues, extra, labels),
    [extra, labels, pendingIssues, templateUsed],
  )

  const toggle = (id: string): void => {
    setChecked((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleAll = (): void => {
    if (filtered.length === 0) return
    const every = filtered.every((issue) => checked.has(issue.id))
    setChecked((previous) => {
      const next = new Set(previous)
      for (const issue of filtered) {
        if (every) next.delete(issue.id)
        else next.add(issue.id)
      }
      return next
    })
  }

  const selectIssue = (id: string): void => {
    setSelectedId(id)
    if (narrow) setNarrowView('detail')
  }

  const clearFilters = (): void => {
    setQuery('')
    setStatusFilter('all')
    setSeverityFilter('all')
    setKindFilter('all')
  }

  const copyOne = async (issue: IssueRecord): Promise<void> => {
    const ok = await copyText(markdownOf(issue, t))
    show(ok ? t('issues.copied') : t('common.copyFailed'), ok ? 'success' : 'error')
  }

  const copyChecked = async (): Promise<void> => {
    if (checkedIssues.length === 0) return
    const ok = await copyText(checkedIssues.map((issue) => markdownOf(issue, t)).join('\n\n---\n\n'))
    show(ok ? t('issues.copiedSelected') : t('common.copyFailed'), ok ? 'success' : 'error')
  }

  const refreshWorkspaces = React.useCallback((): void => {
    try {
      const snapshot = getWorkspaces?.()?.list.getSnapshot()
      if (snapshot === undefined) {
        setWorkspaceItems([])
        setWorkspaceState('idle')
        return
      }
      setWorkspaceItems(snapshot.items)
      setWorkspaceState(snapshot.state === 'error' ? 'error' : snapshot.state === 'loading' ? 'loading' : 'ready')
    } catch {
      setWorkspaceItems([])
      setWorkspaceState('error')
    }
  }, [getWorkspaces])

  React.useEffect(() => {
    if (!handleOpen) return
    let disposed = false
    let attempts = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = (): void => {
      if (disposed) return
      refreshWorkspaces()
      attempts += 1
      // The client service may mount a beat after the panel; retry briefly.
      if (attempts < 10) timer = setTimeout(tick, 200)
    }
    tick()
    let unsubscribe: (() => void) | undefined
    try {
      unsubscribe = getWorkspaces?.()?.list.subscribe?.(refreshWorkspaces)
    } catch {
      unsubscribe = undefined
    }
    return () => {
      disposed = true
      if (timer !== undefined) clearTimeout(timer)
      unsubscribe?.()
    }
  }, [getWorkspaces, handleOpen, refreshWorkspaces])

  const openHandle = (source: readonly IssueRecord[]): void => {
    const openIssues = source.filter((issue) => issue.status === 'open')
    if (openIssues.length === 0) {
      show(t('issues.handle.noOpen'), 'error')
      return
    }
    const limited = openIssues.slice(0, MAX_HANDLE_ISSUES)
    if (openIssues.length > MAX_HANDLE_ISSUES) {
      show(t('issues.handle.limited', { count: String(MAX_HANDLE_ISSUES) }), 'success')
    }
    setPendingIssues(limited)
    setExtra('')
    setWorkspaceId('')
    setPresetId('')
    setTemplateWarning(null)
    setHandleOpen(true)
    void fetchIssueSettings()
      .then((result) => {
        setTemplateUsed(result.promptTemplate)
      })
      .catch(() => {
        setTemplateUsed(DEFAULT_ISSUE_PROMPT_TEMPLATE)
        setTemplateWarning(t('issues.handle.templateFallback'))
      })
    void fetchPresets()
      .then((result) => setPresets(result.presets))
      .catch(() => setPresets([]))
  }

  const createSession = async (): Promise<void> => {
    const text = promptPreview.trim()
    if (text === '') return
    if (workspaceState === 'loading') {
      show(t('issues.handle.workspaceLoading'), 'error')
      return
    }
    // The workspace call returns void and reports failure asynchronously, so the
    // clipboard copy is the guaranteed fallback rather than a secondary path.
    const copied = await copyText(text)
    if (!copied) {
      show(t('common.copyFailed'), 'error')
      return
    }
    let opened = false
    try {
      const workspace = getUiWorkspace?.()
      if (workspace !== undefined) {
        workspace.startSession(workspaceId === '' ? undefined : workspaceId, {
          prompt: text,
          ...(presetId === '' ? {} : { agentPreset: presetId }),
          whenDraftExists: 'append',
        })
        opened = true
      }
    } catch {
      opened = false
    }
    setHandleOpen(false)
    // startSession is fire-and-forget; never claim the draft appeared.
    show(opened ? t('issues.sessionRequested') : t('issues.sessionCopied'), 'success')
  }

  const updateLocal = (updated: IssueRecord): void => {
    const next = (issues ?? []).map((candidate) => (candidate.id === updated.id ? updated : candidate))
    setIssues(next)
    setOpenIssueCount(recount(next).open)
  }

  const changeStatus = (issue: IssueRecord, status: IssueStatus): void => {
    setBusyId(issue.id)
    void setIssueStatus(issue.id, status)
      .then((updated) => {
        updateLocal(updated)
        show(t('issues.statusSaved'))
      })
      .catch((caught: unknown) => {
        show(caught instanceof HostError ? caught.message : t('issues.opFailed'), 'error')
      })
      .finally(() => setBusyId(null))
  }

  const changeSeverity = (issue: IssueRecord, severity: IssueSeverity): void => {
    setBusyId(issue.id)
    void setIssueSeverity(issue.id, severity)
      .then((updated) => {
        updateLocal(updated)
        show(t('issues.severitySaved'))
      })
      .catch((caught: unknown) => {
        show(caught instanceof HostError ? caught.message : t('issues.opFailed'), 'error')
      })
      .finally(() => setBusyId(null))
  }

  const changeKind = (issue: IssueRecord, kind: IssueTargetKind): void => {
    setBusyId(issue.id)
    void setIssueKind(issue.id, kind)
      .then((updated) => {
        updateLocal(updated)
        show(t('issues.kindSaved'))
      })
      .catch((caught: unknown) => {
        show(caught instanceof HostError ? caught.message : t('issues.opFailed'), 'error')
      })
      .finally(() => setBusyId(null))
  }

  const bulkStatus = async (status: IssueStatus): Promise<void> => {
    const targets = checkedIssues
    if (targets.length === 0 || bulkBusy || writeBlocked) return
    setBulkBusy(true)
    try {
      const result = await setIssueStatuses(
        targets.map((issue) => issue.id),
        status,
      )
      const ok = result.issues.length
      const failed = targets.length - ok
      await load()
      setChecked(new Set())
      show(
        failed === 0
          ? t('issues.bulkSaved', { count: String(ok) })
          : t('issues.bulkPartial', { ok: String(ok), fail: String(failed) }),
        failed === 0 ? 'success' : 'error',
      )
    } catch (caught) {
      show(caught instanceof HostError ? caught.message : t('issues.opFailed'), 'error')
    } finally {
      setBulkBusy(false)
    }
  }

  const allChecked = filtered.length > 0 && filtered.every((issue) => checked.has(issue.id))

  return {
    toast,
    clear,
    issues,
    warnings,
    writeBlocked,
    loading,
    error,
    query,
    setQuery,
    statusFilter,
    setStatusFilter,
    kindFilter,
    setKindFilter,
    severityFilter,
    setSeverityFilter,
    selectedId,
    narrowView,
    setNarrowView,
    narrow,
    checked,
    bulkBusy,
    busyId,
    handleOpen,
    setHandleOpen,
    pendingIssues,
    extra,
    setExtra,
    workspaceId,
    setWorkspaceId,
    workspaceItems,
    presets,
    presetId,
    setPresetId,
    workspaceState,
    templateWarning,
    filtered,
    checkedIssues,
    selected,
    promptPreview,
    toggle,
    toggleAll,
    selectIssue,
    clearFilters,
    copyOne,
    copyChecked,
    openHandle,
    createSession,
    changeStatus,
    changeSeverity,
    changeKind,
    bulkStatus,
    allChecked,
    load,
  }
}
