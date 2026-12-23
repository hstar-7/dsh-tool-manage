/**
 * Model-facing management tools, split by resource domain.
 *
 * The UI and the agent operate on the same storage: skills are files under the
 * writable roots, MCP entries are the `mcp-manager` row's config, the preset
 * policy is `policy.json`, and the registry projections are read-only. Keeping
 * one tool per resource domain avoids a dozen near-empty CRUD tools: each tool
 * takes an `action` and returns the same shapes the routes return.
 */
import { SESSION_VISIBILITY_TOOL } from '../shared/identity.ts'
import type { HostContext } from './context.ts'
import type { McpPolicyController } from './policy/index.ts'
import type { ToolDefinitionFace } from './tool-kit.ts'
import { runIssueAction } from './tools/issues.ts'
import { runMcpAction } from './tools/mcp.ts'
import {
  actionSchema,
  argsRecord,
  ISSUE_TARGET_SCHEMA,
  MCP_ENTRY_SCHEMA,
  PRESET_OVERRIDES_SCHEMA,
  SESSION_FORMAT_SCHEMA,
  SKILL_FIELDS,
  SKILL_TARGET,
} from './tools/schemas.ts'
import { renderSessionResult, runSessionAction } from './tools/session.ts'
import { renderResult, type ToolManagerToolDeps } from './tools/shared.ts'
import { runSkillAction } from './tools/skills.ts'
import { runVariableAction } from './tools/variables.ts'
import { runVisibilityAction } from './tools/visibility.ts'

export type { ToolManagerToolDeps } from './tools/shared.ts'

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
        'Read or patch MCP/Skill/tool-group visibility rules in the Agent visibility policy; also inspect tools and presets. ' +
        'Never edits registry definitions or replaces the whole policy.',
      parameters: actionSchema([
        { action: 'get', description: 'Read policy.' },
        {
          action: 'set_injection',
          description:
            'Set MCP, Skill, or tool-group visibility. Tool sides use visible|on-demand|off; Skills use boolean.',
          properties: {
            kind: { type: 'string', enum: ['mcp', 'skill', 'tool-group'] },
            name: { type: 'string' },
            default: {
              oneOf: [{ type: 'string', enum: ['visible', 'on-demand', 'off'] }, { type: 'boolean' }],
            },
            presets: PRESET_OVERRIDES_SCHEMA,
          },
          required: ['kind', 'name', 'default'],
        },
        {
          action: 'remove_injection',
          description: 'Remove injection rule.',
          properties: {
            kind: { type: 'string', enum: ['mcp', 'skill', 'tool-group'] },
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
        'Load on-demand tool groups (including MCP server groups) for the current session. ' +
        "catalog lists hidden on-demand groups only; browse shows one group's tools with one-line summaries; " +
        'load loads a whole group; load_tool loads one tool by name. Fully visible groups are already visible, ' +
        'fully hidden groups cannot be loaded, and protection still overrides unlocks. ' +
        'format=text is compact (default); format=json returns the canonical object.',
      parameters: actionSchema([
        {
          action: 'catalog',
          description: 'List hidden on-demand groups with name, description, and tool count.',
          properties: { format: SESSION_FORMAT_SCHEMA },
        },
        {
          action: 'browse',
          description: 'Tool names and one-line descriptions for one visible or on-demand group.',
          properties: { groupId: { type: 'string' }, format: SESSION_FORMAT_SCHEMA },
          required: ['groupId'],
        },
        {
          action: 'load',
          description: 'Load one on-demand group for this session; refused for fully hidden or protected groups.',
          properties: { groupId: { type: 'string' }, format: SESSION_FORMAT_SCHEMA },
          required: ['groupId'],
        },
        {
          action: 'load_tool',
          description: 'Load one on-demand tool (including one MCP tool) for this session by exact name.',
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
        '`list`/`get` mask values unless readable. The human panel sets these permissions; the model cannot. ' +
        'Update keeps omitted fields; empty value clears.',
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
