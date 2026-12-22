/** Full-screen settings: grouped navigation on the left, one section at a time. */
import React from 'react'

import type { SkillRootInfo } from '../../shared/contracts.js'
import { MAX_DESCRIPTION_PROMPT_TEMPLATE } from '../../shared/description-prompt.js'
import { MAX_ISSUE_PROMPT_TEMPLATE } from '../../shared/issue-prompt.js'
import {
  HostError,
  fetchDescriptionSettings,
  fetchIssueSettings,
  fetchSkillRoots,
  saveDescriptionSettings,
  saveIssueSettings,
  saveSkillRoots,
} from '../api.js'
import type { Translator } from '../context.js'
import { helpMarkdown } from '../help.js'
import { MarkdownView } from './Markdown.js'
import { CloseIcon, FolderIcon, HelpIcon, PlusIcon, SparkIcon, TrashIcon, WrenchIcon } from './icons.js'
import { Button, Callout, Spinner, Switch, ToastView, useToast } from './primitives.js'

/** Props for the panel-wide settings surface. */
export interface SettingsModalProps {
  t: Translator
  onClose: () => void
  /** Called after skill scan directories were saved. */
  onSkillRootsSaved: () => void
}

type SettingsSectionId = 'description' | 'issue' | 'skills' | 'help'

/** Render the full-screen settings dialog. */
export function SettingsModal({ t, onClose, onSkillRootsSaved }: SettingsModalProps): React.JSX.Element {
  const toast = useToast()
  const [active, setActive] = React.useState<SettingsSectionId>('description')
  const titleId = React.useId()
  const panelRef = React.useRef<HTMLDivElement>(null)
  const navRef = React.useRef<HTMLElement>(null)

  React.useEffect(() => {
    const handler = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onClose()
        return
      }
      if (event.key !== 'Tab') return
      const panel = panelRef.current
      if (panel === null) return
      const focusables = Array.from(
        panel.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.getClientRects().length > 0)
      if (focusables.length === 0) {
        event.preventDefault()
        panel.focus()
        return
      }
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      if (first === undefined || last === undefined) return
      const focused = document.activeElement
      if (event.shiftKey) {
        if (focused === first || !panel.contains(focused)) {
          event.preventDefault()
          last.focus()
        }
      } else if (focused === last || !panel.contains(focused)) {
        event.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onClose])

  React.useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const target = navRef.current?.querySelector<HTMLElement>('[aria-current="true"]') ?? panelRef.current
    target?.focus()
    return () => previous?.focus()
  }, [])

  const notify = (message: string, tone?: 'success' | 'info' | 'error'): void => {
    toast.show(message, tone)
  }

  return (
    <>
      <div className="tm-settingsOverlay">
        <div
          ref={panelRef}
          className="tm-settingsPanel"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          tabIndex={-1}
        >
          <button
            type="button"
            className="tm-iconBtn tm-settingsClose"
            onClick={onClose}
            aria-label={t('settings.close')}
            title={t('settings.close')}
          >
            <CloseIcon size={16} />
          </button>
          <aside className="tm-settingsSide">
            <div className="tm-settingsBrand">
              <h2 className="tm-settingsBrandTitle" id={titleId}>
                {t('settings.title')}
              </h2>
              <p className="tm-settingsBrandHint">{t('settings.subtitle')}</p>
            </div>
            <nav ref={navRef} className="tm-settingsNav" aria-label={t('settings.nav')}>
              <button
                type="button"
                className="tm-settingsNavItem"
                aria-current={active === 'description' ? 'true' : undefined}
                onClick={() => setActive('description')}
              >
                <SparkIcon size={16} className="tm-settingsNavIcon" />
                <span className="tm-settingsNavLabel">{t('settings.description.title')}</span>
              </button>
              <button
                type="button"
                className="tm-settingsNavItem"
                aria-current={active === 'issue' ? 'true' : undefined}
                onClick={() => setActive('issue')}
              >
                <WrenchIcon size={16} className="tm-settingsNavIcon" />
                <span className="tm-settingsNavLabel">{t('settings.issue.title')}</span>
              </button>
              <button
                type="button"
                className="tm-settingsNavItem"
                aria-current={active === 'skills' ? 'true' : undefined}
                onClick={() => setActive('skills')}
              >
                <FolderIcon size={16} className="tm-settingsNavIcon" />
                <span className="tm-settingsNavLabel">{t('skills.settings.title')}</span>
              </button>
              <button
                type="button"
                className="tm-settingsNavItem"
                aria-current={active === 'help' ? 'true' : undefined}
                onClick={() => setActive('help')}
              >
                <HelpIcon size={16} className="tm-settingsNavIcon" />
                <span className="tm-settingsNavLabel">{t('settings.help.title')}</span>
              </button>
            </nav>
          </aside>
          <main className="tm-settingsMain">
            <div className="tm-settingsContent">
              <TemplateSection t={t} mode="description" hidden={active !== 'description'} onNotify={notify} />
              <TemplateSection t={t} mode="issue" hidden={active !== 'issue'} onNotify={notify} />
              <SkillRootsSection t={t} hidden={active !== 'skills'} onSaved={onSkillRootsSaved} onNotify={notify} />
              <HelpSection t={t} hidden={active !== 'help'} />
            </div>
          </main>
        </div>
      </div>
      {toast.toast === null ? null : <ToastView toast={toast.toast} onClose={toast.clear} />}
    </>
  )
}

