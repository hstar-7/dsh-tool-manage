/**
 * Plain render helpers for the MCP tab, moved verbatim from the old McpTab
 * module. They are ordinary functions returning ReactNode, not components.
 */
import React from 'react'

import type { ConfigIssue, McpServerEntry, McpServerView, McpToolInfo } from '../../../shared/contracts.ts'
import type { DevTarget } from '../../../shared/dev.ts'
import type { McpProbeResult, Translator } from '../../context.ts'
import type { ToastTone } from '../primitives.tsx'
import { OWN_SERVER_NAMES } from '../../../shared/identity.ts'
import { deleteConfigIssues } from '../../api.ts'
import { AgentInjectionCard } from '../AgentInjectionCard.tsx'
import { DescriptionEditor } from '../DescriptionEditor.tsx'
import { McpGlyph, McpIconButton } from '../McpIcon.tsx'
import { Button, Callout, HintCard, Modal, Section, Spinner, Switch, Tag } from '../primitives.tsx'
import { AlertIcon, ChevronRightIcon, RefreshIcon, RestartIcon, TrashIcon } from '../icons.tsx'
import { InvalidConfigTable } from '../InvalidConfigTable.tsx'
import { StatusTag, ToolCountTag, ToolList, endpointOf } from './parts.tsx'

export type ProbeState =
  { phase: 'running' } | { phase: 'done'; result: McpProbeResult } | { phase: 'error'; message: string }

export type BusyState = 'save' | 'test' | 'restart' | 'delete' | 'description' | null

export interface ToastFace {
  show: (text: string, tone?: ToastTone) => void
}

export function renderDescription({
  t,
  name,
  saved,
  editingDescription,
  descriptionValue,
  busy,
  setDescriptionValue,
  saveDescription,
  setEditingDescription,
  toast,
}: {
  t: Translator
  name: string
  saved: string | undefined
  editingDescription: boolean
  descriptionValue: string
  busy: BusyState
  setDescriptionValue: React.Dispatch<React.SetStateAction<string>>
  saveDescription: (server: string) => Promise<void>
  setEditingDescription: React.Dispatch<React.SetStateAction<boolean>>
  toast: ToastFace
}): React.JSX.Element {
  return (
    <Section title={t('mcp.description.title')} hint={t('mcp.description.hint')}>
      {editingDescription ? (
        <DescriptionEditor
          t={t}
          kind="mcp"
          id={name}
          value={descriptionValue}
          busy={busy === 'description'}
          onChange={setDescriptionValue}
          onSave={() => {
            void saveDescription(name)
          }}
          onCancel={() => {
            setEditingDescription(false)
            setDescriptionValue('')
          }}
          onGenerated={(result) => {
            setDescriptionValue(result.text)
            if (result.truncated) toast.show(t('description.truncated'), 'info')
          }}
          onError={(message) => toast.show(message, 'error')}
        />
      ) : (
        <div className="tm-descDisplay">
          {saved === undefined ? (
            <p className="tm-muted">{t('mcp.description.empty')}</p>
          ) : (
            <p className="tm-descText">{saved}</p>
          )}
          <Button
            variant="secondary"
            size="sm"
            disabled={busy !== null}
            onClick={() => {
              setDescriptionValue(saved ?? '')
              setEditingDescription(true)
            }}
          >
            {t('mcp.description.edit')}
          </Button>
        </div>
      )}
    </Section>
  )
}

export function renderProbe({ t, probe }: { t: Translator; probe: ProbeState | null }): React.ReactNode {
  if (probe === null) return null
  if (probe.phase === 'running') {
    return (
      <div className="tm-probe" data-tone="running">
        <Spinner size={15} />
        <span>{t('mcp.probe.running')}</span>
      </div>
    )
  }
  if (probe.phase === 'error') {
    return (
      <div className="tm-probe" data-tone="error">
        <AlertIcon size={15} />
        <span>{probe.message}</span>
      </div>
    )
  }
  const result = probe.result
  if (result.ok) {
    return (
      <div className="tm-probe" data-tone="ok">
        <span className="tm-probeDot" />
        <span>
          {t('mcp.probe.ok', { ms: String(result.durationMs) })}
          {result.serverInfo === undefined ? '' : ` · ${result.serverInfo.name} ${result.serverInfo.version}`}
          {` · ${t(result.toolNames.length === 1 ? 'mcp.probe.tool' : 'mcp.probe.tools', {
            count: String(result.toolNames.length),
          })}`}
          {result.truncated ? ` ${t('mcp.probe.truncated')}` : ''}
        </span>
      </div>
    )
  }
  return (
    <div className="tm-probe" data-tone="error">
      <AlertIcon size={15} />
      <span>
        {result.stage === 'connect' ? t('mcp.probe.stage.connect') : t('mcp.probe.stage.list')}
        {' · '}
        {result.message}
        {' · '}
        {String(result.durationMs)}ms
      </span>
    </div>
  )
}

