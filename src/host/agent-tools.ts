/**
 * Model-facing management tools, split by resource domain.
 *
 * The UI and the agent operate on the same storage: skills are files under the
 * writable roots, MCP entries are the `mcp-manager` row's config, the preset
 * policy is `policy.json`, and the registry projections are read-only. Keeping
 * one tool per resource domain avoids a dozen near-empty CRUD tools: each tool
 * takes an `action` and returns the same shapes the routes return.
 */
import type {
  AgentPresetInfo,
  InjectionPolicy,
  SkillDocumentInfo,
  SkillSummaryInfo,
  McpServerEntry,
  VariableActor,
  VariablePermissions,
  VariableSaveRequest,
} from '../shared/contracts.js'
import type { IssueRecord, IssueTarget } from '../shared/issues.js'
import { SESSION_VISIBILITY_TOOL } from '../shared/identity.js'
import { toSugarToken } from '../shared/variables.js'
import type { HostContext } from './context.js'
import { deleteIssue, getIssue, listIssues, reportIssue, updateIssue } from './issues.js'
import { readIssueSettings } from './issue-settings.js'
import {
  findMcpEntry,
  listMcpServers,
  mcpServerTools,
  probeMcpServer,
  removeMcpServer,
  restartMcpServer,
  upsertMcpServer,
} from './mcp-config.js'
import { collectOtherTools } from './other-tools.js'
import type { McpPolicyController } from './policy.js'
import type { SessionCallContext } from './session-call-context.js'
import type { SessionVisibilityService, VisibilityAgent } from './session-visibility.js'
import {
  createSkillDocument,
  deleteSkillDocument,
  listLocalSkills,
  listSkills,
  readSkillDocument,
  readSkillResource,
  readRuntimeSkillDocument,
  saveSkillDocument,
  skillRegistryOf,
} from './skills.js'
import { allSkillRoots, saveCustomSkillDirectories } from './skill-roots.js'
import {
  deleteVariable,
  entryToNative,
  entryToSugar,
  getVariable,
  listVariables,
  saveVariable,
  variableNames,
} from './variables.js'
import {
  argsRecord,
  readBoolean,
  readEnum,
  readNumber,
  readObject,
  readString,
  readStringArray,
  renderJson,
  requireConfirm,
  requireEnum,
  requireString,
  ToolError,
  type ToolDefinitionFace,
  type ToolRunContextFace,
  type ToolTextBlock,
} from './tool-kit.js'

/** `output.render` receives `(arguments, value)`; only the canonical value is rendered. */
function renderResult(_args: unknown, value: unknown): ToolTextBlock[] {
  return renderJson(value)
}

const SKILL_ACTIONS = ['list', 'get', 'create', 'update', 'delete', 'read_resource', 'list_roots', 'set_roots'] as const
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
const VISIBILITY_ACTIONS = ['get', 'set_injection', 'remove_injection', 'tools', 'tool', 'presets'] as const
const CATALOG_ACTIONS = ['tools', 'tool', 'presets'] as const
const VARIABLE_ACTIONS = ['list', 'get', 'create', 'update', 'delete'] as const
const ISSUE_ACTIONS = ['report', 'list', 'get', 'resolve', 'update', 'delete'] as const
const SESSION_ACTIONS = ['list', 'group_tools', 'tools', 'unlock_group', 'unlock_tool'] as const
const SESSION_FORMATS = ['text', 'json'] as const
type SessionFormat = (typeof SESSION_FORMATS)[number]

/** Optional collaborators for the session visibility tool. */
export interface ToolManagerToolDeps {
  sessionVisibility?: SessionVisibilityService
  sessionCallContext?: SessionCallContext
}

/** One resolved writable-or-readonly skill file. */
interface ResolvedSkill {
  name: string
  path?: string
  writable: boolean
}

/** Read an optional preset override map of booleans. */
function readBooleanMap(record: Record<string, unknown>, key: string): Record<string, boolean> {
  const value = record[key]
  if (value === undefined) return {}
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ToolError('invalid_argument', `"${key}" must be an object of booleans`)
  }
  const out: Record<string, boolean> = {}
  for (const [name, enabled] of Object.entries(value)) {
    if (typeof enabled !== 'boolean') {
      throw new ToolError('invalid_argument', `"${key}.${name}" must be a boolean`)
    }
    out[name] = enabled
  }
  return out
}

/** The preset an Agent currently runs under, preferring the committed projection. */
function presetOfAgent(ctx: HostContext, agent: unknown): string | undefined {
  const session = (agent as { session?: unknown } | undefined)?.session
  try {
    const presets = ctx.get('agentPresets') as { presetForSession?(session: unknown): string | null } | undefined
    const selected = presets?.presetForSession?.(session)
    if (typeof selected === 'string' && selected !== '') return selected
  } catch {
    // Fall through to the durable header.
  }
  const header = (session as { header?: { agentPreset?: unknown } } | undefined)?.header?.agentPreset
  return typeof header === 'string' && header !== '' ? header : undefined
}

