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

/** Fallback registration name when the primary one is already taken by another server. */
export const SERVER_NAME_LOCAL = `${SERVER_NAME}-local`

/** Every name this plugin may register under, in preference order. */
export const OWN_SERVER_NAMES: readonly string[] = [SERVER_NAME, SERVER_NAME_LOCAL]

/** The report tool this plugin exposes to Agents. */
export const ISSUE_MANAGE_TOOL = 'issue_manage'

/** The session-level unlock tool this plugin exposes to Agents. */
export const SESSION_VISIBILITY_TOOL = 'session_visibility_manage'

/** The pre-rename server name; policy documents written before the rename use it as a key. */
export const LEGACY_SERVER_NAME = 'tool-manager'

/**
 * Whether a model-facing tool name is this plugin's own `issue_manage` under
 * any registration name. It is the report channel the DEV test-mode reminders
 * point at, so the injection policy must never hide it: the deny compiler
 * exempts it exactly like the reserved `run_code`.
 */
export function isOwnIssueManageTool(name: string): boolean {
  return OWN_SERVER_NAMES.some((server) => name === `mcp__${server}__${ISSUE_MANAGE_TOOL}`)
}

/** HTTP route prefix shared by the Host routes and the browser client. */
export const ROUTE_BASE = 'dsh-tool-manage'

/** The id shared by the sidebar entry and the main panel it opens. */
export const PANEL_ID = 'dsh-tool-manage'
