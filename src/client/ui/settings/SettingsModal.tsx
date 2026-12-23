/** Full-screen settings: grouped navigation on the left, one section at a time. */
import React from 'react'

import type { Translator } from '../../context.ts'
import { CloseIcon, FolderIcon, HelpIcon, SparkIcon, WrenchIcon } from '../icons.tsx'
import { ToastView, useToast } from '../primitives.tsx'
import { TemplateSection } from './TemplateSection.tsx'
import { SkillRootsSection } from './SkillRootsSection.tsx'
import { HelpSection } from './HelpSection.tsx'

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