/** Find one skill file by path or by frontmatter name; local files win over runtime ones. */
async function resolveSkill(
  ctx: HostContext,
  options: { name?: string; path?: string; writable: boolean },
  roots: Awaited<ReturnType<typeof allSkillRoots>>,
): Promise<ResolvedSkill> {
  const registry = skillRegistryOf(ctx)
  if (options.path !== undefined) {
    const document = await readSkillDocument(registry, options.path, roots)
    if (options.writable && !document.writable) throw new Error('this skill file is not writable')
    return { name: document.name, path: document.path ?? options.path, writable: document.writable }
  }
  const name = options.name
  if (name === undefined || name.trim() === '') throw new Error('provide "name" or "path"')
  const local = await listLocalSkills(roots)
  const candidates = local.skills.filter((skill) => skill.name === name && skill.path !== undefined)
  const localMatch = candidates.find((skill) => skill.writable) ?? candidates[0]
  if (localMatch?.path !== undefined) {
    if (options.writable && !localMatch.writable) throw new Error(`skill "${name}" is read-only`)
    return { name: localMatch.name, path: localMatch.path, writable: localMatch.writable }
  }
  const all = await listSkills(registry, roots)
  const runtimeMatch = all.skills.find((skill) => skill.name === name)
  if (runtimeMatch === undefined) throw new Error(`unknown skill "${name}"`)
  if (options.writable) throw new Error(`skill "${name}" is provided at runtime and is read-only`)
  return {
    name: runtimeMatch.name,
    ...(runtimeMatch.path === undefined ? {} : { path: runtimeMatch.path }),
    writable: false,
  }
}

/** Keep the list payload compact: resource names, not per-file sizes. */
function summarizeSkill(skill: SkillSummaryInfo): Record<string, unknown> {
  const truncated = skill.description.length > 240
  return {
    name: skill.name,
    description: truncated ? `${skill.description.slice(0, 237)}…` : skill.description,
    ...(truncated ? { descriptionTruncated: true } : {}),
    ...(skill.path === undefined ? {} : { path: skill.path }),
    ...(skill.dir === undefined ? {} : { dir: skill.dir }),
    source: skill.source,
    sourceLabel: skill.sourceLabel,
    ...(skill.rootKey === undefined ? {} : { rootKey: skill.rootKey }),
    writable: skill.writable,
    valid: skill.valid,
    ...(skill.issue === undefined ? {} : { issue: skill.issue }),
    modelInvocable: skill.modelInvocable,
    userInvocable: skill.userInvocable,
    bytes: skill.bytes,
    resources: skill.resources.map((resource) => resource.name),
  }
}

