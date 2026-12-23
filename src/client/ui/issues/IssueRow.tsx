/** Issue list row and its target kind glyph. */
import React from 'react'

import type { IssueRecord, IssueTargetKind } from '../../../shared/issues.ts'
import type { Translator } from '../../context.ts'
import { AlertIcon, BookIcon, TerminalIcon, WrenchIcon } from '../icons.tsx'
import { Tag } from '../primitives.tsx'
import { kindLabel, severityLabel, shortTime, statusLabel, targetLabel } from './helpers.ts'

/** Kind glyph shared by list rows and the detail pane. */
export function TargetIcon({ kind, size = 13 }: { kind: IssueTargetKind; size?: number }): React.JSX.Element {
  if (kind === 'skill') return <BookIcon size={size} />
  if (kind === 'mcp') return <TerminalIcon size={size} />
  if (kind === 'tool') return <WrenchIcon size={size} />
  return <AlertIcon size={size} />
}

/** Props for one issue list row. */
interface IssueRowProps {
  t: Translator
  issue: IssueRecord
  checked: boolean
  selected: boolean
  onSelect: () => void
  onToggleCheck: () => void
}

/** One issue list card: title, target, status tags, count and last seen. */
export function IssueRow({ t, issue, checked, selected, onSelect, onToggleCheck }: IssueRowProps): React.JSX.Element {
  return (
    <div
      className="tm-issueItem"
      data-selected={selected}
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onSelect()
        }
      }}
    >
      <div className="tm-issueItemTop">
        <span className="tm-issueItemTitle">{issue.title}</span>
        <span className="tm-rowCheck">
          <input
            type="checkbox"
            className="tm-check"
            checked={checked}
            aria-label={t('issues.selectOne', { title: issue.title })}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
            onChange={onToggleCheck}
          />
        </span>
      </div>
      <div
        className="tm-issueItemTarget"
        title={`${kindLabel(issue.target.kind, t)} · ${targetLabel(issue.target, t)}`}
      >
        <TargetIcon kind={issue.target.kind} />
        <span>{targetLabel(issue.target, t)}</span>
      </div>
      <div className="tm-issueItemMeta">
        <Tag tone={issue.status === 'open' ? 'warn' : issue.status === 'resolved' ? 'ok' : 'neutral'}>
          {statusLabel(issue.status, t)}
        </Tag>
        <Tag tone={issue.severity === 'blocking' ? 'danger' : issue.severity === 'severe' ? 'warn' : 'quiet'}>
          {severityLabel(issue.severity, t)}
        </Tag>
        <span className="tm-issueItemCount">{t('issues.hitCount', { count: String(issue.count) })}</span>
        <span className="tm-issueItemTime" title={new Date(issue.lastSeen).toLocaleString()}>
          {shortTime(issue.lastSeen)}
        </span>
      </div>
    </div>
  )
}
