/**
 * Other tools tab: non-MCP tools grouped by the user.
 *
 * The left column is the group list; the right column is one group with its
 * injection rule, group-level test switch, and tool table. The Host owns group
 * storage, protection, and the deny compiler; this page only edits those
 * shapes through the routes.
 */
import React from 'react'

import type { OtherToolInfo, OtherToolsResult, ToolGroupInfo } from '../../shared/contracts.js'
import type { Translator } from '../context.js'
import {
  HostError,
  assignToolGroup,
  deleteConfigIssues,
  deleteToolGroup,
  fetchOtherTools,
  saveToolGroup,
} from '../api.js'
import { useDevMark } from '../dev-store.js'
import { AgentInjectionCard } from './AgentInjectionCard.js'
import { DevToggle } from './DevToggle.js'
import { InvalidConfigTable } from './InvalidConfigTable.js'
import {
  AlertIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FolderIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  WrenchIcon,
} from './icons.js'
import { Button, Callout, EmptyState, Field, Modal, Section, Spinner, Tag, ToastView, useToast } from './primitives.js'

/** Props for the other-tools tab. */
export interface OtherTabProps {
  t: Translator
  onCount?: (count: number) => void
}

/** Normalize a tool row for search. */
function matchesTool(tool: OtherToolInfo, needle: string): boolean {
  if (needle === '') return true
  return (
    tool.name.toLowerCase().includes(needle) ||
    tool.description.toLowerCase().includes(needle) ||
    tool.presets.some((preset) => preset.toLowerCase().includes(needle))
  )
}

/** Localized group name; custom groups keep the Host name. */
function groupName(t: Translator, group: ToolGroupInfo): string {
  return group.builtin ? t('other.group.default') : group.name
}

/** Searchable multi-select used by both "add tools" and "new group". */
function ToolPicker({
  t,
  tools,
  groups,
  selected,
  query,
  onQuery,
  onSetSelected,
}: {
  t: Translator
  tools: OtherToolInfo[]
  groups: ToolGroupInfo[]
  selected: Set<string>
  query: string
  onQuery: (value: string) => void
  onSetSelected: (names: string[]) => void
}): React.JSX.Element {
  const needle = query.trim().toLowerCase()
  const filtered = tools.filter((tool) => matchesTool(tool, needle))
  const allSelected = filtered.length > 0 && filtered.every((tool) => selected.has(tool.name))
  return (
    <div className="tm-toolPicker">
      <div className="tm-search">
        <SearchIcon size={15} className="tm-searchIcon" />
        <input
          className="tm-searchInput"
          value={query}
          placeholder={t('other.tools.pickerSearch')}
          onChange={(event) => onQuery(event.target.value)}
          aria-label={t('other.tools.pickerSearch')}
        />
      </div>
      <div className="tm-toolPickerBar">
        <span className="tm-muted">{t('other.tools.selected', { count: String(selected.size) })}</span>
        {filtered.length === 0 ? null : (
          <button
            type="button"
            className="tm-toolPickerLink"
            onClick={() => onSetSelected(allSelected ? [] : filtered.map((tool) => tool.name))}
          >
            {allSelected ? t('other.tools.clearAll') : t('other.tools.selectAll')}
          </button>
        )}
      </div>
      {filtered.length === 0 ? (
        <p className="tm-muted tm-toolPickerEmpty">{t('other.tools.noCandidates')}</p>
      ) : (
        <div className="tm-toolPickerList">
          {filtered.map((tool) => {
            const group = groups.find((candidate) => candidate.id === tool.group)
            return (
              <label className="tm-toolPickerRow" key={tool.name}>
                <input
                  type="checkbox"
                  checked={selected.has(tool.name)}
                  onChange={() => {
                    const next = new Set(selected)
                    if (next.has(tool.name)) next.delete(tool.name)
                    else next.add(tool.name)
                    onSetSelected([...next])
                  }}
                />
                <span className="tm-toolPickerMain">
                  <span className="tm-toolPickerName">{tool.name}</span>
                  <span className="tm-toolPickerDesc">{tool.description}</span>
                </span>
                {group === undefined ? null : <Tag tone="quiet">{groupName(t, group)}</Tag>}
              </label>
            )
          })}
        </div>
      )}
    </div>
  )
}

