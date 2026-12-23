/**
 * Skills tab: the global on-disk skill roots, with a form editor and a raw
 * editor for the instruction file. Writes go through the Host, which owns the
 * path allow-list, the frontmatter rewrite, and provider validation.
 */
import React from 'react'

import { deleteConfigIssues } from '../../api.ts'
import { AgentInjectionCard } from '../AgentInjectionCard.tsx'
import { DevToggle } from '../DevToggle.tsx'
import { InvalidConfigTable } from '../InvalidConfigTable.tsx'
import { Button, Callout, EmptyState, Field, Modal, Spinner, Switch, Tag, ToastView } from '../primitives.tsx'
import { AlertIcon, BookIcon, CheckIcon, PanelIcon, PlusIcon, SearchIcon, TrashIcon } from '../icons.tsx'
import type { SkillsTabProps } from './useSkillsTab.ts'
import { useSkillsTab } from './useSkillsTab.ts'
import { bytes, sourceLabel } from './parts.tsx'
import { CreateSkillModal } from './CreateSkillModal.tsx'
import { renderGroup } from './SkillList.tsx'
import { renderFileDock, renderFileFullscreen } from './SkillDetail.tsx'

export type { SkillsTabProps } from './useSkillsTab.ts'

/** Render the skills master/detail surface. */
export function SkillsTab({ t, onCount, settingsRevision = 0 }: SkillsTabProps): React.JSX.Element {
  const {
    devTargets,
    toast,
    narrow,
    list,
    listLoading,
    listError,
    query,
    setQuery,
    selectedKey,
    setSelectedKey,
    doc,
    docLoading,
    docError,
    rawEditing,
    setRawEditing,
    fields,
    setFields,
    raw,
    setRaw,
    saving,
    saveError,
    setSaveError,
    createOpen,
    setCreateOpen,
    deleteOpen,
    setDeleteOpen,
    issuesOpen,
    setIssuesOpen,
    fileFullscreen,
    setFileFullscreen,
    fileNav,
    setFileNav,
    rootPreview,
    setRootPreview,
    resourcePreview,
    setResourcePreview,
    narrowView,
    setNarrowView,
    collapsed,
    setCollapsed,
    selectedResource,
    setSelectedResource,
    resource,
    resourceLoading,
    resourceError,
    setResourceError,
    filtered,
    groups,
    dirty,
    readonly,
    copy,
    selectSkill,
    save,
    remove,
    load,
    resourceTree,
    primaryRoot,
  } = useSkillsTab({ t, onCount, settingsRevision })

  return (
    <div className="tm-tabBody">
      {listError === null ? null : (
        <Callout tone="error" title={t('skills.error.listTitle')}>
          {listError}
        </Callout>
      )}
      {list !== null && list.warnings.length > 0 ? (
        <Callout tone="warn" title={t('skills.warningsTitle')}>
          {list.warnings.join('；')}
        </Callout>
      ) : null}

      <div
        className="tm-split tm-skillsSplit"
        data-narrow={narrow ? 'true' : 'false'}
        data-view={narrow ? narrowView : 'split'}
      >
        <aside className="tm-card tm-listCard">
          <div className="tm-listHead">
            <span className="tm-listTitle">{t('skills.listTitle')}</span>
            <span className="tm-listCount">{list?.skills.length ?? 0}</span>
          </div>
          <div className="tm-listSearch">
            <div className="tm-search">
              <SearchIcon size={15} className="tm-searchIcon" />
              <input
                className="tm-searchInput"
                value={query}
                placeholder={t('skills.searchPlaceholder')}
                onChange={(event) => setQuery(event.target.value)}
                aria-label={t('skills.searchPlaceholder')}
              />
            </div>
          </div>
          <div className="tm-issueBar">
            <button
              type="button"
              className="tm-issueLink"
              disabled={(list?.issues.length ?? 0) === 0}
              onClick={() => setIssuesOpen(true)}
            >
              <AlertIcon size={13} />
              <span>{t('issues.badge', { count: String(list?.issues.length ?? 0) })}</span>
            </button>
          </div>
          {listLoading && list === null ? (
            <div className="tm-skeletonList">
              {[0, 1, 2].map((index) => (
                <div className="tm-skeletonRow" key={index} />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="tm-listEmpty">
              <p>{query.trim() === '' ? t('skills.emptyList') : t('common.noMatch')}</p>
            </div>
          ) : (
            <div className="tm-groups">
              {groups.map((group) =>
                renderGroup({ t, group, collapsed, setCollapsed, selectedKey, selectSkill, devTargets }),
              )}
            </div>
          )}
          <div className="tm-listFoot">
            <div className="tm-listFootRow">
              <Button
                variant="primary"
                size="sm"
                icon={<PlusIcon size={14} />}
                disabled={primaryRoot === undefined}
                onClick={() => setCreateOpen(true)}
              >
                {t('skills.new')}
              </Button>
            </div>
          </div>
        </aside>

        <section className="tm-card tm-detailCard">
          {narrow ? (
            <div className="tm-narrowBar">
              <Button variant="ghost" size="sm" icon={<PanelIcon size={14} />} onClick={() => setNarrowView('list')}>
                {t('skills.backToList')}
              </Button>
            </div>
          ) : null}
          {selectedKey === null ? (
            <EmptyState
              icon={<BookIcon size={22} />}
              title={t('skills.emptyTitle')}
              hint={t('skills.emptyHint')}
              action={
                primaryRoot === undefined ? undefined : (
                  <Button variant="primary" icon={<PlusIcon size={15} />} onClick={() => setCreateOpen(true)}>
                    {t('skills.new')}
                  </Button>
                )
              }
            />
          ) : docLoading && doc === null ? (
            <div className="tm-paneFill">
              <Spinner size={20} />
            </div>
          ) : doc === null ? (
            <div className="tm-paneFill">
              <Callout tone="error" title={t('skills.error.readTitle')}>
                {docError ?? t('common.error')}
              </Callout>
            </div>
          ) : (
            <div className="tm-detailScroll">
              <div className="tm-detailHead tm-detailHead--skill">
                <div className="tm-detailTitleRow">
                  <div className="tm-detailMark" data-transport="skill">
                    <BookIcon size={18} />
                  </div>
                  <div className="tm-detailTitleText">
                    <h2>{doc.name}</h2>
                    <div className="tm-detailTags">
                      <Tag tone="brand">{sourceLabel(t, doc)}</Tag>
                      {doc.writable ? null : <Tag tone="quiet">{t('skills.badge.readonly')}</Tag>}
                      {doc.valid ? null : <Tag tone="danger">{t('skills.badge.invalid')}</Tag>}
                      {doc.modelInvocable ? null : <Tag tone="warn">{t('skills.badge.manual')}</Tag>}
                      {doc.userInvocable ? null : <Tag tone="quiet">{t('skills.badge.modelOnly')}</Tag>}
                      <Tag tone={dirty ? 'warn' : 'quiet'}>{dirty ? t('common.unsaved') : t('skills.savedHint')}</Tag>
                    </div>
                  </div>
                </div>
                <div className="tm-saveCluster">
                  {readonly ? null : (
                    <>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={!dirty || saving}
                        onClick={() => {
                          if (doc === null) return
                          if (rawEditing) {
                            setRaw(doc.content)
                            setRawEditing(false)
                          } else {
                            setFields({
                              name: doc.name,
                              description: doc.description,
                              whenToUse: doc.whenToUse ?? '',
                              disableModelInvocation: !doc.modelInvocable,
                              userInvocable: doc.userInvocable,
                            })
                          }
                          setSaveError(null)
                        }}
                      >
                        {t('common.reset')}
                      </Button>
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={!dirty || saving}
                        onClick={() => {
                          void save()
                        }}
                      >
                        {saving ? <Spinner size={14} /> : <CheckIcon size={14} />}
                        {saving ? t('common.saving') : t('common.saveChanges')}
                      </Button>
                      <Button
                        variant="danger"
                        size="sm"
                        className="tm-btn--dangerSolid"
                        icon={<TrashIcon size={14} />}
                        onClick={() => setDeleteOpen(true)}
                      >
                        {t('common.delete')}
                      </Button>
                    </>
                  )}
                </div>
              </div>

              {doc.valid ? null : (
                <Callout tone="error" title={t('skills.invalidTitle')}>
                  {doc.issue === undefined ? t('skills.invalidHint') : doc.issue}
                </Callout>
              )}
              {readonly ? (
                <Callout tone="info" title={t('skills.readonlyTitle')}>
                  {t('skills.readonlyHint')}
                </Callout>
              ) : null}
              {saveError === null ? null : (
                <Callout tone="error" onDismiss={() => setSaveError(null)}>
                  {saveError}
                </Callout>
              )}

              {fileFullscreen ? null : (
                <div className="tm-skillInfo">
                  <section className="tm-section tm-skillMeta">
                    <div className="tm-sectionHead">
                      <h3 className="tm-sectionTitle">{t('skills.meta.title')}</h3>
                      <span className="tm-sectionStat">{t('skills.meta.hint')}</span>
                    </div>
                    <div className="tm-readonlyRow tm-readonlyRow--path">
                      <span className="tm-readonlyLabel">{t('skills.field.path')}</span>
                      <code className="tm-code tm-code--sm" title={doc.path}>
                        {doc.path ?? '—'}
                      </code>
                      <span className="tm-pathStats">
                        {t('skills.stats', {
                          lines: String(doc.content.split('\n').length),
                          bytes: bytes(doc.bytes),
                        })}
                      </span>
                    </div>
                    {doc.valid ? (
                      <div className="tm-readonlyRow">
                        <span className="tm-readonlyLabel">{t('skills.field.name')}</span>
                        <code className="tm-code">{doc.name}</code>
                        <span className="tm-readonlyHint">{t('skills.field.nameLocked')}</span>
                      </div>
                    ) : (
                      <Field label={t('skills.field.name')} hint={t('skills.field.nameHint')}>
                        <input
                          className="tm-input tm-input--mono"
                          value={fields.name}
                          disabled={readonly || rawEditing}
                          onChange={(event) => setFields({ ...fields, name: event.target.value })}
                        />
                      </Field>
                    )}
                    <Field label={t('skills.field.description')} hint={t('skills.field.descriptionHint')}>
                      <textarea
                        className="tm-input tm-textarea"
                        rows={3}
                        value={fields.description}
                        disabled={readonly || rawEditing}
                        onChange={(event) => setFields({ ...fields, description: event.target.value })}
                      />
                    </Field>
                    <Field label={t('skills.field.whenToUse')} hint={t('skills.field.whenToUseHint')}>
                      <textarea
                        className="tm-input tm-textarea"
                        rows={3}
                        value={fields.whenToUse}
                        disabled={readonly || rawEditing}
                        placeholder={t('skills.field.optional')}
                        onChange={(event) => setFields({ ...fields, whenToUse: event.target.value })}
                      />
                    </Field>
                    <div className="tm-invocation tm-invocation--compact">
                      <div className="tm-invocationRow">
                        <div>
                          <p className="tm-invocationTitle">{t('skills.field.modelInvocable')}</p>
                          <p className="tm-invocationHint">{t('skills.field.modelInvocableHint')}</p>
                        </div>
                        <Switch
                          checked={!fields.disableModelInvocation}
                          disabled={readonly || rawEditing}
                          label={t('skills.field.modelInvocable')}
                          onChange={(next) => setFields({ ...fields, disableModelInvocation: !next })}
                        />
                      </div>
                      <div className="tm-invocationRow">
                        <div>
                          <p className="tm-invocationTitle">{t('skills.field.userInvocable')}</p>
                          <p className="tm-invocationHint">{t('skills.field.userInvocableHint')}</p>
                        </div>
                        <Switch
                          checked={fields.userInvocable}
                          disabled={readonly || rawEditing}
                          label={t('skills.field.userInvocable')}
                          onChange={(next) => setFields({ ...fields, userInvocable: next })}
                        />
                      </div>
                      <DevToggle
                        t={t}
                        kind="skill"
                        name={doc.name}
                        row
                        disabled={!doc.valid || !doc.modelInvocable}
                        label={t('dev.switch')}
                        description={t('dev.skillHint')}
                      />
                    </div>
                  </section>

                  <AgentInjectionCard key={doc.path ?? doc.name} target={doc.name} kind="skill" t={t} />
                </div>
              )}

              {fileFullscreen
                ? renderFileFullscreen({
                    t,
                    doc,
                    narrow,
                    selectedResource,
                    setSelectedResource,
                    setResourceError,
                    fileNav,
                    setFileNav,
                    readonly,
                    rawEditing,
                    setRawEditing,
                    raw,
                    setRaw,
                    rootPreview,
                    setRootPreview,
                    resourceLoading,
                    resourceError,
                    resource,
                    resourcePreview,
                    setResourcePreview,
                    copy,
                    setSaveError,
                    setFileFullscreen,
                    resourceTree,
                  })
                : renderFileDock({
                    t,
                    doc,
                    selectedResource,
                    setSelectedResource,
                    setResourceError,
                    setFileFullscreen,
                    setFileNav,
                    resourceTree,
                  })}
            </div>
          )}
        </section>
      </div>

      {createOpen && list !== null ? (
        <CreateSkillModal
          t={t}
          roots={list.roots.filter((root) => root.writable)}
          onClose={() => setCreateOpen(false)}
          onCreated={(created) => {
            setCreateOpen(false)
            toast.show(t('skills.toast.created'))
            setSelectedKey(created.path ?? null)
            setNarrowView('detail')
            void load(undefined, true)
          }}
        />
      ) : null}

      {deleteOpen && doc !== null ? (
        <Modal
          title={t('skills.deleteTitle')}
          subtitle={t('skills.deleteText', { name: doc.name })}
          onClose={() => setDeleteOpen(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setDeleteOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="danger"
                disabled={saving}
                onClick={() => {
                  void remove()
                }}
              >
                {saving ? <Spinner size={14} /> : <TrashIcon size={14} />}
                {t('common.delete')}
              </Button>
            </>
          }
        >
          <Callout tone="warn">{t('skills.deleteHint')}</Callout>
        </Modal>
      ) : null}

      {issuesOpen ? (
        <Modal title={t('issues.title')} onClose={() => setIssuesOpen(false)} width={860}>
          <InvalidConfigTable
            t={t}
            source="skill"
            issues={list?.issues ?? []}
            embedded
            onBack={() => setIssuesOpen(false)}
            onDelete={async (items) => {
              await deleteConfigIssues({ source: 'skill', items })
              await load(undefined, true)
            }}
          />
        </Modal>
      ) : null}
      {toast.toast === null ? null : <ToastView toast={toast.toast} onClose={toast.clear} />}
    </div>
  )
}
