/** One independently loaded prompt template editor. */
import React from 'react'

import { MAX_DESCRIPTION_PROMPT_TEMPLATE } from '../../../shared/description-prompt.ts'
import { MAX_ISSUE_PROMPT_TEMPLATE } from '../../../shared/issue-prompt.ts'
import {
  HostError,
  fetchDescriptionSettings,
  fetchIssueSettings,
  saveDescriptionSettings,
  saveIssueSettings,
} from '../../api.ts'
import type { Translator } from '../../context.ts'
import { Button, Callout, Spinner, Switch } from '../primitives.tsx'

/** One independently loaded prompt template editor. */
export function TemplateSection({
  t,
  mode,
  hidden,
  onNotify,
}: {
  t: Translator
  mode: 'description' | 'issue'
  hidden: boolean
  onNotify: (message: string, tone?: 'success' | 'info' | 'error') => void
}): React.JSX.Element {
  const [draft, setDraft] = React.useState('')
  const [defaultTemplate, setDefaultTemplate] = React.useState('')
  const [allowMcpDelete, setAllowMcpDelete] = React.useState(false)
  const [warnings, setWarnings] = React.useState<string[]>([])
  const [writeBlocked, setWriteBlocked] = React.useState(false)
  const [loading, setLoading] = React.useState(true)
  const [loadError, setLoadError] = React.useState<string | null>(null)
  const [saving, setSaving] = React.useState(false)
  const [attempt, setAttempt] = React.useState(0)

  const description = mode === 'description'
  const maxLength = description ? MAX_DESCRIPTION_PROMPT_TEMPLATE : MAX_ISSUE_PROMPT_TEMPLATE
  const title = description ? t('settings.description.title') : t('settings.issue.title')
  const subtitle = description ? t('settings.description.subtitle') : t('issues.settings.subtitle')
  const hint = description ? t('settings.description.hint') : t('issues.settings.hint')
  const placeholders = description ? t('settings.description.placeholders') : t('issues.settings.placeholders')
  const loadingLabel = description ? t('settings.description.loading') : t('issues.settings.loading')
  const loadFailedLabel = description ? t('settings.description.loadFailed') : t('issues.settings.loadFailed')
  const warningsLabel = description ? t('settings.description.warnings') : t('issues.settings.warnings')
  const resetLabel = description ? t('settings.description.reset') : t('issues.settings.reset')
  const savedLabel = description ? t('settings.description.saved') : t('issues.settings.saved')

  React.useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setLoadError(null)
    const read = mode === 'description' ? fetchDescriptionSettings : fetchIssueSettings
    void read(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return
        setDraft(result.promptTemplate)
        setDefaultTemplate(result.defaultTemplate)
        if (mode === 'issue') setAllowMcpDelete((result as { allowMcpDelete?: boolean }).allowMcpDelete === true)
        setWarnings(result.warnings)
        setWriteBlocked(result.writeBlocked === true)
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted) return
        setLoadError(caught instanceof HostError ? caught.message : t('settings.loadError'))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [attempt, mode, t])

  const save = async (): Promise<void> => {
    if (loading || loadError !== null || writeBlocked || saving) return
    setSaving(true)
    try {
      if (mode === 'description') {
        setDraft(await saveDescriptionSettings(draft))
      } else {
        const saved = await saveIssueSettings({ promptTemplate: draft, allowMcpDelete })
        setDraft(saved.promptTemplate)
        setAllowMcpDelete(saved.allowMcpDelete)
      }
      onNotify(savedLabel, 'success')
    } catch (caught) {
      onNotify(caught instanceof HostError ? caught.message : t('settings.loadError'), 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="tm-settingsSection" hidden={hidden}>
      <div className="tm-settingsSectionHead">
        <h3>{title}</h3>
        <p className="tm-muted">{subtitle}</p>
      </div>
      {loading ? (
        <Callout tone="info" title={loadingLabel}>
          {loadingLabel}
        </Callout>
      ) : null}
      {loadError !== null ? (
        <Callout tone="error" title={loadFailedLabel}>
          {loadError}
          <Button variant="ghost" size="sm" onClick={() => setAttempt((value) => value + 1)}>
            {t('settings.retry')}
          </Button>
        </Callout>
      ) : null}
      {warnings.length > 0 ? (
        <Callout tone="warn" title={warningsLabel}>
          {warnings.join('；')}
        </Callout>
      ) : null}
      {writeBlocked ? <Callout tone="error">{t('settings.writeBlocked')}</Callout> : null}
      {loading || loadError !== null ? null : (
        <>
          <p className="tm-fieldHint">{hint}</p>
          <textarea
            className="tm-input tm-textarea tm-templateTextarea"
            value={draft}
            disabled={writeBlocked || saving}
            spellCheck={false}
            aria-label={title}
            onChange={(event) => setDraft(event.target.value)}
          />
          {description ? null : (
            <div className="tm-settingsGroup">
              <div className="tm-invocationRow">
                <div>
                  <p className="tm-invocationTitle">{t('settings.issue.deleteLabel')}</p>
                  <p className="tm-invocationHint">{t('settings.issue.deleteHint')}</p>
                </div>
                <Switch
                  checked={allowMcpDelete}
                  disabled={writeBlocked || saving}
                  label={t('settings.issue.deleteLabel')}
                  onChange={setAllowMcpDelete}
                />
              </div>
            </div>
          )}
          <div className="tm-settingsFooter">
            <span className="tm-fieldHint tm-settingsMeta">
              <span className="tm-settingsPlaceholders">{placeholders}</span>
              <span className="tm-settingsCount">
                {draft.length}/{maxLength}
              </span>
            </span>
            <span className="tm-toolbarGrow" />
            <Button
              variant="ghost"
              size="sm"
              disabled={writeBlocked || saving || draft === defaultTemplate}
              onClick={() => setDraft(defaultTemplate)}
            >
              {resetLabel}
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={writeBlocked || saving || draft.trim() === ''}
              onClick={() => {
                void save()
              }}
            >
              {saving ? <Spinner size={13} /> : null}
              {saving ? t('common.saving') : t('common.saveChanges')}
            </Button>
          </div>
        </>
      )}
    </section>
  )
}
