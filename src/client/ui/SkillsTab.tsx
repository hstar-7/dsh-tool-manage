/**
 * Skills tab: the global on-disk skill roots, with a form editor and a raw
 * editor for the instruction file. Writes go through the Host, which owns the
 * path allow-list, the frontmatter rewrite, and provider validation.
 */
import React from 'react'

import type {
  SkillDocumentInfo,
  SkillFieldsInput,
  SkillListResult,
  SkillResourceContent,
  SkillResourceInfo,
  SkillRootInfo,
  SkillSummaryInfo,
} from '../../shared/contracts.js'
import type { Translator } from '../context.js'
import { AgentInjectionCard } from './AgentInjectionCard.js'
import { DevToggle } from './DevToggle.js'
import { InvalidConfigTable } from './InvalidConfigTable.js'
import { MarkdownView } from './Markdown.js'
import { useDevTargets } from '../dev-store.js'
import { useMediaQuery } from './hooks.js'
import {
  HostError,
  createSkill,
  deleteConfigIssues,
  deleteSkill as removeSkill,
  fetchSkill,
  fetchSkillResource,
  fetchSkills,
  saveSkill,
  saveSkillRoots,
} from '../api.js'
import {
  Button,
  Callout,
  EmptyState,
  Field,
  HintCard,
  Modal,
  Spinner,
  Switch,
  Tag,
  ToastView,
  useToast,
} from './primitives.js'
import {
  AlertIcon,
  BookIcon,
  CheckIcon,
  ChevronRightIcon,
  CopyIcon,
  FileIcon,
  FolderIcon,
  MaximizeIcon,
  MinimizeIcon,
  PanelIcon,
  PlusIcon,
  SearchIcon,
  SlidersIcon,
  TrashIcon,
} from './icons.js'

/** The provider's skill-name rule. */
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** Markdown files open in the rendered viewer by default. */
function isMarkdownPath(path: string): boolean {
  return /\.(md|markdown)$/i.test(path)
}

