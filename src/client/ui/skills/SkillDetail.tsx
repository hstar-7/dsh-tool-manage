/**
 * Plain render helpers for the Skills tab detail file viewer, moved verbatim
 * from the old SkillsTab module.
 */
import React from 'react'

import type { SkillDocumentInfo, SkillResourceContent } from '../../../shared/contracts.ts'
import type { Translator } from '../../context.ts'
import { MarkdownView } from '../Markdown.tsx'
import { Button, Callout, Spinner } from '../primitives.tsx'
import { BookIcon, CopyIcon, FileIcon, FolderIcon, MaximizeIcon, MinimizeIcon, PanelIcon } from '../icons.tsx'
import { ViewToggle, bytes, isMarkdownPath } from './parts.tsx'
import type { ResourceNode } from './parts.tsx'

export function renderResourceNodes({
  nodes,
  depth = 0,
  selectedResource,
  setSelectedResource,
  setResourceError,
}: {
  nodes: readonly ResourceNode[]
  depth?: number
  selectedResource: string | null
  setSelectedResource: React.Dispatch<React.SetStateAction<string | null>>
  setResourceError: React.Dispatch<React.SetStateAction<string | null>>
}): React.ReactNode {
  return nodes.map((node) =>
    node.directory ? (
      <details className="tm-fileDir" key={node.path} open={depth === 0}>
        <summary className="tm-fileSummary" style={{ paddingLeft: 6 + depth * 12 }}>
          <FolderIcon size={13} />
          <span>{node.name}</span>
        </summary>
        {renderResourceNodes({
          nodes: node.children,
          depth: depth + 1,
          selectedResource,
          setSelectedResource,
          setResourceError,
        })}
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
}

export function renderResourceView({
  t,
  resourceLoading,
  resourceError,
  resource,
  resourcePreview,
  setResourcePreview,
  copy,
}: {
  t: Translator
  resourceLoading: boolean
  resourceError: string | null
  resource: SkillResourceContent | null
  resourcePreview: boolean
  setResourcePreview: React.Dispatch<React.SetStateAction<boolean>>
  copy: (text: string) => Promise<void>
}): React.ReactNode {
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

export function renderFileTree({
  t,
  rawEditing,
  selectedResource,
  setSelectedResource,
  setResourceError,
  resourceTree,
}: {
  t: Translator
  rawEditing: boolean
  selectedResource: string | null
  setSelectedResource: React.Dispatch<React.SetStateAction<string | null>>
  setResourceError: React.Dispatch<React.SetStateAction<string | null>>
  resourceTree: readonly ResourceNode[]
}): React.ReactNode {
  return (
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
      {resourceTree.length === 0
        ? null
        : renderResourceNodes({ nodes: resourceTree, selectedResource, setSelectedResource, setResourceError })}
    </aside>
  )
}

export function renderFileContent({
  t,
  selectedResource,
  doc,
  rawEditing,
  raw,
  setRaw,
  rootPreview,
  setRootPreview,
  resourceLoading,
  resourceError,
  resource,
  resourcePreview,
  setResourcePreview,
  copy,
}: {
  t: Translator
  selectedResource: string | null
  doc: SkillDocumentInfo | null
  rawEditing: boolean
  raw: string
  setRaw: React.Dispatch<React.SetStateAction<string>>
  rootPreview: boolean
  setRootPreview: React.Dispatch<React.SetStateAction<boolean>>
  resourceLoading: boolean
  resourceError: string | null
  resource: SkillResourceContent | null
  resourcePreview: boolean
  setResourcePreview: React.Dispatch<React.SetStateAction<boolean>>
  copy: (text: string) => Promise<void>
}): React.ReactNode {
  if (selectedResource !== null) {
    return renderResourceView({
      t,
      resourceLoading,
      resourceError,
      resource,
      resourcePreview,
      setResourcePreview,
      copy,
    })
  }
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

export function renderFileDock({
  t,
  doc,
  selectedResource,
  setSelectedResource,
  setResourceError,
  setFileFullscreen,
  setFileNav,
  resourceTree,
}: {
  t: Translator
  doc: SkillDocumentInfo | null
  selectedResource: string | null
  setSelectedResource: React.Dispatch<React.SetStateAction<string | null>>
  setResourceError: React.Dispatch<React.SetStateAction<string | null>>
  setFileFullscreen: React.Dispatch<React.SetStateAction<boolean>>
  setFileNav: React.Dispatch<React.SetStateAction<boolean | null>>
  resourceTree: readonly ResourceNode[]
}): React.ReactNode {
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

export function renderFileFullscreen({
  t,
  doc,
  narrow,
  selectedResource,
  setSelectedResource,
  setResourceError,
  fileNav,
  setFileNav,
  readonly,
  rawEditing,
  setRawEditing,
  raw,
  setRaw,
  rootPreview,
  setRootPreview,
  resourceLoading,
  resourceError,
  resource,
  resourcePreview,
  setResourcePreview,
  copy,
  setSaveError,
  setFileFullscreen,
  resourceTree,
}: {
  t: Translator
  doc: SkillDocumentInfo | null
  narrow: boolean
  selectedResource: string | null
  setSelectedResource: React.Dispatch<React.SetStateAction<string | null>>
  setResourceError: React.Dispatch<React.SetStateAction<string | null>>
  fileNav: boolean | null
  setFileNav: React.Dispatch<React.SetStateAction<boolean | null>>
  readonly: boolean
  rawEditing: boolean
  setRawEditing: React.Dispatch<React.SetStateAction<boolean>>
  raw: string
  setRaw: React.Dispatch<React.SetStateAction<string>>
  rootPreview: boolean
  setRootPreview: React.Dispatch<React.SetStateAction<boolean>>
  resourceLoading: boolean
  resourceError: string | null
  resource: SkillResourceContent | null
  resourcePreview: boolean
  setResourcePreview: React.Dispatch<React.SetStateAction<boolean>>
  copy: (text: string) => Promise<void>
  setSaveError: React.Dispatch<React.SetStateAction<string | null>>
  setFileFullscreen: React.Dispatch<React.SetStateAction<boolean>>
  resourceTree: readonly ResourceNode[]
}): React.ReactNode {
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
          <Button variant="ghost" size="sm" icon={<MinimizeIcon size={14} />} onClick={() => setFileFullscreen(false)}>
            {t('skills.files.exitFullscreen')}
          </Button>
        </div>
      </div>
      <div className="tm-fileFullscreenBody">
        {navVisible
          ? renderFileTree({ t, rawEditing, selectedResource, setSelectedResource, setResourceError, resourceTree })
          : null}
        <div className="tm-skillFileMain">
          {renderFileContent({
            t,
            selectedResource,
            doc,
            rawEditing,
            raw,
            setRaw,
            rootPreview,
            setRootPreview,
            resourceLoading,
            resourceError,
            resource,
            resourcePreview,
            setResourcePreview,
            copy,
          })}
        </div>
      </div>
    </div>
  )
}
