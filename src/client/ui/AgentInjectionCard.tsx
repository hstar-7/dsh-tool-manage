/**
 * Per-MCP injection rules across Agent presets.
 *
 * Each MCP server can be switched off globally (the master default) and then
 * re-enabled or disabled per preset. The rules live in the `mcp` section of the
 * same policy document the Presets tab edits; the Host compiles them into the
 * same per-Agent deny mask, so this card is an editor, not a second source of
 * truth.
 */
import React from 'react'

import type { AgentPresetInfo, InjectionPolicy, McpInjectionRule } from '../../shared/contracts.js'
import { fetchPolicy, fetchPresets, savePolicy } from '../api.js'
import type { Translator } from '../context.js'
import { Callout, Section, Spinner, Switch, Tag } from './primitives.js'

/** Props for the injection card. */
export interface AgentInjectionCardProps {
  t: Translator
  /** The MCP server name or skill name the rules apply to. */
  target: string
  /** Which policy map the card edits. */
  kind: 'mcp' | 'skill' | 'tool-group'
}

/** The implicit rule for a server with no stored entry. */
const DEFAULT_RULE: McpInjectionRule = { default: true, presets: {} }

/**
 * Built-in DSH presets publish no name or description; mirror the registry's
 * copy so the card can explain what each mode does. Custom presets carry their
 * own metadata and never use this map.
 */
const BUILT_IN_COPY: Record<string, { name: string; description: string }> = {
  standard: { name: 'preset.standard.name', description: 'preset.standard.description' },
  ptc: { name: 'preset.ptc.name', description: 'preset.ptc.description' },
  minimal: { name: 'preset.minimal.name', description: 'preset.minimal.description' },
  cordis: { name: 'preset.cordis.name', description: 'preset.cordis.description' },
}

/** Describe a failure without assuming one error shape. */
function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}

/** Render the per-preset injection card for one MCP server. */
export function AgentInjectionCard({ t, target, kind }: AgentInjectionCardProps): React.JSX.Element {
  const [presets, setPresets] = React.useState<AgentPresetInfo[]>([])
  const [policy, setPolicy] = React.useState<InjectionPolicy | undefined>(undefined)
  const [loading, setLoading] = React.useState(true)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [warning, setWarning] = React.useState<string | null>(null)

  React.useEffect(() => {
    let cancelled = false
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    setWarning(null)
    void (async () => {
      try {
        const [roster, document] = await Promise.all([fetchPresets(controller.signal), fetchPolicy(controller.signal)])
        if (cancelled) return
        setPresets(roster.presets)
        setPolicy(document.policy)
        const status = document.status
        // The MCP tab already shows the policy warning above its detail pane;
        // keep this card's copy for the Skills tab, which has no such banner.
        if (kind === 'skill' && status?.error !== undefined) {
          setWarning(
            status.backupPath !== undefined
              ? `${status.error}（已备份到 ${status.backupPath}；保存会写入一份新策略）`
              : status.writeBlocked === true
                ? `${status.error}（无法隔离原文件，保存已禁用）`
                : status.error,
          )
        }
      } catch (cause) {
        if (!cancelled) setError(messageOf(cause))
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [target])

  const mapKey = kind === 'skill' ? 'skillInjection' : kind === 'tool-group' ? 'toolGroups' : 'mcp'
  const rule = policy?.[mapKey][target] ?? DEFAULT_RULE
  const effective = (presetId: string): boolean => rule.presets[presetId] ?? rule.default

  const commit = async (next: McpInjectionRule): Promise<void> => {
    if (policy === undefined || busy) return
    const nextMap = { ...policy[mapKey] }
    if (next.default && Object.keys(next.presets).length === 0) delete nextMap[target]
    else nextMap[target] = next
    setBusy(true)
    setError(null)
    try {
      setPolicy(await savePolicy({ ...policy, [mapKey]: nextMap }))
      setWarning(null)
    } catch (cause) {
      setError(messageOf(cause))
    } finally {
      setBusy(false)
    }
  }

  const setDefault = (next: boolean): void => {
    void commit({ ...rule, default: next })
  }

  const setPreset = (presetId: string, next: boolean): void => {
    const overrides = { ...rule.presets }
    if (next === rule.default) delete overrides[presetId]
    else overrides[presetId] = next
    void commit({ ...rule, presets: overrides })
  }

  if (loading) {
    return (
      <Section title={t('injection.title')} action={<Spinner size={14} />}>
        <p className="tm-muted">{t('injection.loading')}</p>
      </Section>
    )
  }

  return (
    <Section
      title={t('injection.title')}
      hint={
        kind === 'skill'
          ? t('injection.hint.skill')
          : kind === 'tool-group'
            ? t('injection.hint.toolGroup')
            : t('injection.hint.mcp')
      }
      action={busy ? <Spinner size={14} /> : null}
    >
      {error === null ? null : <Callout tone="error">{error}</Callout>}
      {warning === null ? null : <Callout tone="warn">{warning}</Callout>}
      <div className="tm-inject">
        <div className="tm-injectRow tm-injectRow--master">
          <div className="tm-injectText">
            <div className="tm-injectNameRow" title={t('injection.defaultHint')}>
              <span className="tm-injectName">{t('injection.default')}</span>
              <span className="tm-injectDesc" title={t('injection.defaultHint')}>
                {t('injection.defaultHint')}
              </span>
            </div>
          </div>
          <Switch checked={rule.default} label={t('injection.default')} onChange={(next) => setDefault(next)} />
        </div>
        {presets.length === 0 ? (
          <p className="tm-muted">{t('injection.empty')}</p>
        ) : (
          <div className="tm-injectRows">
            {presets.map((preset) => {
              const overridden = Object.hasOwn(rule.presets, preset.id)
              const builtIn = preset.name === undefined ? BUILT_IN_COPY[preset.id] : undefined
              const name = preset.name ?? (builtIn === undefined ? preset.id : t(builtIn.name))
              const description = preset.description ?? (builtIn === undefined ? '' : t(builtIn.description))
              return (
                <div className="tm-injectRow" key={preset.id}>
                  <div className="tm-injectText">
                    <div className="tm-injectNameRow" title={description === '' ? undefined : description}>
                      <span className="tm-injectName">{name}</span>
                      {preset.isDefault === true ? <Tag tone="quiet">{t('presets.default')}</Tag> : null}
                      {overridden ? <Tag tone="quiet">{t('injection.override')}</Tag> : null}
                      {description === '' ? null : (
                        <span className="tm-injectDesc" title={description}>
                          {description}
                        </span>
                      )}
                    </div>
                  </div>
                  <Switch
                    checked={effective(preset.id)}
                    label={t('injection.toggle', { name })}
                    onChange={(next) => setPreset(preset.id, next)}
                  />
                </div>
              )
            })}
          </div>
        )}
      </div>
    </Section>
  )
}
