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
  ChevronRightIcon,
  CopyIcon,
  RefreshIcon,
  SearchIcon,
  SettingsIcon,
  SparkIcon,
  TerminalIcon,
  WrenchIcon,
} from './icons.js'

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

/** Short one-line clip for a list row. */
function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`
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
  const [expandedId, setExpandedId] = React.useState<string | null>(null)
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

      <div className="tm-toolbar">
        <div className="tm-search">
          <SearchIcon size={15} className="tm-searchIcon" />
          <input
            className="tm-searchInput"
            value={query}
            placeholder={t('issues.search')}
            onChange={(event) => setQuery(event.target.value)}
            aria-label={t('issues.search')}
          />
        </div>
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
        <span className="tm-toolbarGrow" />
        <Button variant="ghost" size="sm" aria-label={t('issues.settings.title')} onClick={openSettings}>
          <SettingsIcon size={14} />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          aria-label={t('common.refresh')}
          disabled={loading}
          onClick={() => {
            void load()
          }}
        >
          <RefreshIcon size={14} />
        </Button>
      </div>

      {checkedIssues.length > 0 ? (
        <div className="tm-batchBar">
          <label className="tm-checkLabel">
            <input type="checkbox" checked={allChecked} onChange={toggleAll} aria-label={t('issues.selectAll')} />
            <span>{t('issues.selected', { count: String(checkedIssues.length) })}</span>
          </label>
          <span className="tm-batchHint">{t('issues.handleCount', { count: String(checkedIssues.length) })}</span>
          <span className="tm-toolbarGrow" />
          <Button variant="secondary" size="sm" icon={<CopyIcon size={14} />} onClick={() => void copyChecked()}>
            {t('issues.copySelected')}
          </Button>
          <Button variant="ghost" size="sm" disabled={bulkBusy} onClick={() => void bulkStatus('resolved')}>
            {t('issues.markResolved')}
          </Button>
          <Button variant="ghost" size="sm" disabled={bulkBusy} onClick={() => void bulkStatus('dismissed')}>
            {t('issues.markDismissed')}
          </Button>
          <Button variant="primary" size="sm" disabled={bulkBusy} onClick={() => openHandle(checkedIssues)}>
            {t('issues.fixSelected')}
          </Button>
        </div>
      ) : null}

      <div className="tm-issueTableWrap">
        {loading && issues === null ? (
          <div className="tm-skeletonList">
            {[0, 1, 2, 3, 4].map((index) => (
              <div className="tm-skeletonRow" key={index} />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<AlertIcon size={22} />}
            title={needle === '' ? t('issues.emptyList') : t('common.noMatch')}
            hint={t('issues.emptyHint')}
          />
        ) : (
          <>
            <div className="tm-issueTableHead">
              <span>
                <input
                  type="checkbox"
                  className="tm-check"
                  checked={allChecked}
                  disabled={filtered.length === 0}
                  aria-label={t('issues.selectAll')}
                  onChange={toggleAll}
                />
              </span>
              <span />
              <span>{t('issues.col.title')}</span>
              <span className="tm-colKind">{t('issues.col.kind')}</span>
              <span className="tm-colSeverity">{t('issues.col.severity')}</span>
              <span className="tm-colStatus">{t('issues.col.status')}</span>
              <span className="tm-colCount">{t('issues.col.count')}</span>
              <span className="tm-colTime">{t('issues.col.time')}</span>
              <span className="tm-colActions">{t('issues.col.actions')}</span>
            </div>
            {filtered.map((issue) => (
              <IssueRow
                key={issue.id}
                t={t}
                issue={issue}
                checked={checked.has(issue.id)}
                expanded={expandedId === issue.id}
                busy={busyId === issue.id}
                writeBlocked={writeBlocked}
                onToggleCheck={() => toggle(issue.id)}
                onToggleExpand={() => setExpandedId((previous) => (previous === issue.id ? null : issue.id))}
                onCopy={() => void copyOne(issue)}
                onHandle={() => openHandle([issue])}
                onStatus={(status) => changeStatus(issue, status)}
                onSeverity={(severity) => changeSeverity(issue, severity)}
              />
            ))}
          </>
        )}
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

/** Compact date for the "last seen" table column. */
function shortTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString(undefined, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

/** Props for one expandable issue table row. */
interface IssueRowProps {
  t: Translator
  issue: IssueRecord
  checked: boolean
  expanded: boolean
  busy: boolean
  writeBlocked: boolean
  onToggleCheck: () => void
  onToggleExpand: () => void
  onCopy: () => void
  onHandle: () => void
  onStatus: (status: IssueStatus) => void
  onSeverity: (severity: IssueSeverity) => void
}

/** One issue row: summary cells plus an expandable detail drawer. */
function IssueRow({
  t,
  issue,
  checked,
  expanded,
  busy,
  writeBlocked,
  onToggleCheck,
  onToggleExpand,
  onCopy,
  onHandle,
  onStatus,
  onSeverity,
}: IssueRowProps): React.JSX.Element {
  return (
    <>
      <div
        className="tm-issueRow"
        data-open={expanded}
        role="button"
        tabIndex={0}
        onClick={onToggleExpand}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            onToggleExpand()
          }
        }}
      >
        <span className="tm-rowCheck">
          <input
            type="checkbox"
            className="tm-check"
            checked={checked}
            aria-label={t('issues.selectOne', { title: issue.title })}
            onClick={(event) => event.stopPropagation()}
            onChange={onToggleCheck}
          />
        </span>
        <button
          type="button"
          className="tm-devTableToggle"
          aria-expanded={expanded}
          aria-label={t('issues.expand', { title: issue.title })}
          onClick={(event) => {
            event.stopPropagation()
            onToggleExpand()
          }}
        >
          <ChevronRightIcon size={14} className="tm-devChevron" />
        </button>
        <span className="tm-rowTitleCell">
          <span className="tm-rowTitleText">{issue.title}</span>
          <span className="tm-rowTitleSub">{clip(targetLabel(issue.target, t), 90)}</span>
        </span>
        <span className="tm-rowKindCell">
          {issue.target.kind === 'skill' ? (
            <BookIcon size={14} />
          ) : issue.target.kind === 'mcp' ? (
            <TerminalIcon size={14} />
          ) : issue.target.kind === 'tool' ? (
            <WrenchIcon size={14} />
          ) : (
            <AlertIcon size={14} />
          )}
          {kindLabel(issue.target.kind, t)}
        </span>
        <span className="tm-rowSeverityCell">
          <Tag tone={issue.severity === 'blocking' ? 'danger' : issue.severity === 'severe' ? 'warn' : 'quiet'}>
            {severityLabel(issue.severity, t)}
          </Tag>
        </span>
        <span className="tm-rowStatusCell">
          <Tag tone={issue.status === 'open' ? 'warn' : issue.status === 'resolved' ? 'ok' : 'neutral'}>
            {statusLabel(issue.status, t)}
          </Tag>
        </span>
        <span className="tm-rowCountCell">
          <span className="tm-badgeCount" title={t('issues.hitCount', { count: String(issue.count) })}>
            {issue.count}
          </span>
        </span>
        <span className="tm-rowTimeCell" title={new Date(issue.lastSeen).toLocaleString()}>
          {shortTime(issue.lastSeen)}
        </span>
        <span className="tm-rowActionCell">
          <button
            type="button"
            className="tm-iconBtn"
            title={t('issues.copy')}
            aria-label={t('issues.copy')}
            onClick={(event) => {
              event.stopPropagation()
              onCopy()
            }}
          >
            <CopyIcon size={14} />
          </button>
          <button
            type="button"
            className="tm-iconBtn tm-rowActionAi"
            title={t('issues.handleOne')}
            aria-label={t('issues.handleOne')}
            onClick={(event) => {
              event.stopPropagation()
              onHandle()
            }}
          >
            <SparkIcon size={14} />
          </button>
        </span>
      </div>
      {expanded ? (
        <div className="tm-issueExpand">
          <div className="tm-issueMeta">
            <label className="tm-inlineField">
              <span>{t('issues.severityLabel')}</span>
              <select
                className="tm-input tm-issueFilter"
                value={issue.severity}
                disabled={busy || writeBlocked}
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
            <span>
              {t('issues.firstSeen')}: {new Date(issue.firstSeen).toLocaleString()}
            </span>
            <span>
              {t('issues.lastSeen')}: {new Date(issue.lastSeen).toLocaleString()}
            </span>
            <span>
              ID: <code>{issue.id}</code>
            </span>
          </div>
          <div className="tm-issueExpandActions">
            {issue.status === 'open' ? (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy || writeBlocked}
                  onClick={() => onStatus('resolved')}
                >
                  {t('issues.markResolved')}
                </Button>
                <Button variant="ghost" size="sm" disabled={busy || writeBlocked} onClick={() => onStatus('dismissed')}>
                  {t('issues.markDismissed')}
                </Button>
              </>
            ) : (
              <Button variant="secondary" size="sm" disabled={busy || writeBlocked} onClick={() => onStatus('open')}>
                {t('issues.reopen')}
              </Button>
            )}
            <Button variant="primary" size="sm" icon={<SparkIcon size={13} />} onClick={onHandle}>
              {t('issues.handleOne')}
            </Button>
          </div>
          {issue.target.path !== undefined ? (
            <section className="tm-toolSection">
              <h3 className="tm-toolSectionTitle">{t('issues.path')}</h3>
              <pre className="tm-pre">{issue.target.path}</pre>
            </section>
          ) : null}
          <section className="tm-toolSection">
            <h3 className="tm-toolSectionTitle">{t('issues.detail')}</h3>
            <pre className="tm-pre tm-issueText">{issue.detail}</pre>
          </section>
          {issue.evidence !== undefined ? (
            <section className="tm-toolSection">
              <h3 className="tm-toolSectionTitle">{t('issues.evidence')}</h3>
              <pre className="tm-pre tm-issueText">{issue.evidence}</pre>
            </section>
          ) : null}
          {issue.reopenedAt !== undefined ? (
            <p className="tm-fieldHint">
              {t('issues.reopenedAt', { time: new Date(issue.reopenedAt).toLocaleString() })}
            </p>
          ) : null}
        </div>
      ) : null}
    </>
  )
}
