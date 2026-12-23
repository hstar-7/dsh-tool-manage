/** Shared inline description editor with a one-click AI generation button. */
import React from 'react'

import type { DescriptionGenerateResult, DescriptionTargetKind } from '../../shared/contracts.ts'
import { HostError, generateDescription } from '../api.ts'
import type { Translator } from '../context.ts'
import { SparkIcon } from './icons.tsx'
import { Button, Spinner } from './primitives.tsx'

/** Small secondary button that asks the Host to write a description. */
export function DescriptionAiButton({
  t,
  kind,
  id,
  disabled = false,
  onGenerated,
  onError,
}: {
  t: Translator
  kind: DescriptionTargetKind
  id: string
  disabled?: boolean
  onGenerated: (result: DescriptionGenerateResult) => void
  onError: (message: string) => void
}): React.JSX.Element {
  const [busy, setBusy] = React.useState(false)
  const controllerRef = React.useRef<AbortController | null>(null)

  React.useEffect(
    () => () => {
      controllerRef.current?.abort()
    },
    [],
  )

  const generate = async (): Promise<void> => {
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    setBusy(true)
    try {
      const result = await generateDescription({ kind, id }, controller.signal)
      if (!controller.signal.aborted) onGenerated(result)
    } catch (caught) {
      if (!controller.signal.aborted) {
        onError(caught instanceof HostError ? caught.message : t('description.generateFailed'))
      }
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null
        if (!controller.signal.aborted) setBusy(false)
      }
    }
  }

  return (
    <Button
      variant="secondary"
      size="sm"
      disabled={disabled || busy}
      title={t('description.ai.tooltip')}
      icon={busy ? <Spinner size={13} /> : <SparkIcon size={13} />}
      onClick={() => {
        void generate()
      }}
    >
      {busy ? t('description.ai.generating') : t('description.ai.button')}
    </Button>
  )
}

/** Controlled input row: description field, AI button, save, and cancel. */
export function DescriptionEditor({
  t,
  kind,
  id,
  value,
  busy = false,
  onChange,
  onSave,
  onCancel,
  onGenerated,
  onError,
}: {
  t: Translator
  kind: DescriptionTargetKind
  id: string
  value: string
  busy?: boolean
  onChange: (value: string) => void
  onSave: () => void
  onCancel: () => void
  onGenerated: (result: DescriptionGenerateResult) => void
  onError: (message: string) => void
}): React.JSX.Element {
  return (
    <div className="tm-groupRename tm-descEditor">
      <input
        className="tm-input"
        value={value}
        autoFocus
        placeholder={t('description.placeholder')}
        aria-label={t('description.field')}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            onSave()
          }
          if (event.key === 'Escape') onCancel()
        }}
      />
      <DescriptionAiButton t={t} kind={kind} id={id} disabled={busy} onGenerated={onGenerated} onError={onError} />
      <Button variant="primary" size="sm" disabled={busy} onClick={onSave}>
        {busy ? <Spinner size={13} /> : null}
        {t('common.saveChanges')}
      </Button>
      <Button variant="ghost" size="sm" disabled={busy} onClick={onCancel}>
        {t('common.cancel')}
      </Button>
    </div>
  )
}