/** Run one `skill_manage` action. */
async function runSkillAction(ctx: HostContext, args: Record<string, unknown>): Promise<unknown> {
  const action = requireEnum(args, 'action', SKILL_ACTIONS)
  if (action === 'list_roots' || action === 'set_roots') return await runSkillRootsAction(action, args)
  const registry = skillRegistryOf(ctx)
  const roots = await allSkillRoots()
  if (action === 'list') {
    const result = await listSkills(registry, roots)
    return {
      roots: result.roots,
      skills: result.skills.map(summarizeSkill),
      warnings: result.warnings,
    }
  }
  if (action === 'get') {
    const resolved = await resolveSkill(
      ctx,
      {
        ...(readString(args, 'name') === undefined ? {} : { name: readString(args, 'name') }),
        ...(readString(args, 'path') === undefined ? {} : { path: readString(args, 'path') }),
        writable: false,
      },
      roots,
    )
    const document: SkillDocumentInfo =
      resolved.path === undefined
        ? await readRuntimeSkillDocument(registry, resolved.name)
        : await readSkillDocument(registry, resolved.path, roots)
    return { skill: document }
  }
  if (action === 'read_resource') {
    const resolved = await resolveSkill(
      ctx,
      {
        ...(readString(args, 'name') === undefined ? {} : { name: readString(args, 'name') }),
        ...(readString(args, 'path') === undefined ? {} : { path: readString(args, 'path') }),
        writable: false,
      },
      roots,
    )
    if (resolved.path === undefined) throw new Error('this skill has no resource directory')
    return { resource: await readSkillResource(registry, resolved.path, requireString(args, 'resource'), roots) }
  }
  if (action === 'create') {
    const rootKey = requireString(args, 'rootKey')
    const name = requireString(args, 'name')
    const description = requireString(args, 'description')
    const document = await createSkillDocument(
      registry,
      {
        rootKey,
        name,
        description,
        ...(readString(args, 'whenToUse') === undefined ? {} : { whenToUse: readString(args, 'whenToUse') }),
        ...(readString(args, 'body') === undefined ? {} : { body: readString(args, 'body') }),
        disableModelInvocation: readBoolean(args, 'disableModelInvocation') === true,
        userInvocable: readBoolean(args, 'userInvocable') !== false,
      },
      roots,
    )
    return { skill: document }
  }
  if (action === 'update') {
    const resolved = await resolveSkill(
      ctx,
      {
        ...(readString(args, 'name') === undefined ? {} : { name: readString(args, 'name') }),
        ...(readString(args, 'path') === undefined ? {} : { path: readString(args, 'path') }),
        writable: true,
      },
      roots,
    )
    if (resolved.path === undefined) throw new Error('this skill is provided at runtime and is read-only')
    const content = readString(args, 'content')
    const fields = {
      description: readString(args, 'description'),
      whenToUse: readString(args, 'whenToUse'),
      body: readString(args, 'body'),
      disableModelInvocation: readBoolean(args, 'disableModelInvocation'),
      userInvocable: readBoolean(args, 'userInvocable'),
    }
    const provided = Object.values(fields).some((value) => value !== undefined)
    if (content !== undefined && provided) throw new Error('provide "content" or form fields, not both')
    if (content === undefined && !provided) throw new Error('update requires "content" or at least one form field')
    if (content !== undefined) {
      return { skill: await saveSkillDocument(registry, { path: resolved.path, content }, roots) }
    }
    const current = await readSkillDocument(registry, resolved.path, roots)
    return {
      skill: await saveSkillDocument(
        registry,
        {
          path: resolved.path,
          fields: {
            name: current.valid ? current.name : (readString(args, 'name') ?? current.name),
            description: fields.description ?? current.description,
            whenToUse: fields.whenToUse ?? current.whenToUse ?? '',
            disableModelInvocation: fields.disableModelInvocation ?? !current.modelInvocable,
            userInvocable: fields.userInvocable ?? current.userInvocable,
          },
          body: fields.body ?? current.body,
        },
        roots,
      ),
    }
  }
  requireConfirm(args, 'delete')
  const resolved = await resolveSkill(
    ctx,
    {
      ...(readString(args, 'name') === undefined ? {} : { name: readString(args, 'name') }),
      ...(readString(args, 'path') === undefined ? {} : { path: readString(args, 'path') }),
      writable: true,
    },
    roots,
  )
  if (resolved.path === undefined) throw new Error('this skill is provided at runtime and is read-only')
  await deleteSkillDocument(resolved.path, roots)
  return { deleted: resolved.path }
}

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
async function runMcpAction(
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

/** Run one skill-root action from `skill_manage`. */
async function runSkillRootsAction(
  action: 'list_roots' | 'set_roots',
  args: Record<string, unknown>,
): Promise<unknown> {
  if (action === 'set_roots') {
    const directories = readStringArray(args, 'directories')
    if (directories === undefined) throw new ToolError('invalid_argument', 'set_roots requires "directories"')
    await saveCustomSkillDirectories(directories)
  }
  return { roots: await allSkillRoots() }
}

/** Run one `visibility_manage` action. */
async function runVisibilityAction(
  ctx: HostContext,
  policy: McpPolicyController,
  args: Record<string, unknown>,
  exec: ToolRunContextFace,
): Promise<unknown> {
  const action = requireEnum(args, 'action', VISIBILITY_ACTIONS)
  if (action === 'get') {
    const status = policy.status()
    return {
      policy: policy.current(),
      ...(Object.keys(status).length === 0 ? {} : { status }),
    }
  }
  if (action === 'tools' || action === 'tool' || action === 'presets') return await runCatalogAction(ctx, args, exec)
  const next = JSON.parse(JSON.stringify(policy.current())) as InjectionPolicy
  if (action === 'remove_injection') {
    const kind = requireEnum(args, 'kind', ['mcp', 'skill'] as const)
    const name = requireString(args, 'name')
    if (kind === 'mcp') delete next.mcp[name]
    else delete next.skillInjection[name]
    return { policy: await policy.save(next) }
  }
  const kind = requireEnum(args, 'kind', ['mcp', 'skill'] as const)
  const key = kind === 'mcp' ? 'mcp' : 'skillInjection'
  const name = requireString(args, 'name')
  const fallback = readBoolean(args, 'default')
  if (fallback === undefined) throw new ToolError('invalid_argument', 'argument "default" is required')
  const existing = next[key][name]
  const presets = args['presets'] === undefined ? (existing?.presets ?? {}) : readBooleanMap(args, 'presets')
  next[key][name] = { default: fallback, presets }
  return { policy: await policy.save(next) }
}

/** Run one read-only catalog action from `visibility_manage`. */
async function runCatalogAction(
  ctx: HostContext,
  args: Record<string, unknown>,
  exec: ToolRunContextFace,
): Promise<unknown> {
  const action = requireEnum(args, 'action', CATALOG_ACTIONS)
  if (action === 'tools') {
    const { tools, warnings } = collectOtherTools(ctx)
    return {
      tools: tools.map(({ parameters: _parameters, ...tool }) => tool),
      warnings,
    }
  }
  if (action === 'tool') {
    const name = requireString(args, 'name')
    const { tools, warnings } = collectOtherTools(ctx)
    const tool = tools.find((candidate) => candidate.name === name)
    if (tool === undefined) throw new ToolError('not_found', `unknown tool "${name}"`)
    return { tool, warnings }
  }
  const presets = ctx.get('agentPresets') as HostContext['agentPresets']
  const list: AgentPresetInfo[] = (await presets?.list()) ?? []
  const defaultId = presets?.defaultId
  const current = exec.agent === undefined ? undefined : presetOfAgent(ctx, exec.agent)
  return {
    presets: list.map((preset) => ({ ...preset, isDefault: preset.id === defaultId })),
    ...(defaultId === undefined ? {} : { defaultId }),
    ...(current === undefined ? {} : { currentPreset: current }),
  }
}

/** Run one `variable_manage` action as the model. */
async function runVariableAction(ctx: HostContext, args: Record<string, unknown>): Promise<unknown> {
  const action = requireEnum(args, 'action', VARIABLE_ACTIONS)
  if (action === 'list') return await listVariables(ctx, 'ai')
  const name = requireString(args, 'name')
  if (action === 'get') return { variable: await getVariable(ctx, name, 'ai') }
  if (action === 'delete') {
    await deleteVariable(ctx, name, 'ai')
    return { deleted: name }
  }
  const input: VariableSaveRequest = { name }
  const label = readString(args, 'label')
  const description = readString(args, 'description')
  const value = readString(args, 'value')
  const permissions = readObject(args, 'permissions')
  if (label !== undefined) input.label = label
  if (description !== undefined) input.description = description
  if (value !== undefined) input.value = value
  if (permissions !== undefined) {
    const actorOf = (key: VariableActor): Partial<VariablePermissions> | undefined => {
      const raw = permissions[key]
      if (typeof raw !== 'object' || raw === null) return undefined
      const out: Partial<VariablePermissions> = {}
      for (const flag of ['read', 'write', 'delete'] as const) {
        const flagValue = Reflect.get(raw, flag)
        if (typeof flagValue === 'boolean') out[flag] = flagValue
      }
      return out
    }
    const human = actorOf('human')
    const ai = actorOf('ai')
    input.permissions = {
      ...(human === undefined ? {} : { human }),
      ...(ai === undefined ? {} : { ai }),
    }
  }
  return { variable: await saveVariable(ctx, input, 'ai') }
}

/** Compact list row for the model; the full record stays in the panel. */
function issueRow(issue: IssueRecord): Record<string, unknown> {
  return {
    id: issue.id,
    target: issue.target,
    title: issue.title,
    status: issue.status,
    severity: issue.severity,
    count: issue.count,
    lastSeen: issue.lastSeen,
  }
}

/**
 * Run one `issue_manage` action. The Agent can do everything a person can on
 * an issue except archive it; archiving a resolved issue is the human review
 * step.
 */
async function runIssueAction(ctx: HostContext, args: Record<string, unknown>): Promise<unknown> {
  const action = requireEnum(args, 'action', ISSUE_ACTIONS)
  if (action === 'list') {
    const status = readEnum(args, 'status', ['open', 'resolved', 'dismissed', 'archived'] as const)
    const kind = readEnum(args, 'kind', ['mcp', 'skill', 'tool', 'unbound'] as const)
    const severity = readEnum(args, 'severity', ['suggestion', 'normal', 'severe', 'blocking'] as const)
    const limit = Math.min(Math.max(Math.floor(readNumber(args, 'limit') ?? 20), 1), 100)
    const result = await listIssues({
      ...(status === undefined ? {} : { status }),
      ...(kind === undefined ? {} : { kind }),
      ...(severity === undefined ? {} : { severity }),
    })
    return {
      issues: result.issues.slice(0, limit).map(issueRow),
      counts: result.counts,
      warnings: result.warnings,
      ...(result.writeBlocked === true ? { writeBlocked: true } : {}),
    }
  }
  if (action === 'get') {
    return { issue: await getIssue(requireString(args, 'id')) }
  }
  if (action === 'resolve') {
    const id = requireString(args, 'id')
    const resolution = requireString(args, 'resolution')
    return { issue: await updateIssue(id, { status: 'resolved', resolution }, 'agent') }
  }
  if (action === 'update') {
    const id = requireString(args, 'id')
    const status = readEnum(args, 'status', ['open', 'dismissed'] as const)
    const severity = readEnum(args, 'severity', ['suggestion', 'normal', 'severe', 'blocking'] as const)
    const kind = readEnum(args, 'kind', ['mcp', 'skill', 'tool', 'unbound'] as const)
    if (status === undefined && severity === undefined && kind === undefined) {
      throw new ToolError('invalid_argument', 'update requires status, severity, or kind')
    }
    return {
      issue: await updateIssue(
        id,
        {
          ...(status === undefined ? {} : { status }),
          ...(severity === undefined ? {} : { severity }),
          ...(kind === undefined ? {} : { kind }),
        },
        'agent',
      ),
    }
  }
  if (action === 'delete') {
    const settings = await readIssueSettings()
    if (!settings.settings.allowMcpDelete) {
      throw new ToolError(
        'protected',
        'MCP issue deletion is disabled; enable "Allow MCP tools to delete issues" in Tool manager settings before using delete.',
      )
    }
    return { deleted: await deleteIssue(requireString(args, 'id')) }
  }
  const target = readObject(args, 'target')
  if (target === undefined) throw new ToolError('invalid_argument', '"target" is required')
  const kind = requireEnum(target, 'kind', ['mcp', 'skill', 'tool', 'unbound'] as const)
  // Environment/general issues may omit the target name; other kinds are checked by the Host.
  const name = readString(target, 'name') ?? ''
  const evidence = readString(args, 'evidence')
  const severity = readEnum(args, 'severity', ['suggestion', 'normal', 'severe', 'blocking'] as const)
  return await reportIssue(ctx, {
    target: { kind, name } satisfies IssueTarget,
    title: requireString(args, 'title'),
    detail: requireString(args, 'detail'),
    ...(evidence === undefined ? {} : { evidence }),
    ...(severity === undefined ? {} : { severity }),
  })
}

/** One action variant in a tool's `oneOf` input schema. */
interface ActionVariant {
  action: string
  description: string
  properties?: Record<string, unknown>
  required?: readonly string[]
}

/** Build an action-discriminated input schema; every branch declares its own required fields. */
function actionSchema(variants: readonly ActionVariant[]): Record<string, unknown> {
  return {
    type: 'object',
    oneOf: variants.map((variant) => ({
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', const: variant.action, description: variant.description },
        ...variant.properties,
      },
      required: ['action', ...(variant.required ?? [])],
    })),
  }
}

