/**
 * Issues tab: what the Agent reported, and the human's triage surface.
 *
 * The Agent writes reports through the built-in MCP tool; this tab only reads
 * them and changes status/severity. Batch selection turns any issue into a
 * repair prompt rendered from the user-editable template, and the one-click
 * modal chooses a workspace and Agent preset before opening a session draft.
 */
import React from 'react'

import type {
  IssueCounts,
  IssueRecord,
  IssueSeverity,
  IssueStatus,
  IssueTarget,
  IssueTargetKind,
} from '../../shared/issues.js'
import { SEVERITY_RANK } from '../../shared/issues.js'
import {
  DEFAULT_ISSUE_PROMPT_TEMPLATE,
  MAX_HANDLE_ISSUES,
  MAX_ISSUE_PROMPT_TEMPLATE,
  renderIssuePrompt,
} from '../../shared/issue-prompt.js'
import type { IssuePromptLabels } from '../../shared/issue-prompt.js'
import type { Translator, UiWorkspaceFace, WorkspaceSummary, WorkspacesFace } from '../context.js'
import {
  HostError,
  fetchIssueCounts,
  fetchIssueSettings,
  fetchIssues,
  fetchPresets,
  saveIssueSettings,
  setIssueSeverity,
  setIssueStatus,
  setIssueStatuses,
} from '../api.js'
import { Button, Callout, EmptyState, Modal, Tag, ToastView, useToast } from './primitives.js'
import {
  AlertIcon,
  BookIcon,
  CopyIcon,
  PanelIcon,
  RefreshIcon,
  SearchIcon,
  SettingsIcon,
  SparkIcon,
  TerminalIcon,
  WrenchIcon,
} from './icons.js'
import { useMediaQuery } from './hooks.js'

/** Props for the issues tab. */
export interface IssuesTabProps {
  t: Translator
  /** Loads only when the tab is visible; hidden tabs keep their state. */
  active: boolean
  onCount?: (count: number) => void
  /** Resolved at click time so the tab works even if the workspace UI mounts later. */
  getUiWorkspace?: () => UiWorkspaceFace | undefined
  /** Resolved at click time so the workspace list is optional. */
  getWorkspaces?: () => WorkspacesFace | undefined
}

type StatusFilter = 'all' | IssueStatus
type KindFilter = 'all' | IssueTargetKind
type SeverityFilter = 'all' | IssueSeverity

/** Severity order used in the filter and labels. */
const SEVERITIES: readonly IssueSeverity[] = ['suggestion', 'normal', 'severe', 'blocking']

/** Recompute counts after one local status change. */
function recount(issues: readonly IssueRecord[]): IssueCounts {
  const counts: IssueCounts = { open: 0, resolved: 0, dismissed: 0, total: issues.length }
  for (const issue of issues) {
    if (issue.status === 'open') counts.open += 1
    else if (issue.status === 'resolved') counts.resolved += 1
    else counts.dismissed += 1
  }
  return counts
}

/** Indent a multi-line block so copied Markdown keeps its structure. */
function indent(text: string, prefix: string): string {
  return text
    .split('\n')
    .map((line) => `${prefix}${line}`)
    .join('\n')
}

/** Severity label. */
function severityLabel(severity: IssueSeverity, t: Translator): string {
  return t(`issues.severity.${severity}`)
}

/** Status label. */
function statusLabel(status: IssueStatus, t: Translator): string {
  if (status === 'open') return t('issues.status.open')
  if (status === 'resolved') return t('issues.status.resolved')
  return t('issues.status.dismissed')
}

/** Kind label. */
function kindLabel(kind: IssueTargetKind, t: Translator): string {
  if (kind === 'mcp') return t('issues.kind.mcp')
  if (kind === 'skill') return t('issues.kind.skill')
  if (kind === 'tool') return t('issues.kind.tool')
  return t('issues.kind.unbound')
}

/** Target label with a friendly environment fallback. */
function targetLabel(target: IssueTarget, t: Translator): string {
  if (target.kind === 'unbound') {
    if (target.name.trim() === '') return `${t('issues.kind.unbound')}: ${t('issues.target.runtime')}`
    return `${t('issues.target.unknown')}: ${target.name}`
  }
  if (target.kind === 'skill') return `skill:${target.name}`
  if (target.kind === 'tool') return `tool:${target.name}`
  return target.name
}

