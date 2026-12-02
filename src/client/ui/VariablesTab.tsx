/**
 * Variables: the list/detail surface for names the MCP forms reference.
 *
 * The panel never invents a value: rows come from the Host, which masks a
 * value the human may not read and withholds one that does not exist. Saving
 * splits into two writes on the Host — metadata into `variables.json`, the
 * value into the credential store — so this tab only sends intent.
 */
import React from 'react'

import type { VariableActor, VariablePermissions, VariableSummaryInfo } from '../../shared/contracts.js'
import { deleteVariable, fetchVariables, saveVariable } from '../api.js'
import type { Translator } from '../context.js'
import { PlusIcon, SearchIcon, TrashIcon, VariableIcon } from './icons.js'
import {
  Button,
  Callout,
  EmptyState,
  Field,
  Modal,
  Section,
  Spinner,
  Switch,
  Tag,
  ToastView,
  useToast,
} from './primitives.js'

/** Props for the variables tab. */
export interface VariablesTabProps {
  t: Translator
  onCount?: (count: number) => void
}

/** The pseudo-selection that opens the create form. */
const NEW = ' __new__'

/** The editable half of one variable. */
interface Draft {
  name: string
  label: string
  description: string
  /** A value to write; empty leaves the stored value alone. */
  value: string
  permissions: Record<VariableActor, VariablePermissions>
}

/** A fresh draft for a new variable: the model may write and rotate but not read or delete. */
function emptyDraft(): Draft {
  return {
    name: '',
    label: '',
    description: '',
    value: '',
    permissions: {
      human: { read: true, write: true, delete: true },
      ai: { read: false, write: true, delete: false },
    },
  }
}

/** The draft that mirrors one stored variable. */
function draftOf(variable: VariableSummaryInfo): Draft {
  return {
    name: variable.name,
    label: variable.label,
    description: variable.description,
    value: variable.value ?? '',
    permissions: {
      human: { ...variable.permissions.human },
      ai: { ...variable.permissions.ai },
    },
  }
}