/** The MCP entry patch accepted by create/update. */
const MCP_ENTRY_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: true,
  properties: {
    transport: { type: 'string', enum: ['stdio', 'streamable-http'] },
    command: { type: 'string', description: 'stdio executable; no shell expansion.' },
    args: { type: 'array', items: { type: 'string' } },
    env: { type: 'object', additionalProperties: true },
    cwd: { type: 'string' },
    url: { type: 'string' },
    headers: { type: 'object', additionalProperties: true },
    enabled: { type: 'boolean' },
    toolCallTimeoutMs: { type: 'number' },
    startupTimeoutMs: { type: 'number' },
    closeTimeoutMs: { type: 'number' },
    toolLoading: { type: 'string', enum: ['eager', 'on-demand'] },
    reconnect: {
      type: 'object',
      additionalProperties: false,
      properties: {
        enabled: { type: 'boolean' },
        initialDelayMs: { type: 'number' },
        maxDelayMs: { type: 'number' },
        maxAttempts: { type: 'number' },
      },
    },
    oauth: { type: 'object', additionalProperties: true },
  },
}

/** Skill frontmatter fields accepted by create/update. */
const SKILL_FIELDS: Record<string, unknown> = {
  description: { type: 'string' },
  whenToUse: { type: 'string', description: 'Optional routing guidance.' },
  body: { type: 'string' },
  disableModelInvocation: { type: 'boolean' },
  userInvocable: { type: 'boolean', description: 'Default true.' },
}