/** One independently loaded prompt template editor. */
function TemplateSection({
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

/** Skill scan directories, loaded and saved independently of the templates. */
function SkillRootsSection({
  t,
  hidden,
  onSaved,
  onNotify,
}: {
  t: Translator
  hidden: boolean
  onSaved: () => void
  onNotify: (message: string, tone?: 'success' | 'info' | 'error') => void
}): React.JSX.Element {
  const [roots, setRoots] = React.useState<SkillRootInfo[] | null>(null)
  const [directories, setDirectories] = React.useState<string[]>([])
  const [loading, setLoading] = React.useState(true)
  const [loadError, setLoadError] = React.useState<string | null>(null)
  const [saveError, setSaveError] = React.useState<string | null>(null)
  const [saving, setSaving] = React.useState(false)
  const [attempt, setAttempt] = React.useState(0)

  React.useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setLoadError(null)
    void fetchSkillRoots(controller.signal)
      .then((next) => {
        if (controller.signal.aborted) return
        setRoots(next)
        setDirectories(next.filter((root) => root.custom === true).map((root) => root.path))
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted) return
        setLoadError(caught instanceof HostError ? caught.message : t('settings.loadError'))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [attempt, t])

  const clean = directories.map((value) => value.trim()).filter((value) => value !== '')

  const save = async (): Promise<void> => {
    if (loading || loadError !== null || saving) return
    setSaving(true)
    setSaveError(null)
    try {
      const next = await saveSkillRoots(clean)
      setRoots(next)
      setDirectories(next.filter((root) => root.custom === true).map((root) => root.path))
      onSaved()
      onNotify(t('skills.settings.saved'), 'success')
    } catch (caught) {
      setSaveError(
        caught instanceof HostError
          ? caught.message
          : `${t('skills.settings.error')}${caught instanceof Error ? caught.message : String(caught)}`,
      )
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="tm-settingsSection" hidden={hidden}>
      <div className="tm-settingsSectionHead">
        <h3>{t('skills.settings.title')}</h3>
        <p className="tm-muted">{t('skills.settings.hint')}</p>
      </div>
      {loading ? (
        <Callout tone="info" title={t('settings.loading')}>
          {t('settings.loading')}
        </Callout>
      ) : null}
      {loadError !== null ? (
        <Callout tone="error" title={t('settings.loadFailed')}>
          {loadError}
          <Button variant="ghost" size="sm" onClick={() => setAttempt((value) => value + 1)}>
            {t('settings.retry')}
          </Button>
        </Callout>
      ) : null}
      {saveError === null ? null : (
        <Callout tone="error" onDismiss={() => setSaveError(null)}>
          {saveError}
        </Callout>
      )}
      {roots === null ? null : (
        <>
          <div className="tm-settingsGroup">
            <p className="tm-settingsLabel">{t('skills.settings.builtin')}</p>
            {roots
              .filter((root) => root.custom !== true)
              .map((root) => (
                <div className="tm-settingsRoot" key={root.key}>
                  <div className="tm-settingsRootText">
                    <span className="tm-settingsRootName">{root.label}</span>
                    <code className="tm-code tm-code--sm">{root.path}</code>
                  </div>
                </div>
              ))}
          </div>
          <div className="tm-settingsGroup">
            <p className="tm-settingsLabel">{t('skills.settings.custom')}</p>
            {directories.length === 0 ? <p className="tm-muted">{t('skills.settings.empty')}</p> : null}
            {directories.map((directory, index) => {
              const known = roots.find((root) => root.custom === true && root.path === directory.trim())
              return (
                <div className="tm-settingsDirectory" key={String(index)}>
                  <input
                    className="tm-input tm-input--mono"
                    value={directory}
                    placeholder={t('skills.settings.placeholder')}
                    aria-label={t('skills.settings.custom')}
                    onChange={(event) => {
                      const next = [...directories]
                      next[index] = event.target.value
                      setDirectories(next)
                    }}
                  />
                  {directory.trim() !== '' && known !== undefined && !known.exists ? (
                    <span className="tm-fieldHint">{t('skills.settings.notExists')}</span>
                  ) : null}
                  <Button
                    variant="ghost"
                    size="sm"
                    className="tm-iconBtn"
                    icon={<TrashIcon size={14} />}
                    aria-label={t('skills.settings.remove')}
                    title={t('skills.settings.remove')}
                    onClick={() => setDirectories(directories.filter((_, at) => at !== index))}
                  />
                </div>
              )
            })}
            <Button
              variant="ghost"
              size="sm"
              className="tm-settingsAdd"
              icon={<PlusIcon size={14} />}
              onClick={() => setDirectories([...directories, ''])}
            >
              {t('skills.settings.add')}
            </Button>
          </div>
          <div className="tm-settingsFooter">
            <span className="tm-toolbarGrow" />
            <Button
              variant="primary"
              size="sm"
              disabled={saving}
              onClick={() => {
                void save()
              }}
            >
              {saving ? <Spinner size={13} /> : null}
              {saving ? t('common.saving') : t('skills.settings.save')}
            </Button>
          </div>
        </>
      )}
    </section>
  )
}

/** Help documentation as a settings section, with a heading above the shared outline. */
function HelpSection({ t, hidden }: { t: Translator; hidden: boolean }): React.JSX.Element {
  const source = (t('help.lang') === 'en' ? helpMarkdown.en : helpMarkdown.zh).replace(/^# .*\r?\n+/, '')
  return (
    <section className="tm-settingsSection tm-settingsHelp" hidden={hidden} aria-label={t('settings.help.title')}>
      <div className="tm-settingsSectionHead">
        <h3>{t('settings.help.title')}</h3>
      </div>
      <div className="tm-settingsHelpBody">
        <MarkdownView source={source} tocLabel={t('markdown.toc')} />
      </div>
    </section>
  )
}
