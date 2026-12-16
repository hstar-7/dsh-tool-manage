/** Inline icons: stroke-based, currentColor, no external assets. */
import React from 'react'

/** Shared props for the inline icon set. */
export interface IconProps {
  size?: number
  className?: string
}

/** One stroked icon shell. */
function Icon({ size = 16, className, children }: IconProps & { children: React.ReactNode }): React.JSX.Element {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  )
}

/** The panel mark: three tuning sliders. */
export function SlidersIcon(props: IconProps): React.JSX.Element {
  return (
    <Icon {...props}>
      <path d="M4 7h7.5M17.5 7H20M4 12h2.5M12.5 12H20M4 17h9.5M19.5 17H20" />
      <circle cx="14.5" cy="7" r="3" />
      <circle cx="9.5" cy="12" r="3" />
      <circle cx="16.5" cy="17" r="3" />
    </Icon>
  )
}

/** Settings: one gear. */
export function SettingsIcon(props: IconProps): React.JSX.Element {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="3" />
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
    </Icon>
  )
}

/** DEV test mode. */
export function DevIcon(props: IconProps): React.JSX.Element {
  return (
    <Icon {...props}>
      <path d="M9 3h6M10 3v6l-5 8a3 3 0 0 0 2.6 4.5h8.8A3 3 0 0 0 19 17l-5-8V3" />
      <path d="M7.5 15h9" />
    </Icon>
  )
}

/** stdio transport. */
export function TerminalIcon(props: IconProps): React.JSX.Element {
  return (
    <Icon {...props}>
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <path d="m7 9 3 3-3 3M13 15h4" />
    </Icon>
  )
}

/** streamable-http transport. */
export function GlobeIcon(props: IconProps): React.JSX.Element {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c2.5 2.6 3.8 5.7 3.8 9S14.5 18.4 12 21M12 3C9.5 5.6 8.2 8.7 8.2 12s1.3 6.4 3.8 9" />
    </Icon>
  )
}

/** Add / create. */
export function PlusIcon(props: IconProps): React.JSX.Element {
  return (
    <Icon {...props}>
      <path d="M12 5v14M5 12h14" />
    </Icon>
  )
}

/** Search field. */
export function SearchIcon(props: IconProps): React.JSX.Element {
  return (
    <Icon {...props}>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.6-3.6" />
    </Icon>
  )
}

/** Refresh. */
export function RefreshIcon(props: IconProps): React.JSX.Element {
  return (
    <Icon {...props}>
      <path d="M20 11a8 8 0 1 0-2.3 6.6M20 5v6h-6" />
    </Icon>
  )
}

/** Delete. */
export function TrashIcon(props: IconProps): React.JSX.Element {
  return (
    <Icon {...props}>
      <path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13M10 11v6M14 11v6" />
    </Icon>
  )
}

/** Confirm / saved. */
export function CheckIcon(props: IconProps): React.JSX.Element {
  return (
    <Icon {...props}>
      <path d="m5 12 4.5 4.5L19 7" />
    </Icon>
  )
}

/** Close / clear. */
export function CloseIcon(props: IconProps): React.JSX.Element {
  return (
    <Icon {...props}>
      <path d="M6 6l12 12M18 6 6 18" />
    </Icon>
  )
}

/** Row affordance. */
export function ChevronRightIcon(props: IconProps): React.JSX.Element {
  return (
    <Icon {...props}>
      <path d="m9 5 7 7-7 7" />
    </Icon>
  )
}

/** Dropdown affordance. */
export function ChevronDownIcon(props: IconProps): React.JSX.Element {
  return (
    <Icon {...props}>
      <path d="m6 9 6 6 6-6" />
    </Icon>
  )
}

/** Warning callout. */
export function AlertIcon(props: IconProps): React.JSX.Element {
  return (
    <Icon {...props}>
      <path d="M12 4 2.8 20h18.4L12 4Z" />
      <path d="M12 9v5M12 17.2v.1" />
    </Icon>
  )
}

/** Skill / documentation. */
export function BookIcon(props: IconProps): React.JSX.Element {
  return (
    <Icon {...props}>
      <path d="M5 4h10a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3V4Z" />
      <path d="M5 17a3 3 0 0 1 3-3h10M9 8h6" />
    </Icon>
  )
}

/** Test / probe. */
export function PlayIcon(props: IconProps): React.JSX.Element {
  return (
    <Icon {...props}>
      <path d="M8 5.5v13l10-6.5-10-6.5Z" />
    </Icon>
  )
}