/** Name/path target shared by skill reads and writes. */
const SKILL_TARGET: Record<string, unknown> = {
  name: { type: 'string', description: 'Frontmatter name.' },
  path: { type: 'string', description: 'Absolute SKILL.md path; use when names collide.' },
}

/** Booleans keyed by preset id for one injection rule. */
const PRESET_OVERRIDES_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: { type: 'boolean' },
  description: 'Per-preset overrides; omitted inherit default.',
}

/** Permission flags one actor may change for a variable. */
const VARIABLE_PERMISSIONS_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  properties: {
    human: {
      type: 'object',
      additionalProperties: false,
      properties: { read: { type: 'boolean' }, write: { type: 'boolean' }, delete: { type: 'boolean' } },
    },
    ai: {
      type: 'object',
      additionalProperties: false,
      properties: { read: { type: 'boolean' }, write: { type: 'boolean' }, delete: { type: 'boolean' } },
    },
  },
}

/** One issue target: kind plus the exact public name. */
const ISSUE_TARGET_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  properties: {
    kind: {
      type: 'string',
      enum: ['mcp', 'skill', 'tool', 'unbound'],
      description: 'mcp: MCP tool; skill: Agent Skill; tool: core/plugin tool; unbound: general/unknown issue.',
    },
    name: {
      type: 'string',
      description:
        'Exact public name: mcp__<server>__<tool>, skill frontmatter name, or tool name; omit for general unbound issues.',
    },
  },
  required: ['kind'],
}

/** Shared optional format selector for every session visibility action. */
const SESSION_FORMAT_SCHEMA: Record<string, unknown> = {
  type: 'string',
  enum: ['text', 'json'],
  description: 'Output format; default text, json returns the canonical object.',
}

/** The canonical shape assertions used only by the text renderer. */
function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function arrayOf(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
    : []
}

/** Render one session visibility result as compact model-facing text. */
function renderSessionText(action: string, value: unknown): string {
  const record = recordOf(value)
  if (action === 'list') {
    const groups = arrayOf(record['groups'])
    const unlocked = groups.filter((group) => group['unlocked'] === true).length
    const lines = [`工具组（共 ${String(groups.length)} 组，已解锁 ${String(unlocked)} 组）：`]
    for (const group of groups) {
      const id = typeof group['id'] === 'string' ? group['id'] : ''
      const name = typeof group['name'] === 'string' ? group['name'] : id
      const description =
        typeof group['description'] === 'string' && group['description'] !== '' ? `；${group['description']}` : ''
      lines.push(
        `- ${name === id ? name : `${name}（${id}）`}：${String(group['toolCount'] ?? 0)} 个工具，` +
          `${group['unlocked'] === true ? '已解锁' : '未解锁'}${description}`,
      )
    }
    return lines.join('\n')
  }
  if (action === 'group_tools') {
    const groupId = typeof record['groupId'] === 'string' ? record['groupId'] : ''
    const name = typeof record['name'] === 'string' ? record['name'] : groupId
    const description =
      typeof record['description'] === 'string' && record['description'] !== ''
        ? `\n描述：${record['description']}`
        : ''
    const visible = arrayOf(record['visible'])
      .map((tool) => (typeof tool['name'] === 'string' ? tool['name'] : ''))
      .filter((tool) => tool !== '')
    const hidden = arrayOf(record['hidden'])
    const lines = [
      `工具组 ${name === groupId ? name : `${name}（${groupId}）`}：${record['unlocked'] === true ? '已解锁' : '未解锁'}${description}`,
      `已可见：${visible.length === 0 ? '（无）' : visible.join(', ')}`,
      `隐藏（${String(hidden.length)}）：`,
    ]
    for (const tool of hidden) {
      const toolName = typeof tool['name'] === 'string' ? tool['name'] : ''
      const toolDescription = typeof tool['description'] === 'string' ? tool['description'] : ''
      lines.push(
        `- ${toolName}${toolDescription === '' ? '' : `：${toolDescription}`}${tool['descriptionTruncated'] === true ? '（已截断）' : ''}`,
      )
    }
    return lines.join('\n')
  }
  if (action === 'tools') {
    const details = arrayOf(record['tools'])
    const missing = Array.isArray(record['missing'])
      ? record['missing'].filter((item): item is string => typeof item === 'string')
      : []
    const lines: string[] = []
    for (const tool of details) {
      const name = typeof tool['name'] === 'string' ? tool['name'] : ''
      const group = typeof tool['group'] === 'string' ? tool['group'] : ''
      lines.push(
        `${name}（组 ${group}，${tool['visible'] === true ? '可见' : '隐藏'}）`,
        `描述：${typeof tool['description'] === 'string' && tool['description'] !== '' ? tool['description'] : '（无）'}`,
        `参数：${JSON.stringify(tool['parameters'] ?? {})}`,
      )
    }
    if (missing.length > 0) lines.push(`未找到：${missing.join(', ')}`)
    return lines.length === 0 ? '（没有查询到工具）' : lines.join('\n')
  }
  if (action === 'unlock_group') {
    const groups = Array.isArray(record['unlockedGroups'])
      ? record['unlockedGroups'].filter((item): item is string => typeof item === 'string')
      : []
    return `已解锁工具组 ${typeof record['groupId'] === 'string' ? record['groupId'] : ''}。\n当前已解锁组：${groups.length === 0 ? '（无）' : groups.join(', ')}`
  }
  if (action === 'unlock_tool') {
    const tools = Array.isArray(record['unlockedTools'])
      ? record['unlockedTools'].filter((item): item is string => typeof item === 'string')
      : []
    return `已解锁工具 ${typeof record['tool'] === 'string' ? record['tool'] : ''}。\n当前已解锁工具：${tools.length === 0 ? '（无）' : tools.join(', ')}`
  }
  return JSON.stringify(value, null, 2)
}

