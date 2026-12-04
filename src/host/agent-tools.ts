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
import { toSugarToken } from '../shared/variables.js'
import type { HostContext } from './context.js'
import { listIssues, reportIssue } from './issues.js'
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
import {
  createSkillDocument,
  deleteSkillDocument,
  listLocalSkills,
  listSkills,
  readSkillDocument,
  readSkillResource,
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

const SKILL_ACTIONS = ['list', 'get', 'create', 'update', 'delete', 'read_resource'] as const
const SKILL_ROOT_ACTIONS = ['list', 'set'] as const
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
const VISIBILITY_ACTIONS = ['get', 'set_mcp_injection', 'set_skill_injection', 'remove_injection'] as const
const CATALOG_ACTIONS = ['tools', 'tool', 'presets'] as const
const VARIABLE_ACTIONS = ['list', 'get', 'create', 'update', 'delete'] as const
const ISSUE_ACTIONS = ['report', 'list'] as const

/** One resolved writable-or-readonly skill file. */
interface ResolvedSkill {
  path: string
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
    return { path: document.path ?? options.path, writable: document.writable }
  }
  const name = options.name
  if (name === undefined || name.trim() === '') throw new Error('provide "name" or "path"')
  const local = await listLocalSkills(roots)
  const candidates = local.skills.filter((skill) => skill.name === name && skill.path !== undefined)
  const localMatch = candidates.find((skill) => skill.writable) ?? candidates[0]
  if (localMatch?.path !== undefined) {
    if (options.writable && !localMatch.writable) throw new Error(`skill "${name}" is read-only`)
    return { path: localMatch.path, writable: localMatch.writable }
  }
  const all = await listSkills(registry, roots)
  const runtimeMatch = all.skills.find((skill) => skill.name === name && skill.path !== undefined)
  if (runtimeMatch?.path === undefined) throw new Error(`unknown skill "${name}"`)
  if (options.writable) throw new Error(`skill "${name}" is provided at runtime and is read-only`)
  return { path: runtimeMatch.path, writable: false }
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
    const document: SkillDocumentInfo = await readSkillDocument(registry, resolved.path, roots)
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

/** Run one `skill_roots` action. */
async function runSkillRootsAction(args: Record<string, unknown>): Promise<unknown> {
  const action = requireEnum(args, 'action', SKILL_ROOT_ACTIONS)
  if (action === 'set') {
    const directories = readStringArray(args, 'directories')
    if (directories === undefined) throw new ToolError('invalid_argument', 'set requires "directories"')
    await saveCustomSkillDirectories(directories)
  }
  return { roots: await allSkillRoots() }
}

/** Run one `visibility_manage` action. */
async function runVisibilityAction(policy: McpPolicyController, args: Record<string, unknown>): Promise<unknown> {
  const action = requireEnum(args, 'action', VISIBILITY_ACTIONS)
  if (action === 'get') {
    const status = policy.status()
    return {
      policy: policy.current(),
      ...(Object.keys(status).length === 0 ? {} : { status }),
    }
  }
  const next = JSON.parse(JSON.stringify(policy.current())) as InjectionPolicy
  if (action === 'remove_injection') {
    const kind = requireEnum(args, 'kind', ['mcp', 'skill'] as const)
    const name = requireString(args, 'name')
    if (kind === 'mcp') delete next.mcp[name]
    else delete next.skillInjection[name]
    return { policy: await policy.save(next) }
  }
  const key = action === 'set_mcp_injection' ? 'mcp' : 'skillInjection'
  const name = requireString(args, action === 'set_mcp_injection' ? 'server' : 'skill')
  const fallback = readBoolean(args, 'default')
  if (fallback === undefined) throw new ToolError('invalid_argument', 'argument "default" is required')
  const existing = next[key][name]
  const presets = args['presets'] === undefined ? (existing?.presets ?? {}) : readBooleanMap(args, 'presets')
  next[key][name] = { default: fallback, presets }
  return { policy: await policy.save(next) }
}

/** Run one `catalog` action. */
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

/** Run one `issue_manage` action. Status changes stay in the human panel. */
async function runIssueAction(ctx: HostContext, args: Record<string, unknown>): Promise<unknown> {
  const action = requireEnum(args, 'action', ISSUE_ACTIONS)
  if (action === 'list') {
    const status = readEnum(args, 'status', ['open', 'resolved', 'dismissed'] as const)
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
    url: { type: 'string', description: 'streamable-http endpoint.' },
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
  description: { type: 'string', description: 'Frontmatter description.' },
  whenToUse: { type: 'string', description: 'Optional routing guidance.' },
  body: { type: 'string', description: 'Markdown body below the frontmatter.' },
  disableModelInvocation: { type: 'boolean', description: 'Hide the skill from the model catalog.' },
  userInvocable: { type: 'boolean', description: 'Expose the skill as a user slash command; defaults true.' },
}

/** Name/path target shared by skill reads and writes. */
const SKILL_TARGET: Record<string, unknown> = {
  name: { type: 'string', description: 'Frontmatter skill name.' },
  path: { type: 'string', description: 'Absolute SKILL.md path; use when names collide.' },
}

/** Booleans keyed by preset id for one injection rule. */
const PRESET_OVERRIDES_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: { type: 'boolean' },
  description: 'Explicit per-preset overrides; omitted presets follow default.',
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
      description:
        'mcp: an MCP tool; skill: an Agent Skill; tool: a core/plugin tool; unbound: the target cannot be identified.',
    },
    name: {
      type: 'string',
      description:
        'Exact public name. mcp uses the full mcp__<server>__<tool> name shown to the model (for example mcp__dsh-tool-manage__catalog); skill uses the frontmatter name; tool uses the public name; unbound uses the observed text and may be omitted for a general environment issue.',
    },
  },
  required: ['kind'],
}

