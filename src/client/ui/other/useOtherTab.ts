/** State, effects and handlers for the other-tools tab. */
import React from 'react'

import type { OtherToolsResult } from '../../../shared/contracts.ts'
import type { Translator } from '../../context.ts'
import {
  HostError,
  assignToolGroup,
  deleteConfigIssues,
  deleteToolGroup,
  fetchOtherTools,
  saveToolGroup,
} from '../../api.ts'
import { useDevMark } from '../../dev-store.ts'
import { useToast } from '../primitives.tsx'
import { groupName, matchesTool } from './ToolPicker.tsx'

/** Props for the other-tools tab. */
export interface OtherTabProps {
  t: Translator
  onCount?: (count: number) => void
}

export function useOtherTab({ t, onCount }: OtherTabProps) {
  const { toast, show, clear } = useToast()
  const [data, setData] = React.useState<OtherToolsResult | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [actionError, setActionError] = React.useState<string | null>(null)
  const [query, setQuery] = React.useState('')
  const [toolQuery, setToolQuery] = React.useState('')
  const [selectedGroup, setSelectedGroup] = React.useState('default')
  const [expanded, setExpanded] = React.useState<string | null>(null)
  const [issuesOpen, setIssuesOpen] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [creating, setCreating] = React.useState(false)
  const [newName, setNewName] = React.useState('')
  const [newDescription, setNewDescription] = React.useState('')
  const [createSelected, setCreateSelected] = React.useState<Set<string>>(new Set())
  const [adding, setAdding] = React.useState(false)
  const [addSelected, setAddSelected] = React.useState<Set<string>>(new Set())
  const [pickerQuery, setPickerQuery] = React.useState('')
  const [renaming, setRenaming] = React.useState(false)
  const [renameValue, setRenameValue] = React.useState('')
  const [editingDescription, setEditingDescription] = React.useState(false)
  const [descriptionValue, setDescriptionValue] = React.useState('')
  const [deleting, setDeleting] = React.useState(false)

  const load = React.useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true)
      setError(null)
      try {
        const result = await fetchOtherTools(signal)
        setData(result)
        setSelectedGroup((previous) => (result.groups.some((group) => group.id === previous) ? previous : 'default'))
      } catch (caught) {
        if (signal?.aborted === true) return
        setError(caught instanceof HostError ? caught.message : t('common.error'))
      } finally {
        if (signal?.aborted !== true) setLoading(false)
      }
    },
    [t],
  )

  React.useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  const groups = data?.groups ?? []
  const group = groups.find((candidate) => candidate.id === selectedGroup) ?? groups[0]
  const groupMark = useDevMark('tool-group', group?.id ?? 'default')

  React.useEffect(() => {
    onCount?.(groups.length)
  }, [groups.length, onCount])

  const filteredGroups = React.useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (needle === '') return groups
    return groups.filter(
      (candidate) =>
        groupName(t, candidate).toLowerCase().includes(needle) ||
        (candidate.description ?? '').toLowerCase().includes(needle),
    )
  }, [groups, query, t])

  const groupTools = React.useMemo(() => {
    if (group === undefined) return []
    const needle = toolQuery.trim().toLowerCase()
    return (data?.tools ?? []).filter((tool) => tool.group === group.id && matchesTool(tool, needle))
  }, [data, group, toolQuery])

  const movableTools = React.useMemo(
    () => (data?.tools ?? []).filter((tool) => tool.protection?.locked.includes('group') !== true),
    [data],
  )
  const addCandidates = React.useMemo(
    () => movableTools.filter((tool) => tool.group !== group?.id),
    [movableTools, group?.id],
  )

  const issues = data?.issues ?? []
  const invalidCount = issues.filter((issue) => issue.kind === 'invalid').length
  const unknownCount = issues.length - invalidCount

  const run = async (action: () => Promise<OtherToolsResult>, message?: string): Promise<void> => {
    setBusy(true)
    setActionError(null)
    try {
      const result = await action()
      setData(result)
      if (message !== undefined) show(message, 'success')
    } catch (caught) {
      setActionError(caught instanceof HostError ? caught.message : String(caught))
    } finally {
      setBusy(false)
    }
  }

  const openCreate = (): void => {
    setNewName('')
    setNewDescription('')
    setCreateSelected(new Set())
    setPickerQuery('')
    setCreating(true)
  }

  const openAdd = (): void => {
    setAddSelected(new Set())
    setPickerQuery('')
    setAdding(true)
  }

  const createGroup = async (): Promise<void> => {
    const name = newName.trim()
    if (name === '') return
    const count = createSelected.size
    setBusy(true)
    setActionError(null)
    try {
      const description = newDescription.trim()
      let result = await saveToolGroup({ name, ...(description === '' ? {} : { description }) })
      const created = result.groups.find((candidate) => !candidate.builtin && candidate.name === name)
      if (created !== undefined && count > 0) {
        result = await assignToolGroup({ tools: [...createSelected], group: created.id })
      }
      setData(result)
      if (created !== undefined) setSelectedGroup(created.id)
      setCreating(false)
      setNewName('')
      setNewDescription('')
      setCreateSelected(new Set())
      setPickerQuery('')
      show(
        count > 0 ? t('other.group.createdWithTools', { count: String(count) }) : t('other.group.created'),
        'success',
      )
    } catch (caught) {
      setActionError(caught instanceof HostError ? caught.message : String(caught))
    } finally {
      setBusy(false)
    }
  }

  const addTools = async (): Promise<void> => {
    if (group === undefined || addSelected.size === 0) return
    const count = addSelected.size
    setBusy(true)
    setActionError(null)
    try {
      const result = await assignToolGroup({ tools: [...addSelected], group: group.id })
      setData(result)
      setAdding(false)
      setAddSelected(new Set())
      setPickerQuery('')
      show(t('other.tools.added', { count: String(count) }), 'success')
    } catch (caught) {
      setActionError(caught instanceof HostError ? caught.message : String(caught))
    } finally {
      setBusy(false)
    }
  }

  const renameGroup = async (): Promise<void> => {
    if (group === undefined || renameValue.trim() === '') return
    await run(async () => await saveToolGroup({ id: group.id, name: renameValue.trim() }), t('other.group.renamed'))
    setRenaming(false)
    setRenameValue('')
  }

  const saveDescription = async (): Promise<void> => {
    if (group === undefined) return
    await run(
      async () => await saveToolGroup({ id: group.id, description: descriptionValue.trim() }),
      t('other.group.descriptionSaved'),
    )
    setEditingDescription(false)
    setDescriptionValue('')
  }

  const removeGroup = async (): Promise<void> => {
    if (group === undefined) return
    setBusy(true)
    setActionError(null)
    try {
      setData(await deleteToolGroup({ id: group.id }))
      setSelectedGroup('default')
      setDeleting(false)
      show(t('other.group.deleted'), 'success')
    } catch (caught) {
      setActionError(caught instanceof HostError ? caught.message : String(caught))
    } finally {
      setBusy(false)
    }
  }

  const assign = async (tool: string, target: string): Promise<void> => {
    setBusy(true)
    setActionError(null)
    try {
      setData(await assignToolGroup({ tool, group: target }))
    } catch (caught) {
      setActionError(caught instanceof HostError ? caught.message : String(caught))
    } finally {
      setBusy(false)
    }
  }

  const removeIssues = async (items: { owner: string; name: string }[]): Promise<void> => {
    await deleteConfigIssues({ source: 'tool-group', items })
    await load()
  }

  const clearAssignment = async (tool: string): Promise<void> => {
    setData(await assignToolGroup({ tool, group: 'default' }))
  }

  const canRename = group !== undefined && !group.builtin && !group.locked.includes('rename')
  const canDelete = group !== undefined && !group.builtin && !group.locked.includes('delete')
  const canGroupTest = group !== undefined && !group.locked.includes('groupTest')
  const protectedMessage =
    group === undefined
      ? ''
      : group.injectionMode === 'always'
        ? t('other.group.injectionAlways')
        : group.injectionMode === 'never'
          ? t('other.group.injectionNever')
          : t('other.group.injectionConfigurable')

  return {
    toast,
    clear,
    show,
    load,
    data,
    loading,
    error,
    actionError,
    setActionError,
    query,
    setQuery,
    toolQuery,
    setToolQuery,
    selectedGroup,
    setSelectedGroup,
    expanded,
    setExpanded,
    issuesOpen,
    setIssuesOpen,
    busy,
    creating,
    setCreating,
    newName,
    setNewName,
    newDescription,
    setNewDescription,
    createSelected,
    setCreateSelected,
    adding,
    setAdding,
    addSelected,
    setAddSelected,
    pickerQuery,
    setPickerQuery,
    renaming,
    setRenaming,
    renameValue,
    setRenameValue,
    editingDescription,
    setEditingDescription,
    descriptionValue,
    setDescriptionValue,
    deleting,
    setDeleting,
    groups,
    group,
    groupMark,
    filteredGroups,
    groupTools,
    movableTools,
    addCandidates,
    issues,
    unknownCount,
    openCreate,
    openAdd,
    createGroup,
    addTools,
    renameGroup,
    saveDescription,
    removeGroup,
    assign,
    removeIssues,
    clearAssignment,
    canRename,
    canDelete,
    canGroupTest,
    protectedMessage,
  }
}
