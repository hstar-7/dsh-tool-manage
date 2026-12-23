/**
 * Global banner for state documents whose schema version is unsupported or
 * whose file cannot be parsed. Offers raw export and an explicitly confirmed
 * reset (backup first); no silent overwrite happens anywhere else.
 */
import React from 'react'

import type { StateDocumentInfo } from '../../shared/contracts.ts'
import { exportStateDocument, fetchStateDocuments, resetStateDocument } from '../api.ts'
import type { Translator } from '../context.ts'
import { Button, Callout, Spinner } from './primitives.tsx'

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Render nothing when every document is healthy. */
export function StateDocumentBanner({ t }: { t: Translator }): React.JSX.Element | null {
  const [documents, setDocuments] = React.useState<StateDocumentInfo[]>([])
  const [busy, setBusy] = React.useState<string | null>(null)
  const [notice, setNotice] = React.useState<string | null>(null)
  const [error, setError] = React.useState<string | null>(null)

  React.useEffect(() => {
    let cancelled = false
    const controller = new AbortController()
    void (async () => {
      try {
        const result = await fetchStateDocuments(controller.signal)
        if (!cancelled) setDocuments(result.documents.filter((doc) => doc.status !== 'ok'))
      } catch {
        // A missing status route must not break the rest of the panel.
      }
    })()
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [])

  const degraded = documents.filter((doc) => doc.status !== 'ok')
  if (degraded.length === 0) return null

  const copyRaw = async (doc: StateDocumentInfo): Promise<void> => {
    setBusy(doc.id)
    setError(null)
    setNotice(null)
    try {
      const exported = await exportStateDocument(doc.id)
      const raw = exported.raw ?? doc.raw ?? ''
      try {
        await navigator.clipboard.writeText(raw)
        setNotice(t('stateDocs.copied'))
      } catch {
        setError(t('stateDocs.exportFailed', { error: 'clipboard unavailable' }))
      }
    } catch (cause) {
      setError(t('stateDocs.exportFailed', { error: messageOf(cause) }))
    } finally {
      setBusy(null)
    }
  }

  const reset = async (doc: StateDocumentInfo): Promise<void> => {
    if (typeof window !== 'undefined' && !window.confirm(t('stateDocs.resetConfirm', { file: doc.file }))) return
    setBusy(doc.id)
    setError(null)
    setNotice(null)
    try {
      await resetStateDocument(doc.id)
      window.location.reload()
    } catch (cause) {
      setError(messageOf(cause))
      setBusy(null)
    }
  }

  return (
    <div className="tm-stateDocs">
      <Callout tone="warn" title={t('stateDocs.title')}>
        <p className="tm-calloutText">{t('stateDocs.hint')}</p>
        {notice === null ? null : <p className="tm-muted">{notice}</p>}
        {error === null ? null : <p className="tm-fieldError">{error}</p>}
        <ul className="tm-stateDocList">
          {degraded.map((doc) => (
            <li key={doc.id} className="tm-stateDocRow">
              <div className="tm-stateDocText">
                <strong>{doc.file}</strong>
                <span>
                  {doc.status === 'unsupported'
                    ? t('stateDocs.unsupported', {
                        found: String(doc.foundVersion ?? '?'),
                        min: String(doc.minVersion),
                        max: String(doc.currentVersion),
                      })
                    : t('stateDocs.corrupt', {
                        min: String(doc.minVersion),
                        max: String(doc.currentVersion),
                        reason: doc.reason ?? '',
                      })}
                </span>
              </div>
              <div className="tm-stateDocActions">
                <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => void copyRaw(doc)}>
                  {busy === doc.id ? <Spinner size={12} /> : null}
                  {t('stateDocs.copyRaw')}
                </Button>
                <Button size="sm" variant="danger" disabled={busy !== null} onClick={() => void reset(doc)}>
                  {t('stateDocs.reset')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </Callout>
    </div>
  )
}
