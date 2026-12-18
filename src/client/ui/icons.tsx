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

/** Settings: a crisp six-tooth gear matching the Harness settings icon. */
export function SettingsIcon({ size = 16, className }: IconProps): React.JSX.Element {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox=".5 .5 15 15"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.3}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M8 9.75012C8.9665 9.75012 9.75 8.96662 9.75 8.00012C9.75 7.03362 8.9665 6.25012 8 6.25012C7.0335 6.25012 6.25 7.03362 6.25 8.00012C6.25 8.96662 7.0335 9.75012 8 9.75012Z" />
      <path d="M13.0107 7.79377C12.9505 7.89401 12.9205 7.94413 12.9205 7.99951C12.9205 8.0549 12.9505 8.10502 13.0106 8.20528L13.9849 9.83006C14.045 9.93029 14.0751 9.9804 14.0751 10.0358C14.0751 10.0911 14.045 10.1413 13.9849 10.2415L13.0037 11.8777C12.9468 11.9726 12.9184 12.0201 12.8725 12.0461C12.8267 12.072 12.7713 12.072 12.6607 12.072H10.6704C10.5598 12.072 10.5045 12.072 10.4586 12.098C10.4128 12.1239 10.3843 12.1714 10.3274 12.2662L9.33825 13.9142C9.28133 14.009 9.25287 14.0564 9.20703 14.0823C9.16118 14.1083 9.10588 14.1083 8.99529 14.1083H7.00486C6.89426 14.1083 6.83896 14.1083 6.79312 14.0823C6.74727 14.0564 6.71881 14.009 6.6619 13.9142L5.67273 12.2662C5.61581 12.1714 5.58735 12.1239 5.54151 12.098C5.49566 12.072 5.44036 12.072 5.32977 12.072H3.33945C3.2288 12.072 3.17347 12.072 3.12761 12.0461C3.08176 12.0201 3.0533 11.9726 2.9964 11.8777L2.0152 10.2415C1.9551 10.1413 1.92505 10.0911 1.92505 10.0358C1.92505 9.9804 1.9551 9.93029 2.0152 9.83006L2.98951 8.20528C3.04963 8.10502 3.07969 8.0549 3.07969 7.99951C3.07968 7.94413 3.04961 7.89401 2.98946 7.79377L2.01529 6.17011C1.95514 6.06987 1.92507 6.01975 1.92507 5.96437C1.92506 5.90899 1.95512 5.85886 2.01524 5.7586L2.9964 4.1224C3.0533 4.0275 3.08176 3.98005 3.12761 3.95408C3.17347 3.92811 3.2288 3.92811 3.33945 3.92811H5.32977C5.44036 3.92811 5.49566 3.92811 5.54151 3.90216C5.58735 3.87621 5.61581 3.82879 5.67273 3.73397L6.6619 2.08599C6.71881 1.99116 6.74727 1.94375 6.79312 1.9178C6.83896 1.89185 6.89426 1.89185 7.00486 1.89185H8.99529C9.10588 1.89185 9.16118 1.89185 9.20703 1.9178C9.25287 1.94375 9.28133 1.99116 9.33825 2.08599L10.3274 3.73397C10.3843 3.82879 10.4128 3.87621 10.4586 3.90216C10.5045 3.92811 10.5598 3.92811 10.6704 3.92811H12.6607C12.7713 3.92811 12.8267 3.92811 12.8725 3.95408C12.9184 3.98005 12.9468 4.0275 13.0037 4.1224L13.9849 5.7586C14.045 5.85886 14.0751 5.90899 14.0751 5.96437C14.0751 6.01975 14.045 6.06987 13.9849 6.17011L13.0107 7.79377Z" />
    </svg>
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