/** Restart. */
export function RestartIcon(props: IconProps): React.JSX.Element {
  return (
    <Icon {...props}>
      <path d="M4 13a8 8 0 1 0 2.3-6.6M4 5v6h6" />
    </Icon>
  )
}

/** Power: enable or disable a configured MCP server. */
export function PowerIcon(props: IconProps): React.JSX.Element {
  return (
    <Icon {...props}>
      <path d="M12 3v9" />
      <path d="M6.2 6.2a8 8 0 1 0 11.6 0" />
    </Icon>
  )
}

/** A folder in the skill resource tree. */
export function FolderIcon(props: IconProps): React.JSX.Element {
  return (
    <Icon {...props}>
      <path d="M3.5 7.5A2 2 0 0 1 5.5 5.5h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
    </Icon>
  )
}

/** A file in the skill resource tree. */
export function FileIcon(props: IconProps): React.JSX.Element {
  return (
    <Icon {...props}>
      <path d="M6 3.5h7l5 5v12H6z" />
      <path d="M13 3.5v5h5" />
    </Icon>
  )
}

/** Copy to clipboard. */
export function CopyIcon(props: IconProps): React.JSX.Element {
  return (
    <Icon {...props}>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15H4V4h11v1" />
    </Icon>
  )
}

/** The wrench used by the non-MCP tool tab. */
export function WrenchIcon(props: IconProps): React.JSX.Element {
  return (
    <Icon {...props}>
      <path d="M14.7 6.3a3.6 3.6 0 0 0 4.6 4.6l-8.1 8.1a2.3 2.3 0 0 1-3.2 0l-1.4-1.4a2.3 2.3 0 0 1 0-3.2Z" />
      <path d="M14.7 6.3 12.4 4a3.6 3.6 0 0 0-4.6 4.6l2.4 2.3" />
    </Icon>
  )
}

/** Plug / provided by a plugin. */
export function PlugIcon(props: IconProps): React.JSX.Element {
  return (
    <Icon {...props}>
      <path d="M9 3v5M15 3v5M7 8h10v3a5 5 0 0 1-5 5 5 5 0 0 1-5-5V8ZM12 16v5" />
    </Icon>
  )
}

/** Enter fullscreen: four outward corners. */
export function MaximizeIcon(props: IconProps): React.JSX.Element {
  return (
    <Icon {...props}>
      <path d="M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5" />
    </Icon>
  )
}

/** Leave fullscreen: four inward corners. */
export function MinimizeIcon(props: IconProps): React.JSX.Element {
  return (
    <Icon {...props}>
      <path d="M3 8h5V3M21 8h-5V3M3 16h5v5M21 16h-5v5" />
    </Icon>
  )
}

/** Two sparkles: the AI one-click handling action. */
export function SparkIcon(props: IconProps): React.JSX.Element {
  return (
    <Icon {...props}>
      <path d="M12 3.5l1.8 4.7 4.7 1.8-4.7 1.8L12 16.5l-1.8-4.7L5.5 10l4.7-1.8L12 3.5z" />
      <path d="M18.5 14.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9.9-2.1z" />
    </Icon>
  )
}

/** Braces with a dot: the variables surface. */
export function VariableIcon(props: IconProps): React.JSX.Element {
  return (
    <Icon {...props}>
      <path d="M8.5 4.5c-1.7 0-2.7.8-2.7 2.6v2.3c0 1-.5 1.6-1.4 1.6.9 0 1.4.6 1.4 1.6v2.3c0 1.8 1 2.6 2.7 2.6" />
      <path d="M15.5 4.5c1.7 0 2.7.8 2.7 2.6v2.3c0 1 .5 1.6 1.4 1.6-.9 0-1.4.6-1.4 1.6v2.3c0 1.8-1 2.6-2.7 2.6" />
      <circle cx="12" cy="12" r="1" />
    </Icon>
  )
}

/** Help: a question mark in a circle. */
export function HelpIcon(props: IconProps): React.JSX.Element {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.6 9.2a2.5 2.5 0 1 1 3.6 2.2c-.8.4-1.2.9-1.2 1.8" />
      <path d="M12 16.6h.01" />
    </Icon>
  )
}

/** Sidebar panel: hide/show a side navigation column. */
export function PanelIcon(props: IconProps): React.JSX.Element {
  return (
    <Icon {...props}>
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M9 4v16" />
    </Icon>
  )
}
