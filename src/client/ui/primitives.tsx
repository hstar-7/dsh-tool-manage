/** Small token-styled controls shared by both management tabs. */
import React from 'react'

import type { VariableSummaryInfo } from '../../shared/contracts.ts'
import { VariablePicker } from './VariablePicker.tsx'

import { AlertIcon, CheckIcon, CloseIcon, PlusIcon } from './icons.tsx'
import type { Translator } from '../context.ts'

/** Button visual weight. */
export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'

/** Token-styled button. */
export function Button({
  variant = 'secondary',
  size = 'md',
  icon,
  children,
  className,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant
  size?: 'sm' | 'md'
  icon?: React.ReactNode
}): React.JSX.Element {
  return (
    <button
      {...rest}
      type={rest.type ?? 'button'}
      className={['tm-btn', `tm-btn--${variant}`, `tm-btn--${size}`, className].filter(Boolean).join(' ')}
    >
      {icon === undefined ? null : <span className="tm-btnIcon">{icon}</span>}
      {children}
    </button>
  )
}

/** Accessible switch. */
export function Switch({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean
  onChange: (next: boolean) => void
  disabled?: boolean
  label: string
}): React.JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={label}
      className="tm-switch"
      data-on={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span className="tm-switchThumb" />
    </button>
  )
}

/** One labelled form control. */
export function Field({
  label,
  hint,
  error,
  htmlFor,
  children,
}: {
  label: string
  hint?: string
  error?: string
  htmlFor?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="tm-field">
      <label className="tm-fieldLabel" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {error === undefined ? null : <p className="tm-fieldError">{error}</p>}
      {hint === undefined ? null : <p className="tm-fieldHint">{hint}</p>}
    </div>
  )
}

/** A section heading inside a detail card. */
export function Section({
  title,
  hint,
  action,
  children,
}: {
  title: string
  hint?: string
  action?: React.ReactNode
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="tm-section">
      <div className="tm-sectionHead">
        <h3 className="tm-sectionTitle">{title}</h3>
        {action === undefined ? null : <div className="tm-sectionAction">{action}</div>}
      </div>
      {hint === undefined ? null : <p className="tm-sectionHint">{hint}</p>}
      <div className="tm-sectionBody">{children}</div>
    </section>
  )
}

/** Spinner used by buttons and lazy panes. */
export function Spinner({ size = 14 }: { size?: number }): React.JSX.Element {
  return <span className="tm-spinner" style={{ width: size, height: size }} aria-hidden="true" />
}

/** Small badge. */
export function Tag({
  tone = 'neutral',
  children,
  title,
}: {
  tone?: 'neutral' | 'brand' | 'dev' | 'ok' | 'warn' | 'danger' | 'quiet'
  children: React.ReactNode
  title?: string
}): React.JSX.Element {
  return (
    <span className="tm-tag" data-tone={tone} title={title}>
      {children}
    </span>
  )
}

/** Empty list / empty detail placeholder. */
export function EmptyState({
  icon,
  title,
  hint,
  action,
}: {
  icon: React.ReactNode
  title: string
  hint?: string
  action?: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="tm-empty">
      <div className="tm-emptyIcon">{icon}</div>
      <p className="tm-emptyTitle">{title}</p>
      {hint === undefined ? null : <p className="tm-emptyHint">{hint}</p>}
      {action === undefined ? null : <div className="tm-emptyAction">{action}</div>}
    </div>
  )
}