/** Preview / source toggle for Markdown viewers. */
function ViewToggle({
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
function bytes(value: number): string {
  if (value < 1024) return `${String(value)} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / 1024 / 1024).toFixed(1)} MB`
}

/** Localized source group label. */
function sourceLabel(t: Translator, skill: SkillSummaryInfo): string {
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
interface ResourceNode {
  name: string
  path: string
  bytes: number
  directory: boolean
  children: ResourceNode[]
}

/** Build a nested tree from the Host's flat, depth-first resource list. */
function buildResourceTree(resources: readonly SkillResourceInfo[]): ResourceNode[] {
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

/** Props for the skills tab. */
export interface SkillsTabProps {
  t: Translator
  onCount?: (count: number) => void
}

/** Render the skills master/detail surface. */
export function SkillsTab({ t, onCount }: SkillsTabProps): React.JSX.Element {
  const devTargets = useDevTargets()
  const toast = useToast()
  const narrow = useMediaQuery('(max-width: 980px)')
  const [list, setList] = React.useState<SkillListResult | null>(null)
  const [listLoading, setListLoading] = React.useState(true)
  const [listError, setListError] = React.useState<string | null>(null)
  const [query, setQuery] = React.useState('')
  const [selectedPath, setSelectedPath] = React.useState<string | null>(null)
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
  const [settingsOpen, setSettingsOpen] = React.useState(false)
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
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  // Keep the selection valid as files appear and disappear.
  React.useEffect(() => {
    if (list === null) return
    const paths = new Set(list.skills.map((skill) => skill.path).filter((path): path is string => path !== undefined))
    if (selectedPath !== null && paths.has(selectedPath)) return
    const first = list.skills.find((skill) => skill.path !== undefined)?.path ?? null
    setSelectedPath(first)
  }, [list, selectedPath])

  React.useEffect(() => {
    if (selectedPath === null) {
      setDoc(null)
      return
    }
    const controller = new AbortController()
    setDocLoading(true)
    setDocError(null)
    fetchSkill(selectedPath, controller.signal)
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
  }, [selectedPath])

  // A resource selection belongs to one skill; reset it when the skill changes.
  React.useEffect(() => {
    setSelectedResource(null)
    setResource(null)
    setResourceError(null)
    setResourcePreview(true)
  }, [selectedPath])

  React.useEffect(() => {
    if (narrow && selectedPath === null) setNarrowView('list')
  }, [narrow, selectedPath])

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
    if (selectedPath === null || selectedResource === null) {
      setResource(null)
      return
    }
    const controller = new AbortController()
    setResourceLoading(true)
    setResourceError(null)
    fetchSkillResource(selectedPath, selectedResource, controller.signal)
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
  }, [selectedPath, selectedResource])

  const filtered = (list?.skills ?? []).filter((skill) => {
    if (query.trim() === '') return true
    const haystack =
      `${skill.name} ${skill.description} ${skill.whenToUse ?? ''} ${sourceLabel(t, skill)}`.toLowerCase()
    return haystack.includes(query.trim().toLowerCase())
  })

  const groups: Array<{
    key: string
    label: string
    path?: string
    custom: boolean
    skills: SkillSummaryInfo[]
  }> = []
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
    const path = skill.path ?? null
    setSelectedPath(path)
    setSelectedResource(null)
    setSettingsOpen(false)
    setFileFullscreen(false)
    if (path !== null) setNarrowView('detail')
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
      setSelectedPath(null)
      setDoc(null)
      toast.show(t('skills.toast.deleted'))
      void load(undefined, true)
    } catch (error) {
      toast.show(error instanceof Error ? error.message : String(error), 'error')
    } finally {
      setSaving(false)
    }
  }

  const renderGroup = (group: (typeof groups)[number]): React.ReactNode => {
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
              const selected = skill.path !== undefined && skill.path === selectedPath
              return (
                <div
                  key={skill.path ?? skill.name}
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

  const resourceTree = React.useMemo(() => buildResourceTree(doc?.resources ?? []), [doc])

  const renderResourceNodes = (nodes: readonly ResourceNode[], depth = 0): React.ReactNode =>
    nodes.map((node) =>
      node.directory ? (
        <details className="tm-fileDir" key={node.path} open={depth === 0}>
          <summary className="tm-fileSummary" style={{ paddingLeft: 6 + depth * 12 }}>
            <FolderIcon size={13} />
            <span>{node.name}</span>
          </summary>
          {renderResourceNodes(node.children, depth + 1)}
        </details>
      ) : (
        <button
          type="button"
          key={node.path}
          className="tm-fileItem"
          data-selected={selectedResource === node.path}
          style={{ paddingLeft: 22 + depth * 12 }}
          title={node.path}
          onClick={() => {
            setSelectedResource(node.path)
            setResourceError(null)
          }}
        >
          <FileIcon size={13} />
          <span>{node.name}</span>
          {node.bytes > 0 ? <em>{bytes(node.bytes)}</em> : null}
        </button>
      ),
    )

  const renderResourceView = (): React.ReactNode => {
    if (resourceLoading) {
      return (
        <div className="tm-paneFill tm-fileEmpty">
          <Spinner size={16} />
          <span>{t('skills.files.loading')}</span>
        </div>
      )
    }
    if (resourceError !== null) {
      return (
        <Callout tone="error" title={t('skills.files.error')}>
          {resourceError}
        </Callout>
      )
    }
    if (resource === null) return null
    const markdown = isMarkdownPath(resource.path) && !resource.binary && resource.content !== undefined
    return (
      <div className="tm-resourceView">
        <div className="tm-resourceHead">
          <code className="tm-code tm-code--sm">{resource.path}</code>
          <span className="tm-pathStats">{bytes(resource.bytes)}</span>
          {markdown ? (
            <ViewToggle
              value={resourcePreview ? 'preview' : 'source'}
              onChange={(next) => setResourcePreview(next === 'preview')}
              t={t}
            />
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            icon={<CopyIcon size={14} />}
            disabled={resource.content === undefined}
            onClick={() => {
              if (resource.content !== undefined) void copy(resource.content)
            }}
          >
            {t('skills.files.copy')}
          </Button>
        </div>
        {resource.binary ? (
          <Callout tone="warn">{t('skills.files.binary')}</Callout>
        ) : markdown && resourcePreview ? (
          <MarkdownView source={resource.content ?? ''} tocLabel={t('markdown.toc')} />
        ) : (
          <pre className="tm-resourceContent">{resource.content}</pre>
        )}
      </div>
    )
  }

  const renderFileTree = (): React.ReactNode => (
    <aside className={rawEditing ? 'tm-fileTree isLocked' : 'tm-fileTree'}>
      <button
        type="button"
        className="tm-fileItem tm-fileItem--root"
        data-selected={selectedResource === null}
        disabled={rawEditing}
        onClick={() => {
          setSelectedResource(null)
          setResourceError(null)
        }}
      >
        <BookIcon size={13} />
        <span>{t('skills.files.root')}</span>
      </button>
      {resourceTree.length === 0 ? null : renderResourceNodes(resourceTree)}
    </aside>
  )

  const renderFileContent = (): React.ReactNode => {
    if (selectedResource !== null) return renderResourceView()
    if (doc === null) return null
    if (rawEditing) {
      return (
        <textarea
          id="tm-skill-raw"
          className="tm-input tm-input--mono tm-rawEditor tm-rawEditor--fill"
          value={raw}
          spellCheck={false}
          onChange={(event) => setRaw(event.target.value)}
        />
      )
    }
    return (
      <div className="tm-rootViewer">
        <div className="tm-fileViewerBar">
          <code className="tm-code tm-code--sm" title={doc.path}>
            {t('skills.files.rootFile')}
          </code>
          <ViewToggle
            value={rootPreview ? 'preview' : 'source'}
            onChange={(next) => setRootPreview(next === 'preview')}
            t={t}
          />
        </div>
        {rootPreview ? (
          <MarkdownView source={doc.content} tocLabel={t('markdown.toc')} />
        ) : (
          <pre className="tm-rawView">{doc.content}</pre>
        )}
      </div>
    )
  }

  const renderFileDock = (): React.ReactNode => {
    if (doc === null) return null
    const openFullscreen = (path: string | null): void => {
      setSelectedResource(path)
      setResourceError(null)
      setFileFullscreen(true)
      setFileNav(null)
    }
    return (
      <div className="tm-fileDock">
        <div className="tm-fileDockHead">
          <div>
            <h3 className="tm-sectionTitle">{t('skills.files.title')}</h3>
            <p className="tm-sectionHint">{t('skills.files.openHint')}</p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            icon={<MaximizeIcon size={14} />}
            aria-label={t('skills.files.fullscreen')}
            title={t('skills.files.fullscreen')}
            onClick={() => openFullscreen(selectedResource)}
          >
            {t('skills.files.fullscreen')}
          </Button>
        </div>
        <div className="tm-fileDockBody">
          <button
            type="button"
            className="tm-fileChip"
            data-selected={selectedResource === null}
            onClick={() => openFullscreen(null)}
          >
            <BookIcon size={13} />
            <span>{t('skills.files.root')}</span>
          </button>
          {resourceTree.map((node) => (
            <button
              type="button"
              key={node.path}
              className="tm-fileChip"
              data-selected={selectedResource === node.path}
              title={node.path}
              onClick={() => openFullscreen(node.directory ? null : node.path)}
            >
              {node.directory ? <FolderIcon size={13} /> : <FileIcon size={13} />}
              <span>{node.name}</span>
              {node.directory ? (
                <span className="tm-fileChipCount">{node.children.length}</span>
              ) : node.bytes > 0 ? (
                <span className="tm-fileChipCount">{bytes(node.bytes)}</span>
              ) : null}
            </button>
          ))}
        </div>
      </div>
    )
  }

  const renderFileFullscreen = (): React.ReactNode => {
    if (doc === null) return null
    const navVisible = fileNav ?? !narrow
    return (
      <div
        className="tm-fileFullscreen"
        role="dialog"
        aria-modal="true"
        aria-label={t('skills.files.title')}
        data-nav={navVisible ? 'true' : 'false'}
      >
        <div className="tm-fileFullscreenHead">
          <div className="tm-fileFullscreenTitle">
            <h3 className="tm-sectionTitle">{doc.name}</h3>
            <p className="tm-sectionHint">
              {selectedResource ?? t('skills.files.rootFile')} ·{' '}
              {t('skills.files.count', { count: String(doc.resources.length + 1) })}
            </p>
          </div>
          <div className="tm-fileFullscreenActions">
            <Button
              variant="ghost"
              size="sm"
              icon={<PanelIcon size={14} />}
              aria-pressed={navVisible}
              onClick={() => setFileNav(!navVisible)}
            >
              {navVisible ? t('skills.files.hideTree') : t('skills.files.showTree')}
            </Button>
            {selectedResource === null && !readonly ? (
              rawEditing ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setRaw(doc.content)
                    setRawEditing(false)
                    setSaveError(null)
                  }}
                >
                  {t('skills.raw.cancel')}
                </Button>
              ) : (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setRaw(doc.content)
                    setRawEditing(true)
                    setSaveError(null)
                  }}
                >
                  {t('skills.raw.edit')}
                </Button>
              )
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              icon={<MinimizeIcon size={14} />}
              onClick={() => setFileFullscreen(false)}
            >
              {t('skills.files.exitFullscreen')}
            </Button>
          </div>
        </div>
        <div className="tm-fileFullscreenBody">
          {navVisible ? renderFileTree() : null}
          <div className="tm-skillFileMain">{renderFileContent()}</div>
        </div>
      </div>
    )
  }

  const primaryRoot = list?.roots.find((root) => root.writable)

  return (
    <div className="tm-tabBody">
      {listError === null ? null : (
        <Callout tone="error" title={t('skills.error.listTitle')}>
          {listError}
        </Callout>
      )}
      {list !== null && list.warnings.length > 0 ? (
        <Callout tone="warn" title={t('skills.warningsTitle')}>
          {list.warnings.join('；')}
        </Callout>
      ) : null}

      <div
        className="tm-split tm-skillsSplit"
        data-narrow={narrow ? 'true' : 'false'}
        data-view={narrow ? narrowView : 'split'}
      >
        <aside className="tm-card tm-listCard">
          <div className="tm-listHead">
            <span className="tm-listTitle">{t('skills.listTitle')}</span>
            <span className="tm-listCount">{list?.skills.length ?? 0}</span>
          </div>
          <div className="tm-listSearch">
            <div className="tm-search">
              <SearchIcon size={15} className="tm-searchIcon" />
              <input
                className="tm-searchInput"
                value={query}
                placeholder={t('skills.searchPlaceholder')}
                onChange={(event) => setQuery(event.target.value)}
                aria-label={t('skills.searchPlaceholder')}
              />
            </div>
          </div>
          <div className="tm-issueBar">
            <button
              type="button"
              className="tm-issueLink"
              disabled={(list?.issues.length ?? 0) === 0}
              onClick={() => setIssuesOpen(true)}
            >
              <AlertIcon size={13} />
              <span>{t('issues.badge', { count: String(list?.issues.length ?? 0) })}</span>
            </button>
          </div>
          {listLoading && list === null ? (
            <div className="tm-skeletonList">
              {[0, 1, 2].map((index) => (
                <div className="tm-skeletonRow" key={index} />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="tm-listEmpty">
              <p>{query.trim() === '' ? t('skills.emptyList') : t('common.noMatch')}</p>
            </div>
          ) : (
            <div className="tm-groups">{groups.map(renderGroup)}</div>
          )}
          <div className="tm-listFoot">
            <div className="tm-listFootRow">
              <Button
                variant="primary"
                size="sm"
                icon={<PlusIcon size={14} />}
                disabled={primaryRoot === undefined}
                onClick={() => setCreateOpen(true)}
              >
                {t('skills.new')}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="tm-iconBtn"
                icon={<SlidersIcon size={16} />}
                aria-label={t('skills.settings.open')}
                title={t('skills.settings.open')}
                onClick={() => {
                  setSettingsOpen(true)
                  setFileFullscreen(false)
                }}
              />
            </div>
          </div>
        </aside>

        <section className="tm-card tm-detailCard">
          {narrow ? (
            <div className="tm-narrowBar">
              <Button variant="ghost" size="sm" icon={<PanelIcon size={14} />} onClick={() => setNarrowView('list')}>
                {t('skills.backToList')}
              </Button>
            </div>
          ) : null}
          {settingsOpen ? (
            <SkillSettingsPanel
              t={t}
              roots={list?.roots ?? []}
              onClose={() => setSettingsOpen(false)}
              onSaved={() => {
                toast.show(t('skills.settings.saved'))
                void load(undefined, true)
              }}
            />
          ) : selectedPath === null ? (
            <EmptyState
              icon={<BookIcon size={22} />}
              title={t('skills.emptyTitle')}
              hint={t('skills.emptyHint')}
              action={
                primaryRoot === undefined ? undefined : (
                  <Button variant="primary" icon={<PlusIcon size={15} />} onClick={() => setCreateOpen(true)}>
                    {t('skills.new')}
                  </Button>
                )
              }
            />
          ) : docLoading && doc === null ? (
            <div className="tm-paneFill">
              <Spinner size={20} />
            </div>
          ) : doc === null ? (
            <div className="tm-paneFill">
              <Callout tone="error" title={t('skills.error.readTitle')}>
                {docError ?? t('common.error')}
              </Callout>
            </div>
          ) : (
            <div className="tm-detailScroll">
              <div className="tm-detailHead tm-detailHead--skill">
                <div className="tm-detailTitleRow">
                  <div className="tm-detailMark" data-transport="skill">
                    <BookIcon size={18} />
                  </div>
                  <div className="tm-detailTitleText">
                    <h2>{doc.name}</h2>
                    <div className="tm-detailTags">
                      <Tag tone="brand">{sourceLabel(t, doc)}</Tag>
                      {doc.writable ? null : <Tag tone="quiet">{t('skills.badge.readonly')}</Tag>}
                      {doc.valid ? null : <Tag tone="danger">{t('skills.badge.invalid')}</Tag>}
                      {doc.modelInvocable ? null : <Tag tone="warn">{t('skills.badge.manual')}</Tag>}
                      {doc.userInvocable ? null : <Tag tone="quiet">{t('skills.badge.modelOnly')}</Tag>}
                      <Tag tone={dirty ? 'warn' : 'quiet'}>{dirty ? t('common.unsaved') : t('skills.savedHint')}</Tag>
                    </div>
                  </div>
                </div>
                <div className="tm-saveCluster">
                  {readonly ? null : (
                    <>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={!dirty || saving}
                        onClick={() => {
                          if (doc === null) return
                          if (rawEditing) {
                            setRaw(doc.content)
                            setRawEditing(false)
                          } else {
                            setFields({
                              name: doc.name,
                              description: doc.description,
                              whenToUse: doc.whenToUse ?? '',
                              disableModelInvocation: !doc.modelInvocable,
                              userInvocable: doc.userInvocable,
                            })
                          }
                          setSaveError(null)
                        }}
                      >
                        {t('common.reset')}
                      </Button>
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={!dirty || saving}
                        onClick={() => {
                          void save()
                        }}
                      >
                        {saving ? <Spinner size={14} /> : <CheckIcon size={14} />}
                        {saving ? t('common.saving') : t('common.saveChanges')}
                      </Button>
                      <Button
                        variant="danger"
                        size="sm"
                        className="tm-btn--dangerSolid"
                        icon={<TrashIcon size={14} />}
                        onClick={() => setDeleteOpen(true)}
                      >
                        {t('common.delete')}
                      </Button>
                    </>
                  )}
                </div>
              </div>

              {doc.valid ? null : (
                <Callout tone="error" title={t('skills.invalidTitle')}>
                  {doc.issue === undefined ? t('skills.invalidHint') : doc.issue}
                </Callout>
              )}
              {readonly ? (
                <Callout tone="info" title={t('skills.readonlyTitle')}>
                  {t('skills.readonlyHint')}
                </Callout>
              ) : null}
              {saveError === null ? null : (
                <Callout tone="error" onDismiss={() => setSaveError(null)}>
                  {saveError}
                </Callout>
              )}

              {fileFullscreen ? null : (
                <div className="tm-skillInfo">
                  <section className="tm-section tm-skillMeta">
                    <div className="tm-sectionHead">
                      <h3 className="tm-sectionTitle">{t('skills.meta.title')}</h3>
                      <span className="tm-sectionStat">{t('skills.meta.hint')}</span>
                    </div>
                    <div className="tm-readonlyRow tm-readonlyRow--path">
                      <span className="tm-readonlyLabel">{t('skills.field.path')}</span>
                      <code className="tm-code tm-code--sm" title={doc.path}>
                        {doc.path ?? '—'}
                      </code>
                      <span className="tm-pathStats">
                        {t('skills.stats', {
                          lines: String(doc.content.split('\n').length),
                          bytes: bytes(doc.bytes),
                        })}
                      </span>
                    </div>
                    {doc.valid ? (
                      <div className="tm-readonlyRow">
                        <span className="tm-readonlyLabel">{t('skills.field.name')}</span>
                        <code className="tm-code">{doc.name}</code>
                        <span className="tm-readonlyHint">{t('skills.field.nameLocked')}</span>
                      </div>
                    ) : (
                      <Field label={t('skills.field.name')} hint={t('skills.field.nameHint')}>
                        <input
                          className="tm-input tm-input--mono"
                          value={fields.name}
                          disabled={readonly || rawEditing}
                          onChange={(event) => setFields({ ...fields, name: event.target.value })}
                        />
                      </Field>
                    )}
                    <Field label={t('skills.field.description')} hint={t('skills.field.descriptionHint')}>
                      <textarea
                        className="tm-input tm-textarea"
                        rows={3}
                        value={fields.description}
                        disabled={readonly || rawEditing}
                        onChange={(event) => setFields({ ...fields, description: event.target.value })}
                      />
                    </Field>
                    <Field label={t('skills.field.whenToUse')} hint={t('skills.field.whenToUseHint')}>
                      <textarea
                        className="tm-input tm-textarea"
                        rows={3}
                        value={fields.whenToUse}
                        disabled={readonly || rawEditing}
                        placeholder={t('skills.field.optional')}
                        onChange={(event) => setFields({ ...fields, whenToUse: event.target.value })}
                      />
                    </Field>
                    <div className="tm-invocation tm-invocation--compact">
                      <div className="tm-invocationRow">
                        <div>
                          <p className="tm-invocationTitle">{t('skills.field.modelInvocable')}</p>
                          <p className="tm-invocationHint">{t('skills.field.modelInvocableHint')}</p>
                        </div>
                        <Switch
                          checked={!fields.disableModelInvocation}
                          disabled={readonly || rawEditing}
                          label={t('skills.field.modelInvocable')}
                          onChange={(next) => setFields({ ...fields, disableModelInvocation: !next })}
                        />
                      </div>
                      <div className="tm-invocationRow">
                        <div>
                          <p className="tm-invocationTitle">{t('skills.field.userInvocable')}</p>
                          <p className="tm-invocationHint">{t('skills.field.userInvocableHint')}</p>
                        </div>
                        <Switch
                          checked={fields.userInvocable}
                          disabled={readonly || rawEditing}
                          label={t('skills.field.userInvocable')}
                          onChange={(next) => setFields({ ...fields, userInvocable: next })}
                        />
                      </div>
                      <DevToggle
                        t={t}
                        kind="skill"
                        name={doc.name}
                        row
                        disabled={!doc.valid || !doc.modelInvocable}
                        label={t('dev.switch')}
                        description={t('dev.skillHint')}
                      />
                    </div>
                  </section>

                  <AgentInjectionCard key={doc.path ?? doc.name} target={doc.name} kind="skill" t={t} />
                </div>
              )}

              {fileFullscreen ? renderFileFullscreen() : renderFileDock()}
            </div>
          )}
        </section>
      </div>

      {createOpen && list !== null ? (
        <CreateSkillModal
          t={t}
          roots={list.roots.filter((root) => root.writable)}
          onClose={() => setCreateOpen(false)}
          onCreated={(created) => {
            setCreateOpen(false)
            toast.show(t('skills.toast.created'))
            setSelectedPath(created.path ?? null)
            setNarrowView('detail')
            void load(undefined, true)
          }}
        />
      ) : null}

      {deleteOpen && doc !== null ? (
        <Modal
          title={t('skills.deleteTitle')}
          subtitle={t('skills.deleteText', { name: doc.name })}
          onClose={() => setDeleteOpen(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setDeleteOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="danger"
                disabled={saving}
                onClick={() => {
                  void remove()
                }}
              >
                {saving ? <Spinner size={14} /> : <TrashIcon size={14} />}
                {t('common.delete')}
              </Button>
            </>
          }
        >
          <Callout tone="warn">{t('skills.deleteHint')}</Callout>
        </Modal>
      ) : null}

      {issuesOpen ? (
        <Modal title={t('issues.title')} onClose={() => setIssuesOpen(false)} width={860}>
          <InvalidConfigTable
            t={t}
            source="skill"
            issues={list?.issues ?? []}
            embedded
            onBack={() => setIssuesOpen(false)}
            onDelete={async (items) => {
              await deleteConfigIssues({ source: 'skill', items })
              await load(undefined, true)
            }}
          />
        </Modal>
      ) : null}
      {toast.toast === null ? null : <ToastView toast={toast.toast} onClose={toast.clear} />}
    </div>
  )
}

/** Directory settings: built-ins are fixed, custom roots are editable. */
function SkillSettingsPanel({
  t,
  roots,
  onClose,
  onSaved,
}: {
  t: Translator
  roots: readonly SkillRootInfo[]
  onClose: () => void
  onSaved: () => void
}): React.JSX.Element {
  const initial = React.useMemo(() => roots.filter((root) => root.custom === true).map((root) => root.path), [roots])
  const [directories, setDirectories] = React.useState<string[]>(initial)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const clean = directories.map((value) => value.trim()).filter((value) => value !== '')
  const dirty = JSON.stringify(clean) !== JSON.stringify(initial)

  const save = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await saveSkillRoots(clean)
      onSaved()
    } catch (cause) {
      setError(
        cause instanceof HostError
          ? cause.message
          : `${t('skills.settings.error')}${cause instanceof Error ? cause.message : String(cause)}`,
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="tm-detailScroll">
      <div className="tm-detailHead">
        <div className="tm-detailTitleRow">
          <div className="tm-detailMark" data-transport="skill">
            <SlidersIcon size={18} />
          </div>
          <div className="tm-detailTitleText">
            <h2>{t('skills.settings.title')}</h2>
          </div>
        </div>
        <div className="tm-saveCluster">
          <Button variant="ghost" size="sm" onClick={onClose}>
            {t('skills.settings.close')}
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={!dirty || busy}
            onClick={() => {
              void save()
            }}
          >
            {busy ? <Spinner size={14} /> : <CheckIcon size={14} />}
            {busy ? t('common.saving') : t('skills.settings.save')}
          </Button>
        </div>
      </div>

      <HintCard>{t('skills.settings.hint')}</HintCard>
      {error === null ? null : (
        <Callout tone="error" onDismiss={() => setError(null)}>
          {error}
        </Callout>
      )}

      <div className="tm-settingsGroup">
        <p className="tm-settingsLabel">{t('skills.settings.builtin')}</p>
        {roots
          .filter((root) => root.custom !== true)
          .map((root) => (
            <div className="tm-settingsRoot" key={root.key}>
              <div className="tm-settingsRootText">
                <span className="tm-settingsRootName">{root.label}</span>
                <code className="tm-code tm-code--sm">{root.path}</code>
              </div>
            </div>
          ))}
      </div>

      <div className="tm-settingsGroup">
        <p className="tm-settingsLabel">{t('skills.settings.custom')}</p>
        {directories.length === 0 ? <p className="tm-muted">{t('skills.settings.empty')}</p> : null}
        {directories.map((directory, index) => {
          const known = roots.find((root) => root.custom === true && root.path === directory.trim())
          return (
            <div className="tm-settingsDirectory" key={String(index)}>
              <input
                className="tm-input tm-input--mono"
                value={directory}
                placeholder={t('skills.settings.placeholder')}
                aria-label={t('skills.settings.custom')}
                onChange={(event) => {
                  const next = [...directories]
                  next[index] = event.target.value
                  setDirectories(next)
                }}
              />
              {directory.trim() !== '' && known !== undefined && !known.exists ? (
                <span className="tm-fieldHint">{t('skills.settings.notExists')}</span>
              ) : null}
              <Button
                variant="ghost"
                size="sm"
                className="tm-iconBtn"
                icon={<TrashIcon size={14} />}
                aria-label={t('skills.settings.remove')}
                title={t('skills.settings.remove')}
                onClick={() => setDirectories(directories.filter((_, at) => at !== index))}
              />
            </div>
          )
        })}
        <Button
          variant="ghost"
          size="sm"
          icon={<PlusIcon size={14} />}
          onClick={() => setDirectories([...directories, ''])}
        >
          {t('skills.settings.add')}
        </Button>
      </div>
    </div>
  )
}

/** The create-skill dialog: name, destination root, routing fields, and body. */
function CreateSkillModal({
  t,
  roots,
  onClose,
  onCreated,
}: {
  t: Translator
  roots: readonly SkillRootInfo[]
  onClose: () => void
  onCreated: (created: SkillDocumentInfo) => void
}): React.JSX.Element {
  const [rootKey, setRootKey] = React.useState(roots[0]?.key ?? '')
  const [name, setName] = React.useState('')
  const [description, setDescription] = React.useState('')
  const [whenToUse, setWhenToUse] = React.useState('')
  const [body, setBody] = React.useState('')
  const [modelInvocable, setModelInvocable] = React.useState(true)
  const [userInvocable, setUserInvocable] = React.useState(true)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  const submit = async (): Promise<void> => {
    setError(null)
    const cleanName = name.trim()
    if (!SKILL_NAME.test(cleanName)) {
      setError(t('skills.error.name'))
      return
    }
    if (description.trim() === '') {
      setError(t('skills.error.description'))
      return
    }
    if (rootKey === '') {
      setError(t('skills.error.root'))
      return
    }
    setBusy(true)
    try {
      const created = await createSkill({
        rootKey,
        name: cleanName,
        description: description.trim(),
        ...(whenToUse.trim() === '' ? {} : { whenToUse: whenToUse.trim() }),
        ...(body.trim() === '' ? {} : { body }),
        disableModelInvocation: !modelInvocable,
        userInvocable,
      })
      onCreated(created)
    } catch (cause) {
      setError(
        cause instanceof HostError
          ? cause.message
          : `${t('common.error')}${cause instanceof Error ? cause.message : String(cause)}`,
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title={t('skills.createTitle')}
      subtitle={t('skills.createSubtitle')}
      onClose={onClose}
      width={640}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            disabled={busy}
            onClick={() => {
              void submit()
            }}
          >
            {busy ? <Spinner size={14} /> : <PlusIcon size={14} />}
            {busy ? t('common.creating') : t('skills.create')}
          </Button>
        </>
      }
    >
      {error === null ? null : <Callout tone="error">{error}</Callout>}
      <div className="tm-grid2">
        <Field label={t('skills.field.name')} hint={t('skills.field.nameHint')}>
          <input
            className="tm-input tm-input--mono"
            value={name}
            autoFocus
            placeholder="my-skill"
            spellCheck={false}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <Field label={t('skills.field.root')} hint={t('skills.field.rootHint')}>
          <select className="tm-input" value={rootKey} onChange={(event) => setRootKey(event.target.value)}>
            {roots.map((root) => (
              <option key={root.key} value={root.key}>
                {root.path}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field label={t('skills.field.description')} hint={t('skills.field.descriptionHint')}>
        <textarea
          className="tm-input tm-textarea"
          rows={3}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </Field>
      <Field label={t('skills.field.whenToUse')} hint={t('skills.field.whenToUseHint')}>
        <textarea
          className="tm-input tm-textarea"
          rows={2}
          value={whenToUse}
          placeholder={t('skills.field.optional')}
          onChange={(event) => setWhenToUse(event.target.value)}
        />
      </Field>
      <div className="tm-invocation tm-invocation--compact">
        <div className="tm-invocationRow">
          <div>
            <p className="tm-invocationTitle">{t('skills.field.modelInvocable')}</p>
            <p className="tm-invocationHint">{t('skills.field.modelInvocableHint')}</p>
          </div>
          <Switch checked={modelInvocable} label={t('skills.field.modelInvocable')} onChange={setModelInvocable} />
        </div>
        <div className="tm-invocationRow">
          <div>
            <p className="tm-invocationTitle">{t('skills.field.userInvocable')}</p>
            <p className="tm-invocationHint">{t('skills.field.userInvocableHint')}</p>
          </div>
          <Switch checked={userInvocable} label={t('skills.field.userInvocable')} onChange={setUserInvocable} />
        </div>
      </div>
      <Field label={t('skills.field.body')} hint={t('skills.field.bodyCreateHint')}>
        <textarea
          className="tm-input tm-input--mono tm-createBody"
          rows={8}
          value={body}
          spellCheck={false}
          placeholder={`# ${name.trim() === '' ? 'my-skill' : name.trim()}\n\n${t('skills.bodyPlaceholder')}`}
          onChange={(event) => setBody(event.target.value)}
        />
      </Field>
      {roots.length === 0 ? <Callout tone="warn">{t('skills.error.noRoots')}</Callout> : null}
    </Modal>
  )
}
