/** Skill scan directories, loaded and saved independently of the templates. */
import React from 'react'

import type { SkillRootInfo } from '../../../shared/contracts.ts'
import { HostError, fetchSkillRoots, saveSkillRoots } from '../../api.ts'
import type { Translator } from '../../context.ts'
import { PlusIcon, TrashIcon } from '../icons.tsx'
import { Button, Callout, Spinner } from '../primitives.tsx'

/** Skill scan directories, loaded and saved independently of the templates. */
export function SkillRootsSection({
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