/** The seven model-facing tool definitions this plugin exposes. */
export function createToolManagerTools(ctx: HostContext, policy: McpPolicyController): ToolDefinitionFace[] {
  return [
    {
      name: 'mcp_manage',
      description:
        'Manage MCP servers in this profile. This is the only tool that creates, updates, deletes, enables, disables, tests, restarts, or labels MCP servers. ' +
        '`list` returns configured and plugin-provided servers with live status and tool names; `get` adds the stored entry and full tool schemas. ' +
        'Writes go through the shared settings queue, so the Host validates and rebuilds the connection without a restart. ' +
        'Plugin-provided servers are read-only except for test, restart, and label. ' +
        'If the Host rejects a write as a nested configuration transaction, make that change in the panel instead. ' +
        'Entry strings may embed `{{name}}` variables; the Host stores them as native credential templates.',
      parameters: actionSchema([
        { action: 'list', description: 'List configured and plugin-provided servers with status and tool names.' },
        {
          action: 'get',
          description: 'Read one server with its entry, status, and tool schemas.',
          properties: { name: { type: 'string' } },
          required: ['name'],
        },
        {
          action: 'create',
          description: 'Create a new configured server; fails if the name already exists.',
          properties: { name: { type: 'string' }, entry: MCP_ENTRY_SCHEMA },
          required: ['name', 'entry'],
        },
        {
          action: 'update',
          description: 'Patch an existing configured server; omitted entry fields keep their values.',
          properties: { name: { type: 'string' }, entry: MCP_ENTRY_SCHEMA },
          required: ['name', 'entry'],
        },
        {
          action: 'delete',
          description: 'Delete a configured server after explicit confirmation.',
          properties: {
            name: { type: 'string' },
            confirm: { type: 'boolean', description: 'Must be true.' },
          },
          required: ['name', 'confirm'],
        },
        {
          action: 'test',
          description: 'Test one server connection without restarting it.',
          properties: { name: { type: 'string' }, timeoutMs: { type: 'number' } },
          required: ['name'],
        },
        {
          action: 'restart',
          description: 'Rebuild one connected server from its current entry.',
          properties: { name: { type: 'string' } },
          required: ['name'],
        },
        {
          action: 'enable',
          description: 'Enable a configured server and rebuild its connection.',
          properties: { name: { type: 'string' } },
          required: ['name'],
        },
        {
          action: 'disable',
          description: 'Disable a configured server and unregister its tools; the entry is kept.',
          properties: { name: { type: 'string' } },
          required: ['name'],
        },
        {
          action: 'set_icon',
          description: 'Set or clear the short text/emoji label shown in the MCP list.',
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
        'Manage Agent Skill files in the writable skill roots. This tool owns Skill content and resource reads; scan-directory configuration lives in `skill_roots`. ' +
        '`list` discovers roots and summaries; `get` returns one complete document plus its resource tree; `read_resource` returns one non-SKILL.md file. ' +
        '`update` preserves unknown frontmatter; pass `content` to replace the whole file or form fields to rewrite only the owned keys. ' +
        'Runtime and bundled skills are read-only; delete requires explicit confirmation.',
      parameters: actionSchema([
        { action: 'list', description: 'List writable roots and one summary per skill.' },
        {
          action: 'get',
          description: 'Read one full skill document, including resource entries.',
          properties: SKILL_TARGET,
        },
        {
          action: 'create',
          description: 'Create a directory-bundle skill in one writable root.',
          properties: {
            rootKey: { type: 'string', description: 'Writable root key from list.' },
            name: { type: 'string' },
            ...SKILL_FIELDS,
          },
          required: ['rootKey', 'name', 'description'],
        },
        {
          action: 'update',
          description: 'Update one skill by form fields or a raw document.',
          properties: {
            ...SKILL_TARGET,
            ...SKILL_FIELDS,
            content: { type: 'string', description: 'Complete file text; mutually exclusive with form fields.' },
          },
        },
        {
          action: 'delete',
          description: 'Delete one skill or flat skill file after explicit confirmation.',
          properties: { ...SKILL_TARGET, confirm: { type: 'boolean', description: 'Must be true.' } },
          required: ['confirm'],
        },
        {
          action: 'read_resource',
          description: 'Read one file below a skill directory (never executes it).',
          properties: {
            ...SKILL_TARGET,
            resource: { type: 'string', description: 'Relative path inside the skill directory.' },
          },
          required: ['resource'],
        },
      ]),
      output: { schema: {}, render: renderResult },
      async execute(rawArgs) {
        return await runSkillAction(ctx, argsRecord(rawArgs))
      },
    },
    {
      name: 'skill_roots',
      description:
        'Read or replace the custom directories scanned for Agent Skills. Built-in roots are fixed. ' +
        'These directories are discovery settings, not injection rules; use `visibility_manage` for those. ' +
        'Paths must be absolute and are capped at 20.',
      parameters: actionSchema([
        { action: 'list', description: 'List built-in and custom skill roots.' },
        {
          action: 'set',
          description: 'Replace the complete custom-root list; [] clears it.',
          properties: {
            directories: { type: 'array', items: { type: 'string' } },
          },
          required: ['directories'],
        },
      ]),
      output: { schema: {}, render: renderResult },
      async execute(rawArgs) {
        return await runSkillRootsAction(argsRecord(rawArgs))
      },
    },
    {
      name: 'visibility_manage',
      description:
        'Read or patch the Agent visibility policy. This tool only changes policy slices: one preset tool block, one preset skill block, or one MCP/Skill injection rule. ' +
        'It never edits registry definitions and never replaces the whole policy document. ' +
        'Use `catalog` to inspect what exists before writing rules; use `get` to inspect the current document.',
      parameters: actionSchema([
        { action: 'get', description: 'Read the complete normalized policy document.' },
        {
          action: 'set_mcp_injection',
          description: 'Set one MCP server’s default and per-preset injection rule.',
          properties: {
            server: { type: 'string' },
            default: { type: 'boolean' },
            presets: PRESET_OVERRIDES_SCHEMA,
          },
          required: ['server', 'default'],
        },
        {
          action: 'set_skill_injection',
          description: 'Set one skill’s default and per-preset injection rule.',
          properties: {
            skill: { type: 'string' },
            default: { type: 'boolean' },
            presets: PRESET_OVERRIDES_SCHEMA,
          },
          required: ['skill', 'default'],
        },
        {
          action: 'remove_injection',
          description: 'Remove an MCP or Skill injection rule.',
          properties: {
            kind: { type: 'string', enum: ['mcp', 'skill'] },
            name: { type: 'string' },
          },
          required: ['kind', 'name'],
        },
      ]),
      output: { schema: {}, render: renderResult },
      async execute(rawArgs) {
        return await runVisibilityAction(policy, argsRecord(rawArgs))
      },
    },
    {
      name: 'catalog',
      description:
        'Read-only projection of tools and Agent presets. `tools` lists every non-MCP registry tool; `tool` adds its argument schema; ' +
        '`presets` lists presets, the default, and the caller’s current preset — use it to name presets for `visibility_manage`. ' +
        'This tool never writes; registry definitions are owned by plugins.',
      parameters: actionSchema([
        { action: 'tools', description: 'List every non-MCP registry tool without schemas.' },
        {
          action: 'tool',
          description: 'Read one tool with its full argument schema.',
          properties: { name: { type: 'string' } },
          required: ['name'],
        },
        { action: 'presets', description: 'List Agent presets, the default, and the caller’s current preset.' },
      ]),
      output: { schema: {}, render: renderResult },
      async execute(rawArgs, exec) {
        return await runCatalogAction(ctx, argsRecord(rawArgs), exec)
      },
    },
    {
      name: 'variable_manage',
      description:
        'Manage variables: named strings the MCP forms reference as `{{name}}`. Values live in the Harness credential store, ' +
        'never in the MCP settings file; an MCP entry stores `${credential:NAME}` and the client resolves it at connect time. ' +
        'Each variable carries separate human/model permissions, and the model default is read=no, write=yes, delete=no: ' +
        '`list` and `get` therefore return metadata plus a mask, while `create`/`update` may still store a value. ' +
        '`value` is optional on update and keeps the stored value; an empty string clears it.',
      parameters: actionSchema([
        { action: 'list', description: 'List variables with metadata, masks, and permissions.' },
        {
          action: 'get',
          description: 'Read one variable; the value appears only when the model may read it.',
          properties: { name: { type: 'string' } },
          required: ['name'],
        },
        {
          action: 'create',
          description: 'Create a variable and optionally store its value.',
          properties: {
            name: { type: 'string', description: 'POSIX identifier; also the {{name}} token.' },
            label: { type: 'string' },
            description: { type: 'string' },
            value: { type: 'string', description: 'Secret value; omit to declare it without a value.' },
            permissions: VARIABLE_PERMISSIONS_SCHEMA,
          },
          required: ['name'],
        },
        {
          action: 'update',
          description: 'Update one variable; omitted fields keep their values.',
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
          description: 'Delete a variable and its stored value.',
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
        'Report and list defects found while using a Skill, MCP tool, or core tool. Reports are for the human to review in the Tool manager panel; this tool never edits the tool or skill. ' +
        'A report needs a target that resolves against the live registry: use the exact public tool name (mcp__<server>__<tool> for MCP) or the skill frontmatter name. ' +
        'When the defect cannot be attributed to a known target, use target.kind="unbound" instead of guessing. ' +
        'Reports with the same target and normalized title increment the count instead of adding a row, and a resolved issue reopens when it is reported again. ' +
        'Severity is suggestion, normal, severe, or blocking; a repeat report can escalate it but never lower it. ' +
        'Use target.kind="unbound" with no name for a general runtime-environment issue that is not tied to a specific tool. ' +
        'MCP issues are recorded only; fix those upstream. Status and severity changes are intentionally not exposed here: the human decides in the panel.',
      parameters: actionSchema([
        {
          action: 'report',
          description: 'Record one defect report against a resolved target.',
          properties: {
            target: ISSUE_TARGET_SCHEMA,
            title: { type: 'string', description: 'One-line symptom, at most 200 characters.' },
            detail: { type: 'string', description: 'What happened and what was expected, at most 4000 characters.' },
            evidence: {
              type: 'string',
              description: 'Optional arguments, error text, or reproduction notes; at most 2000 characters.',
            },
            severity: {
              type: 'string',
              enum: ['suggestion', 'normal', 'severe', 'blocking'],
              description: 'Impact; defaults to normal. A repeat report can escalate it, never lower it.',
            },
          },
          required: ['target', 'title', 'detail'],
        },
        {
          action: 'list',
          description: 'List reports for dedupe checks, newest open first; rows are compact.',
          properties: {
            status: { type: 'string', enum: ['open', 'resolved', 'dismissed'] },
            kind: { type: 'string', enum: ['mcp', 'skill', 'tool', 'unbound'] },
            severity: { type: 'string', enum: ['suggestion', 'normal', 'severe', 'blocking'] },
            limit: { type: 'number', description: 'Rows to return, 1–100; defaults to 20.' },
          },
        },
      ]),
      output: { schema: {}, render: renderResult },
      async execute(rawArgs) {
        return await runIssueAction(ctx, argsRecord(rawArgs))
      },
    },
  ]
}
