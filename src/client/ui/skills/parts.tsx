/**
 * Skills tab helpers and small display pieces moved verbatim from the old
 * SkillsTab module.
 */
import React from 'react'

import type { SkillResourceInfo, SkillSummaryInfo } from '../../../shared/contracts.ts'
import type { Translator } from '../../context.ts'

/** The provider's skill-name rule. */
export const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** Selection key prefix for runtime skills that have no instruction file path. */
export const RUNTIME_SKILL_KEY_PREFIX = 'runtime:'

/** Stable list-selection key for one skill: its path, or its name for path-less runtime skills. */
export function skillKey(skill: SkillSummaryInfo): string {
  return skill.path ?? `${RUNTIME_SKILL_KEY_PREFIX}${skill.name}`
}

/** The runtime skill name encoded in a path-less selection key. */
export function runtimeSkillName(key: string): string | undefined {
  return key.startsWith(RUNTIME_SKILL_KEY_PREFIX) ? key.slice(RUNTIME_SKILL_KEY_PREFIX.length) : undefined
}

/** Markdown files open in the rendered viewer by default. */
export function isMarkdownPath(path: string): boolean {
  return /\.(md|markdown)$/i.test(path)
}

/** Preview / source toggle for Markdown viewers. */
export function ViewToggle({
  value,
  onChange,
  t,
}: {
  value: 'preview' | 'source'
  onChange: (next: 'preview' | 'source') => void
  t: Translator
}): React.JSX.Element {
  return (
    <div className="tm-seg" role="group">
      <button
        type="button"
        className="tm-segItem"
        data-active={value === 'preview'}
        onClick={() => onChange('preview')}
      >
        {t('skills.files.preview')}
      </button>
      <button type="button" className="tm-segItem" data-active={value === 'source'} onClick={() => onChange('source')}>
        {t('skills.files.source')}
      </button>
    </div>
  )
}

/** Format a byte count for the resource list. */
export function bytes(value: number): string {
  if (value < 1024) return `${String(value)} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / 1024 / 1024).toFixed(1)} MB`
}

/** Localized source group label. */
export function sourceLabel(t: Translator, skill: SkillSummaryInfo): string {
  switch (skill.rootKey) {
    case 'user-dsh':
      return t('skills.source.dsh')
    case 'user-agents':
      return t('skills.source.agents')
    default:
      break
  }
  if (skill.source === 'bundled') return t('skills.source.bundled')
  if (skill.source === 'runtime') return t('skills.source.runtime')
  return skill.sourceLabel
}

/** One node in the skill resource tree. */
export interface ResourceNode {
  name: string
  path: string
  bytes: number
  directory: boolean
  children: ResourceNode[]
}

/** Build a nested tree from the Host's flat, depth-first resource list. */
export function buildResourceTree(resources: readonly SkillResourceInfo[]): ResourceNode[] {
  const root: ResourceNode = { name: '', path: '', bytes: 0, directory: true, children: [] }
  const dirs = new Map<string, ResourceNode>([['', root]])
  for (const resource of resources) {
    const parts = resource.path.split('/')
    let parent = root
    let prefix = ''
    for (const part of parts.slice(0, -1)) {
      prefix = prefix === '' ? part : `${prefix}/${part}`
      let node = dirs.get(prefix)
      if (node === undefined) {
        node = { name: part, path: prefix, bytes: 0, directory: true, children: [] }
        dirs.set(prefix, node)
        parent.children.push(node)
      }
      parent = node
    }
    if (resource.directory) {
      if (dirs.has(resource.path)) continue
      const node: ResourceNode = {
        name: resource.name,
        path: resource.path,
        bytes: 0,
        directory: true,
        children: [],
      }
      dirs.set(resource.path, node)
      parent.children.push(node)
    } else {
      parent.children.push({
        name: resource.name,
        path: resource.path,
        bytes: resource.bytes,
        directory: false,
        children: [],
      })
    }
  }
  return root.children
}

/** One root group in the skills list. */
export interface SkillGroup {
  key: string
  label: string
  path?: string
  custom: boolean
  skills: SkillSummaryInfo[]
}
