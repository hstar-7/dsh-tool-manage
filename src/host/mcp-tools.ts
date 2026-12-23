/**
 * MCP tool-name helpers shared by the tool route and the injection policy.
 *
 * A public MCP tool is `mcp__<server>__<tool>`; the server segment is the
 * manager's `serverName`, which may itself contain underscores, so parsing and
 * formatting stay in one place.
 */
import type { McpToolInfo, McpToolsResult } from '../shared/contracts.ts'

/** The public-name prefix every MCP tool carries. */
export const MCP_TOOL_PREFIX = 'mcp__'

/** Split one public MCP tool name into its server and raw tool segments. */
export function splitMcpToolName(name: string): { server: string; tool: string } | undefined {
  if (!name.startsWith(MCP_TOOL_PREFIX)) return undefined
  const rest = name.slice(MCP_TOOL_PREFIX.length)
  const separator = rest.indexOf('__')
  if (separator <= 0) return undefined
  const server = rest.slice(0, separator)
  const tool = rest.slice(separator + 2)
  if (tool === '') return undefined
  return { server, tool }
}

/**
 * Resolve the server that owns one public MCP tool name.
 *
 * Known server names are preferred (longest prefix wins, so `a__b` beats `a`
 * and server names containing `__` stay intact). When none matches, fall back
 * to the conventional first-segment split for servers this host has not seen
 * in policy, manager, or settings yet.
 */
export function resolveMcpServer(name: string, knownServers: Iterable<string>): string | undefined {
  if (!name.startsWith(MCP_TOOL_PREFIX)) return undefined
  let hit: string | undefined
  for (const server of knownServers) {
    if (server === '' || !name.startsWith(`${MCP_TOOL_PREFIX}${server}__`)) continue
    if (hit === undefined || server.length > hit.length) hit = server
  }
  return hit ?? splitMcpToolName(name)?.server
}

/** Build the public tool name for one server and raw tool. */
export function mcpToolName(server: string, tool: string): string {
  return `${MCP_TOOL_PREFIX}${server}__${tool}`
}

/** Group the host's MCP tool definitions by server name. */
export function groupMcpTools(
  definitions: readonly { name: string; description: string; parameters: Record<string, unknown> }[],
): McpToolsResult {
  const servers: Record<string, McpToolInfo[]> = {}
  for (const definition of definitions) {
    const parsed = splitMcpToolName(definition.name)
    if (parsed === undefined) continue
    const list = servers[parsed.server] ?? []
    list.push({ name: parsed.tool, description: definition.description, parameters: definition.parameters })
    servers[parsed.server] = list
  }
  for (const list of Object.values(servers)) list.sort((left, right) => left.name.localeCompare(right.name))
  return { servers }
}