/** How the repair session should treat this kind of target. */
function handlingLabel(issue: IssueRecord, t: Translator): string {
  if (issue.target.kind === 'skill') {
    return issue.target.writable === true ? t('issues.handling.skillWritable') : t('issues.handling.skillReadonly')
  }
  if (issue.target.kind === 'mcp') return t('issues.handling.mcp')
  if (issue.target.kind === 'tool') return t('issues.handling.tool')
  return issue.target.name.trim() === '' ? t('issues.handling.env') : t('issues.handling.unknown')
}

/** The labels injected into the shared prompt renderer. */
function promptLabels(t: Translator): IssuePromptLabels {
  return {
    severity: (severity) => severityLabel(severity, t),
    target: (target) => targetLabel(target, t),
    handling: (issue) => handlingLabel(issue, t),
  }
}

/** Markdown for one report. */
function markdownOf(issue: IssueRecord, t: Translator): string {
  const lines = [
    `### ${issue.title}`,
    `- ${t('issues.md.id')}: ${issue.id}`,
    `- ${t('issues.md.target')}: ${targetLabel(issue.target, t)}`,
    `- ${t('issues.md.severity')}: ${severityLabel(issue.severity, t)}`,
    `- ${t('issues.md.status')}: ${statusLabel(issue.status, t)} · ${t('issues.md.count', { count: String(issue.count) })}`,
    `- ${t('issues.md.detail')}:`,
    indent(issue.detail, '  '),
  ]
  if (issue.evidence !== undefined) lines.push(`- ${t('issues.md.evidence')}:`, indent(issue.evidence, '  '))
  if (issue.target.path !== undefined) lines.push(`- ${t('issues.md.path')}: ${issue.target.path}`)
  lines.push(`- ${t('issues.md.handling')}: ${handlingLabel(issue, t)}`)
  return lines.join('\n')
}

