/** Group detail pane JSX rendered by the Other tab. */
import React from 'react'

import type { ConfigIssue, OtherToolInfo, OtherToolsResult, ToolGroupInfo } from '../../../shared/contracts.ts'
import type { Translator } from '../../context.ts'
import { AgentInjectionCard } from '../AgentInjectionCard.tsx'
import { DescriptionEditor } from '../DescriptionEditor.tsx'
import { DevToggle } from '../DevToggle.tsx'
import { InvalidConfigTable } from '../InvalidConfigTable.tsx'
import { ChevronDownIcon, ChevronRightIcon, FolderIcon, PlusIcon, SearchIcon, WrenchIcon } from '../icons.tsx'
import { Button, Callout, EmptyState, Section, Tag } from '../primitives.tsx'
import type { ToastTone } from '../primitives.tsx'
import { groupName } from './ToolPicker.tsx'

/** Explicit props for the group detail render function. */
export interface GroupDetailRenderProps {
  t: Translator
  data: OtherToolsResult | null
  issuesOpen: boolean
  issues: ConfigIssue[]
  group: ToolGroupInfo | undefined
  groups: ToolGroupInfo[]
  groupTools: OtherToolInfo[]
  groupMark: { marked: boolean }
  busy: boolean
  canRename: boolean
  canDelete: boolean
  canGroupTest: boolean
  protectedMessage: string
  renaming: boolean
  renameValue: string
  editingDescription: boolean
  descriptionValue: string
  toolQuery: string
  expanded: string | null
  setIssuesOpen: React.Dispatch<React.SetStateAction<boolean>>
  setRenaming: React.Dispatch<React.SetStateAction<boolean>>
  setRenameValue: React.Dispatch<React.SetStateAction<string>>
  setEditingDescription: React.Dispatch<React.SetStateAction<boolean>>
  setDescriptionValue: React.Dispatch<React.SetStateAction<string>>
  setDeleting: React.Dispatch<React.SetStateAction<boolean>>
  setToolQuery: React.Dispatch<React.SetStateAction<string>>
  setExpanded: React.Dispatch<React.SetStateAction<string | null>>
  openAdd: () => void
  renameGroup: () => Promise<void>
  saveDescription: () => Promise<void>
  assign: (tool: string, target: string) => Promise<void>
  removeIssues: (items: { owner: string; name: string }[]) => Promise<void>
  clearAssignment: (tool: string) => Promise<void>
  show: (message: string, tone?: ToastTone) => void
}

/** Render one group's detail card content. */
export function renderGroupDetail({
  t,
  data,
  issuesOpen,
  issues,
  group,
  groups,
  groupTools,
  groupMark,
  busy,
  canRename,
  canDelete,
  canGroupTest,
  protectedMessage,
  renaming,
  renameValue,
  editingDescription,
  descriptionValue,
  toolQuery,
  expanded,
  setIssuesOpen,
  setRenaming,
  setRenameValue,
  setEditingDescription,
  setDescriptionValue,
  setDeleting,
  setToolQuery,
  setExpanded,
  openAdd,
  renameGroup,
  saveDescription,
  assign,
  removeIssues,
  clearAssignment,
  show,
}: GroupDetailRenderProps): React.ReactNode {
  return (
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
            <DescriptionEditor
              t={t}
              kind="tool-group"
              id={group.id}
              value={descriptionValue}
              busy={busy}
              onChange={setDescriptionValue}
              onSave={() => void saveDescription()}
              onCancel={() => setEditingDescription(false)}
              onGenerated={(result) => {
                setDescriptionValue(result.text)
                if (result.truncated) show(t('description.truncated'), 'info')
              }}
              onError={(message) => show(message, 'error')}
            />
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
                            {tool.enforceable === false ? <Tag tone="warn">{t('other.tool.unenforced')}</Tag> : null}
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
  )
}
