/**
 * Other tools tab: every non-MCP tool the Host registry exposes — the ones a
 * base composition ships with, the ones installed plugins register, and the
 * ones a live Agent's preset brings in. The panel only reads the registry; it
 * never edits or disables a definition.
 */
import React from 'react'

import type { OtherToolInfo, OtherToolsResult } from '../../shared/contracts.js'
import type { Translator } from '../context.js'
import { HostError, fetchOtherTools } from '../api.js'
import { Button, Callout, EmptyState, Spinner, Tag, ToastView, useToast } from './primitives.js'
import { CopyIcon, RefreshIcon, SearchIcon, WrenchIcon } from './icons.js'
import { DevToggle } from './DevToggle.js'

/** Props for the other-tools tab. */
export interface OtherTabProps {
  t: Translator
  onCount?: (count: number) => void
}

/** Normalize the list for search. */
function matches(tool: OtherToolInfo, needle: string): boolean {
  if (needle === '') return true
  return (
    tool.name.toLowerCase().includes(needle) ||
    tool.description.toLowerCase().includes(needle) ||
    tool.presets.some((preset) => preset.toLowerCase().includes(needle))
  )
}

/** Shorten a description for one list row. */
function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`
}

/** Render the read-only tool catalog. */
export function OtherTab({ t, onCount }: OtherTabProps): React.JSX.Element {
  const { toast, show, clear } = useToast()
  const [data, setData] = React.useState<OtherToolsResult | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [query, setQuery] = React.useState('')
  const [selected, setSelected] = React.useState<string | null>(null)

  const load = React.useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true)
      setError(null)
      try {
        const result = await fetchOtherTools(signal)
        setData(result)
      } catch (caught) {
        if (signal?.aborted === true) return
        setError(caught instanceof HostError ? caught.message : t('common.error'))
      } finally {
        if (signal?.aborted !== true) setLoading(false)
      }
    },
    [t],
  )

  React.useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  const tools = React.useMemo(() => {
    const listed = data?.tools ?? []
    if (listed.some((tool) => tool.name === 'run_code')) return listed
    return [
      ...listed,
      {
        name: 'run_code',
        description: t('other.runCodeDesc'),
        parameters: {},
        global: true,
        presets: [],
      },
    ]
  }, [data, t])
  React.useEffect(() => {
    onCount?.(tools.length)
  }, [onCount, tools.length])

  const needle = query.trim().toLowerCase()
  const filtered = React.useMemo(() => tools.filter((tool) => matches(tool, needle)), [needle, tools])
  const selectedTool = React.useMemo(
    () => filtered.find((tool) => tool.name === selected) ?? null,
    [filtered, selected],
  )

  React.useEffect(() => {
    if (filtered.length === 0) {
      if (selected !== null) setSelected(null)
      return
    }
    if (!filtered.some((tool) => tool.name === selected)) setSelected(filtered[0]?.name ?? null)
  }, [filtered, selected])

  const copyName = async (name: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(name)
      show(t('other.copied'), 'success')
    } catch {
      show(t('other.copyFailed'), 'error')
    }
  }

  return (
    <div className="tm-tabBody">
      {error !== null ? (
        <Callout tone="error" title={t('other.errorTitle')}>
          {error}
        </Callout>
      ) : null}
      {data !== null && data.warnings.length > 0 ? (
        <Callout tone="warn" title={t('other.warningsTitle')}>
          {data.warnings.join('；')}
        </Callout>
      ) : null}

      <div className="tm-split">
        <aside className="tm-card tm-listCard">
          <div className="tm-listHead">
            <span className="tm-listTitle">{t('other.listTitle')}</span>
            <span className="tm-listMeta">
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
              <span className="tm-listCount">{filtered.length}</span>
            </span>
          </div>
          <div className="tm-listSearch">
            <div className="tm-search">
              <SearchIcon size={15} className="tm-searchIcon" />
              <input
                className="tm-searchInput"
                value={query}
                placeholder={t('other.search')}
                onChange={(event) => setQuery(event.target.value)}
                aria-label={t('other.search')}
              />
            </div>
          </div>
          {loading && data === null ? (
            <div className="tm-skeletonList">
              {[0, 1, 2, 3].map((index) => (
                <div className="tm-skeletonRow" key={index} />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="tm-listEmpty">
              <p>{needle === '' ? t('other.emptyList') : t('common.noMatch')}</p>
            </div>
          ) : (
            <div className="tm-rows">
              {filtered.map((tool) => (
                <div
                  key={tool.name}
                  role="button"
                  tabIndex={0}
                  className="tm-row"
                  data-selected={selectedTool?.name === tool.name}
                  onClick={() => setSelected(tool.name)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      setSelected(tool.name)
                    }
                  }}
                >
                  <div className="tm-rowIcon" data-transport="provided">
                    <WrenchIcon size={15} />
                  </div>
                  <div className="tm-rowMain">
                    <div className="tm-rowName">{tool.name}</div>
                    <div className="tm-rowSub">
                      <span className="tm-rowDesc">{clip(tool.description, 96)}</span>
                    </div>
                  </div>
                  <span
                    className="tm-badgeCount"
                    title={t('other.visibleIn', { presets: String(tool.presets.length) })}
                  >
                    {tool.presets.length}
                  </span>
                </div>
              ))}
            </div>
          )}
        </aside>

        <section className="tm-card tm-detailCard">
          {selectedTool === null ? (
            <EmptyState icon={<WrenchIcon size={22} />} title={t('other.emptyTitle')} hint={t('other.emptyHint')} />
          ) : (
            <div className="tm-detailScroll">
              <div className="tm-detailHead">
                <div className="tm-detailTitleRow">
                  <div className="tm-detailMark" data-transport="provided">
                    <WrenchIcon size={18} />
                  </div>
                  <div className="tm-detailTitleText">
                    <h2 className="tm-toolName">{selectedTool.name}</h2>
                    <div className="tm-detailTags">
                      {selectedTool.global ? <Tag tone="brand">{t('other.badge.global')}</Tag> : null}
                      {selectedTool.presets.map((preset) => (
                        <Tag tone="quiet" key={preset}>
                          {t('other.badge.preset', { preset })}
                        </Tag>
                      ))}
                      {selectedTool.presets.length === 0 ? <Tag tone="quiet">{t('other.badge.noAgent')}</Tag> : null}
                    </div>
                  </div>
                </div>
                <div className="tm-detailActions">
                  <DevToggle t={t} kind="tool" name={selectedTool.name} />
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={<CopyIcon size={14} />}
                    onClick={() => {
                      void copyName(selectedTool.name)
                    }}
                  >
                    {t('other.copyName')}
                  </Button>
                </div>
              </div>

              <p className="tm-toolDescription">{selectedTool.description}</p>

              <section className="tm-toolSection">
                <h3 className="tm-toolSectionTitle">{t('other.params')}</h3>
                <pre className="tm-pre tm-pre--schema">{JSON.stringify(selectedTool.parameters, null, 2)}</pre>
              </section>

              <div className="tm-readonlyHint">
                <WrenchIcon size={13} />
                <span>{t('other.readonlyHint')}</span>
              </div>
            </div>
          )}
        </section>
      </div>

      {loading && data !== null ? (
        <div className="tm-inlineLoading">
          <Spinner size={14} />
        </div>
      ) : null}
      {toast === null ? null : <ToastView toast={toast} onClose={clear} />}
    </div>
  )
}
