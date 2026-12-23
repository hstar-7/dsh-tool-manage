/**
 * The create-skill dialog: name, destination root, routing fields, and body.
 */
import React from 'react'

import type { SkillDocumentInfo, SkillRootInfo } from '../../../shared/contracts.ts'
import type { Translator } from '../../context.ts'
import { HostError, createSkill } from '../../api.ts'
import { Button, Callout, Field, Modal, Spinner, Switch } from '../primitives.tsx'
import { PlusIcon } from '../icons.tsx'
import { SKILL_NAME } from './parts.tsx'

export function CreateSkillModal({
  t,
  roots,
  onClose,
  onCreated,
}: {
  t: Translator
  roots: readonly SkillRootInfo[]
  onClose: () => void
  onCreated: (created: SkillDocumentInfo) => void
}): React.JSX.Element {
  const [rootKey, setRootKey] = React.useState(roots[0]?.key ?? '')
  const [name, setName] = React.useState('')
  const [description, setDescription] = React.useState('')
  const [whenToUse, setWhenToUse] = React.useState('')
  const [body, setBody] = React.useState('')
  const [modelInvocable, setModelInvocable] = React.useState(true)
  const [userInvocable, setUserInvocable] = React.useState(true)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  const submit = async (): Promise<void> => {
    setError(null)
    const cleanName = name.trim()
    if (!SKILL_NAME.test(cleanName)) {
      setError(t('skills.error.name'))
      return
    }
    if (description.trim() === '') {
      setError(t('skills.error.description'))
      return
    }
    if (rootKey === '') {
      setError(t('skills.error.root'))
      return
    }
    setBusy(true)
    try {
      const created = await createSkill({
        rootKey,
        name: cleanName,
        description: description.trim(),
        ...(whenToUse.trim() === '' ? {} : { whenToUse: whenToUse.trim() }),
        ...(body.trim() === '' ? {} : { body }),
        disableModelInvocation: !modelInvocable,
        userInvocable,
      })
      onCreated(created)
    } catch (cause) {
      setError(
        cause instanceof HostError
          ? cause.message
          : `${t('common.error')}${cause instanceof Error ? cause.message : String(cause)}`,
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title={t('skills.createTitle')}
      subtitle={t('skills.createSubtitle')}
      onClose={onClose}
      width={640}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            disabled={busy}
            onClick={() => {
              void submit()
            }}
          >
            {busy ? <Spinner size={14} /> : <PlusIcon size={14} />}
            {busy ? t('common.creating') : t('skills.create')}
          </Button>
        </>
      }
    >
      {error === null ? null : <Callout tone="error">{error}</Callout>}
      <div className="tm-grid2">
        <Field label={t('skills.field.name')} hint={t('skills.field.nameHint')}>
          <input
            className="tm-input tm-input--mono"
            value={name}
            autoFocus
            placeholder="my-skill"
            spellCheck={false}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <Field label={t('skills.field.root')} hint={t('skills.field.rootHint')}>
          <select className="tm-input" value={rootKey} onChange={(event) => setRootKey(event.target.value)}>
            {roots.map((root) => (
              <option key={root.key} value={root.key}>
                {root.path}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field label={t('skills.field.description')} hint={t('skills.field.descriptionHint')}>
        <textarea
          className="tm-input tm-textarea"
          rows={3}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </Field>
      <Field label={t('skills.field.whenToUse')} hint={t('skills.field.whenToUseHint')}>
        <textarea
          className="tm-input tm-textarea"
          rows={2}
          value={whenToUse}
          placeholder={t('skills.field.optional')}
          onChange={(event) => setWhenToUse(event.target.value)}
        />
      </Field>
      <div className="tm-invocation tm-invocation--compact">
        <div className="tm-invocationRow">
          <div>
            <p className="tm-invocationTitle">{t('skills.field.modelInvocable')}</p>
            <p className="tm-invocationHint">{t('skills.field.modelInvocableHint')}</p>
          </div>
          <Switch checked={modelInvocable} label={t('skills.field.modelInvocable')} onChange={setModelInvocable} />
        </div>
        <div className="tm-invocationRow">
          <div>
            <p className="tm-invocationTitle">{t('skills.field.userInvocable')}</p>
            <p className="tm-invocationHint">{t('skills.field.userInvocableHint')}</p>
          </div>
          <Switch checked={userInvocable} label={t('skills.field.userInvocable')} onChange={setUserInvocable} />
        </div>
      </div>
      <Field label={t('skills.field.body')} hint={t('skills.field.bodyCreateHint')}>
        <textarea
          className="tm-input tm-input--mono tm-createBody"
          rows={8}
          value={body}
          spellCheck={false}
          placeholder={`# ${name.trim() === '' ? 'my-skill' : name.trim()}\n\n${t('skills.bodyPlaceholder')}`}
          onChange={(event) => setBody(event.target.value)}
        />
      </Field>
      {roots.length === 0 ? <Callout tone="warn">{t('skills.error.noRoots')}</Callout> : null}
    </Modal>
  )
}
