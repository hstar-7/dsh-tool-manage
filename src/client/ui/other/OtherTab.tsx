/**
 * Other tools tab: non-MCP tools grouped by the user.
 *
 * The left column is the group list; the right column is one group with its
 * injection rule, group-level test switch, and tool table. The Host owns group
 * storage, protection, and the deny compiler; this page only edits those
 * shapes through the routes.
 */
import React from 'react'

import { useOtherTab } from './useOtherTab.ts'
import type { OtherTabProps } from './useOtherTab.ts'
import { ToolPicker, groupName } from './ToolPicker.tsx'
import { renderGroupDetail } from './GroupDetail.tsx'
import { AlertIcon, FolderIcon, PlusIcon, RefreshIcon, SearchIcon } from '../icons.tsx'
import { Button, Callout, Field, Modal, Spinner, Tag, ToastView } from '../primitives.tsx'

export type { OtherTabProps } from './useOtherTab.ts'

/** Render the grouped non-MCP tool catalog. */
export function OtherTab({ t, onCount }: OtherTabProps): React.JSX.Element {
  const {
    toast,
    clear,
    show,
    load,
    data,
    loading,
    error,
    actionError,
    setActionError,
    query,
    setQuery,
    toolQuery,
    setToolQuery,
    setSelectedGroup,
    expanded,
    setExpanded,
    issuesOpen,
    setIssuesOpen,
    busy,
    creating,
    setCreating,
    newName,
    setNewName,
    newDescription,
    setNewDescription,
    createSelected,
    setCreateSelected,
    adding,
    setAdding,
    addSelected,
    setAddSelected,
    pickerQuery,
    setPickerQuery,
    renaming,
    setRenaming,
    renameValue,
    setRenameValue,
    editingDescription,
    setEditingDescription,
    descriptionValue,
    setDescriptionValue,
    deleting,
    setDeleting,
    groups,
    group,
    groupMark,
    filteredGroups,
    groupTools,
    movableTools,
    addCandidates,
    issues,
    unknownCount,
    openCreate,
    openAdd,
    createGroup,
    addTools,
    renameGroup,
    saveDescription,
    removeGroup,
    assign,
    removeIssues,
    clearAssignment,
    canRename,
    canDelete,
    canGroupTest,
    protectedMessage,
  } = useOtherTab({ t, onCount })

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

        {renderGroupDetail({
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
        })}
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