/** Copy text to the clipboard; false lets the caller keep its own UI state. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/** Render the issue triage tab. */
export function IssuesTab({ t, active, onCount, getUiWorkspace, getWorkspaces }: IssuesTabProps): React.JSX.Element {
  const { toast, show, clear } = useToast()
  const [issues, setIssues] = React.useState<IssueRecord[] | null>(null)
  const [counts, setCounts] = React.useState<IssueCounts>({ open: 0, resolved: 0, dismissed: 0, total: 0 })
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

  const [settingsOpen, setSettingsOpen] = React.useState(false)
  const [templateDraft, setTemplateDraft] = React.useState(DEFAULT_ISSUE_PROMPT_TEMPLATE)
  const [defaultTemplate, setDefaultTemplate] = React.useState(DEFAULT_ISSUE_PROMPT_TEMPLATE)
  const [templateUsed, setTemplateUsed] = React.useState(DEFAULT_ISSUE_PROMPT_TEMPLATE)
  const [settingsWarnings, setSettingsWarnings] = React.useState<string[]>([])
  const [settingsLoading, setSettingsLoading] = React.useState(false)
  const [settingsError, setSettingsError] = React.useState<string | null>(null)
  const [settingsSaving, setSettingsSaving] = React.useState(false)

  const [handleOpen, setHandleOpen] = React.useState(false)
  const [pendingIssues, setPendingIssues] = React.useState<IssueRecord[]>([])
  const [extra, setExtra] = React.useState('')
  const [workspaceId, setWorkspaceId] = React.useState('')
  const [workspaceItems, setWorkspaceItems] = React.useState<readonly WorkspaceSummary[]>([])
  const [presets, setPresets] = React.useState<readonly { id: string; name?: string }[]>([])
  const [presetId, setPresetId] = React.useState('')
  const [workspaceState, setWorkspaceState] = React.useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [templateWarning, setTemplateWarning] = React.useState<string | null>(null)

  // Counts and the full list may race; only a mount-time counts answer may win.
  const issuesRef = React.useRef<IssueRecord[] | null>(null)
  React.useEffect(() => {
    issuesRef.current = issues
  }, [issues])

  const applyResult = React.useCallback((next: IssueRecord[], nextCounts: IssueCounts) => {
    // Update the guard synchronously: a slow counts response must not overwrite
    // the count that the just-applied list already established.
    issuesRef.current = next
    setIssues(next)
    setCounts(nextCounts)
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

  // The tab badge should be right before the user opens this tab: fetch only
  // the small counts document, not the full report list.
  React.useEffect(() => {
    const controller = new AbortController()
    void fetchIssueCounts(controller.signal)
      .then((next) => {
        if (issuesRef.current === null) onCount?.(next.open)
      })
      .catch(() => undefined)
    return () => controller.abort()
  }, [onCount])

  React.useEffect(() => {
    onCount?.(counts.open)
  }, [counts.open, onCount])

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
  const statusRank = (status: IssueStatus): number => (status === 'open' ? 0 : status === 'resolved' ? 1 : 2)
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

  const openSettings = (): void => {
    setSettingsOpen(true)
    setSettingsLoading(true)
    setSettingsError(null)
    setSettingsWarnings([])
    void fetchIssueSettings()
      .then((result) => {
        setTemplateDraft(result.promptTemplate)
        setTemplateUsed(result.promptTemplate)
        setDefaultTemplate(result.defaultTemplate)
        setSettingsWarnings(result.warnings)
      })
      .catch((caught: unknown) => {
        setSettingsError(caught instanceof HostError ? caught.message : t('issues.opFailed'))
      })
      .finally(() => setSettingsLoading(false))
  }

  const saveTemplate = async (): Promise<void> => {
    if (settingsLoading || settingsError !== null) return
    setSettingsSaving(true)
    try {
      const saved = await saveIssueSettings(templateDraft)
      setTemplateUsed(saved)
      setSettingsOpen(false)
      show(t('issues.settings.saved'))
    } catch (caught) {
      show(caught instanceof HostError ? caught.message : t('issues.opFailed'), 'error')
    } finally {
      setSettingsSaving(false)
    }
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
        setDefaultTemplate(result.defaultTemplate)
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
    setCounts(recount(next))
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

  return (
    <div className="tm-tabBody">
      {error !== null ? (
        <Callout tone="error" title={t('issues.errorTitle')}>
          {error}
        </Callout>
      ) : null}
      {warnings.length > 0 ? (
        <Callout tone="warn" title={t('issues.warningsTitle')}>
          {warnings.join('；')}
        </Callout>
      ) : null}
      {writeBlocked ? (
        <Callout tone="error" title={t('issues.writeBlockedTitle')}>
          {t('issues.writeBlocked')}
        </Callout>
      ) : null}

      <div className="tm-issueToolbar">
        <div className="tm-search tm-issueSearch">
          <SearchIcon size={15} className="tm-searchIcon" />
          <input
            className="tm-searchInput"
            value={query}
            placeholder={t('issues.search')}
            onChange={(event) => setQuery(event.target.value)}
            aria-label={t('issues.search')}
          />
        </div>
        <div className="tm-issueFilters">
          <select
            className="tm-input tm-issueFilter"
            value={statusFilter}
            aria-label={t('issues.filter.status')}
            onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}
          >
            <option value="all">{t('issues.filter.allStatus')}</option>
            <option value="open">{t('issues.status.open')}</option>
            <option value="resolved">{t('issues.status.resolved')}</option>
            <option value="dismissed">{t('issues.status.dismissed')}</option>
          </select>
          <select
            className="tm-input tm-issueFilter"
            value={severityFilter}
            aria-label={t('issues.filter.severity')}
            onChange={(event) => setSeverityFilter(event.target.value as SeverityFilter)}
          >
            <option value="all">{t('issues.filter.allSeverities')}</option>
            {SEVERITIES.map((severity) => (
              <option key={severity} value={severity}>
                {severityLabel(severity, t)}
              </option>
            ))}
          </select>
          <select
            className="tm-input tm-issueFilter"
            value={kindFilter}
            aria-label={t('issues.filter.kind')}
            onChange={(event) => setKindFilter(event.target.value as KindFilter)}
          >
            <option value="all">{t('issues.filter.allKinds')}</option>
            <option value="mcp">{t('issues.kind.mcp')}</option>
            <option value="skill">{t('issues.kind.skill')}</option>
            <option value="tool">{t('issues.kind.tool')}</option>
            <option value="unbound">{t('issues.kind.unbound')}</option>
          </select>
        </div>
      </div>

      {checkedIssues.length > 0 ? (
        <div className="tm-batchBar tm-issueBatchBar">
          <span className="tm-issueBatchCount">{t('issues.selected', { count: String(checkedIssues.length) })}</span>
          <span className="tm-batchHint">{t('issues.handleCount', { count: String(checkedIssues.length) })}</span>
          <span className="tm-toolbarGrow" />
          <Button variant="secondary" size="sm" icon={<CopyIcon size={14} />} onClick={() => void copyChecked()}>
            {t('issues.copySelected')}
          </Button>
          <Button variant="ghost" size="sm" disabled={bulkBusy} onClick={() => void bulkStatus('resolved')}>
            {t('issues.bulkResolve')}
          </Button>
          <Button variant="ghost" size="sm" disabled={bulkBusy} onClick={() => void bulkStatus('dismissed')}>
            {t('issues.bulkDismiss')}
          </Button>
          <Button variant="primary" size="sm" disabled={bulkBusy} onClick={() => openHandle(checkedIssues)}>
            {t('issues.bulkHandle', { count: String(checkedIssues.length) })}
          </Button>
        </div>
      ) : null}

      <div
        className="tm-split tm-issuesSplit"
        data-narrow={narrow ? 'true' : 'false'}
        data-view={narrow ? narrowView : 'split'}
      >
        <aside className="tm-card tm-listCard tm-issueListCard">
          <div className="tm-listHead tm-issueListHead">
            <span className="tm-listTitle">{t('issues.listTitle')}</span>
            <span className="tm-listCount">{loading && issues === null ? '…' : filtered.length}</span>
            <span className="tm-toolbarGrow" />
            <input
              type="checkbox"
              className="tm-check tm-issueSelectAll"
              checked={allChecked}
              disabled={filtered.length === 0}
              aria-label={t('issues.selectAll')}
              title={t('issues.selectAll')}
              onChange={toggleAll}
            />
            <Button
              variant="ghost"
              size="sm"
              className="tm-iconBtn"
              aria-label={t('common.refresh')}
              title={t('common.refresh')}
              disabled={loading}
              onClick={() => {
                void load()
              }}
            >
              <RefreshIcon size={14} />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="tm-iconBtn"
              aria-label={t('issues.settings.title')}
              title={t('issues.settings.title')}
              onClick={openSettings}
            >
              <SettingsIcon size={14} />
            </Button>
          </div>
          {loading && issues === null ? (
            <div className="tm-issueListBody">
              <div className="tm-skeletonList">
                {[0, 1, 2, 3, 4].map((index) => (
                  <div className="tm-skeletonRow" key={index} />
                ))}
              </div>
            </div>
          ) : filtered.length === 0 ? (
            <div className="tm-issueListBody tm-issueListBody--empty">
              <EmptyState
                icon={<AlertIcon size={22} />}
                title={issues !== null && issues.length > 0 ? t('common.noMatch') : t('issues.emptyList')}
                hint={issues !== null && issues.length > 0 ? undefined : t('issues.emptyHint')}
                action={
                  issues !== null && issues.length > 0 ? (
                    <Button variant="ghost" size="sm" onClick={clearFilters}>
                      {t('issues.clearFilters')}
                    </Button>
                  ) : undefined
                }
              />
            </div>
          ) : (
            <div className="tm-issueList">
              {filtered.map((issue) => (
                <IssueRow
                  key={issue.id}
                  t={t}
                  issue={issue}
                  checked={checked.has(issue.id)}
                  selected={selectedId === issue.id}
                  onSelect={() => selectIssue(issue.id)}
                  onToggleCheck={() => toggle(issue.id)}
                />
              ))}
            </div>
          )}
        </aside>

        <section className="tm-card tm-detailCard tm-issueDetailCard">
          {narrow ? (
            <div className="tm-narrowBar">
              <Button variant="ghost" size="sm" icon={<PanelIcon size={14} />} onClick={() => setNarrowView('list')}>
                {t('issues.backToList')}
              </Button>
            </div>
          ) : null}
          {selected === undefined ? (
            loading && issues === null ? (
              <div className="tm-issueDetailLoad" aria-hidden="true">
                {[0, 1, 2].map((index) => (
                  <div className="tm-skeletonRow" key={index} />
                ))}
              </div>
            ) : (
              <EmptyState icon={<AlertIcon size={22} />} title={t('issues.emptyTitle')} hint={t('issues.emptyHint')} />
            )
          ) : (
            <IssueDetail
              t={t}
              issue={selected}
              busy={busyId === selected.id}
              writeBlocked={writeBlocked}
              inFilter={filtered.some((issue) => issue.id === selected.id)}
              onClearFilters={clearFilters}
              onCopy={() => void copyOne(selected)}
              onHandle={() => openHandle([selected])}
              onStatus={(status) => changeStatus(selected, status)}
              onSeverity={(severity) => changeSeverity(selected, severity)}
            />
          )}
        </section>
      </div>

      {settingsOpen ? (
        <Modal
          title={t('issues.settings.title')}
          subtitle={t('issues.settings.subtitle')}
          width={760}
          onClose={() => setSettingsOpen(false)}
          footer={
            <>
              <Button
                variant="ghost"
                size="sm"
                disabled={settingsLoading || settingsError !== null}
                onClick={() => setTemplateDraft(defaultTemplate)}
              >
                {t('issues.settings.reset')}
              </Button>
              <span className="tm-toolbarGrow" />
              <Button variant="ghost" size="sm" onClick={() => setSettingsOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={settingsSaving || settingsLoading || settingsError !== null}
                onClick={() => void saveTemplate()}
              >
                {settingsSaving ? t('common.saving') : t('common.saveChanges')}
              </Button>
            </>
          }
        >
          {settingsLoading ? (
            <Callout tone="info" title={t('issues.settings.loading')}>
              {t('issues.settings.loading')}
            </Callout>
          ) : null}
          {settingsError !== null ? (
            <Callout tone="error" title={t('issues.settings.loadFailed')}>
              {settingsError}
              <Button variant="ghost" size="sm" onClick={openSettings}>
                {t('issues.settings.retry')}
              </Button>
            </Callout>
          ) : null}
          {settingsWarnings.length > 0 ? (
            <Callout tone="warn" title={t('issues.settings.warnings')}>
              {settingsWarnings.join('；')}
            </Callout>
          ) : null}
          <p className="tm-fieldHint">{t('issues.settings.hint')}</p>
          <textarea
            className="tm-input tm-textarea tm-templateTextarea"
            value={templateDraft}
            disabled={settingsLoading || settingsError !== null}
            onChange={(event) => setTemplateDraft(event.target.value)}
            spellCheck={false}
            aria-label={t('issues.settings.title')}
          />
          <p className="tm-fieldHint">
            {t('issues.settings.placeholders')} · {templateDraft.length}/{MAX_ISSUE_PROMPT_TEMPLATE}
          </p>
        </Modal>
      ) : null}

      {handleOpen ? (
        <Modal
          title={t('issues.handle.title')}
          subtitle={t('issues.handle.subtitle', { count: String(pendingIssues.length) })}
          width={820}
          onClose={() => setHandleOpen(false)}
          footer={
            <>
              <Button variant="ghost" size="sm" onClick={() => setHandleOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={workspaceState === 'loading' || pendingIssues.length === 0}
                onClick={() => void createSession()}
              >
                {t('issues.handle.create')}
              </Button>
            </>
          }
        >
          <div className="tm-handleFields">
            <label className="tm-field">
              <span className="tm-fieldLabel">{t('issues.handle.workspace')}</span>
              <select className="tm-input" value={workspaceId} onChange={(event) => setWorkspaceId(event.target.value)}>
                <option value="">{t('issues.handle.currentWorkspace')}</option>
                {workspaceItems.map((workspace) => (
                  <option key={workspace.workspaceId} value={workspace.workspaceId}>
                    {workspace.title} — {workspace.path}
                  </option>
                ))}
              </select>
              {workspaceState === 'loading' ? (
                <span className="tm-fieldHint">{t('issues.handle.workspaceLoading')}</span>
              ) : workspaceState === 'error' ? (
                <span className="tm-fieldHint">{t('issues.handle.workspaceError')}</span>
              ) : workspaceState === 'ready' && workspaceItems.length === 0 ? (
                <span className="tm-fieldHint">{t('issues.handle.workspaceEmpty')}</span>
              ) : workspaceState === 'idle' ? (
                <span className="tm-fieldHint">{t('issues.handle.workspaceUnavailable')}</span>
              ) : null}
            </label>
            <label className="tm-field">
              <span className="tm-fieldLabel">{t('issues.handle.preset')}</span>
              <select className="tm-input" value={presetId} onChange={(event) => setPresetId(event.target.value)}>
                <option value="">{t('issues.handle.defaultPreset')}</option>
                {presets.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.name ?? preset.id}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="tm-field">
            <span className="tm-fieldLabel">{t('issues.handle.extra')}</span>
            <textarea
              className="tm-input tm-textarea tm-handleExtra"
              value={extra}
              onChange={(event) => setExtra(event.target.value)}
              placeholder={t('issues.handle.extraPlaceholder')}
              aria-label={t('issues.handle.extra')}
            />
          </label>
          {templateWarning !== null ? (
            <Callout tone="warn" title={t('issues.handle.templateFallback')}>
              {templateWarning}
            </Callout>
          ) : null}
          <p className="tm-fieldHint">{t('issues.handle.templateHint')}</p>
          <pre className="tm-pre tm-promptPreview">{promptPreview}</pre>
        </Modal>
      ) : null}

      {toast === null ? null : <ToastView toast={toast} onClose={clear} />}
    </div>
  )
}

/** Compact date for the "last seen" list rows. */
function shortTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString(undefined, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

/** Kind glyph shared by list rows and the detail pane. */
function TargetIcon({ kind, size = 13 }: { kind: IssueTargetKind; size?: number }): React.JSX.Element {
  if (kind === 'skill') return <BookIcon size={size} />
  if (kind === 'mcp') return <TerminalIcon size={size} />
  if (kind === 'tool') return <WrenchIcon size={size} />
  return <AlertIcon size={size} />
}

/** Props for one issue list row. */
interface IssueRowProps {
  t: Translator
  issue: IssueRecord
  checked: boolean
  selected: boolean
  onSelect: () => void
  onToggleCheck: () => void
}

/** One issue list card: title, target, status tags, count and last seen. */
function IssueRow({ t, issue, checked, selected, onSelect, onToggleCheck }: IssueRowProps): React.JSX.Element {
  return (
    <div
      className="tm-issueItem"
      data-selected={selected}
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onSelect()
        }
      }}
    >
      <div className="tm-issueItemTop">
        <span className="tm-issueItemTitle">{issue.title}</span>
        <span className="tm-rowCheck">
          <input
            type="checkbox"
            className="tm-check"
            checked={checked}
            aria-label={t('issues.selectOne', { title: issue.title })}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
            onChange={onToggleCheck}
          />
        </span>
      </div>
      <div
        className="tm-issueItemTarget"
        title={`${kindLabel(issue.target.kind, t)} · ${targetLabel(issue.target, t)}`}
      >
        <TargetIcon kind={issue.target.kind} />
        <span>{targetLabel(issue.target, t)}</span>
      </div>
      <div className="tm-issueItemMeta">
        <Tag tone={issue.status === 'open' ? 'warn' : issue.status === 'resolved' ? 'ok' : 'neutral'}>
          {statusLabel(issue.status, t)}
        </Tag>
        <Tag tone={issue.severity === 'blocking' ? 'danger' : issue.severity === 'severe' ? 'warn' : 'quiet'}>
          {severityLabel(issue.severity, t)}
        </Tag>
        <span className="tm-issueItemCount">{t('issues.hitCount', { count: String(issue.count) })}</span>
        <span className="tm-issueItemTime" title={new Date(issue.lastSeen).toLocaleString()}>
          {shortTime(issue.lastSeen)}
        </span>
      </div>
    </div>
  )
}

/** Props for the issue detail pane. */
interface IssueDetailProps {
  t: Translator
  issue: IssueRecord
  busy: boolean
  writeBlocked: boolean
  inFilter: boolean
  onClearFilters: () => void
  onCopy: () => void
  onHandle: () => void
  onStatus: (status: IssueStatus) => void
  onSeverity: (severity: IssueSeverity) => void
}

/** Full issue report with triage actions, metadata, and detail/evidence blocks. */
function IssueDetail({
  t,
  issue,
  busy,
  writeBlocked,
  inFilter,
  onClearFilters,
  onCopy,
  onHandle,
  onStatus,
  onSeverity,
}: IssueDetailProps): React.JSX.Element {
  const locked = busy || writeBlocked
  return (
    <div className="tm-detailScroll tm-issueDetailScroll">
      {inFilter ? null : (
        <div className="tm-issueFilterNotice" role="status">
          <AlertIcon size={14} />
          <span>{t('issues.outsideFilter')}</span>
          <Button variant="ghost" size="sm" onClick={onClearFilters}>
            {t('issues.clearFilters')}
          </Button>
        </div>
      )}
      <div className="tm-issueDetailHead">
        <div className="tm-detailTitleRow">
          <div className="tm-detailMark tm-issueMark">
            <AlertIcon size={18} />
          </div>
          <div className="tm-detailTitleText tm-issueTitleText">
            <h2>{issue.title}</h2>
            <p
              className="tm-issueTarget"
              title={`${kindLabel(issue.target.kind, t)} · ${targetLabel(issue.target, t)}`}
            >
              <TargetIcon kind={issue.target.kind} size={12} />
              <span>{targetLabel(issue.target, t)}</span>
            </p>
            <div className="tm-detailTags">
              <Tag tone={issue.status === 'open' ? 'warn' : issue.status === 'resolved' ? 'ok' : 'neutral'}>
                {statusLabel(issue.status, t)}
              </Tag>
              <Tag tone={issue.severity === 'blocking' ? 'danger' : issue.severity === 'severe' ? 'warn' : 'quiet'}>
                {severityLabel(issue.severity, t)}
              </Tag>
              <Tag tone="quiet">{kindLabel(issue.target.kind, t)}</Tag>
              <Tag tone="quiet">{t('issues.hitCount', { count: String(issue.count) })}</Tag>
            </div>
          </div>
        </div>
        <div className="tm-issueActionRow">
          <label className="tm-inlineField tm-issueSeverity">
            <span>{t('issues.severityLabel')}</span>
            <select
              className="tm-input tm-issueFilter"
              value={issue.severity}
              disabled={locked}
              aria-label={t('issues.severityLabel')}
              onChange={(event) => onSeverity(event.target.value as IssueSeverity)}
            >
              {SEVERITIES.map((severity) => (
                <option key={severity} value={severity}>
                  {severityLabel(severity, t)}
                </option>
              ))}
            </select>
          </label>
          <div className="tm-issueActions">
            <Button variant="ghost" size="sm" icon={<CopyIcon size={14} />} onClick={onCopy}>
              {t('issues.copy')}
            </Button>
            {issue.status === 'open' ? (
              <>
                <Button variant="secondary" size="sm" disabled={locked} onClick={() => onStatus('resolved')}>
                  {t('issues.markResolved')}
                </Button>
                <Button variant="ghost" size="sm" disabled={locked} onClick={() => onStatus('dismissed')}>
                  {t('issues.markDismissed')}
                </Button>
                <Button variant="primary" size="sm" icon={<SparkIcon size={13} />} onClick={onHandle}>
                  {t('issues.handleOne')}
                </Button>
              </>
            ) : (
              <Button variant="secondary" size="sm" disabled={locked} onClick={() => onStatus('open')}>
                {t('issues.reopen')}
              </Button>
            )}
          </div>
        </div>
      </div>
      <div className="tm-issueMetaGrid">
        <div className="tm-issueMetaCell">
          <span className="tm-issueMetaLabel">{t('issues.firstSeen')}</span>
          <span>{new Date(issue.firstSeen).toLocaleString()}</span>
        </div>
        <div className="tm-issueMetaCell">
          <span className="tm-issueMetaLabel">{t('issues.lastSeen')}</span>
          <span>{new Date(issue.lastSeen).toLocaleString()}</span>
        </div>
        <div className="tm-issueMetaCell tm-issueMetaCell--wide">
          <span className="tm-issueMetaLabel">ID</span>
          <code>{issue.id}</code>
        </div>
      </div>
      {issue.target.path !== undefined ? (
        <section className="tm-issueSection">
          <h3 className="tm-issueSectionTitle">{t('issues.path')}</h3>
          <pre className="tm-pre tm-issuePath">{issue.target.path}</pre>
        </section>
      ) : null}
      <section className="tm-issueSection">
        <h3 className="tm-issueSectionTitle">{t('issues.detail')}</h3>
        <pre className="tm-pre tm-issueText tm-issueBlock">{issue.detail}</pre>
      </section>
      {issue.evidence !== undefined ? (
        <section className="tm-issueSection">
          <h3 className="tm-issueSectionTitle">{t('issues.evidence')}</h3>
          <pre className="tm-pre tm-issueText tm-issueBlock">{issue.evidence}</pre>
        </section>
      ) : null}
      {issue.reopenedAt !== undefined ? (
        <p className="tm-fieldHint">{t('issues.reopenedAt', { time: new Date(issue.reopenedAt).toLocaleString() })}</p>
      ) : null}
    </div>
  )
}
