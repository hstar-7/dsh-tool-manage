/**
 * Plain render helper for the configured-server detail form of the MCP tab,
 * moved verbatim from the old McpTab module.
 */
import React from 'react'

import type { McpServerEntry, McpServerView, McpToolInfo, VariableSummaryInfo } from '../../../shared/contracts.ts'
import type { Translator } from '../../context.ts'
import { cloneMcpEntry, defaultMcpEntry } from '../../../shared/mcp.ts'
import { AgentInjectionCard } from '../AgentInjectionCard.tsx'
import { VariableInput } from '../VariablePicker.tsx'
import { McpGlyph, McpIconButton } from '../McpIcon.tsx'
import { Button, Callout, Field, HintCard, KeyValueEditor, Section, Spinner, Switch, Tag } from '../primitives.tsx'
import { GlobeIcon, RestartIcon, TerminalIcon, TrashIcon } from '../icons.tsx'
import { NEW, SlidersMark, StatusTag, ToolCountTag, ToolList } from './parts.tsx'
import { renderDescription, renderProbe } from './render.tsx'
import type { BusyState, ProbeState, ToastFace } from './render.tsx'

export function renderConfiguredDetail({
  t,
  selected,
  icons,
  draft,
  setDraft,
  nameDraft,
  setNameDraft,
  draftNonce,
  variables,
  selectedView,
  availableTools,
  toolsError,
  busy,
  dirty,
  current,
  currentEntry,
  formError,
  setFormError,
  probe,
  descriptions,
  editingDescription,
  descriptionValue,
  toast,
  saveIcon,
  saveDescription,
  setDescriptionValue,
  setEditingDescription,
  save,
  runProbe,
  restart,
  setDeleteTarget,
  setLogTarget,
  setStatusTarget,
}: {
  t: Translator
  selected: string
  icons: Record<string, string>
  draft: McpServerEntry
  setDraft: React.Dispatch<React.SetStateAction<McpServerEntry>>
  nameDraft: string
  setNameDraft: React.Dispatch<React.SetStateAction<string>>
  draftNonce: number
  variables: VariableSummaryInfo[]
  selectedView: McpServerView | undefined
  availableTools: McpToolInfo[]
  toolsError: string | null
  busy: BusyState
  dirty: boolean
  current: McpServerEntry | undefined
  currentEntry: McpServerEntry | undefined
  formError: string | null
  setFormError: React.Dispatch<React.SetStateAction<string | null>>
  probe: ProbeState | null
  descriptions: Record<string, string>
  editingDescription: boolean
  descriptionValue: string
  toast: ToastFace
  saveIcon: (server: string, value: string) => Promise<void>
  saveDescription: (server: string) => Promise<void>
  setDescriptionValue: React.Dispatch<React.SetStateAction<string>>
  setEditingDescription: React.Dispatch<React.SetStateAction<boolean>>
  save: () => Promise<boolean>
  runProbe: () => Promise<void>
  restart: () => Promise<void>
  setDeleteTarget: React.Dispatch<React.SetStateAction<string | null>>
  setLogTarget: React.Dispatch<React.SetStateAction<string | null>>
  setStatusTarget: React.Dispatch<React.SetStateAction<string | null>>
}): React.JSX.Element {
  return (
    <div className="tm-detailScroll">
      <div className="tm-detailHead">
        <div className="tm-detailTitleRow">
          {selected === NEW ? (
            <div className="tm-detailMark" data-transport={draft.transport}>
              <McpGlyph name={t('mcp.newTitle')} size={40} />
            </div>
          ) : (
            <McpIconButton
              key={selected}
              name={selected}
              icon={icons[selected]}
              t={t}
              onSave={(value) => saveIcon(selected, value)}
            />
          )}
          <div className="tm-detailTitleText">
            <h2>{selected === NEW ? t('mcp.newTitle') : selected}</h2>
            <div className="tm-detailTags">
              {selected === NEW ? (
                <Tag tone="warn">{t('common.unsaved')}</Tag>
              ) : (
                <StatusTag view={selectedView} configured t={t} onOpen={() => setStatusTarget(selected)} />
              )}
              <Tag tone="quiet">{draft.transport === 'stdio' ? 'stdio' : 'HTTP'}</Tag>
              {selected === NEW ? null : <ToolCountTag view={selectedView} tools={availableTools} t={t} />}
              {selected === NEW ? null : (
                <Tag tone={dirty ? 'warn' : 'quiet'}>{dirty ? t('common.unsaved') : t('mcp.synced')}</Tag>
              )}
            </div>
          </div>
        </div>
        <div className="tm-saveCluster tm-saveCluster--wide">
          {selected === NEW || dirty ? (
            <div className="tm-detailEditActions">
              <Button
                variant="ghost"
                size="sm"
                disabled={!dirty || busy !== null}
                onClick={() => {
                  if (selected === NEW) {
                    setDraft(defaultMcpEntry())
                    setNameDraft('')
                  } else if (current !== undefined) {
                    setDraft(cloneMcpEntry(current))
                  }
                }}
              >
                {t('common.reset')}
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={busy !== null || (!dirty && selected !== NEW)}
                onClick={() => {
                  void save()
                }}
              >
                {busy === 'save' ? <Spinner size={14} /> : null}
                {busy === 'save' ? t('common.saving') : t('common.saveChanges')}
              </Button>
            </div>
          ) : null}
          {selected === NEW ? null : (
            <div className="tm-detailPersistentActions">
              {draft.transport === 'stdio' ? (
                <Button
                  variant="ghost"
                  size="sm"
                  icon={<TerminalIcon size={14} />}
                  disabled={busy !== null}
                  onClick={() => setLogTarget(selected)}
                >
                  {t('mcp.log.button')}
                </Button>
              ) : null}
              <Button
                variant="ghost"
                size="sm"
                icon={<SlidersMark size={14} />}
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
                disabled={busy !== null || currentEntry?.enabled === false}
                onClick={() => {
                  void restart()
                }}
              >
                {t('mcp.restart')}
              </Button>
              <Button
                variant="danger"
                size="sm"
                icon={<TrashIcon size={14} />}
                disabled={busy !== null}
                onClick={() => {
                  if (selected !== null && selected !== NEW) setDeleteTarget(selected)
                }}
              >
                {t('common.delete')}
              </Button>
            </div>
          )}
        </div>
      </div>
      {selected === NEW ? <HintCard>{t('mcp.newHint')}</HintCard> : null}
      {selected === NEW
        ? null
        : renderDescription({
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

      {renderProbe({ t, probe })}
      {formError === null ? null : (
        <Callout tone="error" onDismiss={() => setFormError(null)}>
          {formError}
        </Callout>
      )}
      {selected === NEW ? null : <AgentInjectionCard key={selected} target={selected} kind="mcp" t={t} />}

      <Section title={t('mcp.section.connection')} hint={t('mcp.section.connectionHint')}>
        {selected === NEW ? (
          <Field label={t('mcp.field.name')} hint={t('mcp.field.nameHint')}>
            <input
              className="tm-input tm-input--mono"
              value={nameDraft}
              placeholder="github"
              spellCheck={false}
              autoFocus
              onChange={(event) => setNameDraft(event.target.value)}
            />
          </Field>
        ) : (
          <div className="tm-readonlyRow">
            <span className="tm-readonlyLabel">{t('mcp.field.name')}</span>
            <code className="tm-code">{selected}</code>
            <span className="tm-readonlyHint">{t('mcp.field.nameLocked')}</span>
          </div>
        )}
        <div className="tm-grid2">
          <Field label={t('mcp.field.transport')} hint={t('mcp.field.transportHint')}>
            <div className="tm-segment">
              <button
                type="button"
                className="tm-segmentBtn"
                data-active={draft.transport === 'stdio'}
                onClick={() => setDraft({ ...draft, transport: 'stdio' })}
              >
                <TerminalIcon size={14} /> stdio
              </button>
              <button
                type="button"
                className="tm-segmentBtn"
                data-active={draft.transport === 'streamable-http'}
                onClick={() => setDraft({ ...draft, transport: 'streamable-http' })}
              >
                <GlobeIcon size={14} /> HTTP
              </button>
            </div>
          </Field>
          <Field label={t('mcp.field.enabled')} hint={t('mcp.field.enabledHint')}>
            <div className="tm-switchRow">
              <Switch
                checked={draft.enabled}
                label={t('mcp.field.enabled')}
                onChange={(next) => setDraft({ ...draft, enabled: next })}
              />
              <span>{draft.enabled ? t('common.on') : t('common.off')}</span>
            </div>
          </Field>
        </div>

        {draft.transport === 'stdio' ? (
          <>
            <Field label={t('mcp.field.command')} hint={t('mcp.field.commandHint')}>
              <VariableInput
                t={t}
                variables={variables}
                value={draft.command}
                placeholder="npx"
                spellCheck={false}
                onChange={(command) => setDraft({ ...draft, command })}
              />
            </Field>
            <Field label={t('mcp.field.args')} hint={t('mcp.field.argsHint')}>
              <VariableInput
                t={t}
                variables={variables}
                multiline
                rows={3}
                className="tm-textarea"
                value={draft.args.join('\n')}
                placeholder={'-y\n@modelcontextprotocol/server-filesystem\n/workspace'}
                spellCheck={false}
                onChange={(args) => setDraft({ ...draft, args: args.split('\n') })}
              />
            </Field>
            <Field label={t('mcp.field.cwd')} hint={t('mcp.field.cwdHint')}>
              <VariableInput
                t={t}
                variables={variables}
                value={draft.cwd}
                placeholder="/code"
                spellCheck={false}
                onChange={(cwd) => setDraft({ ...draft, cwd })}
              />
            </Field>
            <Field label={t('mcp.field.env')} hint={t('mcp.field.envHint')}>
              <KeyValueEditor
                value={draft.env}
                onChange={(env) => setDraft({ ...draft, env })}
                resetKey={`${selected}:env:${draftNonce}`}
                keyPlaceholder="TOKEN"
                valuePlaceholder="Bearer {{github}}"
                variables={variables}
                addLabel={t('common.addRow')}
                emptyHint={t('mcp.field.kvEmpty')}
                t={t}
              />
            </Field>
          </>
        ) : (
          <>
            <Field label={t('mcp.field.url')} hint={t('mcp.field.urlHint')}>
              <VariableInput
                t={t}
                variables={variables}
                value={draft.url}
                placeholder="https://mcp.example.com/mcp"
                spellCheck={false}
                onChange={(url) => setDraft({ ...draft, url })}
              />
            </Field>
            <Field label={t('mcp.field.headers')} hint={t('mcp.field.headersHint')}>
              <KeyValueEditor
                value={draft.headers}
                onChange={(headers) => setDraft({ ...draft, headers })}
                resetKey={`${selected}:headers:${draftNonce}`}
                keyPlaceholder="Authorization"
                valuePlaceholder="Bearer {{token}}"
                variables={variables}
                addLabel={t('common.addRow')}
                emptyHint={t('mcp.field.kvEmpty')}
                t={t}
              />
            </Field>
          </>
        )}
      </Section>

      <details className="tm-advanced">
        <summary>{t('mcp.advanced')}</summary>
        <div className="tm-advancedBody">
          <div className="tm-grid2">
            <Field label={t('mcp.field.startupTimeout')} hint={t('mcp.field.timeoutHint')}>
              <input
                className="tm-input tm-input--mono"
                type="number"
                min={1}
                value={draft.startupTimeoutMs}
                onChange={(event) => setDraft({ ...draft, startupTimeoutMs: Number(event.target.value) })}
              />
            </Field>
            <Field label={t('mcp.field.toolTimeout')} hint={t('mcp.field.timeoutHint')}>
              <input
                className="tm-input tm-input--mono"
                type="number"
                min={1}
                value={draft.toolCallTimeoutMs ?? ''}
                placeholder={t('mcp.field.optional')}
                onChange={(event) => {
                  const value = event.target.value.trim()
                  setDraft({ ...draft, toolCallTimeoutMs: value === '' ? undefined : Number(value) })
                }}
              />
            </Field>
          </div>
          <div className="tm-grid2">
            <Field label={t('mcp.field.reconnect')} hint={t('mcp.field.reconnectHint')}>
              <div className="tm-switchRow">
                <Switch
                  checked={draft.reconnect.enabled}
                  label={t('mcp.field.reconnect')}
                  onChange={(next) => setDraft({ ...draft, reconnect: { ...draft.reconnect, enabled: next } })}
                />
                <span>{draft.reconnect.enabled ? t('common.on') : t('common.off')}</span>
              </div>
            </Field>
            <Field label={t('mcp.field.maxAttempts')} hint={t('mcp.field.maxAttemptsHint')}>
              <input
                className="tm-input tm-input--mono"
                type="number"
                min={1}
                value={draft.reconnect.maxAttempts}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    reconnect: { ...draft.reconnect, maxAttempts: Number(event.target.value) },
                  })
                }
              />
            </Field>
          </div>
        </div>
      </details>

      {selected === NEW ? null : <ToolList tools={availableTools} error={toolsError} t={t} server={selected} />}
    </div>
  )
}
