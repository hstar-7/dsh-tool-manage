/**
 * The package version, injected by the build from `package.json`.
 *
 * Both halves bundle their own copy; keeping the constant here means the panel
 * header and the MCP handshake cannot drift from the published manifest.
 */
declare const __DSH_TOOL_MANAGE_VERSION__: string

/** The running plugin's package version. */
export const VERSION: string = typeof __DSH_TOOL_MANAGE_VERSION__ === 'string' ? __DSH_TOOL_MANAGE_VERSION__ : '0.0.0'
