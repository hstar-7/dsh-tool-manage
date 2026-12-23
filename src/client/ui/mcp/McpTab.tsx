/**
 * MCP tab: the configured `mcp-manager` fleet, edited as forms.
 *
 * Server entries are the `mcp-manager` row's volatile Config; the settings
 * service owns the write queue and the revision check, so this tab never keeps
 * a second source of truth. Runtime statuses stream from the manager's Remote
 * and tool metadata comes from the Host route.
 */
import React from 'react'

import { McpDiagnoseDialog, McpStatusDialog } from '../McpDiagnosis.tsx'
import { renderConfiguredDetail } from './renderForm.tsx'
import { Button, Callout, EmptyState, ToastView } from '../primitives.tsx'
import { AlertIcon, PlusIcon, SearchIcon } from '../icons.tsx'
import type { McpTabProps } from './useMcpTab.ts'
import { useMcpTab } from './useMcpTab.ts'
import { NEW, SlidersMark } from './parts.tsx'
import { renderDeleteDialog, renderIssuesDialog, renderListRow, renderProvidedDetail } from './render.tsx'

export type { McpTabProps } from './useMcpTab.ts'

/** Render the MCP servers master/detail surface. */
export function McpTab({ t, configForms, remote, onCount }: McpTabProps): React.JSX.Element {
  const {
    toast,
    issues,
    issuesOpen,
    setIssuesOpen,
    descriptions,
    loadIssues,
    snapshot,
    variables,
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
    toolsError,
    icons,
    policyStatus,
    editingDescription,
    setEditingDescription,
    descriptionValue,
    setDescriptionValue,
    saveIcon,
    saveDescription,
    provided,
    current,
    dirty,
    currentEntry,
    allNames,
    filtered,
    save,
    toggleEnabled,
    runProbe,
    restart,
    remove,
    selectedView,
    availableTools,
  } = useMcpTab({ t, configForms, remote, onCount })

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
            <div className="tm-rows">
              {filtered.map((name) =>
                renderListRow({
                  name,
                  entry: serversView[name],
                  selected,
                  t,
                  views,
                  icons,
                  devTargets,
                  setSelected,
                  setProbe,
                  setStatusTarget,
                  toggleEnabled,
                }),
              )}
            </div>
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
            renderProvidedDetail({
              t,
              selected,
              icons,
              probe,
              descriptions,
              descriptionValue,
              editingDescription,
              busy,
              selectedView,
              availableTools,
              toolsError,
              toast,
              saveIcon,
              runProbe,
              restart,
              setStatusTarget,
              setDescriptionValue,
              saveDescription,
              setEditingDescription,
            })
          ) : (
            renderConfiguredDetail({
              t,
              selected,
              icons,
              draft,
              setDraft,
              nameDraft,
              setNameDraft,
              draftNonce,
              variables,
              selectedView,
              availableTools,
              toolsError,
              busy,
              dirty,
              current,
              currentEntry,
              formError,
              setFormError,
              probe,
              descriptions,
              editingDescription,
              descriptionValue,
              toast,
              saveIcon,
              saveDescription,
              setDescriptionValue,
              setEditingDescription,
              save,
              runProbe,
              restart,
              setDeleteTarget,
              setLogTarget,
              setStatusTarget,
            })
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
      {deleteTarget === null ? null : renderDeleteDialog({ t, deleteTarget, busy, setDeleteTarget, remove })}

      {issuesOpen ? renderIssuesDialog({ t, issues, setIssuesOpen, loadIssues }) : null}
      {toast.toast === null ? null : <ToastView toast={toast.toast} onClose={toast.clear} />}
    </div>
  )
}
