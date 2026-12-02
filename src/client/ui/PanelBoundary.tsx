/** Reusable render-error boundary for the panel or one of its tabs. */
import React from 'react'

/** Props for one failure boundary. */
export interface PanelBoundaryProps {
  children: React.ReactNode
  /** Short surface name shown above the stack, so a broken tab is identifiable. */
  label?: string
}

/**
 * Keep one broken surface from taking the panel down. The panel is the only
 * place these tools can be repaired, so a render error has to stay readable
 * instead of leaving an empty column. Tabs get their own boundary; the whole
 * page keeps an outer one as the last resort.
 */
export class PanelBoundary extends React.Component<PanelBoundaryProps, { stack: string | null }> {
  override state: { stack: string | null } = { stack: null }

  static getDerivedStateFromError(error: unknown): { stack: string } {
    const stack = error instanceof Error ? (error.stack ?? error.message) : String(error)
    return { stack }
  }

  override render(): React.ReactNode {
    if (this.state.stack === null) return this.props.children
    return (
      <div className="tm-crashWrap">
        {this.props.label === undefined ? null : <p className="tm-crashTitle">{this.props.label}</p>}
        <pre className="tm-crash">{this.state.stack}</pre>
      </div>
    )
  }
}
