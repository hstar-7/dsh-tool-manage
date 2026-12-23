/** The global panel: one header and preserved tabs. */
import React from 'react'

import { VERSION } from '../../shared/version.ts'
import type { ConfigFormHandle, McpManagerRemote, Translator, UiWorkspaceFace, WorkspacesFace } from '../context.ts'
import { useOpenIssueCount } from '../issue-count-store.ts'
import { IssuesTab } from './issues/IssuesTab.tsx'
import { McpTab } from './mcp/McpTab.tsx'
import { PanelBoundary } from './PanelBoundary.tsx'
import { SkillsTab } from './skills/SkillsTab.tsx'
import { SettingsModal } from './settings/SettingsModal.tsx'
import {
  AlertIcon,
  BookIcon,
  CloseIcon,
  SettingsIcon,
  SlidersIcon,
  TerminalIcon,
  VariableIcon,
  WrenchIcon,
} from './icons.tsx'
import { OtherTab } from './other/OtherTab.tsx'
import { StateDocumentBanner } from './StateDocumentBanner.tsx'
import { VariablesTab } from './VariablesTab.tsx'

/** Props injected by the main-slot registration. */
export interface ToolManagerPageProps {
  t: Translator
  configForms?: ConfigFormHandle
  remote?: McpManagerRemote
  /** Leaves the panel; rendered as an explicit close button on touch layouts. */
  onClose?: () => void
  /** Resolved at click time so the fix flow works without a hard workspace dependency. */
  getUiWorkspace?: () => UiWorkspaceFace | undefined
  /** Resolved at click time so the workspace list is optional. */
  getWorkspaces?: () => WorkspacesFace | undefined
}

/** The panel's tab ids, in display order. */
type CountTab = 'mcp' | 'skills' | 'variables' | 'other'
type TabId = CountTab | 'issues'

/** Render the tool manager panel. */
export function ToolManagerPage({
  t,
  configForms,
  remote,
  onClose,
  getUiWorkspace,
  getWorkspaces,
}: ToolManagerPageProps): React.JSX.Element {
  const [tab, setTab] = React.useState<TabId>('mcp')
  const [settingsOpen, setSettingsOpen] = React.useState(false)
  const [settingsRevision, setSettingsRevision] = React.useState(0)
  const [counts, setCounts] = React.useState<Record<CountTab, number>>({
    mcp: 0,
    skills: 0,
    variables: 0,
    other: 0,
  })
  const openIssues = useOpenIssueCount() ?? 0
  const counter = React.useCallback(
    (id: CountTab) => (count: number) => {
      setCounts((previous) => (previous[id] === count ? previous : { ...previous, [id]: count }))
    },
    [],
  )
  const onMcpCount = React.useMemo(() => counter('mcp'), [counter])
  const onSkillCount = React.useMemo(() => counter('skills'), [counter])
  const onVariableCount = React.useMemo(() => counter('variables'), [counter])
  const onOtherCount = React.useMemo(() => counter('other'), [counter])
  const tabsRef = React.useRef<HTMLElement | null>(null)

  React.useEffect(() => {
    const nav = tabsRef.current
    const active = nav?.querySelector<HTMLElement>('.tm-tab[data-active="true"]')
    if (nav === null || active === null || active === undefined) return
    const navRect = nav.getBoundingClientRect()
    const activeRect = active.getBoundingClientRect()
    if (activeRect.left < navRect.left) {
      nav.scrollLeft -= navRect.left - activeRect.left + 12
    } else if (activeRect.right > navRect.right) {
      nav.scrollLeft += activeRect.right - navRect.right + 12
    }
  }, [tab])

  React.useEffect(() => {
    const nav = tabsRef.current
    if (nav === null) return
    const sync = (): void => {
      const max = nav.scrollWidth - nav.clientWidth
      const overflow = max > 1
      nav.dataset.fadeLeft = overflow && nav.scrollLeft > 1 ? 'true' : 'false'
      nav.dataset.fadeRight = overflow && nav.scrollLeft < max - 1 ? 'true' : 'false'
    }
    sync()
    nav.addEventListener('scroll', sync, { passive: true })
    window.addEventListener('resize', sync)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(sync)
    observer?.observe(nav)
    return () => {
      nav.removeEventListener('scroll', sync)
      window.removeEventListener('resize', sync)
      observer?.disconnect()
    }
  }, [tab, counts])

  return (
    <div className="tm-root">
      <header className="tm-head">
        <div className="tm-brand">
          <div className="tm-brandMark">
            <SlidersIcon size={20} />
          </div>
          <div className="tm-brandText">
            <h1>
              {t('panel')}
              <span className="tm-version">v{VERSION}</span>
            </h1>
            <p>{t('panel.subtitle')}</p>
          </div>
          {onClose === undefined ? null : (
            <button type="button" className="tm-closeBtn" onClick={onClose} aria-label={t('panel.close')}>
              <CloseIcon size={16} />
            </button>
          )}
        </div>
        <div className="tm-headTools">
          <nav ref={tabsRef} className="tm-tabs" aria-label={t('tab.group.all')}>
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
            <button type="button" className="tm-tab" data-active={tab === 'other'} onClick={() => setTab('other')}>
              <WrenchIcon size={15} />
              <span className="tm-tabLabel">{t('tab.other')}</span>
              <span className="tm-tabCount">{counts.other}</span>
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
            <button type="button" className="tm-tab" data-active={tab === 'issues'} onClick={() => setTab('issues')}>
              <AlertIcon size={15} />
              <span className="tm-tabLabel">{t('tab.issues')}</span>
              <span className="tm-tabCount">{openIssues}</span>
            </button>
          </nav>
          <button
            type="button"
            className="tm-iconBtn tm-headSettings"
            aria-label={t('settings.open')}
            title={t('settings.open')}
            onClick={() => setSettingsOpen(true)}
          >
            <SettingsIcon size={17} />
          </button>
        </div>
      </header>

      <StateDocumentBanner t={t} />

      <div className="tm-panels">
        <div className="tm-panel" hidden={tab !== 'mcp'}>
          <PanelBoundary label={t('tab.mcp')}>
            <McpTab t={t} configForms={configForms} remote={remote} onCount={onMcpCount} />
          </PanelBoundary>
        </div>
        <div className="tm-panel" hidden={tab !== 'skills'}>
          <PanelBoundary label={t('tab.skills')}>
            <SkillsTab t={t} onCount={onSkillCount} settingsRevision={settingsRevision} />
          </PanelBoundary>
        </div>
        <div className="tm-panel" hidden={tab !== 'issues'}>
          <PanelBoundary label={t('tab.issues')}>
            <IssuesTab t={t} active={tab === 'issues'} getUiWorkspace={getUiWorkspace} getWorkspaces={getWorkspaces} />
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
      {settingsOpen ? (
        <SettingsModal
          t={t}
          onClose={() => setSettingsOpen(false)}
          onSkillRootsSaved={() => setSettingsRevision((value) => value + 1)}
        />
      ) : null}
    </div>
  )
}
