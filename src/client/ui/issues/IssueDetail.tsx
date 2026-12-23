/** Issue detail pane: full report with triage actions and metadata. */
import React from 'react'

import type { IssueRecord, IssueSeverity, IssueStatus, IssueTargetKind } from '../../../shared/issues.ts'
import type { Translator } from '../../context.ts'
import { AlertIcon, CopyIcon, SparkIcon } from '../icons.tsx'
import { Button, Tag } from '../primitives.tsx'
import { KINDS, SEVERITIES, STATUSES, kindLabel, severityLabel, statusLabel, targetLabel } from './helpers.ts'
import { TargetIcon } from './IssueRow.tsx'

/** Props for the issue detail pane. */
interface IssueDetailProps {
  t: Translator
  issue: IssueRecord
  busy: boolean
  writeBlocked: boolean
  inFilter: boolean
  onClearFilters: () => void
  onCopy: () => void
  onHandle: () => void
  onStatus: (status: IssueStatus) => void
  onSeverity: (severity: IssueSeverity) => void
  onKind: (kind: IssueTargetKind) => void
}

/** Full issue report with triage actions, metadata, and detail/evidence blocks. */
export function IssueDetail({
  t,
  issue,
  busy,
  writeBlocked,
  inFilter,
  onClearFilters,
  onCopy,
  onHandle,
  onStatus,
  onSeverity,
  onKind,
}: IssueDetailProps): React.JSX.Element {
  const locked = busy || writeBlocked
  return (
    <div className="tm-detailScroll tm-issueDetailScroll">
      {inFilter ? null : (
        <div className="tm-issueFilterNotice" role="status">
          <AlertIcon size={14} />
          <span>{t('issues.outsideFilter')}</span>
          <Button variant="secondary" size="sm" onClick={onClearFilters}>
            {t('issues.clearFilters')}
          </Button>
        </div>
      )}
      <div className="tm-issueDetailHead">
        <div className="tm-issueTitleRow">
          <div className="tm-detailMark tm-issueMark">
            <AlertIcon size={18} />
          </div>
          <h2 className="tm-issueDetailTitle">{issue.title}</h2>
        </div>
        <div className="tm-issueSubBar">
          <div className="tm-detailTags">
            <Tag tone={issue.status === 'open' ? 'warn' : issue.status === 'resolved' ? 'ok' : 'neutral'}>
              {statusLabel(issue.status, t)}
            </Tag>
            <Tag tone={issue.severity === 'blocking' ? 'danger' : issue.severity === 'severe' ? 'warn' : 'quiet'}>
              {severityLabel(issue.severity, t)}
            </Tag>
            <Tag tone="quiet">{t('issues.hitCount', { count: String(issue.count) })}</Tag>
          </div>
          <div className="tm-issueActions">
            <Button
              variant="secondary"
              size="sm"
              icon={<CopyIcon size={14} />}
              aria-label={t('issues.copy')}
              title={t('issues.copy')}
              onClick={onCopy}
            >
              {t('issues.copy')}
            </Button>
            <Button
              variant="primary"
              size="sm"
              icon={<SparkIcon size={13} />}
              disabled={locked || issue.status !== 'open'}
              title={issue.status === 'open' ? undefined : t('issues.handle.noOpen')}
              onClick={onHandle}
            >
              {t('issues.handleOne')}
            </Button>
          </div>
        </div>
      </div>
      <div className="tm-issueMetaGrid">
        <div className="tm-issueMetaCell">
          <span className="tm-issueMetaLabel">{t('issues.col.kind')}</span>
          <select
            className="tm-input tm-issueFilter tm-issueMetaSelect"
            value={issue.target.kind}
            disabled={locked}
            aria-label={t('issues.col.kind')}
            onChange={(event) => onKind(event.target.value as IssueTargetKind)}
          >
            {KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {kindLabel(kind, t)}
              </option>
            ))}
          </select>
        </div>
        <div className="tm-issueMetaCell">
          <span className="tm-issueMetaLabel">{t('issues.severityLabel')}</span>
          <select
            className="tm-input tm-issueFilter tm-issueMetaSelect"
            value={issue.severity}
            disabled={locked}
            aria-label={t('issues.severityLabel')}
            onChange={(event) => onSeverity(event.target.value as IssueSeverity)}
          >
            {SEVERITIES.map((severity) => (
              <option key={severity} value={severity}>
                {severityLabel(severity, t)}
              </option>
            ))}
          </select>
        </div>
        <div className="tm-issueMetaCell tm-issueMetaCell--wide">
          <span className="tm-issueMetaLabel">{t('issues.md.target')}</span>
          <span
            className="tm-issueTarget tm-issueTarget--content"
            title={`${kindLabel(issue.target.kind, t)} · ${targetLabel(issue.target, t)}`}
          >
            <TargetIcon kind={issue.target.kind} size={12} />
            <span>{targetLabel(issue.target, t)}</span>
          </span>
        </div>
        <div className="tm-issueMetaCell">
          <span className="tm-issueMetaLabel">{t('issues.firstSeen')}</span>
          <span>{new Date(issue.firstSeen).toLocaleString()}</span>
        </div>
        <div className="tm-issueMetaCell">
          <span className="tm-issueMetaLabel">{t('issues.lastSeen')}</span>
          <span>{new Date(issue.lastSeen).toLocaleString()}</span>
        </div>
        <div className="tm-issueMetaCell tm-issueMetaCell--wide">
          <span className="tm-issueMetaLabel">ID</span>
          <code className="tm-issueMetaValue">{issue.id}</code>
        </div>
        {issue.target.path !== undefined ? (
          <div className="tm-issueMetaCell tm-issueMetaCell--wide">
            <span className="tm-issueMetaLabel">{t('issues.path')}</span>
            <code className="tm-issueMetaValue">{issue.target.path}</code>
          </div>
        ) : null}
      </div>
      <section className="tm-issueSection">
        <h3 className="tm-issueSectionTitle">{t('issues.detail')}</h3>
        <pre className="tm-pre tm-issueText tm-issueBlock">{issue.detail}</pre>
      </section>
      {issue.evidence !== undefined ? (
        <section className="tm-issueSection">
          <h3 className="tm-issueSectionTitle">{t('issues.evidence')}</h3>
          <pre className="tm-pre tm-issueText tm-issueBlock">{issue.evidence}</pre>
        </section>
      ) : null}
      {issue.resolution !== undefined ? (
        <section className="tm-issueSection">
          <h3 className="tm-issueSectionTitle">{t('issues.resolution')}</h3>
          <pre className="tm-pre tm-issueText tm-issueBlock">{issue.resolution}</pre>
          {issue.resolvedAt !== undefined ? (
            <p className="tm-fieldHint">
              {t(issue.resolvedBy === 'agent' ? 'issues.resolvedBy.agent' : 'issues.resolvedBy.human', {
                time: new Date(issue.resolvedAt).toLocaleString(),
              })}
            </p>
          ) : null}
        </section>
      ) : null}
      {issue.resolvedAt !== undefined && issue.resolution === undefined ? (
        <p className="tm-fieldHint">
          {t(issue.resolvedBy === 'agent' ? 'issues.resolvedBy.agent' : 'issues.resolvedBy.human', {
            time: new Date(issue.resolvedAt).toLocaleString(),
          })}
        </p>
      ) : null}
      {issue.archivedAt !== undefined ? (
        <p className="tm-fieldHint">{t('issues.archivedAt', { time: new Date(issue.archivedAt).toLocaleString() })}</p>
      ) : null}
      {issue.reopenedAt !== undefined ? (
        <p className="tm-fieldHint">{t('issues.reopenedAt', { time: new Date(issue.reopenedAt).toLocaleString() })}</p>
      ) : null}
      <div className="tm-issueStatusBar">
        <label className="tm-issueStatusField">
          <span className="tm-issueMetaLabel">{t('issues.col.status')}</span>
          <select
            className="tm-input tm-issueFilter tm-issueMetaSelect"
            value={issue.status}
            disabled={locked}
            aria-label={t('issues.col.status')}
            onChange={(event) => onStatus(event.target.value as IssueStatus)}
          >
            {STATUSES.map((status) => (
              <option
                key={status}
                value={status}
                disabled={status === 'archived' && issue.status !== 'resolved' && issue.status !== 'archived'}
                title={
                  status === 'archived' && issue.status !== 'resolved' && issue.status !== 'archived'
                    ? t('issues.archiveOnlyResolved')
                    : undefined
                }
              >
                {statusLabel(status, t)}
              </option>
            ))}
          </select>
        </label>
      </div>
    </div>
  )
}