/** Render one session visibility result in the requested format. */
function renderSessionResult(args: unknown, value: unknown): ToolTextBlock[] {
  let format: SessionFormat = 'text'
  let action = ''
  try {
    const record = argsRecord(args)
    format = readEnum(record, 'format', SESSION_FORMATS) ?? 'text'
    action = typeof record['action'] === 'string' ? record['action'] : ''
  } catch {
    // The action already validated its own arguments; rendering defaults to text.
  }
  if (format === 'json') return renderJson(value)
  return [{ type: 'text', text: renderSessionText(action, value) }]
}

/** Run one session_visibility_manage action in the calling Agent's session. */
async function runSessionAction(
  args: Record<string, unknown>,
  exec: ToolRunContextFace,
  deps: ToolManagerToolDeps,
): Promise<unknown> {
  readEnum(args, 'format', SESSION_FORMATS)
  const action = requireEnum(args, 'action', SESSION_ACTIONS)
  const service = deps.sessionVisibility
  if (service === undefined) {
    throw new ToolError('read_only', '会话级可见性服务不可用')
  }
  const execAgent = exec.agent as { id?: unknown } | undefined
  const sessionId = typeof execAgent?.id === 'string' ? execAgent.id : deps.sessionCallContext?.current()
  if (sessionId === undefined) {
    throw new ToolError('context_unavailable', 'session_visibility_manage requires a live session context')
  }
  const agent = exec.agent as VisibilityAgent | undefined
  if (action === 'list') return { groups: service.list(sessionId, agent) }
  if (action === 'group_tools') {
    return service.groupTools(sessionId, requireString(args, 'groupId'), agent)
  }
  if (action === 'tools') {
    const names = readStringArray(args, 'names')
    if (names === undefined || names.length === 0) {
      throw new ToolError('invalid_argument', 'tools requires a non-empty "names" array')
    }
    if (names.some((name) => name.trim() === '')) {
      throw new ToolError('invalid_argument', '"names" entries must be non-empty')
    }
    return service.tools(sessionId, names, agent)
  }
  if (action === 'unlock_group') {
    return await service.unlockGroup(sessionId, requireString(args, 'groupId'), agent)
  }
  return await service.unlockTool(sessionId, requireString(args, 'tool'))
}

