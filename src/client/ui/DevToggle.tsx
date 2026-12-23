/** The inline DEV test-mode switch used by detail pages. */
import React from 'react'

import type { DevTargetKind } from '../../shared/dev.ts'
import type { Translator } from '../context.ts'
import { useDevMark } from '../dev-store.ts'
import { HostError } from '../api.ts'
import { Switch, Tag } from './primitives.tsx'
import { DevIcon } from './icons.tsx'

/** Props for one inline switch. */
export interface DevToggleProps {
  t: Translator
  kind: DevTargetKind
  name: string
  /** A server mark already covers this target; no independent switch. */
  inherited?: boolean
  disabled?: boolean
  label?: string
  /** Render only the switch/tag, for a table column. */
  compact?: boolean
  /** Render as a title/description/switch row, matching the Skill switches. */
  row?: boolean
  description?: string
  /** Override the inherited tag copy (a group vs an MCP server). */
  inheritedLabel?: string
}

/** Render one inline switch, with an inline error instead of a toast. */
export function DevToggle({
  t,
  kind,
  name,
  inherited = false,
  disabled = false,
  label,
  compact = false,
  row = false,
  description,
  inheritedLabel,
}: DevToggleProps): React.JSX.Element {
  const { marked, set } = useDevMark(kind, name)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  const change = async (next: boolean): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await set(next)
    } catch (caught) {
      setError(caught instanceof HostError ? caught.message : t('common.error'))
    } finally {
      setBusy(false)
    }
  }

  const control =
    inherited === true ? (
      <Tag tone="quiet">{inheritedLabel ?? t('dev.inherited')}</Tag>
    ) : (
      <Switch
        checked={marked}
        disabled={disabled || busy}
        label={label ?? t('dev.switch')}
        onChange={(next) => {
          void change(next)
        }}
      />
    )

  if (row) {
    return (
      <div className="tm-invocationRow">
        <div>
          <p className="tm-invocationTitle">{label ?? t('dev.switch')}</p>
          {description === undefined ? null : <p className="tm-invocationHint">{description}</p>}
          {error === null ? null : <p className="tm-devToggleError">{error}</p>}
        </div>
        {control}
      </div>
    )
  }

  return (
    <div
      className={compact ? 'tm-devToggle tm-devToggle--compact' : 'tm-devToggle'}
      data-marked={marked}
      title={error ?? undefined}
    >
      {compact ? null : (
        <span className="tm-devToggleLabel">
          <DevIcon size={13} />
          {label ?? t('dev.switch')}
        </span>
      )}
      {control}
      {error === null || compact ? null : <span className="tm-devToggleError">{error}</span>}
    </div>
  )
}
