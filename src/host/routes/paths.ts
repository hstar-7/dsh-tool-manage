/**
 * Route path constants for the tool manager.
 *
 * Kept in a dependency-free module so route domains can import paths without
 * creating an ESM cycle through the route assembly index.
 */
import { ROUTE_BASE } from '../../shared/identity.ts'

/** Base path of the skill collection. */
const BASE = `/${ROUTE_BASE}`

export const SKILLS_PATH = `${BASE}/skills`
/** Read one skill file. */
export const SKILL_READ_PATH = `${BASE}/skill/read`
/** Read one resource below a skill directory. */
export const SKILL_RESOURCE_PATH = `${BASE}/skill/resource`
/** Configure custom skill scan directories. */
export const SKILL_ROOTS_PATH = `${BASE}/skill/roots`
/** Save one skill file. */
export const SKILL_SAVE_PATH = `${BASE}/skill/save`
/** Create one skill. */
export const SKILL_CREATE_PATH = `${BASE}/skill/create`
/** Delete one skill. */
export const SKILL_DELETE_PATH = `${BASE}/skill/delete`
/** Aggregated MCP tool metadata. */
export const MCP_TOOLS_PATH = `${BASE}/mcp/tools`
/** The Agent preset roster. */
export const PRESETS_PATH = `${BASE}/presets`
/** The per-preset visibility policy document. */
export const POLICY_PATH = `${BASE}/policy`
/** Non-MCP tools the Host registry exposes (plugins, presets, core). */
export const OTHER_TOOLS_PATH = `${BASE}/tools`
/** The variable collection. */
export const VARIABLES_PATH = `${BASE}/variables`
/** Create or update one variable. */
export const VARIABLE_SAVE_PATH = `${BASE}/variable/save`
/** Remove one variable. */
export const VARIABLE_DELETE_PATH = `${BASE}/variable/delete`
/** The issue report collection. */
export const ISSUES_PATH = `${BASE}/issues`
/** Change one issue's status from the human panel. */
export const ISSUE_STATUS_PATH = `${BASE}/issue/status`
/** Change many issue statuses in one write. */
export const ISSUE_STATUS_BATCH_PATH = `${BASE}/issue/status/batch`
/** Change one issue's severity from the human panel. */
export const ISSUE_SEVERITY_PATH = `${BASE}/issue/severity`
/** Change one issue's target kind from the human panel. */
export const ISSUE_KIND_PATH = `${BASE}/issue/kind`
/** Status counts for the panel tab badge. */
export const ISSUE_COUNTS_PATH = `${BASE}/issue/counts`
/** Read or replace the prompt template. */
export const ISSUE_SETTINGS_PATH = `${BASE}/issue/settings`
/** Save or clear one MCP virtual group's description. */
export const MCP_DESCRIPTION_PATH = `${BASE}/mcp/description`
/** Read or replace the description-generation prompt template. */
export const DESCRIPTION_SETTINGS_PATH = `${BASE}/description/settings`
/** Generate one description with the current default model. */
export const DESCRIPTION_GENERATE_PATH = `${BASE}/description/generate`
/** List configured, registered, and retained MCP servers. */
export const MCP_SERVERS_PATH = `${BASE}/mcp/servers`
/** Capture one stdio server's startup output. */
export const MCP_DIAGNOSE_PATH = `${BASE}/mcp/diagnose`
/** Read the retained connection-state timeline of the MCP fleet. */
export const MCP_STATUS_LOG_PATH = `${BASE}/mcp/status-log`
/** Read every DEV mark. */
export const DEV_TARGETS_PATH = `${BASE}/dev-targets`
/** Add or remove one DEV mark. */
export const DEV_TARGET_SET_PATH = `${BASE}/dev-target/set`
/** The tool-group collection. */
export const TOOL_GROUPS_PATH = `${BASE}/tool-groups`
/** Create or rename one tool group. */
export const TOOL_GROUP_SAVE_PATH = `${BASE}/tool-group/save`
/** Delete one tool group. */
export const TOOL_GROUP_DELETE_PATH = `${BASE}/tool-group/delete`
/** Move one tool to a group. */
export const TOOL_GROUP_ASSIGN_PATH = `${BASE}/tool-group/assign`
/** Delete or clear one or more persisted configuration issues. */
export const CONFIG_ISSUE_DELETE_PATH = `${BASE}/config-issue/delete`
/** List every user state document and its schema health. */
export const STATE_DOCUMENTS_PATH = `${BASE}/state-documents`
/** Export one state document with its raw text. */
export const STATE_DOCUMENT_EXPORT_PATH = `${BASE}/state-document/export`
/** Back up and reset one state document after explicit confirmation. */
export const STATE_DOCUMENT_RESET_PATH = `${BASE}/state-document/reset`