function hasTestingTool(devTargets: readonly DevTarget[], name: string): boolean {
  return devTargets.some(
    (target) =>
      (target.kind === 'mcp-server' && target.name === name) ||
      (target.kind === 'mcp-tool' && target.name.startsWith(`mcp__${name}__`)),
  )
}

export function renderListRow({
  name,
  entry,
  selected,
  t,
  views,
  icons,
  devTargets,
  setSelected,
  setProbe,
  setStatusTarget,
  toggleEnabled,
}: {
  name: string
  entry: McpServerEntry | undefined
  selected: string | null
  t: Translator
  views: Record<string, McpServerView>
  icons: Record<string, string>
  devTargets: readonly DevTarget[]
  setSelected: React.Dispatch<React.SetStateAction<string | null>>
  setProbe: React.Dispatch<React.SetStateAction<ProbeState | null>>
  setStatusTarget: React.Dispatch<React.SetStateAction<string | null>>
  toggleEnabled: (name: string, enabled: boolean) => Promise<void>
}): React.JSX.Element {
  const isProvided = entry === undefined
  return (
    <div
      key={name}
      role="button"
      tabIndex={0}
      className="tm-row"
      data-selected={selected === name}
      title={entry === undefined ? t('mcp.registeredHint') : endpointOf(entry)}
      onClick={() => {
        setSelected(name)
        setProbe(null)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          setSelected(name)
          setProbe(null)
        }
      }}
    >
      <span className="tm-rowIcon" data-transport={isProvided ? 'provided' : entry.transport} aria-hidden="true">
        <McpGlyph name={name} icon={icons[name]} size={30} />
      </span>
      <div className="tm-rowMain">
        <div className="tm-rowTitle">
          <span className="tm-rowName">{name}</span>
        </div>
        <div className="tm-rowTags">
          <StatusTag view={views[name]} configured={!isProvided} t={t} onOpen={() => setStatusTarget(name)} />
          <Tag tone={isProvided ? 'quiet' : 'brand'}>{isProvided ? t('mcp.provided') : t('mcp.configured')}</Tag>
          <ToolCountTag view={views[name]} t={t} />
          {hasTestingTool(devTargets, name) ? (
            <Tag tone="dev" title={t('dev.listTagHint')}>
              DEV
            </Tag>
          ) : null}
        </div>
      </div>
      {entry === undefined ? (
        <ChevronRightIcon size={15} className="tm-rowChevron" />
      ) : (
        <span className="tm-rowSwitch" onClick={(event) => event.stopPropagation()}>
          <Switch
            checked={entry.enabled}
            label={entry.enabled ? t('mcp.disable') : t('mcp.enable')}
            onChange={(next) => {
              void toggleEnabled(name, next)
            }}
          />
        </span>
      )}
    </div>
  )
}