/** A quiet body card for secondary explanation, below a detail header. */
export function HintCard({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <div className="tm-hintCard">{children}</div>
}

/** Inline warning used for Host refusals and invalid files. */
export function Callout({
  tone = 'warn',
  title,
  children,
  onDismiss,
}: {
  tone?: 'warn' | 'error' | 'info'
  title?: string
  children: React.ReactNode
  onDismiss?: () => void
}): React.JSX.Element {
  return (
    <div className="tm-callout" data-tone={tone} role="status">
      <span className="tm-calloutIcon">{tone === 'info' ? <CheckIcon size={15} /> : <AlertIcon size={15} />}</span>
      <div className="tm-calloutBody">
        {title === undefined ? null : <p className="tm-calloutTitle">{title}</p>}
        <div className="tm-calloutText">{children}</div>
      </div>
      {onDismiss === undefined ? null : (
        <button type="button" className="tm-iconBtn" onClick={onDismiss} aria-label="dismiss">
          <CloseIcon size={14} />
        </button>
      )}
    </div>
  )
}

/** Modal shell with overlay, Escape handling, and a scroll-safe card. */
export function Modal({
  title,
  subtitle,
  onClose,
  footer,
  children,
  width = 560,
}: {
  title: string
  subtitle?: string
  onClose: () => void
  footer?: React.ReactNode
  children: React.ReactNode
  width?: number
}): React.JSX.Element {
  React.useEffect(() => {
    const handler = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onClose])
  return (
    <div
      className="tm-overlay"
      // Pointer events cover mouse, pen and touch; a touch tap does not always
      // synthesize the mousedown that used to back this handler.
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="tm-modal" style={{ width }} role="dialog" aria-modal="true" aria-label={title}>
        <div className="tm-modalHead">
          <div>
            <h2 className="tm-modalTitle">{title}</h2>
            {subtitle === undefined ? null : <p className="tm-modalSubtitle">{subtitle}</p>}
          </div>
          <button type="button" className="tm-iconBtn" onClick={onClose} aria-label="close">
            <CloseIcon size={16} />
          </button>
        </div>
        <div className="tm-modalBody">{children}</div>
        {footer === undefined ? null : <div className="tm-modalFoot">{footer}</div>}
      </div>
    </div>
  )
}

/** Toast tone. */
export type ToastTone = 'success' | 'error' | 'info'

/** One transient notice. */
export interface ToastMessage {
  id: number
  tone: ToastTone
  text: string
}

/** Toast queue with a single visible message. */
export function useToast(): {
  toast: ToastMessage | null
  show: (text: string, tone?: ToastTone) => void
  clear: () => void
} {
  const [toast, setToast] = React.useState<ToastMessage | null>(null)
  const timer = React.useRef<number | undefined>(undefined)
  const seq = React.useRef(0)
  const clear = React.useCallback(() => {
    if (timer.current !== undefined) window.clearTimeout(timer.current)
    timer.current = undefined
    setToast(null)
  }, [])
  const show = React.useCallback((text: string, tone: ToastTone = 'success') => {
    if (timer.current !== undefined) window.clearTimeout(timer.current)
    seq.current += 1
    setToast({ id: seq.current, tone, text })
    timer.current = window.setTimeout(() => setToast(null), 4200)
  }, [])
  React.useEffect(() => () => clear(), [clear])
  return { toast, show, clear }
}

/** Rendered toast. */
export function ToastView({ toast, onClose }: { toast: ToastMessage; onClose: () => void }): React.JSX.Element {
  return (
    <div className="tm-toast" data-tone={toast.tone} role="status">
      <span className="tm-toastIcon">
        {toast.tone === 'success' ? (
          <CheckIcon size={15} />
        ) : toast.tone === 'error' ? (
          <AlertIcon size={15} />
        ) : (
          <CheckIcon size={15} />
        )}
      </span>
      <span className="tm-toastText">{toast.text}</span>
      <button type="button" className="tm-iconBtn" onClick={onClose} aria-label="dismiss">
        <CloseIcon size={13} />
      </button>
    </div>
  )
}

/** One key/value row the editor owns locally so empty drafts are possible. */
interface KeyValueRow {
  id: number
  key: string
  value: string
}

/** Convert an object to editor rows. */
function rowsOf(value: Record<string, string>): KeyValueRow[] {
  return Object.entries(value).map(([key, entry], index) => ({ id: index, key, value: entry }))
}

/** Build an object from valid rows, letting the last duplicate win. */
function objectOf(rows: readonly KeyValueRow[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const row of rows) {
    if (row.key.trim() === '') continue
    out[row.key.trim()] = row.value
  }
  return out
}

/** Editable key/value list for headers and environment variables. */
export function KeyValueEditor({
  value,
  onChange,
  resetKey,
  keyPlaceholder,
  valuePlaceholder,
  addLabel,
  emptyHint,
  variables,
  t,
}: {
  value: Record<string, string>
  onChange: (next: Record<string, string>) => void
  /** Changes when an external reset or selection change must replace the local rows. */
  resetKey: string
  keyPlaceholder: string
  valuePlaceholder: string
  addLabel: string
  emptyHint: string
  /** When present, each row offers the `{{name}}` picker. */
  variables?: readonly VariableSummaryInfo[]
  t: Translator
}): React.JSX.Element {
  const [rows, setRows] = React.useState<KeyValueRow[]>(() => rowsOf(value))
  const seq = React.useRef(rows.length)
  React.useEffect(() => {
    setRows(rowsOf(value))
    seq.current = Object.keys(value).length
    // The parent bumps resetKey when it replaces the draft.
  }, [resetKey])
  const commit = (next: KeyValueRow[]): void => {
    setRows(next)
    onChange(objectOf(next))
  }
  const update = (id: number, patch: Partial<KeyValueRow>): void => {
    commit(rows.map((row) => (row.id === id ? { ...row, ...patch } : row)))
  }
  return (
    <div className="tm-kv">
      {rows.length === 0 ? <p className="tm-kvEmpty">{emptyHint}</p> : null}
      {rows.map((row) => (
        <div className="tm-kvRow" key={row.id}>
          <input
            className="tm-input tm-input--mono tm-kvKey"
            value={row.key}
            placeholder={keyPlaceholder}
            spellCheck={false}
            onChange={(event) => update(row.id, { key: event.target.value })}
          />
          <div className="tm-kvValue">
            <input
              className="tm-input tm-input--mono"
              value={row.value}
              placeholder={valuePlaceholder}
              spellCheck={false}
              onChange={(event) => update(row.id, { value: event.target.value })}
            />
            {variables === undefined ? null : (
              <VariablePicker
                variables={variables}
                label={t('mcp.field.variables')}
                emptyHint={t('mcp.field.variablesEmpty')}
                hint={t('mcp.field.variablesHint')}
                onPick={(name) => update(row.id, { value: `${row.value}{{${name}}}` })}
              />
            )}
          </div>
          <button
            type="button"
            className="tm-iconBtn tm-kvRemove"
            aria-label={t('common.remove')}
            title={t('common.remove')}
            onClick={() => commit(rows.filter((candidate) => candidate.id !== row.id))}
          >
            <CloseIcon size={14} />
          </button>
        </div>
      ))}
      <Button
        variant="ghost"
        size="sm"
        icon={<PlusIcon size={13} />}
        className="tm-kvAdd"
        onClick={() => {
          seq.current += 1
          commit([...rows, { id: seq.current, key: '', value: '' }])
        }}
      >
        {addLabel}
      </Button>
    </div>
  )
}
