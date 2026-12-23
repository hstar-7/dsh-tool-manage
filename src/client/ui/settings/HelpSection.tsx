/** Help documentation as a settings section, with a heading above the shared outline. */
import React from 'react'

import type { Translator } from '../../context.ts'
import { helpMarkdown } from '../../help.ts'
import { MarkdownView } from '../Markdown.tsx'

/** Help documentation as a settings section, with a heading above the shared outline. */
export function HelpSection({ t, hidden }: { t: Translator; hidden: boolean }): React.JSX.Element {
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
