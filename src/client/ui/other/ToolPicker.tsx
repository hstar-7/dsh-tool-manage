/** Searchable multi-select used by both "add tools" and "new group". */
import React from 'react'

import type { OtherToolInfo, ToolGroupInfo } from '../../../shared/contracts.ts'
import type { Translator } from '../../context.ts'
import { SearchIcon } from '../icons.tsx'
import { Tag } from '../primitives.tsx'

/** Normalize a tool row for search. */
export function matchesTool(tool: OtherToolInfo, needle: string): boolean {
  if (needle === '') return true
  return (
    tool.name.toLowerCase().includes(needle) ||
    tool.description.toLowerCase().includes(needle) ||
    tool.presets.some((preset) => preset.toLowerCase().includes(needle))
  )
}

/** Localized group name; custom groups keep the Host name. */
export function groupName(t: Translator, group: ToolGroupInfo): string {
  return group.builtin ? t('other.group.default') : group.name
}

/** Searchable multi-select used by both "add tools" and "new group". */
export function ToolPicker({
  t,
  tools,
  groups,
  selected,
  query,
  onQuery,
  onSetSelected,
}: {
  t: Translator
  tools: OtherToolInfo[]
  groups: ToolGroupInfo[]
  selected: Set<string>
  query: string
  onQuery: (value: string) => void
  onSetSelected: (names: string[]) => void
}): React.JSX.Element {
  const needle = query.trim().toLowerCase()
  const filtered = tools.filter((tool) => matchesTool(tool, needle))
  const allSelected = filtered.length > 0 && filtered.every((tool) => selected.has(tool.name))
  return (
    <div className="tm-toolPicker">
      <div className="tm-search">
        <SearchIcon size={15} className="tm-searchIcon" />
        <input
          className="tm-searchInput"
          value={query}
          placeholder={t('other.tools.pickerSearch')}
          onChange={(event) => onQuery(event.target.value)}
          aria-label={t('other.tools.pickerSearch')}
        />
      </div>
      <div className="tm-toolPickerBar">
        <span className="tm-muted">{t('other.tools.selected', { count: String(selected.size) })}</span>
        {filtered.length === 0 ? null : (
          <button
            type="button"
            className="tm-toolPickerLink"
            onClick={() => onSetSelected(allSelected ? [] : filtered.map((tool) => tool.name))}
          >
            {allSelected ? t('other.tools.clearAll') : t('other.tools.selectAll')}
          </button>
        )}
      </div>
      {filtered.length === 0 ? (
        <p className="tm-muted tm-toolPickerEmpty">{t('other.tools.noCandidates')}</p>
      ) : (
        <div className="tm-toolPickerList">
          {filtered.map((tool) => {
            const group = groups.find((candidate) => candidate.id === tool.group)
            return (
              <label className="tm-toolPickerRow" key={tool.name}>
                <input
                  type="checkbox"
                  checked={selected.has(tool.name)}
                  onChange={() => {
                    const next = new Set(selected)
                    if (next.has(tool.name)) next.delete(tool.name)
                    else next.add(tool.name)
                    onSetSelected([...next])
                  }}
                />
                <span className="tm-toolPickerMain">
                  <span className="tm-toolPickerName">{tool.name}</span>
                  <span className="tm-toolPickerDesc">{tool.description}</span>
                </span>
                {group === undefined ? null : <Tag tone="quiet">{groupName(t, group)}</Tag>}
              </label>
            )
          })}
        </div>
      )}
    </div>
  )
}
