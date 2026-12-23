/**
 * Plain render helper for one skill group in the Skills tab list, moved
 * verbatim from the old SkillsTab module.
 */
import React from 'react'

import type { DevTarget } from '../../../shared/dev.ts'
import type { SkillSummaryInfo } from '../../../shared/contracts.ts'
import type { Translator } from '../../context.ts'
import { BookIcon, ChevronRightIcon } from '../icons.tsx'
import { Tag } from '../primitives.tsx'
import { skillKey } from './parts.tsx'
import type { SkillGroup } from './parts.tsx'

export function renderGroup({
  t,
  group,
  collapsed,
  setCollapsed,
  selectedKey,
  selectSkill,
  devTargets,
}: {
  t: Translator
  group: SkillGroup
  collapsed: Record<string, boolean>
  setCollapsed: React.Dispatch<React.SetStateAction<Record<string, boolean>>>
  selectedKey: string | null
  selectSkill: (skill: SkillSummaryInfo) => void
  devTargets: readonly DevTarget[]
}): React.ReactNode {
  const open = collapsed[group.key] !== true
  return (
    <div className="tm-group" key={group.key} data-collapsed={!open}>
      <button
        type="button"
        className="tm-groupHead tm-groupToggle"
        aria-expanded={open}
        title={group.path === undefined ? group.label : `${group.label}\n${group.path}`}
        onClick={() => setCollapsed((current) => ({ ...current, [group.key]: open }))}
      >
        <ChevronRightIcon size={13} className="tm-groupChevron" />
        <span className="tm-groupTitle">{group.label}</span>
        {group.custom ? <Tag tone="quiet">{t('skills.settings.custom')}</Tag> : null}
        <span className="tm-groupCount">{group.skills.length}</span>
      </button>
      {open ? (
        <div className="tm-groupBody">
          {group.skills.map((skill) => {
            const selected = skillKey(skill) === selectedKey
            return (
              <div
                key={skillKey(skill)}
                role="button"
                tabIndex={0}
                className="tm-skillRow"
                data-selected={selected}
                onClick={() => selectSkill(skill)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    selectSkill(skill)
                  }
                }}
              >
                <div className="tm-skillGlyph">
                  <BookIcon size={15} />
                </div>
                <div className="tm-skillMain">
                  <div className="tm-skillTitleRow">
                    <span className="tm-skillName">{skill.name}</span>
                    {devTargets.some((target) => target.kind === 'skill' && target.name === skill.name) ? (
                      <Tag tone="dev">DEV</Tag>
                    ) : null}
                    {skill.valid ? null : <Tag tone="danger">{t('skills.badge.invalid')}</Tag>}
                    {skill.writable ? null : <Tag tone="quiet">{t('skills.badge.readonly')}</Tag>}
                    {skill.modelInvocable ? null : <Tag tone="warn">{t('skills.badge.manual')}</Tag>}
                  </div>
                  <p className="tm-skillDesc">
                    {skill.description === '' ? t('skills.noDescription') : skill.description}
                  </p>
                </div>
                <ChevronRightIcon size={14} className="tm-rowChevron" />
              </div>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
