/**
 * `{{ }}` insertion helpers for template-capable MCP fields.
 *
 * A picker only inserts text; the Host owns the translation into the native
 * `${credential:NAME}` template at save time. Insertion is at the caret so a
 * token can be embedded inside a longer value such as `Bearer {{token}}`.
 */
import React from 'react'

import type { VariableSummaryInfo } from '../../shared/contracts.js'
import type { Translator } from '../context.js'

/** Props shared by the picker and the wrapped fields. */
export interface VariablePickerProps {
  variables: readonly VariableSummaryInfo[]
  label: string
  emptyHint: string
  /** One line explaining what picking does, shown above the menu entries. */
  hint: string
  onPick: (name: string) => void
}

/** A small button that opens the variable menu. */
export function VariablePicker({ variables, label, emptyHint, hint, onPick }: VariablePickerProps): React.JSX.Element {
  const [open, setOpen] = React.useState(false)
  const host = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent): void => {
      if (host.current !== null && !host.current.contains(event.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [open])
  return (
    <div className="tm-varPick" ref={host}>
      <button
        type="button"
        className="tm-varPickBtn"
        title={label}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((previous) => !previous)}
      >
        <span className="tm-varPickCaret" aria-hidden="true">
          ▾
        </span>
      </button>
      {open ? (
        <div className="tm-varMenu" role="menu">
          <p className="tm-varMenuHint">{hint}</p>
          {variables.length === 0 ? (
            <p className="tm-varMenuEmpty">{emptyHint}</p>
          ) : (
            variables.map((variable) => (
              <button
                type="button"
                key={variable.name}
                className="tm-varItem"
                role="menuitem"
                onClick={() => {
                  onPick(variable.name)
                  setOpen(false)
                }}
              >
                <code>{`{{${variable.name}}}`}</code>
                {variable.label === '' ? null : <span className="tm-varItemLabel">{variable.label}</span>}
              </button>
            ))
          )}
        </div>
      ) : null}
    </div>
  )
}

/** Props for one wrapped text field. */
export interface VariableInputProps {
  value: string
  onChange: (next: string) => void
  variables: readonly VariableSummaryInfo[]
  t: Translator
  multiline?: boolean
  rows?: number
  placeholder?: string
  className?: string
  autoFocus?: boolean
  spellCheck?: boolean
}

/** A text input or textarea with a variable picker that inserts at the caret. */
export function VariableInput({
  value,
  onChange,
  variables,
  t,
  multiline = false,
  rows = 3,
  placeholder,
  className,
  autoFocus,
  spellCheck,
}: VariableInputProps): React.JSX.Element {
  const field = React.useRef<HTMLInputElement & HTMLTextAreaElement>(null)
  const insert = (name: string): void => {
    const token = `{{${name}}}`
    const element = field.current
    if (element === null) {
      onChange(value + token)
      return
    }
    const start = element.selectionStart ?? value.length
    const end = element.selectionEnd ?? start
    onChange(value.slice(0, start) + token + value.slice(end))
    window.requestAnimationFrame(() => {
      element.focus()
      element.setSelectionRange(start + token.length, start + token.length)
    })
  }
  const inputClass = ['tm-input', 'tm-input--mono', className].filter(Boolean).join(' ')
  return (
    <span className="tm-varField">
      {multiline ? (
        <textarea
          ref={field}
          className={inputClass}
          rows={rows}
          value={value}
          placeholder={placeholder}
          spellCheck={spellCheck}
          autoFocus={autoFocus}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <input
          ref={field}
          className={inputClass}
          value={value}
          placeholder={placeholder}
          spellCheck={spellCheck}
          autoFocus={autoFocus}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
      <VariablePicker
        variables={variables}
        label={t('mcp.field.variables')}
        emptyHint={t('mcp.field.variablesEmpty')}
        hint={t('mcp.field.variablesHint')}
        onPick={insert}
      />
    </span>
  )
}
