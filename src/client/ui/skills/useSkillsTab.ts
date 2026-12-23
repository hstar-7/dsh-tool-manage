/**
 * State, effects, handlers, and derived values for the Skills tab.
 *
 * Moved verbatim from the old SkillsTab module: hook call order and dependency
 * arrays are unchanged.
 */
import React from 'react'

import type {
  SkillDocumentInfo,
  SkillFieldsInput,
  SkillListResult,
  SkillResourceContent,
  SkillSummaryInfo,
} from '../../../shared/contracts.ts'
import type { Translator } from '../../context.ts'
import { useDevTargets } from '../../dev-store.ts'
import { useMediaQuery } from '../hooks.ts'
import {
  HostError,
  fetchSkill,
  fetchSkillResource,
  fetchSkills,
  saveSkill,
  deleteSkill as removeSkill,
} from '../../api.ts'
import { useToast } from '../primitives.tsx'
import { SKILL_NAME, buildResourceTree, runtimeSkillName, skillKey, sourceLabel } from './parts.tsx'
import type { SkillGroup } from './parts.tsx'

/** Props for the skills tab. */
export interface SkillsTabProps {
  t: Translator
  onCount?: (count: number) => void
  /** Incremented after the panel-wide settings saved skill roots. */
  settingsRevision?: number
}

