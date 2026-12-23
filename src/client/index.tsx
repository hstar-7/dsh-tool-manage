/**
 * dsh-tool-manage — browser half.
 *
 * One sidebar entry and one global main panel. The panel is a management surface, not a
 * marketplace: MCP servers are edited as forms against the Host's `mcp-manager` config, and
 * Agent Skills are read and written as files in the global skill roots. Everything the panel
 * shows comes from the Host — the config mirror, the MCP status stream, and two read/write
 * routes — so a browser never guesses at disk or connection state.
 */
import './style.css'

import React from 'react'

import { PANEL_ID } from '../shared/identity.ts'
import type { ClientContext, ConfigFormHandle, McpManagerRemote, UiWorkspaceFace, WorkspacesFace } from './context.ts'
import { en, zh } from './locales.ts'
import { IssueBadge } from './ui/IssueBadge.tsx'
import { SlidersIcon } from './ui/icons.tsx'
import { PanelBoundary } from './ui/PanelBoundary.tsx'
import { ToolManagerPage } from './ui/Page.tsx'
import type { ToolManagerPageProps } from './ui/Page.tsx'

/** Dictionary namespace owned by this plugin. */
const NS = 'toolManager'
/** Loader row id whose `servers` map the MCP tab edits. */
const MCP_ENTRY = 'mcp-manager'

/** The registered component: the panel behind a failure boundary. */
function GuardedPage(props: ToolManagerPageProps): React.JSX.Element {
  return (
    <PanelBoundary>
      <ToolManagerPage {...props} />
    </PanelBoundary>
  )
}

/**
 * Services this client depends on. `configForms` is what makes the MCP tab possible at all: it is
 * the same shared write queue the settings page uses, so a save here goes through the Host's
 * revision check and schema resolution instead of writing a config file behind its back.
 * `remote.mcpManager` is the status/probe/restart face; declaring it makes the browser wait for
 * the mounted namespace instead of caching an undefined one on first mount.
 */
export const inject = ['slots', 'locale', 'configForms', 'layout', 'remote', 'remote.mcpManager']

/**
 * Contribute the sidebar entry and the management panel while the Host provides the services
 * above.
 * @param ctx - the browser plugin context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-tool-manage: dictionary')
  const t = ctx.locale.bind(NS)
  // Nudge the settings mirror once so the MCP tab does not open on an empty snapshot when this
  // page is the first consumer after a reload.
  try {
    void ctx.configForms
      ?.describe()
      .ensure()
      .catch(() => {})
  } catch {
    // The service is absent in a Host without settings; the tab renders its own explanation.
  }

  ctx.slots.inject('main', function* () {
    yield ctx.slots.register(
      {
        name: 'main',
        key: PANEL_ID,
        locale: NS,
        inject: () => {
          // A form handle is resolved once per panel mount. Absence is a real state (an old page
          // whose settings mirror has not synced), so the tab renders its own explanation rather
          // than retrying writes that cannot land.
          let form: ConfigFormHandle | undefined
          try {
            form = ctx.configForms?.get(MCP_ENTRY)
          } catch {
            form = undefined
          }
          let remote: McpManagerRemote | undefined
          try {
            remote = ctx.remote?.mcpManager
          } catch {
            remote = undefined
          }
          const onClose = (): void => {
            try {
              ctx.layout?.selectPanel(null)
            } catch {
              // A Host without the layout service: the sidebar remains the way out.
            }
          }
          const getUiWorkspace = (): UiWorkspaceFace | undefined => {
            try {
              return ctx.get('uiWorkspace') as UiWorkspaceFace | undefined
            } catch {
              return undefined
            }
          }
          const getWorkspaces = (): WorkspacesFace | undefined => {
            try {
              return ctx.get('workspaces') as WorkspacesFace | undefined
            } catch {
              return undefined
            }
          }
          return { t, configForms: form, remote, onClose, getUiWorkspace, getWorkspaces }
        },
      },
      GuardedPage,
    )
    yield ctx.slots.inject('sidebar.panellist', () =>
      ctx.slots.register(
        {
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 5,
          label: () => t('panel'),
          locale: NS,
        },
        SlidersIcon,
      ),
    )
    yield ctx.slots.inject('sidebar.panellist.trailing', () =>
      ctx.slots.register(
        {
          name: 'sidebar.panellist.trailing',
          id: PANEL_ID,
        },
        IssueBadge,
      ),
    )
  })
}