/** Render the grouped non-MCP tool catalog. */
export function OtherTab({ t, onCount }: OtherTabProps): React.JSX.Element {
  const { toast, show, clear } = useToast()
  const [data, setData] = React.useState<OtherToolsResult | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [actionError, setActionError] = React.useState<string | null>(null)
  const [query, setQuery] = React.useState('')
  const [toolQuery, setToolQuery] = React.useState('')
  const [selectedGroup, setSelectedGroup] = React.useState('default')
  const [expanded, setExpanded] = React.useState<string | null>(null)
  const [issuesOpen, setIssuesOpen] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [creating, setCreating] = React.useState(false)
  const [newName, setNewName] = React.useState('')
  const [newDescription, setNewDescription] = React.useState('')
  const [createSelected, setCreateSelected] = React.useState<Set<string>>(new Set())
  const [adding, setAdding] = React.useState(false)
  const [addSelected, setAddSelected] = React.useState<Set<string>>(new Set())
  const [pickerQuery, setPickerQuery] = React.useState('')
  const [renaming, setRenaming] = React.useState(false)
  const [renameValue, setRenameValue] = React.useState('')
  const [editingDescription, setEditingDescription] = React.useState(false)
  const [descriptionValue, setDescriptionValue] = React.useState('')
  const [deleting, setDeleting] = React.useState(false)

  const load = React.useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true)
      setError(null)
      try {
        const result = await fetchOtherTools(signal)
        setData(result)
        setSelectedGroup((previous) => (result.groups.some((group) => group.id === previous) ? previous : 'default'))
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

  const groups = data?.groups ?? []
  const group = groups.find((candidate) => candidate.id === selectedGroup) ?? groups[0]
  const groupMark = useDevMark('tool-group', group?.id ?? 'default')

  React.useEffect(() => {
    onCount?.(groups.length)
  }, [groups.length, onCount])

  const filteredGroups = React.useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (needle === '') return groups
    return groups.filter(
      (candidate) =>
        groupName(t, candidate).toLowerCase().includes(needle) ||
        (candidate.description ?? '').toLowerCase().includes(needle),
    )
  }, [groups, query, t])

  const groupTools = React.useMemo(() => {
    if (group === undefined) return []
    const needle = toolQuery.trim().toLowerCase()
    return (data?.tools ?? []).filter((tool) => tool.group === group.id && matchesTool(tool, needle))
  }, [data, group, toolQuery])

  const movableTools = React.useMemo(
    () => (data?.tools ?? []).filter((tool) => tool.protection?.locked.includes('group') !== true),
    [data],
  )
  const addCandidates = React.useMemo(
    () => movableTools.filter((tool) => tool.group !== group?.id),
    [movableTools, group?.id],
  )

  const issues = data?.issues ?? []
  const invalidCount = issues.filter((issue) => issue.kind === 'invalid').length
  const unknownCount = issues.length - invalidCount

  const run = async (action: () => Promise<OtherToolsResult>, message?: string): Promise<void> => {
    setBusy(true)
    setActionError(null)
    try {
      const result = await action()
      setData(result)
      if (message !== undefined) show(message, 'success')
    } catch (caught) {
      setActionError(caught instanceof HostError ? caught.message : String(caught))
    } finally {
      setBusy(false)
    }
  }

  const openCreate = (): void => {
    setNewName('')
    setNewDescription('')
    setCreateSelected(new Set())
    setPickerQuery('')
    setCreating(true)
  }

  const openAdd = (): void => {
    setAddSelected(new Set())
    setPickerQuery('')
    setAdding(true)
  }

  const createGroup = async (): Promise<void> => {
    const name = newName.trim()
    if (name === '') return
    const count = createSelected.size
    setBusy(true)
    setActionError(null)
    try {
      const description = newDescription.trim()
      let result = await saveToolGroup({ name, ...(description === '' ? {} : { description }) })
      const created = result.groups.find((candidate) => !candidate.builtin && candidate.name === name)
      if (created !== undefined && count > 0) {
        result = await assignToolGroup({ tools: [...createSelected], group: created.id })
      }
      setData(result)
      if (created !== undefined) setSelectedGroup(created.id)
      setCreating(false)
      setNewName('')
      setNewDescription('')
      setCreateSelected(new Set())
      setPickerQuery('')
      show(
        count > 0 ? t('other.group.createdWithTools', { count: String(count) }) : t('other.group.created'),
        'success',
      )
    } catch (caught) {
      setActionError(caught instanceof HostError ? caught.message : String(caught))
    } finally {
      setBusy(false)
    }
  }

  const addTools = async (): Promise<void> => {
    if (group === undefined || addSelected.size === 0) return
    const count = addSelected.size
    setBusy(true)
    setActionError(null)
    try {
      const result = await assignToolGroup({ tools: [...addSelected], group: group.id })
      setData(result)
      setAdding(false)
      setAddSelected(new Set())
      setPickerQuery('')
      show(t('other.tools.added', { count: String(count) }), 'success')
    } catch (caught) {
      setActionError(caught instanceof HostError ? caught.message : String(caught))
    } finally {
      setBusy(false)
    }
  }

  const renameGroup = async (): Promise<void> => {
    if (group === undefined || renameValue.trim() === '') return
    await run(async () => await saveToolGroup({ id: group.id, name: renameValue.trim() }), t('other.group.renamed'))
    setRenaming(false)
    setRenameValue('')
  }

  const saveDescription = async (): Promise<void> => {
    if (group === undefined) return
    await run(
      async () => await saveToolGroup({ id: group.id, description: descriptionValue.trim() }),
      t('other.group.descriptionSaved'),
    )
    setEditingDescription(false)
    setDescriptionValue('')
  }

  const removeGroup = async (): Promise<void> => {
    if (group === undefined) return
    setBusy(true)
    setActionError(null)
    try {
      setData(await deleteToolGroup({ id: group.id }))
      setSelectedGroup('default')
      setDeleting(false)
      show(t('other.group.deleted'), 'success')
    } catch (caught) {
      setActionError(caught instanceof HostError ? caught.message : String(caught))
    } finally {
      setBusy(false)
    }
  }

  const assign = async (tool: string, target: string): Promise<void> => {
    setBusy(true)
    setActionError(null)
    try {
      setData(await assignToolGroup({ tool, group: target }))
    } catch (caught) {
      setActionError(caught instanceof HostError ? caught.message : String(caught))
    } finally {
      setBusy(false)
    }
  }

  const removeIssues = async (items: { owner: string; name: string }[]): Promise<void> => {
    await deleteConfigIssues({ source: 'tool-group', items })
    await load()
  }

  const clearAssignment = async (tool: string): Promise<void> => {
    setData(await assignToolGroup({ tool, group: 'default' }))
  }

  const canRename = group !== undefined && !group.builtin && !group.locked.includes('rename')
  const canDelete = group !== undefined && !group.builtin && !group.locked.includes('delete')
  const canGroupTest = group !== undefined && !group.locked.includes('groupTest')
  const protectedMessage =
    group === undefined
      ? ''
      : group.injectionMode === 'always'
        ? t('other.group.injectionAlways')
        : group.injectionMode === 'never'
          ? t('other.group.injectionNever')
          : t('other.group.injectionConfigurable')

  return (
    <div className="tm-tabBody">
      {error !== null ? (
        <Callout tone="error" title={t('other.errorTitle')}>
          {error}
        </Callout>
      ) : null}
      {data?.protection?.error !== undefined ? (
        <Callout tone="error" title={t('other.protectionError')}>
          {data.protection.error}
        </Callout>
      ) : null}
      {data !== null && data.warnings.length > 0 ? (
        <Callout tone="warn" title={t('other.warningsTitle')}>
          {data.warnings.join('；')}
        </Callout>
      ) : null}
      {data?.applyError !== undefined ? (
        <Callout tone="error" title={t('other.applyError')}>
          {data.applyError}
        </Callout>
      ) : null}
      {actionError !== null ? (
        <Callout tone="error" onDismiss={() => setActionError(null)}>
          {actionError}
        </Callout>
      ) : null}

      <div className="tm-split">
        <aside className="tm-card tm-listCard">
          <div className="tm-listHead">
            <span className="tm-listTitle">{t('other.groups')}</span>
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
              <span className="tm-listCount">{groups.length}</span>
            </span>
          </div>
          <div className="tm-listSearch">
            <div className="tm-search">
              <SearchIcon size={15} className="tm-searchIcon" />
              <input
                className="tm-searchInput"
                value={query}
                placeholder={t('other.searchGroups')}
                onChange={(event) => setQuery(event.target.value)}
                aria-label={t('other.searchGroups')}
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
              {unknownCount > 0 ? <span className="tm-issueMuted">{t('issues.unknownShort')}</span> : null}
            </button>
          </div>
          {loading && data === null ? (
            <div className="tm-skeletonList">
              {[0, 1, 2, 3].map((index) => (
                <div className="tm-skeletonRow" key={index} />
              ))}
            </div>
          ) : filteredGroups.length === 0 ? (
            <div className="tm-listEmpty">
              <p>{query.trim() === '' ? t('other.emptyGroups') : t('common.noMatch')}</p>
            </div>
          ) : (
            <div className="tm-rows">
              {filteredGroups.map((candidate) => (
                <div
                  key={candidate.id}
                  role="button"
                  tabIndex={0}
                  className="tm-row"
                  data-selected={group?.id === candidate.id}
                  onClick={() => {
                    setSelectedGroup(candidate.id)
                    setIssuesOpen(false)
                    setExpanded(null)
                    setRenaming(false)
                    setEditingDescription(false)
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      setSelectedGroup(candidate.id)
                      setIssuesOpen(false)
                      setEditingDescription(false)
                    }
                  }}
                >
                  <div className="tm-rowIcon" data-transport="provided">
                    <FolderIcon size={15} />
                  </div>
                  <div className="tm-rowMain">
                    <div className="tm-rowName">{groupName(t, candidate)}</div>
                    <div className="tm-rowSub">
                      <span className="tm-rowDesc">
                        {t('other.group.members', { count: String(candidate.members.length) })}
                      </span>
                    </div>
                  </div>
                  {candidate.builtin ? <Tag tone="quiet">{t('other.group.builtin')}</Tag> : null}
                </div>
              ))}
            </div>
          )}
          <div className="tm-listFoot">
            <Button variant="primary" size="sm" icon={<PlusIcon size={14} />} disabled={busy} onClick={openCreate}>
              {t('other.group.new')}
            </Button>
          </div>
        </aside>

        <section className="tm-card tm-detailCard">
          {issuesOpen ? (
            <InvalidConfigTable
              t={t}
              source="tool-group"
              issues={issues}
              onBack={() => setIssuesOpen(false)}
              onDelete={removeIssues}
              onClearAssignment={clearAssignment}
            />
          ) : group === undefined ? (
            <EmptyState icon={<WrenchIcon size={22} />} title={t('other.emptyTitle')} hint={t('other.emptyHint')} />
          ) : (
            <div className="tm-detailScroll">
              <div className="tm-detailHead">
                <div className="tm-detailTitleRow">
                  <div className="tm-detailMark" data-transport="provided">
                    <FolderIcon size={18} />
                  </div>
                  <div className="tm-detailTitleText">
                    {renaming ? (
                      <div className="tm-groupRename">
                        <input
                          className="tm-input"
                          value={renameValue}
                          autoFocus
                          onChange={(event) => setRenameValue(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') void renameGroup()
                            if (event.key === 'Escape') setRenaming(false)
                          }}
                        />
                        <Button
                          variant="primary"
                          size="sm"
                          disabled={busy || renameValue.trim() === ''}
                          onClick={() => {
                            void renameGroup()
                          }}
                        >
                          {t('common.saveChanges')}
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setRenaming(false)}>
                          {t('common.cancel')}
                        </Button>
                      </div>
                    ) : (
                      <h2>{groupName(t, group)}</h2>
                    )}
                    <div className="tm-detailTags">
                      <Tag tone="quiet">{t('other.group.members', { count: String(group.members.length) })}</Tag>
                      {group.builtin ? <Tag tone="quiet">{t('other.group.builtin')}</Tag> : null}
                      {group.protected && !group.builtin ? <Tag tone="warn">{t('other.group.protected')}</Tag> : null}
                      {!canGroupTest ? <Tag tone="quiet">{t('other.group.testLocked')}</Tag> : null}
                    </div>
                  </div>
                </div>
                <div className="tm-saveCluster">
                  <Button variant="primary" size="sm" icon={<PlusIcon size={14} />} disabled={busy} onClick={openAdd}>
                    {t('other.tools.add')}
                  </Button>
                  {canRename ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      onClick={() => {
                        setRenaming(true)
                        setRenameValue(group.name)
                      }}
                    >
                      {t('other.group.rename')}
                    </Button>
                  ) : null}
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => {
                      setEditingDescription(true)
                      setDescriptionValue(group.description ?? '')
                    }}
                  >
                    {t('other.group.editDescription')}
                  </Button>
                  {canDelete ? (
                    <Button variant="danger" size="sm" disabled={busy} onClick={() => setDeleting(true)}>
                      {t('other.group.delete')}
                    </Button>
                  ) : null}
                </div>
              </div>

              {editingDescription ? (
                <div className="tm-groupRename">
                  <input
                    className="tm-input"
                    value={descriptionValue}
                    autoFocus
                    placeholder={t('other.group.descriptionPlaceholder')}
                    onChange={(event) => setDescriptionValue(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') void saveDescription()
                      if (event.key === 'Escape') setEditingDescription(false)
                    }}
                  />
                  <Button variant="primary" size="sm" disabled={busy} onClick={() => void saveDescription()}>
                    {t('common.saveChanges')}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setEditingDescription(false)}>
                    {t('common.cancel')}
                  </Button>
                </div>
              ) : group.description === undefined ? null : (
                <p className="tm-muted">{group.description}</p>
              )}

              {group.injectionMode === 'configurable' && data?.protection === undefined ? (
                <AgentInjectionCard t={t} kind="tool-group" target={group.id} />
              ) : (
                <Callout tone="warn" title={t('other.group.injectionTitle')}>
                  {protectedMessage}
                </Callout>
              )}

              <div className="tm-devBar">
                <div className="tm-devBarText">
                  <span className="tm-devBarTitle">{t('dev.groupTitle')}</span>
                  <span className="tm-muted">{canGroupTest ? t('dev.groupHint') : t('dev.groupLockedHint')}</span>
                </div>
                <DevToggle
                  t={t}
                  kind="tool-group"
                  name={group.id}
                  disabled={!canGroupTest || busy}
                  label={t('dev.enable')}
                />
              </div>

              <Section
                title={t('other.tools.title')}
                hint={t('other.tools.hint')}
                action={
                  <>
                    <Button variant="ghost" size="sm" icon={<PlusIcon size={14} />} disabled={busy} onClick={openAdd}>
                      {t('other.tools.add')}
                    </Button>
                    <Tag tone="quiet">{groupTools.length}</Tag>
                  </>
                }
              >
                <div className="tm-listSearch tm-listSearch--inline">
                  <div className="tm-search">
                    <SearchIcon size={15} className="tm-searchIcon" />
                    <input
                      className="tm-searchInput"
                      value={toolQuery}
                      placeholder={t('other.search')}
                      onChange={(event) => setToolQuery(event.target.value)}
                      aria-label={t('other.search')}
                    />
                  </div>
                </div>
                {groupTools.length === 0 ? (
                  <div className="tm-toolEmpty">
                    <p className="tm-muted">{t('other.tools.empty')}</p>
                    <Button variant="ghost" size="sm" icon={<PlusIcon size={14} />} onClick={openAdd}>
                      {t('other.tools.add')}
                    </Button>
                  </div>
                ) : (
                  <div className="tm-devTable">
                    <div className="tm-devTableHead">
                      <span />
                      <span>{t('dev.tools.name')}</span>
                      <span>{t('dev.tools.desc')}</span>
                      <span>{t('dev.columnTest')}</span>
                    </div>
                    {groupTools.map((tool) => {
                      const open = expanded === tool.name
                      const protection = tool.protection
                      const testLocked = protection?.locked.includes('toolTest') === true
                      return (
                        <React.Fragment key={tool.name}>
                          <div className="tm-devTableRow" data-open={open}>
                            <button
                              type="button"
                              className="tm-devTableToggle"
                              aria-expanded={open}
                              aria-label={t('dev.expand', { name: tool.name })}
                              onClick={() => setExpanded(open ? null : tool.name)}
                            >
                              <ChevronRightIcon size={14} className="tm-devChevron" />
                            </button>
                            <span className="tm-devTableName" title={tool.name}>
                              {tool.name}
                            </span>
                            <span className="tm-devTableDesc">
                              {tool.name === 'run_code' ? t('other.runCodeDesc') : tool.description}
                            </span>
                            <span className="tm-devTableTest">
                              {protection?.injection === 'always' ? (
                                <Tag tone="quiet">{t('other.tool.always')}</Tag>
                              ) : testLocked ? (
                                <Tag tone="quiet">{t('other.tool.testLocked')}</Tag>
                              ) : (
                                <DevToggle
                                  t={t}
                                  compact
                                  kind="tool"
                                  name={tool.name}
                                  inherited={groupMark.marked}
                                  inheritedLabel={t('dev.groupInherited')}
                                  disabled={busy}
                                  label={t('dev.switch')}
                                />
                              )}
                            </span>
                          </div>
                          {open ? (
                            <div className="tm-devTableDetail">
                              <p className="tm-toolDescription">
                                {tool.name === 'run_code' ? t('other.runCodeDesc') : tool.description}
                              </p>
                              <div className="tm-detailTags">
                                {tool.global ? <Tag tone="brand">{t('other.badge.global')}</Tag> : null}
                                {tool.presets.map((preset) => (
                                  <Tag tone="quiet" key={preset}>
                                    {t('other.badge.preset', { preset })}
                                  </Tag>
                                ))}
                                {tool.presets.length === 0 ? <Tag tone="quiet">{t('other.badge.noAgent')}</Tag> : null}
                                {tool.enforceable === false ? (
                                  <Tag tone="warn">{t('other.tool.unenforced')}</Tag>
                                ) : null}
                              </div>
                              <div className="tm-toolGroupRow">
                                <span className="tm-toolGroupLabel">{t('other.tool.group')}</span>
                                <span className="tm-toolGroupSelect">
                                  <select
                                    className="tm-select"
                                    value={tool.group}
                                    disabled={busy || protection?.locked.includes('group') === true}
                                    onChange={(event) => {
                                      void assign(tool.name, event.target.value)
                                    }}
                                    aria-label={t('other.tool.group')}
                                  >
                                    {groups.map((candidate) => (
                                      <option value={candidate.id} key={candidate.id}>
                                        {groupName(t, candidate)}
                                      </option>
                                    ))}
                                  </select>
                                  <ChevronDownIcon size={14} className="tm-toolGroupChevron" />
                                </span>
                                {protection?.locked.includes('group') === true ? (
                                  <Tag tone="quiet">{t('other.tool.groupLocked')}</Tag>
                                ) : null}
                              </div>
                              <span className="tm-toolSectionTitle">{t('other.params')}</span>
                              {Object.keys(tool.parameters).length === 0 ? (
                                <p className="tm-muted">{t('other.tool.noParams')}</p>
                              ) : (
                                <pre className="tm-pre tm-pre--schema">{JSON.stringify(tool.parameters, null, 2)}</pre>
                              )}
                            </div>
                          ) : null}
                        </React.Fragment>
                      )
                    })}
                  </div>
                )}
              </Section>
            </div>
          )}
        </section>
      </div>

      {loading && data !== null ? (
        <div className="tm-inlineLoading">
          <Spinner size={14} />
        </div>
      ) : null}

      {creating ? (
        <Modal
          title={t('other.group.newTitle')}
          subtitle={t('other.group.newHint')}
          onClose={() => setCreating(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setCreating(false)}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="primary"
                disabled={busy || newName.trim() === ''}
                onClick={() => {
                  void createGroup()
                }}
              >
                {busy ? <Spinner size={14} /> : null}
                {busy ? t('common.creating') : t('other.group.create')}
              </Button>
            </>
          }
        >
          <Field label={t('other.group.name')}>
            <input
              className="tm-input"
              value={newName}
              autoFocus
              placeholder={t('other.group.namePlaceholder')}
              onChange={(event) => setNewName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void createGroup()
              }}
            />
          </Field>
          <Field label={t('other.group.description')} hint={t('other.group.descriptionHint')}>
            <input
              className="tm-input"
              value={newDescription}
              placeholder={t('other.group.descriptionPlaceholder')}
              onChange={(event) => setNewDescription(event.target.value)}
            />
          </Field>
          <Field label={t('other.group.initialTools')} hint={t('other.group.initialToolsHint')}>
            <ToolPicker
              t={t}
              tools={movableTools}
              groups={groups}
              selected={createSelected}
              query={pickerQuery}
              onQuery={setPickerQuery}
              onSetSelected={(names) => setCreateSelected(new Set(names))}
            />
          </Field>
        </Modal>
      ) : null}

      {adding && group !== undefined ? (
        <Modal
          title={t('other.tools.addTitle', { name: groupName(t, group) })}
          subtitle={t('other.tools.addHint')}
          onClose={() => setAdding(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setAdding(false)}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="primary"
                disabled={busy || addSelected.size === 0}
                onClick={() => {
                  void addTools()
                }}
              >
                {busy ? <Spinner size={14} /> : null}
                {t('other.tools.addAction', { count: String(addSelected.size) })}
              </Button>
            </>
          }
        >
          <ToolPicker
            t={t}
            tools={addCandidates}
            groups={groups}
            selected={addSelected}
            query={pickerQuery}
            onQuery={setPickerQuery}
            onSetSelected={(names) => setAddSelected(new Set(names))}
          />
        </Modal>
      ) : null}

      {deleting && group !== undefined ? (
        <Modal
          title={t('other.group.deleteTitle')}
          onClose={() => setDeleting(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setDeleting(false)}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="danger"
                disabled={busy}
                onClick={() => {
                  void removeGroup()
                }}
              >
                {busy ? <Spinner size={14} /> : null}
                {t('common.delete')}
              </Button>
            </>
          }
        >
          <p>{t('other.group.deleteBody', { name: groupName(t, group) })}</p>
        </Modal>
      ) : null}

      {toast === null ? null : <ToastView toast={toast} onClose={clear} />}
    </div>
  )
}
