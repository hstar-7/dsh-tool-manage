/** Help tab: in-panel Markdown documentation with heading navigation. */
import React from 'react'

import { helpMarkdown } from '../help.js'
import type { Translator } from '../context.js'
import { MarkdownView } from './Markdown.js'

/** Render the help documentation for the active locale. */
export function HelpTab({ t }: { t: Translator }): React.JSX.Element {
  const source = t('help.lang') === 'en' ? helpMarkdown.en : helpMarkdown.zh
  return (
    <div className="tm-tabBody tm-helpBody">
      <div className="tm-helpDoc">
        <MarkdownView source={source} tocLabel={t('markdown.toc')} />
      </div>
    </div>
  )
}