/** The model-facing tool definitions this plugin exposes. */
export function createToolManagerTools(
  ctx: HostContext,
  policy: McpPolicyController,
  deps: ToolManagerToolDeps = {},
): ToolDefinitionFace[] {
  return [
    {
      name: 'mcp_manage',
      description:
        'Manage MCP servers. Only this tool changes entries; plugin-provided servers are read-only except test/restart/label. ' +
        'Writes go through the settings queue; nested configuration transactions must use the panel. ' +
        'Entries may embed `{{name}}` variables.',
      parameters: actionSchema([
        { action: 'list', description: 'Servers with status and tools.' },
        {
          action: 'get',
          description: 'One server, status, and tool schemas.',
          properties: { name: { type: 'string' } },
          required: ['name'],
        },
        {
          action: 'create',
          description: 'Create a configured server.',
          properties: { name: { type: 'string' }, entry: MCP_ENTRY_SCHEMA },
          required: ['name', 'entry'],
        },
        {
          action: 'update',
          description: 'Patch; omitted fields kept.',
          properties: { name: { type: 'string' }, entry: MCP_ENTRY_SCHEMA },
          required: ['name', 'entry'],
        },
        {
          action: 'delete',
          description: 'Delete server.',
          properties: {
            name: { type: 'string' },
            confirm: { type: 'boolean', description: 'Must be true.' },
          },
          required: ['name', 'confirm'],
        },
        {
          action: 'test',
          description: 'Test connection without restart.',
          properties: { name: { type: 'string' }, timeoutMs: { type: 'number' } },
          required: ['name'],
        },
        {
          action: 'restart',
          description: 'Restart server.',
          properties: { name: { type: 'string' } },
          required: ['name'],
        },
        {
          action: 'enable',
          description: 'Enable and rebuild connection.',
          properties: { name: { type: 'string' } },
          required: ['name'],
        },
        {
          action: 'disable',
          description: 'Disable; unregister tools, keep entry.',
          properties: { name: { type: 'string' } },
          required: ['name'],
        },
        {
          action: 'set_icon',
          description: 'Set list label.',
          properties: {
            name: { type: 'string' },
            icon: { type: 'string', description: '1–8 code points; an empty string clears it.' },
          },
          required: ['name', 'icon'],
        },
      ]),
      output: { schema: {}, render: renderResult },
      async execute(rawArgs, exec) {
        return await runMcpAction(ctx, policy, argsRecord(rawArgs), exec)
      },
    },
    {
      name: 'skill_manage',
      description:
        'Manage Agent Skill files and custom scan roots. Runtime and bundled skills are read-only; ' +
        'unknown frontmatter is preserved. Built-in roots are fixed.',
      parameters: actionSchema([
        { action: 'list', description: 'Writable roots and skill summaries.' },
        {
          action: 'get',
          description: 'Full skill and resource entries.',
          properties: SKILL_TARGET,
        },
        {
          action: 'create',
          description: 'Create a directory-bundle skill.',
          properties: {
            rootKey: { type: 'string', description: 'Writable root key from list.' },
            name: { type: 'string' },
            ...SKILL_FIELDS,
          },
          required: ['rootKey', 'name', 'description'],
        },
        {
          action: 'update',
          description: 'Patch fields or replace file.',
          properties: {
            ...SKILL_TARGET,
            ...SKILL_FIELDS,
            content: { type: 'string', description: 'Complete file text; mutually exclusive with form fields.' },
          },
        },
        {
          action: 'delete',
          description: 'Delete skill or file.',
          properties: { ...SKILL_TARGET, confirm: { type: 'boolean', description: 'Must be true.' } },
          required: ['confirm'],
        },
        {
          action: 'read_resource',
          description: 'Read one resource file.',
          properties: {
            ...SKILL_TARGET,
            resource: { type: 'string', description: 'Relative path inside the skill directory.' },
          },
          required: ['resource'],
        },
        { action: 'list_roots', description: 'List skill roots.' },
        {
          action: 'set_roots',
          description: 'Replace custom roots; absolute, max 20; [] clears.',
          properties: {
            directories: { type: 'array', items: { type: 'string' } },
          },
          required: ['directories'],
        },
      ]),
      output: { schema: {}, render: renderResult },
      async execute(rawArgs) {
        return await runSkillAction(ctx, argsRecord(rawArgs))
      },
    },
    {
      name: 'visibility_manage',
      description:
        'Read or patch MCP/Skill injection rules in the Agent visibility policy; also inspect tools and presets. ' +
        'Never edits registry definitions or replaces the whole policy.',
      parameters: actionSchema([
        { action: 'get', description: 'Read policy.' },
        {
          action: 'set_injection',
          description: 'Set MCP or Skill injection.',
          properties: {
            kind: { type: 'string', enum: ['mcp', 'skill'] },
            name: { type: 'string' },
            default: { type: 'boolean' },
            presets: PRESET_OVERRIDES_SCHEMA,
          },
          required: ['kind', 'name', 'default'],
        },
        {
          action: 'remove_injection',
          description: 'Remove injection rule.',
          properties: {
            kind: { type: 'string', enum: ['mcp', 'skill'] },
            name: { type: 'string' },
          },
          required: ['kind', 'name'],
        },
        { action: 'tools', description: 'List non-MCP tools.' },
        {
          action: 'tool',
          description: 'One tool with argument schema.',
          properties: { name: { type: 'string' } },
          required: ['name'],
        },
        { action: 'presets', description: 'Presets, default, and current.' },
      ]),
      output: { schema: {}, render: renderResult },
      async execute(rawArgs, exec) {
        return await runVisibilityAction(ctx, policy, argsRecord(rawArgs), exec)
      },
    },
    {
      name: SESSION_VISIBILITY_TOOL,
      description:
        'Inspect hidden tool groups (including MCP server groups) and temporarily unlock a group or one tool for the current session. ' +
        'Unlocks never override protection and disappear with the session. ' +
        'Use group_tools to browse a group, tools for full metadata, unlock_group or unlock_tool to unlock. ' +
        'format=text is compact (default); format=json returns the canonical object.',
      parameters: actionSchema([
        {
          action: 'list',
          description: 'List all tool groups and their session unlock state.',
          properties: { format: SESSION_FORMAT_SCHEMA },
        },
        {
          action: 'group_tools',
          description: 'Visible tools as names only; hidden tools with compact descriptions.',
          properties: { groupId: { type: 'string' }, format: SESSION_FORMAT_SCHEMA },
          required: ['groupId'],
        },
        {
          action: 'tools',
          description: 'Full metadata for up to 20 tools; unknown names are returned in missing.',
          properties: {
            names: { type: 'array', items: { type: 'string' } },
            format: SESSION_FORMAT_SCHEMA,
          },
          required: ['names'],
        },
        {
          action: 'unlock_group',
          description: 'Temporarily unlock a group for this session; refused when protection forbids it.',
          properties: { groupId: { type: 'string' }, format: SESSION_FORMAT_SCHEMA },
          required: ['groupId'],
        },
        {
          action: 'unlock_tool',
          description: 'Temporarily unlock one tool (including one MCP tool) for this session.',
          properties: { tool: { type: 'string' }, format: SESSION_FORMAT_SCHEMA },
          required: ['tool'],
        },
      ]),
      output: { schema: {}, render: renderSessionResult },
      async execute(rawArgs, exec) {
        return await runSessionAction(argsRecord(rawArgs), exec, deps)
      },
    },
    {
      name: 'variable_manage',
      description:
        'Manage MCP variables (`{{name}}` tokens). Values live in the credential store, never MCP settings; ' +
        'entries store `${credential:NAME}`. Model defaults: read=no, write=yes, delete=no; ' +
        '`list`/`get` mask values unless readable. Update keeps omitted fields; empty value clears.',
      parameters: actionSchema([
        { action: 'list', description: 'List variables and permissions.' },
        {
          action: 'get',
          description: 'One variable; masked unless readable.',
          properties: { name: { type: 'string' } },
          required: ['name'],
        },
        {
          action: 'create',
          description: 'Create variable; value optional.',
          properties: {
            name: { type: 'string', description: 'POSIX identifier and {{name}} token.' },
            label: { type: 'string' },
            description: { type: 'string' },
            value: { type: 'string', description: 'Secret value; omit to declare it without a value.' },
            permissions: VARIABLE_PERMISSIONS_SCHEMA,
          },
          required: ['name'],
        },
        {
          action: 'update',
          description: 'Patch variable.',
          properties: {
            name: { type: 'string' },
            label: { type: 'string' },
            description: { type: 'string' },
            value: { type: 'string', description: 'New value; empty string clears it.' },
            permissions: VARIABLE_PERMISSIONS_SCHEMA,
          },
          required: ['name'],
        },
        {
          action: 'delete',
          description: 'Delete variable and stored value.',
          properties: { name: { type: 'string' } },
          required: ['name'],
        },
      ]),
      output: { schema: {}, render: renderResult },
      async execute(rawArgs) {
        return await runVariableAction(ctx, argsRecord(rawArgs))
      },
    },
    {
      name: 'issue_manage',
      description:
        'Issue entry for the Tool manager plugin: record and manage problems with skills, tools, and MCP servers; never edits tools or skills. ' +
        'When using a skill, tool, or MCP tool, if you hit a problem and confirm it actually exists, report it with its target, title, and detail; no reproduction steps or evidence are required. ' +
        'Reports resolve against the live registry; use kind=unbound for general/environment issues. ' +
        'Test mode: calling a target marked in test mode returns a short reminder with that target; use it with report only when a real problem exists. ' +
        'Same target and normalized title increments count; resolved or archived reports reopen on repeat. ' +
        'The Agent can report, list, get, resolve with a fix note, update, and delete; prefer resolve/dismiss over delete, and delete only works when enabled in settings. ' +
        'Only a person archives a resolved issue.',
      parameters: actionSchema([
        {
          action: 'report',
          description:
            'Report a problem actually hit while using a skill, tool, or MCP tool; describe the problem, no evidence required.',
          properties: {
            target: ISSUE_TARGET_SCHEMA,
            title: { type: 'string', description: 'One-line symptom; max 200 chars.' },
            detail: { type: 'string', description: 'What happened and expected; max 4000 chars.' },
            evidence: {
              type: 'string',
              description: 'Optional args, error, or repro; max 2000 chars.',
            },
            severity: {
              type: 'string',
              enum: ['suggestion', 'normal', 'severe', 'blocking'],
              description: 'Default normal; repeat may escalate.',
            },
          },
          required: ['target', 'title', 'detail'],
        },
        {
          action: 'list',
          description: 'List reports, newest open first; archived issues are queryable too.',
          properties: {
            status: { type: 'string', enum: ['open', 'resolved', 'dismissed', 'archived'] },
            kind: { type: 'string', enum: ['mcp', 'skill', 'tool', 'unbound'] },
            severity: { type: 'string', enum: ['suggestion', 'normal', 'severe', 'blocking'] },
            limit: { type: 'number', description: '1–100; default 20.' },
          },
        },
        {
          action: 'get',
          description: 'Read one issue in full, including detail, evidence, and resolution.',
          properties: { id: { type: 'string' } },
          required: ['id'],
        },
        {
          action: 'resolve',
          description: 'Mark an issue resolved with a short fix note; a person later reviews and archives it.',
          properties: {
            id: { type: 'string' },
            resolution: {
              type: 'string',
              description: 'What was fixed or why it no longer reproduces; max 2000 chars.',
            },
          },
          required: ['id', 'resolution'],
        },
        {
          action: 'update',
          description: 'Reopen or dismiss an issue, or change its severity/kind; archived is human-only.',
          properties: {
            id: { type: 'string' },
            status: { type: 'string', enum: ['open', 'dismissed'] },
            severity: { type: 'string', enum: ['suggestion', 'normal', 'severe', 'blocking'] },
            kind: { type: 'string', enum: ['mcp', 'skill', 'tool', 'unbound'] },
          },
          required: ['id'],
        },
        {
          action: 'delete',
          description: 'Delete one issue; prefer resolve or dismiss, and delete only works when enabled in settings.',
          properties: { id: { type: 'string' } },
          required: ['id'],
        },
      ]),
      output: { schema: {}, render: renderResult },
      async execute(rawArgs) {
        return await runIssueAction(ctx, argsRecord(rawArgs))
      },
    },
  ]
}