/** Read a short error message. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Render the variables master/detail surface. */
export function VariablesTab({ t, onCount }: VariablesTabProps): React.JSX.Element {
  const toast = useToast()
  const [variables, setVariables] = React.useState<VariableSummaryInfo[]>([])
  const [warnings, setWarnings] = React.useState<string[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [query, setQuery] = React.useState('')
  const [selected, setSelected] = React.useState<string | null>(null)
  const [draft, setDraft] = React.useState<Draft>(emptyDraft)
  const [busy, setBusy] = React.useState<'save' | 'delete' | null>(null)
  const [deleteTarget, setDeleteTarget] = React.useState<string | null>(null)

  const reload = React.useCallback(async (signal?: AbortSignal): Promise<VariableSummaryInfo[]> => {
    const result = await fetchVariables(signal)
    setVariables(result.variables)
    setWarnings(result.warnings)
    return result.variables
  }, [])

  React.useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    void reload(controller.signal)
      .then(() => setError(null))
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(messageOf(failure))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [reload])

  const current = selected === null || selected === NEW ? undefined : variables.find((row) => row.name === selected)

  // Keep a selection that still exists; otherwise select nothing so the empty
  // state explains the surface instead of opening a random variable.
  React.useEffect(() => {
    if (selected === NEW) return
    if (selected !== null && variables.some((row) => row.name === selected)) return
    setSelected(null)
  }, [variables, selected])

  // Re-seed the draft when the selection changes or the Host reports a new value.
  React.useEffect(() => {
    if (selected === NEW) {
      setDraft(emptyDraft())
      return
    }
    if (current === undefined) return
    setDraft(draftOf(current))
  }, [selected, current?.updatedAt, current?.configured])

  const total = variables.length
  React.useEffect(() => {
    onCount?.(total)
  }, [total, onCount])

  const filtered = variables.filter((row) => {
    const needle = query.trim().toLowerCase()
    if (needle === '') return true
    return `${row.name} ${row.label} ${row.description} ${row.source}`.toLowerCase().includes(needle)
  })

  // The stored value is only known when this actor may read it; treat an
  // unknown baseline as "empty", so typing is a change and an empty field keeps
  // the existing secret.
  const baseline = current?.value ?? ''
  const dirty =
    selected === NEW ||
    (current !== undefined &&
      (draft.label !== current.label ||
        draft.description !== current.description ||
        draft.value !== baseline ||
        JSON.stringify(draft.permissions) !== JSON.stringify(current.permissions)))

  const canWrite = selected === NEW || current?.can.write !== false
  const canRead = current?.can.read !== false

  const save = async (): Promise<void> => {
    setError(null)
    const name = selected === NEW ? draft.name.trim() : (selected as string)
    if (name === '') {
      setError(t('variables.field.nameHint'))
      return
    }
    setBusy('save')
    try {
      const sendsValue = selected === NEW ? draft.value !== '' : draft.value !== baseline
      const saved = await saveVariable({
        name,
        label: draft.label,
        description: draft.description,
        ...(sendsValue ? { value: draft.value } : {}),
        permissions: draft.permissions,
      })
      await reload()
      setSelected(saved.name)
      toast.show(t('variables.saved'))
    } catch (failure) {
      setError(messageOf(failure))
    } finally {
      setBusy(null)
    }
  }

  const clearValue = async (): Promise<void> => {
    if (current === undefined) return
    setBusy('save')
    try {
      await saveVariable({ name: current.name, value: '' })
      await reload()
      toast.show(t('variables.saved'))
    } catch (failure) {
      setError(messageOf(failure))
    } finally {
      setBusy(null)
    }
  }

  const remove = async (): Promise<void> => {
    if (deleteTarget === null) return
    setBusy('delete')
    try {
      await deleteVariable(deleteTarget)
      const next = await reload()
      if (selected === deleteTarget) {
        setSelected(next[0]?.name ?? null)
      }
      toast.show(t('variables.deleted'))
    } catch (failure) {
      setError(messageOf(failure))
    } finally {
      setBusy(null)
      setDeleteTarget(null)
    }
  }

  const permissionRow = (flag: keyof VariablePermissions): React.JSX.Element => (
    <div className="tm-permRow" key={flag}>
      <span className="tm-permName">{t(`variables.perm.${flag}`)}</span>
      {(['human', 'ai'] as const).map((actor) => (
        <span className="tm-permCell" key={actor}>
          <Switch
            checked={draft.permissions[actor][flag]}
            disabled={!canWrite}
            label={`${t(`variables.perm.${actor}`)} ${t(`variables.perm.${flag}`)}`}
            onChange={(next) =>
              setDraft({
                ...draft,
                permissions: { ...draft.permissions, [actor]: { ...draft.permissions[actor], [flag]: next } },
              })
            }
          />
        </span>
      ))}
    </div>
  )

  return (
    <div className="tm-tabBody">
      <div className="tm-split">
        <aside className="tm-card tm-listCard">
          <div className="tm-listHead">
            <span className="tm-listTitle">{t('variables.listTitle')}</span>
            <span className="tm-listCount">{total}</span>
          </div>
          <div className="tm-listSearch">
            <div className="tm-search">
              <SearchIcon size={15} className="tm-searchIcon" />
              <input
                className="tm-searchInput"
                value={query}
                placeholder={t('variables.search')}
                onChange={(event) => setQuery(event.target.value)}
                spellCheck={false}
              />
            </div>
          </div>
          {filtered.length === 0 ? (
            <div className="tm-listEmpty">{loading ? t('variables.loading') : t('variables.empty')}</div>
          ) : (
            <div className="tm-rows">
              {filtered.map((row) => (
                <button
                  type="button"
                  key={row.name}
                  className="tm-row"
                  data-active={selected === row.name}
                  onClick={() => setSelected(row.name)}
                >
                  <span className="tm-rowMain">
                    <span className="tm-rowTitle">
                      <span className="tm-rowName">{row.name}</span>
                    </span>
                    <span className="tm-rowTags">
                      <Tag tone="quiet">{t(`variables.source.${row.source}`)}</Tag>
                      {row.credential === 'unavailable' ? (
                        <Tag tone="warn">{t('variables.credentialUnavailable')}</Tag>
                      ) : row.configured ? null : (
                        <Tag tone="warn">{t('variables.unconfigured')}</Tag>
                      )}
                      {row.permissions.ai.read ? null : <Tag tone="neutral">{t('variables.aiNoRead')}</Tag>}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
          <div className="tm-listFoot">
            <Button
              variant="ghost"
              size="sm"
              icon={<PlusIcon size={13} />}
              onClick={() => {
                setSelected(NEW)
                setDraft(emptyDraft())
              }}
            >
              {t('variables.new')}
            </Button>
          </div>
        </aside>

        <section className="tm-card tm-detailCard">
          {selected === null ? (
            <div className="tm-paneFill">
              <EmptyState
                icon={<VariableIcon size={22} />}
                title={t('variables.emptyDetail')}
                hint={t('variables.emptyDetailHint')}
              />
            </div>
          ) : (
            <>
              <div className="tm-detailScroll">
                <div className="tm-detailHead">
                  <div className="tm-detailTitleRow">
                    <div className="tm-detailTitleText">
                      <h2>{selected === NEW ? t('variables.new') : (current?.name ?? '')}</h2>
                      <div className="tm-detailTags">
                        {current === undefined ? null : (
                          <>
                            <Tag tone="quiet">{t(`variables.source.${current.source}`)}</Tag>
                            <Tag tone={current.configured ? 'ok' : 'warn'}>
                              {current.configured
                                ? t('variables.configured')
                                : current.credential === 'unavailable'
                                  ? t('variables.credentialUnavailable')
                                  : t('variables.unconfigured')}
                            </Tag>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="tm-saveCluster">
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={busy !== null || !dirty || !canWrite}
                        onClick={() => void save()}
                      >
                        {busy === 'save' ? <Spinner size={12} /> : null}
                        {selected === NEW ? t('variables.new') : t('common.saveChanges')}
                      </Button>
                      {selected === NEW ? null : (
                        <Button
                          variant="ghost"
                          size="sm"
                          icon={<TrashIcon size={13} />}
                          disabled={busy !== null || current?.can.delete === false}
                          onClick={() => setDeleteTarget(selected)}
                        >
                          {t('common.delete')}
                        </Button>
                      )}
                    </div>
                  </div>
                </div>

                {error === null ? null : (
                  <Callout tone="error" onDismiss={() => setError(null)}>
                    {error}
                  </Callout>
                )}
                {warnings.length === 0 ? null : <Callout tone="warn">{warnings.join('；')}</Callout>}
                {selected === NEW ? <div className="tm-hintCard">{t('variables.newHint')}</div> : null}

                <Section title={t('variables.section.basics')}>
                  <Field label={t('variables.field.name')} hint={t('variables.field.nameHint')}>
                    <input
                      className="tm-input tm-input--mono"
                      value={draft.name}
                      disabled={selected !== NEW}
                      placeholder="GITHUB_TOKEN"
                      spellCheck={false}
                      onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                    />
                  </Field>
                  <Field label={t('variables.field.label')}>
                    <input
                      className="tm-input"
                      value={draft.label}
                      disabled={!canWrite}
                      onChange={(event) => setDraft({ ...draft, label: event.target.value })}
                    />
                  </Field>
                  <Field label={t('variables.field.description')}>
                    <textarea
                      className="tm-input tm-textarea"
                      rows={2}
                      value={draft.description}
                      disabled={!canWrite}
                      onChange={(event) => setDraft({ ...draft, description: event.target.value })}
                    />
                  </Field>
                  <Field label={t('variables.field.value')}>
                    {canRead ? (
                      <textarea
                        className="tm-input tm-input--mono tm-textarea"
                        rows={3}
                        value={draft.value}
                        disabled={!canWrite}
                        autoComplete="off"
                        spellCheck={false}
                        onChange={(event) => setDraft({ ...draft, value: event.target.value })}
                      />
                    ) : (
                      <textarea
                        className="tm-input tm-input--mono tm-textarea"
                        rows={3}
                        value=""
                        readOnly
                        disabled
                        placeholder={current?.masked ?? ''}
                      />
                    )}
                  </Field>
                  {current?.configured === true && canWrite ? (
                    <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => void clearValue()}>
                      {t('variables.field.valueClear')}
                    </Button>
                  ) : null}
                </Section>

                <Section title={t('variables.section.permissions')} hint={t('variables.section.permissionsHint')}>
                  <div className="tm-permGrid">
                    <div className="tm-permHead">
                      <span />
                      <span>{t('variables.perm.human')}</span>
                      <span>{t('variables.perm.ai')}</span>
                    </div>
                    {(['read', 'write', 'delete'] as const).map(permissionRow)}
                  </div>
                </Section>

                {current === undefined ? null : (
                  <div className="tm-detailMeta">
                    <span>
                      {t('variables.createdAt')} {current.createdAt.slice(0, 10)}
                    </span>
                    <span>
                      {t('variables.updatedAt')} {current.updatedAt.slice(0, 10)}
                    </span>
                  </div>
                )}
              </div>
            </>
          )}
        </section>
      </div>

      {deleteTarget === null ? null : (
        <Modal
          title={t('common.delete')}
          subtitle={t('variables.deleteConfirm', { name: deleteTarget })}
          onClose={() => setDeleteTarget(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
                {t('common.cancel')}
              </Button>
              <Button variant="danger" disabled={busy !== null} onClick={() => void remove()}>
                {t('common.delete')}
              </Button>
            </>
          }
        >
          <p>{deleteTarget}</p>
        </Modal>
      )}
      {toast.toast === null ? null : <ToastView toast={toast.toast} onClose={toast.clear} />}
    </div>
  )
}
