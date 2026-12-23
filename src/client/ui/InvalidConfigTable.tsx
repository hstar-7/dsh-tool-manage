/**
 * Shared invalid/unknown configuration table.
 *
 * `invalid` rows can be batched and deleted. `unknown` rows are read-only, with
 * one deliberate exception: a tool-group assignment can be cleared without
 * touching the group or its policy, so an uninstalled tool does not pin the
 * assignment forever.
 */
import React from 'react'

import type { ConfigIssue } from '../../shared/contracts.ts'
import type { Translator } from '../context.ts'
import { AlertIcon } from './icons.tsx'
import { Button, EmptyState, Tag } from './primitives.tsx'

/** Props for one page's issue table. */
export interface InvalidConfigTableProps {
  t: Translator
  source: ConfigIssue['source']
  issues: ConfigIssue[]
  onBack: () => void
  onDelete: (items: { owner: string; name: string }[]) => Promise<void>
  onClearAssignment?: (tool: string) => Promise<void>
  /** Render without the page-heading block, for a modal. */
  embedded?: boolean
}

function keyOf(issue: ConfigIssue): string {
  return `${issue.source}:${issue.kind}:${issue.owner}:${issue.name}`
}

function sourceLabel(t: Translator, source: ConfigIssue['source']): string {
  if (source === 'mcp') return t('issues.source.mcp')
  if (source === 'skill') return t('issues.source.skill')
  return t('issues.source.toolGroup')
}

/** Render the invalid/unknown table for one source. */
export function InvalidConfigTable({
  t,
  source,
  issues,
  onBack,
  onDelete,
  onClearAssignment,
  embedded = false,
}: InvalidConfigTableProps): React.JSX.Element {
  const rows = React.useMemo(() => issues.filter((issue) => issue.source === source), [issues, source])
  const [selected, setSelected] = React.useState<Set<string>>(new Set())
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  React.useEffect(() => {
    setSelected(new Set())
  }, [issues])

  const selectable = rows.filter((issue) => issue.kind === 'invalid')
  const toggle = (issue: ConfigIssue): void => {
    if (issue.kind !== 'invalid') return
    const key = keyOf(issue)
    setSelected((previous) => {
      const next = new Set(previous)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }
  const allSelected = selectable.length > 0 && selected.size === selectable.length
  const toggleAll = (): void => {
    setSelected(allSelected ? new Set() : new Set(selectable.map(keyOf)))
  }

  const remove = async (): Promise<void> => {
    if (selected.size === 0) return
    const items = rows
      .filter((issue) => selected.has(keyOf(issue)))
      .map((issue) => ({ owner: issue.owner, name: issue.name }))
    if (items.length === 0) return
    if (!window.confirm(t('issues.deleteConfirm', { count: String(items.length) }))) return
    setBusy(true)
    setError(null)
    try {
      await onDelete(items)
      setSelected(new Set())
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const clear = async (tool: string): Promise<void> => {
    if (onClearAssignment === undefined) return
    if (!window.confirm(t('issues.clearAssignmentConfirm', { name: tool }))) return
    setBusy(true)
    setError(null)
    try {
      await onClearAssignment(tool)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const head = (
    <div className="tm-detailHead">
      <div className="tm-detailTitleRow">
        <div className="tm-detailTitleText">
          <h2>{t('issues.title')}</h2>
          <div className="tm-detailTags">
            <Tag tone="danger">{t('issues.invalidCount', { count: String(selectable.length) })}</Tag>
            <Tag tone="warn">{t('issues.unknownCount', { count: String(rows.length - selectable.length) })}</Tag>
          </div>
        </div>
      </div>
      <div className="tm-saveCluster">
        <Button variant="ghost" size="sm" onClick={onBack}>
          {t('issues.back')}
        </Button>
      </div>
    </div>
  )

  return (
    <div className={embedded ? 'tm-issuesEmbedded' : 'tm-detailScroll'}>
      {embedded ? null : head}
      <p className="tm-muted tm-issuesHint">{t('issues.hint')}</p>
      {error === null ? null : <p className="tm-devToggleError">{error}</p>}
      {rows.length === 0 ? (
        <EmptyState icon={<AlertIcon size={22} />} title={t('issues.empty')} hint={t('issues.configEmptyHint')} />
      ) : (
        <>
          <div className="tm-devTable tm-issuesTable">
            <div className="tm-issuesHead">
              <span>
                <input
                  type="checkbox"
                  checked={allSelected}
                  disabled={selectable.length === 0 || busy}
                  aria-label={t('issues.selectAllInvalid')}
                  onChange={toggleAll}
                />
              </span>
              <span>{t('issues.name')}</span>
              <span>{t('issues.owner')}</span>
              <span>{t('issues.status')}</span>
              <span>{t('issues.action')}</span>
            </div>
            {rows.map((issue) => {
              const key = keyOf(issue)
              return (
                <div className="tm-issuesRow" key={key}>
                  <span>
                    <input
                      type="checkbox"
                      checked={selected.has(key)}
                      disabled={issue.kind !== 'invalid' || busy}
                      aria-label={issue.name}
                      onChange={() => toggle(issue)}
                    />
                  </span>
                  <span className="tm-issuesName" title={issue.detail}>
                    {issue.name}
                  </span>
                  <span className="tm-issuesOwner">
                    {issue.owner === issue.name ? sourceLabel(t, issue.source) : issue.owner}
                  </span>
                  <span>
                    <Tag tone={issue.kind === 'invalid' ? 'danger' : 'warn'}>
                      {issue.kind === 'invalid' ? t('issues.invalid') : t('issues.unknown')}
                    </Tag>
                  </span>
                  <span className="tm-issuesAction">
                    {issue.kind === 'invalid' ? (
                      <span className="tm-muted">{issue.detail}</span>
                    ) : issue.source === 'tool-group' &&
                      issue.owner !== issue.name &&
                      onClearAssignment !== undefined ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        onClick={() => {
                          void clear(issue.name)
                        }}
                      >
                        {t('issues.clearAssignment')}
                      </Button>
                    ) : (
                      <span className="tm-muted">{issue.detail}</span>
                    )}
                  </span>
                </div>
              )
            })}
          </div>
          <div className="tm-issuesFooter">
            <Button
              variant="danger"
              size="sm"
              disabled={selected.size === 0 || busy}
              onClick={() => {
                void remove()
              }}
            >
              {t('issues.deleteSelected', { count: String(selected.size) })}
            </Button>
          </div>
        </>
      )}
    </div>
  )
}
