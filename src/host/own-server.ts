/**
 * The running registration name of this plugin's own MCP server.
 *
 * The MCP manager exposes tools under `mcp__<server>__<tool>`, but `<server>`
 * falls back to `-local` when the preferred name is busy. Keeping that fact in
 * one module lets the protection resolver, prompt, DEV hook, and session-call
 * wrapper agree without importing the server implementation.
 */
import { ISSUE_MANAGE_TOOL, SESSION_VISIBILITY_TOOL } from '../shared/identity.ts'

let registeredServerName: string | undefined

/** Update the registration name after the MCP manager accepts or releases it. */
export function setRegisteredMcpServerName(name: string | undefined): void {
  registeredServerName = name
}

/** The current own-server registration name, if any. */
export function registeredMcpServerName(): string | undefined {
  return registeredServerName
}

/** Resolve one own tool's public name under the active registration. */
export function ownToolPublicName(tool: string): string | undefined {
  return registeredServerName === undefined ? undefined : `mcp__${registeredServerName}__${tool}`
}

/** The public name of this plugin's own `issue_manage`, once registered. */
export function issueManagePublicName(): string | undefined {
  return ownToolPublicName(ISSUE_MANAGE_TOOL)
}

/** The public name of this plugin's own `session_visibility_manage`, once registered. */
export function sessionVisibilityPublicName(): string | undefined {
  return ownToolPublicName(SESSION_VISIBILITY_TOOL)
}
