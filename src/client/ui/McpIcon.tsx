/**
 * Text glyphs for MCP servers.
 *
 * DSH does not carry a per-server icon, so the panel derives one from the
 * server name and lets the user override it with a short letter pair or an
 * emoji. Overrides live in the policy document (`icons`), next to the injection
 * rules, so every browser sees the same glyph and the Agent can read/edit it.
 */
import React from 'react'

import type { Translator } from '../context.ts'
import { Button } from './primitives.tsx'

/** Resolve the glyph and the font size that fits the square. */
function glyphOf(name: string, icon: string | undefined, size: number): { text: string; fontSize: number } {
  const custom = icon?.trim()
  const text = custom !== undefined && custom !== '' ? custom : (Array.from(name.trim())[0] ?? '?')
  const chars = Array.from(text)
  const normalized = chars.length === 1 ? text.toUpperCase() : text
  const fontSize =
    chars.length <= 1 ? Math.round(size * 0.44) : chars.length === 2 ? Math.round(size * 0.34) : Math.round(size * 0.24)
  return { text: normalized, fontSize }
}

/** Decorative text glyph; the surrounding box owns border and background. */
export function McpGlyph({
  name,
  icon,
  size = 28,
  className,
}: {
  name: string
  icon?: string
  size?: number
  className?: string
}): React.JSX.Element {
  const glyph = glyphOf(name, icon, size)
  return (
    <span
      className={['tm-mcpGlyph', className].filter(Boolean).join(' ')}
      style={{ fontSize: glyph.fontSize }}
      aria-hidden="true"
    >
      {glyph.text}
    </span>
  )
}

/** Describe a failure without assuming one error shape. */
function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}

/**
 * The detail-header mark, clickable to edit the glyph.
 *
 * `onSave('')` resets to the derived first character; other values are trimmed
 * by the Host. The editor is deliberately inline: a modal for two characters
 * would be heavier than the field itself.
 */
export function McpIconButton({
  name,
  icon,
  t,
  onSave,
}: {
  name: string
  icon: string | undefined
  t: Translator
  onSave: (value: string) => Promise<void>
}): React.JSX.Element {
  const [open, setOpen] = React.useState(false)
  const [draft, setDraft] = React.useState(icon ?? '')
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  const submit = async (value: string): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await onSave(value)
      setOpen(false)
    } catch (cause) {
      setError(messageOf(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="tm-detailMarkWrap">
      <button
        type="button"
        className="tm-detailMark tm-detailMark--button"
        aria-label={t('mcp.icon.edit')}
        title={t('mcp.icon.edit')}
        onClick={() => {
          setDraft(icon ?? '')
          setError(null)
          setOpen((value) => !value)
        }}
      >
        <McpGlyph name={name} icon={icon} size={40} />
        <span className="tm-iconEditBadge" aria-hidden="true">
          ✎
        </span>
      </button>
      {open ? (
        <div className="tm-iconPopover" role="dialog" aria-label={t('mcp.icon.edit')}>
          <p className="tm-iconPopoverTitle">{t('mcp.icon.edit')}</p>
          <input
            className="tm-input tm-iconInput"
            autoFocus
            maxLength={16}
            value={draft}
            placeholder={t('mcp.icon.placeholder')}
            aria-label={t('mcp.icon.edit')}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                void submit(draft)
              }
              if (event.key === 'Escape') {
                event.preventDefault()
                setOpen(false)
              }
            }}
          />
          <p className="tm-muted tm-iconHint">{t('mcp.icon.hint')}</p>
          {error === null ? null : <p className="tm-iconError">{error}</p>}
          <div className="tm-iconActions">
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void submit('')}>
              {t('mcp.icon.reset')}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button size="sm" disabled={busy} onClick={() => void submit(draft)}>
              {t('mcp.icon.save')}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
