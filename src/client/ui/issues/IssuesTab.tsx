/**
 * Issues tab: what the Agent reported, and the human's triage surface.
 *
 * The Agent writes reports through the built-in MCP tool; this tab only reads
 * them and changes status/severity/kind. Batch selection turns any issue into a
 * repair prompt rendered from the user-editable template, and the one-click
 * modal chooses a workspace and Agent preset before opening a session draft.
 */
import React from 'react'

import { SEVERITIES, severityLabel } from './helpers.ts'
import type { KindFilter, SeverityFilter, StatusFilter } from './helpers.ts'
import { useIssuesTab } from './useIssuesTab.ts'
import type { IssuesTabProps } from './useIssuesTab.ts'
import { IssueRow } from './IssueRow.tsx'
import { IssueDetail } from './IssueDetail.tsx'
import { Button, Callout, EmptyState, Modal, ToastView } from '../primitives.tsx'
import { AlertIcon, CopyIcon, PanelIcon, RefreshIcon, SearchIcon } from '../icons.tsx'

export type { IssuesTabProps } from './useIssuesTab.ts'

/** Render the issue triage tab. */
export function IssuesTab({ t, active, getUiWorkspace, getWorkspaces }: IssuesTabProps): React.JSX.Element {
  const {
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
  } = useIssuesTab({ t, active, getUiWorkspace, getWorkspaces })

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
            <option value="archived">{t('issues.status.archived')}</option>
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
          <Button
            variant="secondary"
            size="sm"
            className="tm-iconButton"
            icon={<CopyIcon size={14} />}
            aria-label={t('issues.copySelected')}
            title={t('issues.copySelected')}
            onClick={() => void copyChecked()}
          />
          <Button variant="secondary" size="sm" disabled={bulkBusy} onClick={() => void bulkStatus('resolved')}>
            {t('issues.bulkResolve')}
          </Button>
          <Button variant="secondary" size="sm" disabled={bulkBusy} onClick={() => void bulkStatus('dismissed')}>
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
            <label className="tm-checkLabel tm-issueSelectAllLabel">
              <input
                type="checkbox"
                className="tm-check"
                checked={allChecked}
                disabled={filtered.length === 0}
                onChange={toggleAll}
              />
              <span>{t('issues.selectAll')}</span>
            </label>
            <span className="tm-toolbarGrow" />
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
                    <Button variant="secondary" size="sm" onClick={clearFilters}>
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
              <Button
                variant="secondary"
                size="sm"
                icon={<PanelIcon size={14} />}
                onClick={() => setNarrowView('list')}
              >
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
              onKind={(kind) => changeKind(selected, kind)}
            />
          )}
        </section>
      </div>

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
