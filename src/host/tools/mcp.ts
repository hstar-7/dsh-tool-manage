/**
 * `mcp_manage` actions.
 */
import type { McpServerEntry } from '../../shared/contracts.ts'
import { toSugarToken } from '../../shared/variables.ts'
import type { HostContext } from '../context.ts'
import {
  findMcpEntry,
  listMcpServers,
  mcpServerTools,
  probeMcpServer,
  removeMcpServer,
  restartMcpServer,
  upsertMcpServer,
} from '../mcp-config.ts'
import type { McpPolicyController } from '../policy/index.ts'
import {
  readNumber,
  readObject,
  readString,
  requireConfirm,
  requireEnum,
  requireString,
  ToolError,
  type ToolRunContextFace,
} from '../tool-kit.ts'
import { entryToNative, entryToSugar, variableNames } from '../variables.ts'

const MCP_ACTIONS = [
  'list',
  'get',
  'create',
  'update',
  'delete',
  'test',
  'restart',
  'enable',
  'disable',
  'set_icon',
] as const

/** List one server's live view or fail with a stable code. */
function requireServer(
  ctx: HostContext,
  name: string,
  options: { configured?: boolean } = {},
): ReturnType<typeof listMcpServers>['servers'][number] {
  const server = listMcpServers(ctx).servers.find((candidate) => candidate.name === name)
  if (server === undefined) throw new ToolError('not_found', `unknown MCP server "${name}"`)
  if (options.configured === true && !server.configured) {
    throw new ToolError('read_only', `server "${name}" is plugin-provided and cannot be edited here`)
  }
  return server
}

/** Render one stored entry for a model caller: templates this plugin owns become `{{name}}`. */
async function displayEntry(entry: McpServerEntry | undefined): Promise<McpServerEntry | undefined> {
  return entry === undefined ? undefined : await entryToSugar(entry)
}

/** Run one `mcp_manage` action. */
export async function runMcpAction(
  ctx: HostContext,
  policy: McpPolicyController,
  args: Record<string, unknown>,
  exec: ToolRunContextFace,
): Promise<unknown> {
  const action = requireEnum(args, 'action', MCP_ACTIONS)
  if (action === 'list') {
    const known = await variableNames()
    const listed = listMcpServers(ctx)
    return {
      ...listed,
      servers: listed.servers.map((server) => ({ ...server, endpoint: toSugarToken(server.endpoint, known) })),
    }
  }
  const name = requireString(args, 'name')
  if (action === 'get') {
    const server = requireServer(ctx, name)
    return {
      server: {
        ...server,
        ...(server.configured ? { entry: await displayEntry(findMcpEntry(ctx, name)) } : {}),
      },
      tools: mcpServerTools(ctx, name),
    }
  }
  if (action === 'create') {
    const entry = readObject(args, 'entry')
    if (entry === undefined) throw new ToolError('invalid_argument', 'create requires "entry"')
    const existing = listMcpServers(ctx).servers.find((candidate) => candidate.name === name)
    if (existing?.configured === true) throw new ToolError('conflict', `MCP server "${name}" already exists`)
    if (existing?.registered === true) throw new ToolError('read_only', `server "${name}" is plugin-provided`)
    return { name, entry: await displayEntry(await upsertMcpServer(ctx, name, await entryToNative(entry))) }
  }
  if (action === 'update') {
    requireServer(ctx, name, { configured: true })
    const patch = readObject(args, 'entry')
    if (patch === undefined || Object.keys(patch).length === 0) {
      throw new ToolError('invalid_argument', 'update requires a non-empty "entry" patch')
    }
    return { name, entry: await displayEntry(await upsertMcpServer(ctx, name, await entryToNative(patch))) }
  }
  if (action === 'delete') {
    requireConfirm(args, 'delete')
    await removeMcpServer(ctx, name)
    return { deleted: name }
  }
  if (action === 'test') {
    requireServer(ctx, name)
    const timeoutMs = readNumber(args, 'timeoutMs')
    return {
      name,
      result: await probeMcpServer(ctx, name, {
        signal: exec.signal,
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
      }),
    }
  }
  if (action === 'restart') {
    requireServer(ctx, name)
    await restartMcpServer(ctx, name)
    return { restarted: name }
  }
  if (action === 'enable' || action === 'disable') {
    requireServer(ctx, name, { configured: true })
    const enabled = action === 'enable'
    return { name, enabled, entry: await upsertMcpServer(ctx, name, { enabled }) }
  }
  // set_icon
  requireServer(ctx, name)
  const icon = readString(args, 'icon')
  if (icon === undefined) throw new ToolError('invalid_argument', 'set_icon requires "icon" (empty clears it)')
  const current = policy.current()
  const icons = { ...current.icons }
  const next = icon.trim()
  if (next === '') delete icons[name]
  else icons[name] = next
  const saved = await policy.save({ ...current, icons })
  return { name, icon: next === '' ? null : next, policy: saved }
}