export function useSkillsTab({ t, onCount, settingsRevision = 0 }: SkillsTabProps) {
  const devTargets = useDevTargets()
  const toast = useToast()
  const narrow = useMediaQuery('(max-width: 980px)')
  const [list, setList] = React.useState<SkillListResult | null>(null)
  const [listLoading, setListLoading] = React.useState(true)
  const [listError, setListError] = React.useState<string | null>(null)
  const [query, setQuery] = React.useState('')
  const [selectedKey, setSelectedKey] = React.useState<string | null>(null)
  const [doc, setDoc] = React.useState<SkillDocumentInfo | null>(null)
  const [docLoading, setDocLoading] = React.useState(false)
  const [docError, setDocError] = React.useState<string | null>(null)
  const [rawEditing, setRawEditing] = React.useState(false)
  const [fields, setFields] = React.useState<SkillFieldsInput>({
    name: '',
    description: '',
    whenToUse: '',
    disableModelInvocation: false,
    userInvocable: true,
  })
  const [raw, setRaw] = React.useState('')
  const [saving, setSaving] = React.useState(false)
  const [saveError, setSaveError] = React.useState<string | null>(null)
  const [createOpen, setCreateOpen] = React.useState(false)
  const [deleteOpen, setDeleteOpen] = React.useState(false)
  const [issuesOpen, setIssuesOpen] = React.useState(false)
  const [fileFullscreen, setFileFullscreen] = React.useState(false)
  const [fileNav, setFileNav] = React.useState<boolean | null>(null)
  const [rootPreview, setRootPreview] = React.useState(true)
  const [resourcePreview, setResourcePreview] = React.useState(true)
  const [narrowView, setNarrowView] = React.useState<'list' | 'detail'>('list')
  const [collapsed, setCollapsed] = React.useState<Record<string, boolean>>({})
  const [selectedResource, setSelectedResource] = React.useState<string | null>(null)
  const [resource, setResource] = React.useState<SkillResourceContent | null>(null)
  const [resourceLoading, setResourceLoading] = React.useState(false)
  const [resourceError, setResourceError] = React.useState<string | null>(null)

  const load = React.useCallback(
    async (signal?: AbortSignal, silent = false): Promise<void> => {
      if (!silent) setListLoading(true)
      try {
        const result = await fetchSkills(signal)
        setList(result)
        setListError(null)
        onCount?.(result.skills.length)
      } catch (error) {
        if (signal?.aborted === true) return
        setListError(error instanceof Error ? error.message : String(error))
      } finally {
        if (!silent) setListLoading(false)
      }
    },
    [onCount],
  )

  React.useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal, settingsRevision > 0)
    return () => controller.abort()
  }, [load, settingsRevision])

  // Keep the selection valid as files appear and disappear.
  React.useEffect(() => {
    if (list === null) return
    const keys = new Set(list.skills.map(skillKey))
    if (selectedKey !== null && keys.has(selectedKey)) return
    const first = list.skills[0]
    setSelectedKey(first === undefined ? null : skillKey(first))
  }, [list, selectedKey])

  React.useEffect(() => {
    if (selectedKey === null) {
      setDoc(null)
      return
    }
    const controller = new AbortController()
    setDocLoading(true)
    setDocError(null)
    const runtimeName = runtimeSkillName(selectedKey)
    fetchSkill(runtimeName === undefined ? selectedKey : { name: runtimeName }, controller.signal)
      .then((next) => {
        if (controller.signal.aborted) return
        setDoc(next)
        setFields({
          name: next.name,
          description: next.description,
          whenToUse: next.whenToUse ?? '',
          disableModelInvocation: !next.modelInvocable,
          userInvocable: next.userInvocable,
        })
        setRaw(next.content)
        setRawEditing(false)
        setSaveError(null)
        setRootPreview(true)
        setResourcePreview(true)
        setFileNav(null)
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setDoc(null)
        setDocError(error instanceof Error ? error.message : String(error))
      })
      .finally(() => {
        if (!controller.signal.aborted) setDocLoading(false)
      })
    return () => controller.abort()
  }, [selectedKey])

  // A resource selection belongs to one skill; reset it when the skill changes.
  React.useEffect(() => {
    setSelectedResource(null)
    setResource(null)
    setResourceError(null)
    setResourcePreview(true)
  }, [selectedKey])

  React.useEffect(() => {
    if (narrow && selectedKey === null) setNarrowView('list')
  }, [narrow, selectedKey])

  React.useEffect(() => {
    if (!narrow) setNarrowView('list')
  }, [narrow])

  React.useEffect(() => {
    if (!fileFullscreen) return
    const handler = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setFileFullscreen(false)
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [fileFullscreen])

  React.useEffect(() => {
    if (selectedKey === null || selectedResource === null || runtimeSkillName(selectedKey) !== undefined) {
      setResource(null)
      return
    }
    const controller = new AbortController()
    setResourceLoading(true)
    setResourceError(null)
    fetchSkillResource(selectedKey, selectedResource, controller.signal)
      .then((next) => {
        if (!controller.signal.aborted) setResource(next)
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setResource(null)
          setResourceError(error instanceof Error ? error.message : String(error))
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setResourceLoading(false)
      })
    return () => controller.abort()
  }, [selectedKey, selectedResource])

  const filtered = (list?.skills ?? []).filter((skill) => {
    if (query.trim() === '') return true
    const haystack =
      `${skill.name} ${skill.description} ${skill.whenToUse ?? ''} ${sourceLabel(t, skill)}`.toLowerCase()
    return haystack.includes(query.trim().toLowerCase())
  })

  const groups: SkillGroup[] = []
  for (const root of list?.roots ?? []) {
    const skills = filtered.filter((skill) => (skill.rootKey ?? 'runtime') === root.key)
    if (skills.length === 0) continue
    groups.push({ key: root.key, label: root.label, path: root.path, custom: root.custom === true, skills })
  }
  const virtual = filtered.filter((skill) => skill.rootKey === undefined)
  if (virtual.length > 0) {
    groups.push({
      key: 'runtime',
      label: virtual[0]?.sourceLabel ?? t('skills.source.runtime'),
      custom: false,
      skills: virtual,
    })
  }

  const formDirty =
    doc !== null &&
    (fields.name !== doc.name ||
      fields.description !== doc.description ||
      fields.whenToUse !== (doc.whenToUse ?? '') ||
      fields.disableModelInvocation !== !doc.modelInvocable ||
      fields.userInvocable !== doc.userInvocable)
  const rawDirty = doc !== null && raw !== doc.content
  const dirty = rawEditing ? rawDirty : formDirty
  const readonly = doc !== null && !doc.writable

  const copy = async (text: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text)
      toast.show(t('common.copied'), 'info')
    } catch {
      toast.show(t('common.copyFailed'), 'error')
    }
  }

  const selectSkill = (skill: SkillSummaryInfo): void => {
    setSelectedKey(skillKey(skill))
    setSelectedResource(null)
    setFileFullscreen(false)
    setNarrowView('detail')
  }

  const save = async (): Promise<void> => {
    if (doc?.path === undefined) return
    setSaveError(null)
    if (!rawEditing) {
      if (!SKILL_NAME.test(fields.name.trim())) {
        setSaveError(t('skills.error.name'))
        return
      }
      if (fields.description.trim() === '') {
        setSaveError(t('skills.error.description'))
        return
      }
    }
    setSaving(true)
    try {
      const next = await saveSkill(
        rawEditing
          ? { path: doc.path, content: raw }
          : {
              path: doc.path,
              fields: {
                ...fields,
                name: fields.name.trim(),
                description: fields.description.trim(),
                whenToUse: fields.whenToUse.trim(),
              },
              body: doc.body,
            },
      )
      setDoc(next)
      setFields({
        name: next.name,
        description: next.description,
        whenToUse: next.whenToUse ?? '',
        disableModelInvocation: !next.modelInvocable,
        userInvocable: next.userInvocable,
      })
      setRaw(next.content)
      setRawEditing(false)
      if (!next.valid) {
        toast.show(t('skills.toast.savedInvalid', { issue: next.issue ?? '' }), 'error')
      } else {
        toast.show(t('common.saved'))
      }
      void load(undefined, true)
    } catch (error) {
      setSaveError(
        error instanceof HostError
          ? error.message
          : `${t('common.error')}${error instanceof Error ? error.message : String(error)}`,
      )
    } finally {
      setSaving(false)
    }
  }

  const remove = async (): Promise<void> => {
    if (doc?.path === undefined) return
    setSaving(true)
    try {
      await removeSkill(doc.path)
      setDeleteOpen(false)
      setSelectedKey(null)
      setDoc(null)
      toast.show(t('skills.toast.deleted'))
      void load(undefined, true)
    } catch (error) {
      toast.show(error instanceof Error ? error.message : String(error), 'error')
    } finally {
      setSaving(false)
    }
  }

  const resourceTree = React.useMemo(() => buildResourceTree(doc?.resources ?? []), [doc])

  const primaryRoot = list?.roots.find((root) => root.writable)

  return {
    devTargets,
    toast,
    narrow,
    list,
    listLoading,
    listError,
    query,
    setQuery,
    selectedKey,
    setSelectedKey,
    doc,
    docLoading,
    docError,
    rawEditing,
    setRawEditing,
    fields,
    setFields,
    raw,
    setRaw,
    saving,
    saveError,
    setSaveError,
    createOpen,
    setCreateOpen,
    deleteOpen,
    setDeleteOpen,
    issuesOpen,
    setIssuesOpen,
    fileFullscreen,
    setFileFullscreen,
    fileNav,
    setFileNav,
    rootPreview,
    setRootPreview,
    resourcePreview,
    setResourcePreview,
    narrowView,
    setNarrowView,
    collapsed,
    setCollapsed,
    selectedResource,
    setSelectedResource,
    resource,
    resourceLoading,
    resourceError,
    setResourceError,
    filtered,
    groups,
    dirty,
    readonly,
    copy,
    selectSkill,
    save,
    remove,
    load,
    resourceTree,
    primaryRoot,
  }
}

export type SkillsTabModel = ReturnType<typeof useSkillsTab>
