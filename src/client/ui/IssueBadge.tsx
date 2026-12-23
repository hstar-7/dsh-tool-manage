/** Sidebar row badge: the number of issues still waiting for triage. */
import React from 'react'

import { useOpenIssueCount } from '../issue-count-store.ts'

/** Largest count spelled out; larger counts show this number followed by `+`. */
const MAX_SHOWN = 99

/** Non-interactive sidebar trailing content for the tool manager row. */
export function IssueBadge({ wide }: { wide?: boolean }): React.JSX.Element | null {
  const count = useOpenIssueCount()
  if (count === null || count === 0) return null
  const shown = count > MAX_SHOWN ? `${MAX_SHOWN}+` : String(count)
  return (
    <span className="tm-sidebarBadge" data-wide={wide === true ? '' : undefined} aria-hidden="true">
      {shown}
    </span>
  )
}
