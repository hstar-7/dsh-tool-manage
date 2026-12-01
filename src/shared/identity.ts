/**
 * Identities shared by the Host half and the browser bundle.
 *
 * The package name is the client module id; this file owns the *runtime* names
 * that are not derived from the manifest: the self-registered MCP server (which
 * also prefixes every model-facing tool), the Host route prefix, and the panel
 * id shared by the sidebar entry and the panel it opens.
 */

/** The server name this plugin registers with the MCP manager; tools become `mcp__<name>__*`. */
export const SERVER_NAME = 'dsh-tool-manage'

/** The pre-rename server name; policy documents written before the rename use it as a key. */
export const LEGACY_SERVER_NAME = 'tool-manager'

/** HTTP route prefix shared by the Host routes and the browser client. */
export const ROUTE_BASE = 'dsh-tool-manage'

/** The id shared by the sidebar entry and the main panel it opens. */
export const PANEL_ID = 'dsh-tool-manage'
