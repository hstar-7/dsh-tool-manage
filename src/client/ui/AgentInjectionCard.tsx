/**
 * Per-MCP/tool-group visibility and per-Skill injection rules across Agent
 * presets. The rules live in `policy.json`; the Host compiles them into the
 * same per-Agent deny mask, so this card is an editor, not a second source of
 * truth.
 */
import React from 'react'

import type {
  AgentPresetInfo,
  InjectionPolicy,
  InjectionVisibility,
  McpInjectionRule,
  SkillInjectionRule,
} from '../../shared/contracts.ts'
import { fetchPolicy, fetchPresets, savePolicy } from '../api.ts'
import type { Translator } from '../context.ts'
import { ChevronDownIcon } from './icons.tsx'
import { Callout, Section, Spinner, Switch, Tag } from './primitives.tsx'

/** Props for the injection card. */
export interface AgentInjectionCardProps {
  t: Translator
  /** The MCP server name, tool-group id, or skill name the rules apply to. */
  target: string
  /** Which policy map the card edits. */
  kind: 'mcp' | 'skill' | 'tool-group'
}

/** The implicit rule for a target with no stored entry. */
const DEFAULT_TOOL_RULE: McpInjectionRule = { default: 'visible', presets: {} }
const DEFAULT_SKILL_RULE: SkillInjectionRule = { default: true, presets: {} }
const VISIBILITIES: readonly InjectionVisibility[] = ['visible', 'on-demand', 'off']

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

/** Render the per-preset injection/visibility card for one target. */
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
        if (status?.error !== undefined) {
          setWarning(
            status.backupPath !== undefined && status.writeBlocked !== true
              ? `${status.error}（已备份到 ${status.backupPath}；保存会写入一份新策略）`
              : status.writeBlocked === true
                ? `${status.error}（保存已禁用）`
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
  }, [target, kind])

  const skill = kind === 'skill'
  const skillRule: SkillInjectionRule = skill
    ? (policy?.skillInjection[target] ?? DEFAULT_SKILL_RULE)
    : DEFAULT_SKILL_RULE
  const toolRule: McpInjectionRule = skill
    ? DEFAULT_TOOL_RULE
    : (policy?.[kind === 'tool-group' ? 'toolGroups' : 'mcp'][target] ?? DEFAULT_TOOL_RULE)

  const commitSkill = async (next: SkillInjectionRule): Promise<void> => {
    if (policy === undefined || busy) return
    const nextMap = { ...policy.skillInjection }
    if (next.default && Object.keys(next.presets).length === 0) delete nextMap[target]
    else nextMap[target] = next
    setBusy(true)
    setError(null)
    try {
      setPolicy(await savePolicy({ ...policy, skillInjection: nextMap }))
      setWarning(null)
    } catch (cause) {
      setError(messageOf(cause))
    } finally {
      setBusy(false)
    }
  }

  const commitTool = async (next: McpInjectionRule): Promise<void> => {
    if (policy === undefined || busy || skill) return
    const nextMap = kind === 'tool-group' ? { ...policy.toolGroups } : { ...policy.mcp }
    if (next.default === 'visible' && Object.keys(next.presets).length === 0) delete nextMap[target]
    else nextMap[target] = next
    setBusy(true)
    setError(null)
    try {
      setPolicy(
        await savePolicy(kind === 'tool-group' ? { ...policy, toolGroups: nextMap } : { ...policy, mcp: nextMap }),
      )
      setWarning(null)
    } catch (cause) {
      setError(messageOf(cause))
    } finally {
      setBusy(false)
    }
  }

  const setDefault = (next: InjectionVisibility): void => {
    if (skill) {
      void commitSkill({ ...skillRule, default: next === 'visible' })
      return
    }
    void commitTool({ ...toolRule, default: next })
  }

  const setSkillPreset = (presetId: string, next: boolean): void => {
    const overrides = { ...skillRule.presets }
    if (next === skillRule.default) delete overrides[presetId]
    else overrides[presetId] = next
    void commitSkill({ ...skillRule, presets: overrides })
  }

  const setToolPreset = (presetId: string, next: InjectionVisibility): void => {
    const overrides = { ...toolRule.presets }
    if (next === toolRule.default) delete overrides[presetId]
    else overrides[presetId] = next
    void commitTool({ ...toolRule, presets: overrides })
  }

  const visibilitySelect = (
    value: InjectionVisibility,
    label: string,
    onChange: (next: InjectionVisibility) => void,
  ): React.JSX.Element => (
    <span className="tm-injectSelect">
      <select
        className="tm-select"
        aria-label={label}
        title={label}
        value={value}
        onChange={(event) => onChange(event.target.value as InjectionVisibility)}
      >
        {VISIBILITIES.map((visibility) => (
          <option key={visibility} value={visibility}>
            {t(
              visibility === 'visible'
                ? 'injection.visibility.visible'
                : visibility === 'on-demand'
                  ? 'injection.visibility.onDemand'
                  : 'injection.visibility.off',
            )}
          </option>
        ))}
      </select>
      <ChevronDownIcon size={14} className="tm-injectChevron" />
    </span>
  )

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
        skill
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
              <span className="tm-injectName">{t(skill ? 'injection.default' : 'injection.visibility.default')}</span>
              <span className="tm-injectDesc" title={t('injection.defaultHint')}>
                {t('injection.defaultHint')}
              </span>
            </div>
          </div>
          {skill ? (
            <Switch
              checked={skillRule.default}
              label={t('injection.default')}
              onChange={(next) => setDefault(next ? 'visible' : 'off')}
            />
          ) : (
            visibilitySelect(toolRule.default, t('injection.visibility.default'), setDefault)
          )}
        </div>
        {presets.length === 0 ? (
          <p className="tm-muted">{t('injection.empty')}</p>
        ) : (
          <div className="tm-injectRows">
            {presets.map((preset) => {
              const overridden = Object.hasOwn(skill ? skillRule.presets : toolRule.presets, preset.id)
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
                  {skill ? (
                    <Switch
                      checked={skillRule.presets[preset.id] ?? skillRule.default}
                      label={t('injection.toggle', { name })}
                      onChange={(next) => setSkillPreset(preset.id, next)}
                    />
                  ) : (
                    visibilitySelect(
                      toolRule.presets[preset.id] ?? toolRule.default,
                      t('injection.visibility.select', { name }),
                      (next) => setToolPreset(preset.id, next),
                    )
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </Section>
  )
}
