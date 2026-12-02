/** The global panel: one header and four preserved tabs. */
import React from 'react'

import type { ConfigFormHandle, McpManagerRemote, Translator } from '../context.js'
import { McpTab } from './McpTab.js'
import { PanelBoundary } from './PanelBoundary.js'
import { SkillsTab } from './SkillsTab.js'
import { BookIcon, CloseIcon, SlidersIcon, TerminalIcon, VariableIcon, WrenchIcon } from './icons.js'
import { OtherTab } from './OtherTab.js'
import { VariablesTab } from './VariablesTab.js'

/** Props injected by the main-slot registration. */
export interface ToolManagerPageProps {
  t: Translator
  configForms?: ConfigFormHandle
  remote?: McpManagerRemote
  /** Leaves the panel; rendered as an explicit close button on touch layouts. */
  onClose?: () => void
}

/** The panel's tab ids, in display order. */
type TabId = 'mcp' | 'skills' | 'variables' | 'other'

/** Render the tool manager panel. */
export function ToolManagerPage({ t, configForms, remote, onClose }: ToolManagerPageProps): React.JSX.Element {
  const [tab, setTab] = React.useState<TabId>('mcp')
  const [counts, setCounts] = React.useState<Record<TabId, number>>({ mcp: 0, skills: 0, variables: 0, other: 0 })
  const counter = React.useCallback(
    (id: TabId) => (count: number) => {
      setCounts((previous) => (previous[id] === count ? previous : { ...previous, [id]: count }))
    },
    [],
  )
  const onMcpCount = React.useMemo(() => counter('mcp'), [counter])
  const onSkillCount = React.useMemo(() => counter('skills'), [counter])
  const onVariableCount = React.useMemo(() => counter('variables'), [counter])
  const onOtherCount = React.useMemo(() => counter('other'), [counter])

  return (
    <div className="tm-root">
      <header className="tm-head">
        <div className="tm-brand">
          <div className="tm-brandMark">
            <SlidersIcon size={20} />
          </div>
          <div className="tm-brandText">
            <h1>{t('panel')}</h1>
            <p>{t('panel.subtitle')}</p>
          </div>
          {onClose === undefined ? null : (
            <button type="button" className="tm-closeBtn" onClick={onClose} aria-label={t('panel.close')}>
              <CloseIcon size={16} />
            </button>
          )}
        </div>
        <nav className="tm-tabs" aria-label={t('panel')}>
          <button type="button" className="tm-tab" data-active={tab === 'mcp'} onClick={() => setTab('mcp')}>
            <TerminalIcon size={15} />
            <span className="tm-tabLabel">{t('tab.mcp')}</span>
            <span className="tm-tabCount">{counts.mcp}</span>
          </button>
          <button type="button" className="tm-tab" data-active={tab === 'skills'} onClick={() => setTab('skills')}>
            <BookIcon size={15} />
            <span className="tm-tabLabel">{t('tab.skills')}</span>
            <span className="tm-tabCount">{counts.skills}</span>
          </button>
          <button
            type="button"
            className="tm-tab"
            data-active={tab === 'variables'}
            onClick={() => setTab('variables')}
          >
            <VariableIcon size={15} />
            <span className="tm-tabLabel">{t('tab.variables')}</span>
            <span className="tm-tabCount">{counts.variables}</span>
          </button>
          <button type="button" className="tm-tab" data-active={tab === 'other'} onClick={() => setTab('other')}>
            <WrenchIcon size={15} />
            <span className="tm-tabLabel">{t('tab.other')}</span>
            <span className="tm-tabCount">{counts.other}</span>
          </button>
        </nav>
      </header>

      <div className="tm-panels">
        <div className="tm-panel" hidden={tab !== 'mcp'}>
          <PanelBoundary label={t('tab.mcp')}>
            <McpTab t={t} configForms={configForms} remote={remote} onCount={onMcpCount} />
          </PanelBoundary>
        </div>
        <div className="tm-panel" hidden={tab !== 'skills'}>
          <PanelBoundary label={t('tab.skills')}>
            <SkillsTab t={t} onCount={onSkillCount} />
          </PanelBoundary>
        </div>
        <div className="tm-panel" hidden={tab !== 'variables'}>
          <PanelBoundary label={t('tab.variables')}>
            <VariablesTab t={t} onCount={onVariableCount} />
          </PanelBoundary>
        </div>
        <div className="tm-panel" hidden={tab !== 'other'}>
          <PanelBoundary label={t('tab.other')}>
            <OtherTab t={t} onCount={onOtherCount} />
          </PanelBoundary>
        </div>
      </div>
    </div>
  )
}