export function renderProvidedDetail({
  t,
  selected,
  icons,
  probe,
  descriptions,
  descriptionValue,
  editingDescription,
  busy,
  selectedView,
  availableTools,
  toolsError,
  toast,
  saveIcon,
  runProbe,
  restart,
  setStatusTarget,
  setDescriptionValue,
  saveDescription,
  setEditingDescription,
}: {
  t: Translator
  selected: string
  icons: Record<string, string>
  probe: ProbeState | null
  descriptions: Record<string, string>
  descriptionValue: string
  editingDescription: boolean
  busy: BusyState
  selectedView: McpServerView | undefined
  availableTools: McpToolInfo[]
  toolsError: string | null
  toast: ToastFace
  saveIcon: (server: string, value: string) => Promise<void>
  runProbe: () => Promise<void>
  restart: () => Promise<void>
  setStatusTarget: React.Dispatch<React.SetStateAction<string | null>>
  setDescriptionValue: React.Dispatch<React.SetStateAction<string>>
  saveDescription: (server: string) => Promise<void>
  setEditingDescription: React.Dispatch<React.SetStateAction<boolean>>
}): React.JSX.Element {
  return (
    <div className="tm-detailScroll">
      <div className="tm-detailHead">
        <div className="tm-detailTitleRow">
          <McpIconButton
            key={selected}
            name={selected}
            icon={icons[selected]}
            t={t}
            onSave={(value) => saveIcon(selected, value)}
          />
          <div className="tm-detailTitleText">
            <h2>{selected}</h2>
            <div className="tm-detailTags">
              <StatusTag view={selectedView} configured={false} t={t} onOpen={() => setStatusTarget(selected)} />
              <Tag tone="brand">{t('mcp.provided')}</Tag>
              <ToolCountTag view={selectedView} tools={availableTools} t={t} />
            </div>
          </div>
        </div>
        <div className="tm-saveCluster">
          <Button
            variant="ghost"
            size="sm"
            icon={<RefreshIcon size={14} />}
            disabled={busy !== null}
            onClick={() => {
              void runProbe()
            }}
          >
            {t('mcp.test')}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            icon={<RestartIcon size={14} />}
            disabled={busy !== null}
            onClick={() => {
              void restart()
            }}
          >
            {t('mcp.restart')}
          </Button>
        </div>
      </div>
      {renderDescription({
        t,
        name: selected,
        saved: descriptions[selected],
        editingDescription,
        descriptionValue,
        busy,
        setDescriptionValue,
        saveDescription,
        setEditingDescription,
        toast,
      })}
      <HintCard>{t('mcp.providedHint')}</HintCard>
      {OWN_SERVER_NAMES.includes(selected) ? <HintCard>{t('mcp.ownIssueHint')}</HintCard> : null}
      {renderProbe({ t, probe })}
      <AgentInjectionCard key={selected} target={selected} kind="mcp" t={t} />
      <ToolList tools={availableTools} error={toolsError} t={t} server={selected} />
    </div>
  )
}

export function renderDeleteDialog({
  t,
  deleteTarget,
  busy,
  setDeleteTarget,
  remove,
}: {
  t: Translator
  deleteTarget: string
  busy: BusyState
  setDeleteTarget: React.Dispatch<React.SetStateAction<string | null>>
  remove: () => Promise<void>
}): React.JSX.Element {
  return (
    <div
      className="tm-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) setDeleteTarget(null)
      }}
    >
      <div className="tm-modal tm-modal--sm" role="dialog" aria-modal="true" aria-label={t('mcp.deleteTitle')}>
        <div className="tm-modalHead">
          <div>
            <h2 className="tm-modalTitle">{t('mcp.deleteTitle')}</h2>
            <p className="tm-modalSubtitle">{t('mcp.deleteText', { name: deleteTarget })}</p>
          </div>
        </div>
        <div className="tm-modalBody">
          <Callout tone="warn">{t('mcp.deleteHint')}</Callout>
        </div>
        <div className="tm-modalFoot">
          <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="danger"
            disabled={busy !== null}
            onClick={() => {
              void remove()
            }}
          >
            {busy === 'delete' ? <Spinner size={14} /> : <TrashIcon size={14} />}
            {t('common.delete')}
          </Button>
        </div>
      </div>
    </div>
  )
}

export function renderIssuesDialog({
  t,
  issues,
  setIssuesOpen,
  loadIssues,
}: {
  t: Translator
  issues: ConfigIssue[]
  setIssuesOpen: React.Dispatch<React.SetStateAction<boolean>>
  loadIssues: (signal?: AbortSignal) => Promise<void>
}): React.JSX.Element {
  return (
    <Modal title={t('issues.title')} onClose={() => setIssuesOpen(false)} width={860}>
      <InvalidConfigTable
        t={t}
        source="mcp"
        issues={issues}
        embedded
        onBack={() => setIssuesOpen(false)}
        onDelete={async (items) => {
          await deleteConfigIssues({ source: 'mcp', items })
          await loadIssues()
        }}
      />
    </Modal>
  )
}
