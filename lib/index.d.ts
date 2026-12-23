import { IncomingMessage, ServerResponse } from 'node:http';

/** Built-in template used until the user saves their own. */
declare const DEFAULT_DESCRIPTION_PROMPT_TEMPLATE = "\u8BF7\u6839\u636E\u4E0B\u9762\u7684\u5DE5\u5177\u6E05\u5355\uFF0C\u5199\u4E00\u6BB5\u7B80\u6D01\u7684\u4E2D\u6587\u6982\u8FF0\uFF0C\u8BF4\u660E\u8FD9\u7EC4\u5DE5\u5177\u7684\u4E3B\u8981\u7528\u9014\u548C\u9002\u7528\u573A\u666F\u3002\n\n\u76EE\u6807\u540D\u79F0\uFF1A{{name}}\n\u5DE5\u5177\u6570\u91CF\uFF1A{{count}}\n\n\u5DE5\u5177\u6E05\u5355\uFF1A\n{{tools}}\n\n\u8981\u6C42\uFF1A\n1. \u53EA\u8F93\u51FA\u63CF\u8FF0\u6B63\u6587\uFF0C\u4E0D\u8981\u6807\u9898\u3001\u5F15\u53F7\u6216 Markdown \u4EE3\u7801\u5757\u3002\n2. \u7528 1-3 \u53E5\u8BDD\u8BF4\u660E\u8FD9\u7EC4\u5DE5\u5177\u80FD\u505A\u4EC0\u4E48\u3001\u4EC0\u4E48\u65F6\u5019\u4F7F\u7528\u3002\n3. \u4E0D\u8D85\u8FC7 500 \u4E2A\u5B57\u7B26\u3002\n4. \u4E0D\u8981\u7F16\u9020\u6E05\u5355\u91CC\u6CA1\u6709\u7684\u4FE1\u606F\u3002";
/** Hard cap, matching the Host-side validation. */
declare const MAX_DESCRIPTION_PROMPT_TEMPLATE = 20000;
/** One tool's description in the prompt; longer text is cut with an ellipsis. */
declare const MAX_DESCRIPTION_TOOL_CHARS = 1000;
/** Tools listed in one prompt; the remainder is summarized in one line. */
declare const MAX_DESCRIPTION_TOOLS = 200;
/** One tool line sent to the model. */
interface DescriptionToolLine {
    name: string;
    description: string;
}
/** Placeholder input for one generated description. */
interface DescriptionPromptInput {
    /** Group id or MCP server name. */
    name: string;
    tools: readonly DescriptionToolLine[];
}
/** One stored description-prompt document. */
interface DescriptionSettings {
    version: 1;
    promptTemplate: string;
}
/** Render the tool list block one line per tool. */
declare function renderDescriptionTools(tools: readonly DescriptionToolLine[]): string;
/**
 * Render the final prompt.
 * @param template - user template with `{{name}}`, `{{tools}}`, `{{count}}`.
 * @param input - target name and its tools.
 * @returns the prompt with every known placeholder replaced.
 */
declare function renderDescriptionPrompt(template: string, input: DescriptionPromptInput): string;
/**
 * Normalize one model-written description to the stored field rules.
 * @param text - raw model text.
 * @returns trimmed text and whether it had to be cut to the stored cap.
 */
declare function clampDescription(text: string): {
    text: string;
    truncated: boolean;
};

/** One directory the skill manager scans. */
interface SkillRootInfo {
    /** Stable key used when creating a skill into this root. */
    key: string;
    /** Display label resolved on the Host so every client locale sees one name. */
    label: string;
    /** Absolute directory path. */
    path: string;
    /** Whether the manager may write here. */
    writable: boolean;
    /** Whether the directory exists right now. */
    exists: boolean;
    /** True for a user-configured scan directory, not a built-in root. */
    custom?: boolean;
}
/** One file or directory shipped beside a SKILL.md. */
interface SkillResourceInfo {
    /** Display name (a directory keeps no trailing slash). */
    name: string;
    /** Path relative to the skill directory, using `/` separators. */
    path: string;
    bytes: number;
    /** Whether this entry is a directory. */
    directory: boolean;
}
/** One skill as a list row. */
interface SkillSummaryInfo {
    /** Frontmatter name, or the directory / file stem when the file is invalid. */
    name: string;
    description: string;
    whenToUse?: string;
    /** Absolute SKILL.md (or flat `.md`) path; absent for virtual runtime skills. */
    path?: string;
    /** Absolute skill directory, present for directory bundles. */
    dir?: string;
    /** Discovery source key (`user-dsh`, `user-agents`, `bundled`, …). */
    source: string;
    /** Human-readable source group. */
    sourceLabel: string;
    /** Owning scanned root key, absent for runtime-provided skills. */
    rootKey?: string;
    /** Whether the file may be edited or deleted. */
    writable: boolean;
    /** Whether the provider would accept this file as a skill. */
    valid: boolean;
    /** Why an invalid file is not loaded. */
    issue?: string;
    /** Whether the model catalog exposes it. */
    modelInvocable: boolean;
    /** Whether the human `/` command exposes it. */
    userInvocable: boolean;
    /** Instruction file size in bytes. */
    bytes: number;
    /** Files beside SKILL.md, not counting SKILL.md itself. */
    resources: SkillResourceInfo[];
}
/** A skill with its complete instruction file. */
interface SkillDocumentInfo extends SkillSummaryInfo {
    /** Full file content as stored. */
    content: string;
    /** Instruction body after the frontmatter, leading blank lines stripped. */
    body: string;
}
/** One persisted configuration row that no longer binds, or cannot be judged. */
interface ConfigIssue {
    /** Which page owns the rule. */
    source: 'mcp' | 'skill' | 'tool-group';
    /** `invalid` is removable; `unknown` is read-only (tool assignments may still be cleared). */
    kind: 'invalid' | 'unknown';
    /** The owning group, server, or skill key. */
    owner: string;
    /** The configured target name (a tool name, or the same key for a whole-owner rule). */
    name: string;
    /** Short user-facing explanation. */
    detail?: string;
}
/** `GET /dsh-tool-manage/skills` answer. */
interface SkillListResult {
    roots: SkillRootInfo[];
    skills: SkillSummaryInfo[];
    /** Non-fatal discovery problems (unreadable roots, provider failures). */
    warnings: string[];
    /** False when a source was unreadable, so missing skill rules are `unknown`, never `invalid`. */
    complete: boolean;
    /** Persisted skill-injection rules whose target no longer binds. */
    issues: ConfigIssue[];
}
/** Fields the form editor may change while preserving unknown frontmatter. */
interface SkillFieldsInput {
    /** Frontmatter skill name; the UI only edits it for files that never loaded. */
    name: string;
    description: string;
    whenToUse: string;
    disableModelInvocation: boolean;
    userInvocable: boolean;
}
/** `POST /dsh-tool-manage/skill/save` request. */
interface SkillSaveRequest {
    path: string;
    /** Form-mode edit: rewrite only these fields plus the body. */
    fields?: SkillFieldsInput;
    body?: string;
    /** Raw-mode edit: replace the whole file after validating the envelope. */
    content?: string;
}
/** `POST /dsh-tool-manage/skill/create` request. */
interface SkillCreateRequest {
    rootKey: string;
    name: string;
    description: string;
    whenToUse?: string;
    body?: string;
    disableModelInvocation?: boolean;
    userInvocable?: boolean;
}

/** One MCP tool as the host registry exposes it. */
interface McpToolInfo {
    /** Raw tool name without the `mcp__<server>__` prefix. */
    name: string;
    description: string;
    parameters: Record<string, unknown>;
}
/** `GET /dsh-tool-manage/mcp/tools` answer, grouped by server key. */
interface McpToolsResult {
    servers: Record<string, McpToolInfo[]>;
}
/** MCP transports the manager supports. */
type McpTransport = 'stdio' | 'streamable-http';
/** Reconnect policy carried by every managed entry. */
interface McpReconnectConfig {
    enabled: boolean;
    initialDelayMs: number;
    maxDelayMs: number;
    maxAttempts: number;
}
/** One managed MCP server entry, mirroring `dsh-mcp-manager`'s resolved shape. */
interface McpServerEntry {
    transport: McpTransport;
    command: string;
    args: string[];
    env: Record<string, string>;
    cwd: string;
    url: string;
    headers: Record<string, string>;
    enabled: boolean;
    toolCallTimeoutMs?: number;
    startupTimeoutMs: number;
    closeTimeoutMs?: number;
    reconnect: McpReconnectConfig;
    /** Whether the server's tools join every list eagerly or load on demand. */
    toolLoading?: 'eager' | 'on-demand';
    /** OAuth settings owned by the MCP client host; preserved across panel saves. */
    oauth?: Record<string, unknown>;
}
/** The complete configured server map stored in the `mcp-manager` row. */
type McpServerMap = Record<string, McpServerEntry>;
/** One connection-state transition the panel kept, so a slow or looping connect can be explained. */
interface McpStatusEvent {
    /** Epoch milliseconds when the Host recorded the transition. */
    at: number;
    state: string;
    /** Consecutive failed attempts for `connecting`/`reconnecting`. */
    attempt?: number;
    toolCount?: number;
    lastError?: string;
    reason?: string;
}
/** One captured stream of a diagnostic run. */
interface McpDiagnoseStream {
    /** Captured text, redacted and bounded; the tail when `truncated`. */
    text: string;
    /** Whole-stream bytes observed, including text dropped from the front. */
    bytes: number;
    /** Whether the in-memory cap dropped the head of the stream. */
    truncated: boolean;
}
/** One diagnostic capture: the configured stdio command run with both channels collected. */
interface McpDiagnoseResult {
    name: string;
    /** The argv actually spawned, redacted. */
    commandLine: string;
    cwd: string;
    /** Environment keys passed on top of the Host's scrubbed base; values never leave the Host. */
    envKeys: string[];
    /** Credential template names referenced by the entry. */
    credentials: string[];
    /** Credential templates that did not resolve; their placeholder stayed in place. */
    missingCredentials: string[];
    /** Capture window in milliseconds. */
    windowMs: number;
    durationMs: number;
    /** True when the process was still running at the end of the window and got terminated. */
    timedOut: boolean;
    exitCode: number | null;
    signal: string | null;
    stdout: McpDiagnoseStream;
    stderr: McpDiagnoseStream;
    /** Facts worth acting on, in reading order. */
    notes: string[];
    /** Spawn failure text when the command never started. */
    error?: string;
}

/**
 * Protection rules for the tool manager.
 *
 * The document is shipped inside the package, not edited by the user. It fixes
 * the invariants the panel must not offer to change: which groups and tools
 * are read-only, which injection mode they have, and the `run_code` reservation.
 * A missing or malformed document is a real error, never a silent fallback.
 */
/** How protection may influence a target's injection. */
type ProtectionInjection = 'configurable' | 'always' | 'never';
/** One capability the protection document may lock. */
type ProtectionLock = 'rename' | 'delete' | 'groupTest' | 'group' | 'toolTest' | 'config';
/** The group section of the protection document. */
interface ProtectionGroupRule {
    /** Capabilities the panel must not offer. */
    locked: ProtectionLock[];
    /** Whether the group's injection is editable, forced on, or forced off. */
    injection: ProtectionInjection;
}
/** The tool section of the protection document. */
interface ProtectionToolRule {
    /** Fixed group; overrides any stored assignment. */
    group?: string;
    /** Capabilities the panel must not offer. */
    locked: ProtectionLock[];
    /** Whether the tool's injection is editable, forced on, or forced off. */
    injection: ProtectionInjection;
}
/** The complete, validated protection document. */
interface ProtectionConfig {
    version: 1;
    groups: Record<string, ProtectionGroupRule>;
    tools: Record<string, ProtectionToolRule>;
    /**
     * Tool rules keyed by the logical tool name under this plugin's own MCP
     * server. The Host expands each key to the actual public name at runtime;
     * package files never need to know which server-name fallback won.
     */
    serverTools?: Record<string, ProtectionToolRule>;
}
/** Why the protection document could not be used, plus its path. */
interface ProtectionStatusInfo {
    error?: string;
    path?: string;
}
/**
 * Validate and copy one protection document.
 * Unknown lock entries are ignored; unknown top-level keys are ignored.
 */
declare function normalizeProtection(input: unknown): ProtectionConfig;

/** Tool-side visibility: fully visible, hidden but loadable on demand, or off. */
type InjectionVisibility = 'visible' | 'on-demand' | 'off';
/** One tool-side injection rule: a default plus per-preset overrides. */
interface McpInjectionRule {
    /** Used when a preset has no explicit entry. */
    default: InjectionVisibility;
    /** Explicit overrides; an absent key follows `default`. */
    presets: Record<string, InjectionVisibility>;
}
/** One Skill injection rule; Skills stay a boolean switch. */
interface SkillInjectionRule {
    /** Used when a preset has no explicit entry. */
    default: boolean;
    /** Explicit overrides; an absent key follows `default`. */
    presets: Record<string, boolean>;
}
/**
 * Injection policy, stored by the Host beside the profile.
 *
 * Version 7 uses three-state visibility for MCP servers and tool groups;
 * Skills keep the boolean injection rule.
 */
interface InjectionPolicy {
    version: 7;
    /** Per-MCP-server visibility across Agent presets. */
    mcp: Record<string, McpInjectionRule>;
    /** Per-skill injection across Agent presets, keyed by skill name. */
    skillInjection: Record<string, SkillInjectionRule>;
    /** Per-tool-group visibility across Agent presets, keyed by group id. */
    toolGroups: Record<string, McpInjectionRule>;
    /**
     * Optional per-server text glyphs. A missing key falls back to the server's
     * first character; values may be one or two letters or an emoji.
     */
    icons: Record<string, string>;
}
/** Health of one versioned state document, for the panel's unsupported-version path. */
interface StateDocumentInfo {
    /** Stable document id used by the export/reset routes. */
    id: string;
    /** File name under the plugin state directory. */
    file: string;
    /** Current schema version this build writes. */
    currentVersion: number;
    /** Oldest schema version this build can still read and migrate. */
    minVersion: number;
    /** `ok` when readable (possibly migrated), otherwise unsupported or corrupt. */
    status: 'ok' | 'unsupported' | 'corrupt';
    /** Version found on disk, when parseable. */
    foundVersion?: unknown;
    /** Human-readable reason for a degraded document. */
    reason?: string;
    /** Raw file text, present only when the file was read. */
    raw?: string;
}
/** `GET /dsh-tool-manage/state-documents` answer. */
interface StateDocumentsResult {
    documents: StateDocumentInfo[];
}
/** One Agent preset the policy editor can target. */
interface AgentPresetInfo {
    id: string;
    name?: string;
    description?: string;
    isDefault?: boolean;
}
/** Load state of the injection policy file, present only when it was unreadable. */
interface PolicyStatusInfo {
    /** Why the stored document could not be loaded; the policy is empty until saved. */
    error?: string;
    /** Where the unreadable document was moved, when isolation succeeded. */
    backupPath?: string;
    /** True when the document could not be isolated, so the Host refuses to save over it. */
    writeBlocked?: boolean;
}
/** The effective protection state of one tool. */
interface OtherToolProtectionInfo {
    /** Effective group after protection overrides. */
    group: string;
    /** Tool-level locks; group locks that apply to a tool are merged in. */
    locked: ProtectionLock[];
    /** Effective injection mode: tool rule, else group rule, else configurable. */
    injection: ProtectionInjection;
}
/** One tool the Host registry exposes outside the MCP namespace. */
interface OtherToolInfo {
    /** Public tool name exactly as the model sees it. */
    name: string;
    description: string;
    /** JSON Schema for the arguments. */
    parameters: Record<string, unknown>;
    /** Whether the Host global registry defines it, independent of any preset. */
    global: boolean;
    /** Presets whose live Agents can see it; empty without a live Agent. */
    presets: string[];
    /** Effective group id. */
    group: string;
    /** Effective protection state, absent only for an unenriched legacy answer. */
    protection?: OtherToolProtectionInfo;
    /** False when the Host cannot compile a deny for this tool (e.g. `run_code`, fallback mode). */
    enforceable?: boolean;
}
/** One group as the Other page renders it. */
interface ToolGroupInfo {
    id: string;
    /** Host-provided name; the panel localizes the built-in `default` label. */
    name: string;
    /** Optional description used by the panel and the hidden-group prompt. */
    description?: string;
    /** True for the virtual `default` group. */
    builtin: boolean;
    /** Current member names, resolved from assignments and protection overrides. */
    members: string[];
    /** Stored injection rule, or the implicit allow-all rule. */
    injection: McpInjectionRule;
    /** Capabilities the panel must not offer. */
    locked: ProtectionLock[];
    /** How the group's injection may be edited. */
    injectionMode: ProtectionInjection;
    /** True when the group cannot be deleted (built-in or protected). */
    protected: boolean;
}

/** Who is asking for a variable: the human at the panel, or the model. */
type VariableActor = 'human' | 'ai';
/** What the model may do with one variable; the human panel always has all three. */
interface VariablePermissions {
    /** Whether the value may be read; while false the wire carries a mask instead. */
    read: boolean;
    /** Whether the label, description, or value may be changed. */
    write: boolean;
    /** Whether the variable may be removed. */
    delete: boolean;
}
/** Who created the variable. */
type VariableSource = 'plugin' | 'manual' | 'ai';
/** One variable as a list row, already filtered for the asking actor. */
interface VariableSummaryInfo {
    /** POSIX-style name; also the `{{name}}` token and the credential reference. */
    name: string;
    label: string;
    description: string;
    source: VariableSource;
    /** Whether the credential store currently holds a value. */
    configured: boolean;
    /**
     * Why `configured` has its value: the store answered that no value exists
     * (`missing`), or the store itself could not be read (`unavailable`).
     */
    credential: 'present' | 'missing' | 'unavailable';
    /** Provider-masked preview, safe for every actor. */
    masked: string;
    /** The value, only when the asking actor may read it. */
    value?: string;
    /** The model's permissions, so the human panel can show and change them. */
    permissions: VariablePermissions;
    /** The asking actor's own effective permissions; a human always has all three. */
    can: VariablePermissions;
    createdAt: string;
    updatedAt: string;
}
/** `POST /dsh-tool-manage/variable/save` request. */
interface VariableSaveRequest {
    /** The variable's name; a new name creates a variable, an existing one edits it. */
    name: string;
    label?: string;
    description?: string;
    /** New value; absent leaves the stored value alone, an empty string clears it. */
    value?: string;
    /** The model's permissions; only the human panel may change them. */
    permissions?: Partial<VariablePermissions>;
}

/** One step migrates a document from `from` to `from + 1`. */
type SchemaMigration = (document: Record<string, unknown>) => Record<string, unknown>;
/** Migration chain plus validation for one state document type. */
interface VersionedCodec<T> {
    /** Oldest readable schema version. */
    minVersion: number;
    /** Version this build writes. */
    currentVersion: number;
    /** Read the version field; absent fields may default per document. */
    versionOf(document: Record<string, unknown>): unknown;
    /** Ordered migration steps keyed by the source version. */
    steps: Record<number, SchemaMigration>;
    /** Validate and normalize a document already at `currentVersion`. */
    normalize(document: Record<string, unknown>): T;
}
/** Result of decoding one parsed state document. */
type DecodeResult<T> = {
    ok: true;
    value: T;
    fromVersion: number;
    migrated: boolean;
} | {
    ok: false;
    kind: 'unsupported';
    foundVersion: unknown;
    minVersion: number;
    currentVersion: number;
    message: string;
} | {
    ok: false;
    kind: 'corrupt';
    message: string;
};
/** Result of reading one state file from disk. */
type FileReadResult<T> = {
    ok: true;
    value: T;
    fromVersion: number;
    migrated: boolean;
    missing: boolean;
} | Extract<DecodeResult<T>, {
    ok: false;
}>;
/** Whether an error is a missing file. */
declare function isNotFound(error: unknown): boolean;
/** One message without a stack. */
declare function errorMessage(error: unknown): string;
/** Format the user-facing unsupported-version explanation. */
declare function unsupportedMessage(fileName: string, found: unknown, minVersion: number, currentVersion: number): string;
/** Decode one already-parsed document through the codec's chain. */
declare function decodeVersionedDocument<T>(input: unknown, codec: VersionedCodec<T>): DecodeResult<T>;
/** Parse JSON text and decode it. JSON syntax errors are `corrupt`. */
declare function decodeVersionedText<T>(text: string, codec: VersionedCodec<T>): DecodeResult<T>;
/** Read one versioned file asynchronously; a missing file yields `missing`. */
declare function readVersionedFile<T>(path: string, codec: VersionedCodec<T>, empty: () => T): Promise<FileReadResult<T>>;
/** Read one versioned file synchronously; a missing file yields `missing`. */
declare function readVersionedFileSync<T>(path: string, codec: VersionedCodec<T>, empty: () => T): FileReadResult<T>;
/** A shared empty codec for documents with no historical versions yet. */
declare function identitySteps(currentVersion: number): Record<number, SchemaMigration>;

/**
 * Read DSH's tool registry across both service generations.
 *
 * DSH 0.2 exposes `definitions(scope)` and a private `view(scope)`; DSH 0.3
 * replaced them with `visible(scope)`, `names(scope)` and `getAll(scope)`.
 * Callers only need model-facing definitions, restrictable names and whether
 * one tool can see another, so this adapter normalises those three reads.
 *
 * All scopes are the Agent object (or undefined for the unscoped view), not
 * `agent.ctx`: DSH keys its per-Agent layers by the Agent itself.
 */
/** One model-facing tool definition, reduced to what this plugin reads. */
interface ToolDefinitionLike {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
}
/** The structural tool registry face; every member is optional. */
interface ToolRegistryFace {
    definitions?(scope?: unknown): readonly unknown[];
    view?(scope?: unknown): unknown;
    visible?(scope?: unknown): unknown;
    names?(scope?: unknown): unknown;
    getAll?(scope?: unknown): readonly unknown[];
    get?(name: string, scope?: unknown): unknown;
    restrict?(filter: {
        allow?: readonly string[];
        deny?: readonly string[];
    }): () => void;
}
/** Read the visible definitions for one scope from either service generation. */
declare function toolDefinitions(tools: unknown, scope?: unknown): readonly ToolDefinitionLike[];
/** Read the names a scope may restrict, pre-restriction; undefined when unavailable. */
declare function restrictableToolNames(tools: unknown, scope?: unknown): readonly string[] | undefined;
/** Whether one tool name is visible to a scope. */
declare function hasVisibleTool(tools: unknown, name: string, scope?: unknown): boolean;

/** The one policy document version this build writes. */
declare const POLICY_VERSION = 7;
/** Oldest policy version readable through the migration chain. */
declare const POLICY_MIN_VERSION = 1;
/** The skill surface one Agent exposes to the mask. */
interface PolicySkill {
    name: string;
    description: string;
    invocation?: {
        modelInvocable?: boolean;
    };
}
/** The Agent surface the policy reads and narrows. */
interface PolicyAgent {
    id: string;
    session: {
        header: {
            agentPreset?: string;
        };
    };
    ctx: {
        tools?: ToolRegistryFace;
        skills?: {
            list(options: {
                scope?: unknown;
                cwd?: string;
            }): Promise<readonly PolicySkill[]>;
            register(skill: {
                name: string;
                description: string;
                content: string;
                source: string;
                invocation: {
                    modelInvocable: boolean;
                    userInvocable: boolean;
                };
            }): () => void;
        };
    };
}
/** Resolve the policy file under `$DSH_HOME`. */
declare function policyPath(environment?: NodeJS.ProcessEnv, home?: string): string;
/** A document with no narrowing: every preset sees everything. */
declare function emptyPolicy(): InjectionPolicy;
/** Migration codec for the policy document. */
declare const POLICY_CODEC: VersionedCodec<InjectionPolicy>;
/** Validate and copy a whole policy document, accepting every shipped version. */
declare function normalizePolicy(input: unknown): InjectionPolicy;

/**
 * Session-level tool visibility state.
 *
 * The stored document is sparse: it records only explicit unlocks. Hidden is
 * the default produced by the existing policy layers; an unlocked group or
 * tool overrides a group-policy hide for the current session unless protection
 * forbids it.
 */

/** Version this build writes. */
declare const SESSION_VISIBILITY_VERSION = 1;
/** Bound one session's explicit unlock lists. */
declare const MAX_SESSION_TOOL_ENTRIES = 200;
/** MCP server groups are namespaced because server names allow mixed case and underscores. */
declare const MCP_GROUP_PREFIX = "mcp:";
/** The session group id for one MCP server. */
declare function mcpGroupId(server: string): string;
/** Whether an id is an MCP server group id. */
declare function isMcpGroupId(value: string): boolean;
/** Whether an id is a valid session unlock group: a tool group or an MCP server group. */
declare function isSessionGroupId(value: string): boolean;
/** The canonical session-level unlock state. */
interface SessionVisibilityState {
    version: 1;
    unlockedGroups: string[];
    unlockedTools: string[];
}
/** The subset the deny compiler needs from one session. */
interface SessionToolUnlock {
    unlockedGroups?: readonly string[];
    unlockedTools?: readonly string[];
}
/** A document with no unlocks. */
declare function emptySessionVisibilityState(): SessionVisibilityState;
/** Validate and copy one stored session file. Structural damage throws. */
declare function normalizeSessionVisibilityState(input: unknown): SessionVisibilityState;
/** One on-demand hidden group in the session catalog. */
interface SessionCatalogGroup {
    id: string;
    name: string;
    description?: string;
    /** Hidden tools still loadable in this group. */
    toolCount: number;
}
interface SessionCatalogResult {
    groups: SessionCatalogGroup[];
}
/** One tool row in a group browse result. */
interface SessionBrowseTool {
    name: string;
    description: string;
    descriptionTruncated?: boolean;
    visible: boolean;
}
interface SessionGroupBrowseResult {
    groupId: string;
    name: string;
    description?: string;
    visibility: InjectionVisibility;
    tools: SessionBrowseTool[];
}
interface SessionLoadGroupResult {
    groupId: string;
    unlockedGroups: string[];
    alreadyVisible?: boolean;
}
interface SessionLoadToolResult {
    tool: string;
    unlockedTools: string[];
    alreadyVisible?: boolean;
}

/**
 * Deny compilation for MCP servers, tool groups, and skills.
 */

/** Extra inputs for the per-Agent deny compilation. */
interface CompileToolDenyOptions {
    /** Effective group for a non-MCP tool; return undefined for MCP/skill dispatchers. */
    groupOf?: (tool: string) => string | undefined;
    /** Protection document; absent when it failed to load (the caller refuses to apply). */
    protection?: ProtectionConfig;
    /** Explicit unlocks for one session; overrides group-policy hides but not protection. */
    session?: SessionToolUnlock;
    /**
     * Resolve the actual server owning an MCP tool. The controller passes this
     * from the host's known server names so a server such as `a__b` is not
     * attributed to policy rule `a`; absent callers fall back to policy keys.
     */
    mcpServerOf?: (toolName: string) => string | undefined;
}
/**
 * Compute the tool names one preset must not see.
 *
 * Priority: tool-level protection > group-level protection > group policy rule
 * > session unlock > default allow. MCP server rules still apply to tools
 * outside groups. The reserved `run_code` and this plugin's own tools carry
 * `injection: "always"` in the protection document, so they never rely on
 * name-based exemptions in this compiler.
 */
declare function compileToolDeny(policy: InjectionPolicy, presetId: string | undefined, toolNames: readonly string[], options?: CompileToolDenyOptions): string[];
/** One skill the policy hides: enough to shadow it in the Agent's catalog. */
interface HiddenSkill {
    name: string;
    description: string;
    source: string;
    modelInvocable: boolean;
}
/**
 * Compute the skills one preset must keep out of its model catalog. Every
 * visible name participates, including a skill this controller already
 * shadowed: excluding shadows would flip the desired set on every re-apply and
 * loop through `skills/change`.
 */
declare function compileSkillHides(policy: InjectionPolicy, presetId: string | undefined, skills: readonly PolicySkill[]): HiddenSkill[];

/** The Host services the policy uses. */
interface PolicyHost {
    on(event: string, listener: (...args: unknown[]) => void): () => void;
    get(name: string): unknown;
    logger?: {
        warn(message: string): void;
    };
}
/** Live narrowing of the tool registry and skill catalog, one set per Agent. */
declare class McpPolicyController {
    private readonly host;
    private readonly path;
    private policy;
    private readonly toolMasks;
    private readonly toolSignatures;
    private readonly observedTools;
    private readonly skillMasks;
    private readonly skillSignatures;
    private timer;
    private defaultId;
    private loadError;
    private backupPath;
    private writeBlocked;
    private protectionConfig;
    private protectionStatus;
    private groupOfTool;
    private denyModeValue;
    private sessionState;
    private readonly applyErrors;
    constructor(host: PolicyHost, path: string);
    /** Load the document and start watching agents, presets, tools, and skills. */
    start(): Promise<void>;
    /**
     * Load the stored document, distinguishing a first run from a broken file.
     * A broken file is moved aside and reported; the in-memory policy stays empty
     * so a later save cannot silently replace the user's rules without a backup.
     * When the file cannot even be moved, saves are refused instead.
     */
    private load;
    /** Preserve one unreadable policy file and publish the degraded state. */
    private quarantine;
    /** Install the group/protection view used by the deny compiler and reapply. */
    setToolContext(input: {
        protection: ProtectionConfig | undefined;
        protectionStatus: ProtectionStatusInfo;
        groupOf: (tool: string) => string | undefined;
        denyMode: 'restrictable' | 'global';
    }): void;
    /** Install the per-session unlock lookup used while compiling live Agents. */
    setSessionStateProvider(provider: ((sessionId: string) => SessionToolUnlock | undefined) | undefined): void;
    /** Recompile every live Agent after a group or protection-affecting write. */
    reapply(): void;
    /** Whether deny uses the per-Agent restrictable set or the global fallback. */
    denyMode(): 'restrictable' | 'global';
    /**
     * Model-facing definitions observed before this controller's masks were
     * installed. DSH hides restricted tools from getAll(), so this catalog keeps
     * the metadata needed to describe hidden tools to the model.
     */
    observedToolDefinitions(): readonly ToolDefinitionLike[];
    /** The first current per-Agent apply failure, if any. */
    applyError(): string | undefined;
    private setApplyError;
    private clearApplyError;
    /** The current document, for the panel and the Agent tools. */
    current(): InjectionPolicy;
    /** Load state when the stored document could not be used as-is. */
    status(): PolicyStatusInfo;
    /** Persist a complete document and re-apply it to every live Agent. */
    save(input: unknown): Promise<InjectionPolicy>;
    /** Reload from disk after an external reset; clears degraded state first. */
    reload(): Promise<void>;
    /** Back up the existing document and write an empty current-version policy. */
    reset(): Promise<InjectionPolicy>;
    /** Stop the debounce timer (the Host owns the rest through effect scopes). */
    dispose(): void;
    private schedule;
    private agentById;
    /**
     * The preset the Agent currently runs under. A Session's creation header is
     * only the initial fact: a switch writes `agent-preset/selected`, which the
     * presets registry projects. Read that projection first.
     */
    private presetOf;
    private globalToolNames;
    /** Resolve one Agent's MCP tools against the server names this Host knows now. */
    private mcpServerResolver;
    private applyAll;
    private applyAgent;
    private applyTools;
    private applySkills;
    private release;
    private releaseTools;
    private releaseSkills;
}

/** One HTTP route registered on the Host web server. */
interface WebRoute {
    kind: 'exact';
    path: string;
    /** Admission policy owned by the web server; `required` demands the browser token. */
    auth?: 'anonymous' | 'required' | 'deny';
    handler(req: IncomingMessage, res: ServerResponse): void | Promise<void>;
}
/** Services the plugin reaches through `ctx.inject([...])`. */
interface ChildContext {
    effect(callback: () => void | (() => void), name?: string): void;
    webServer: {
        register(route: WebRoute): () => void;
    };
    /** Present when the plugin injected the `mcpManager` service. */
    mcpManager?: McpManagerFace;
    /** Present when the plugin injected the `systemPrompt` service. */
    systemPrompt?: PromptContextLike;
    /** Present when the plugin injected the `sessionQuery` service. */
    sessionQuery?: SessionQueryLike;
}
/** One server a plugin contributes to the MCP manager for its own lifetime. */
interface McpManagerRegistrationEntry {
    transport: 'stdio' | 'streamable-http';
    command?: string;
    args?: string[];
    env?: Record<string, string>;
    cwd?: string;
    url?: string;
    headers?: Record<string, string>;
    toolCallTimeoutMs?: number;
    startupTimeoutMs?: number;
    closeTimeoutMs?: number;
    reconnect?: Record<string, unknown>;
    toolLoading?: 'eager' | 'on-demand';
}
/** The MCP manager surface the plugin uses to publish its own server. */
interface McpManagerFace {
    register(name: string, entry: McpManagerRegistrationEntry): () => void;
}
/** Minimal dynamic prompt context shape used by the session visibility prompt. */
interface PromptContextLike {
    context(input: {
        name: string;
        order: number;
        text: string | ((context: {
            agent?: unknown;
            session?: {
                id?: string;
            };
        }) => string);
        interpolate?: boolean;
        required?: boolean;
    }): () => void;
}
/** Minimal session query shape used for orphan sidecar reconciliation. */
interface SessionQueryLike {
    listSessions?(signal?: AbortSignal): Promise<readonly {
        header?: {
            id?: unknown;
        };
    }[]>;
}
/** The Cordis plugin context surface this Host half uses. */
interface HostContext {
    effect(callback: () => void | (() => void), name?: string): void;
    get(name: string): unknown;
    inject(names: string[], callback: (child: ChildContext) => void): void;
    on(event: string, listener: (...args: unknown[]) => void): () => void;
    logger?: {
        warn(message: string): void;
    };
    agents?: {
        list(): readonly PolicyAgent[];
    };
    tools?: ToolRegistryFace;
    skills?: {
        list(options: {
            scope?: unknown;
            cwd?: string;
        }): Promise<readonly {
            name: string;
            description: string;
            invocation?: {
                modelInvocable?: boolean;
            };
        }[]>;
    };
    agentPresets?: {
        list(): Promise<AgentPresetInfo[]>;
        readonly defaultId?: string;
        acquireScope?(id?: string): Promise<{
            key: unknown;
            [Symbol.asyncDispose]?(): Promise<void>;
        }>;
    };
}

/**
 * Skill file envelope handling.
 *
 * A skill file is YAML frontmatter plus a Markdown body. The manager edits a
 * handful of routing fields, so it parses the small scalar subset those fields
 * use and rewrites only the keys it owns; unrelated frontmatter (metadata,
 * license, unknown plugin keys) survives a form save byte-for-byte.
 *
 * This module is deliberately dependency-free: the browser-side tests import
 * the built artifact, and the Host half must not pull a YAML package into the
 * plugin bundle just to read four keys.
 */

/** Parsed view of one skill file. */
interface ParsedSkillDocument {
    name: string;
    description: string;
    whenToUse?: string;
    disableModelInvocation: boolean;
    userInvocable: boolean;
    body: string;
    valid: boolean;
    issue?: string;
}
/** A frontmatter document split at its closing delimiter. */
interface SplitDocument {
    yamlLines: string[];
    body: string;
}
/**
 * Split a skill file into its frontmatter lines and body.
 * @param raw - complete file text.
 * @returns the split document, or undefined when the envelope is absent.
 */
declare function splitDocument(raw: string): SplitDocument | undefined;
/** Parse the top-level scalar entries used by the form editor. */
declare function parseYamlScalars(lines: readonly string[]): Record<string, unknown>;
/**
 * Parse a complete skill file into the view the manager renders.
 * @param raw - file text.
 * @param fallbackName - directory or file stem used when the frontmatter lacks a name.
 * @returns parsed fields plus a validity verdict the manager surfaces instead of hiding bad files.
 */
declare function parseSkillDocument(raw: string, fallbackName: string): ParsedSkillDocument;
/**
 * Rewrite the manager-owned frontmatter fields and the body.
 *
 * Unknown keys and their indented blocks survive; an owned key that becomes
 * empty is removed, which keeps files in the shape the provider documents.
 * @param raw - current file text.
 * @param fields - form values.
 * @param body - new Markdown body.
 * @returns complete replacement file text.
 */
declare function applySkillFields(raw: string, fields: SkillFieldsInput, body: string): string;
/** Build a canonical skill file from scratch. */
declare function createSkillContent(input: SkillFieldsInput & {
    body: string;
}): string;

/** The skill registry face this plugin reads; declared locally to stay runtime-free. */
interface SkillRegistryFace {
    list(options?: {
        cwd?: string;
        signal?: AbortSignal;
    }): Promise<readonly RuntimeSkillSummary[]>;
    get?(name: string, options?: {
        cwd?: string;
        signal?: AbortSignal;
    }): Promise<RuntimeSkillDefinition | undefined>;
}
/** One runtime skill summary, matching `@deepseek-ai/dsh-skill`'s public shape. */
interface RuntimeSkillSummary {
    name: string;
    description: string;
    whenToUse?: string;
    path?: string;
    source: string;
    provider: string;
    invocation: {
        modelInvocable: boolean;
        userInvocable: boolean;
    };
}
/** One runtime skill with its loaded instruction body, matching the registry's `get()`. */
interface RuntimeSkillDefinition extends RuntimeSkillSummary {
    content: string;
}
/** Where the manager looks for skills, in display order. */
declare function defaultSkillRoots(environment?: NodeJS.ProcessEnv, home?: string): SkillRootInfo[];
/** Build a summary from one instruction file plus its owning root. */
declare function summarizeSkillFile(filePath: string, root: SkillRootInfo, fallbackName: string, directory?: string): Promise<SkillSummaryInfo>;
/** Whether `candidate` is inside `root` (both already resolved). */
declare function isInside(root: string, candidate: string): boolean;
/**
 * List every skill found in the writable roots, without merging runtime
 * providers. The skill tools address files, so they need this projection even
 * when a runtime provider would shadow a same-name file in the panel list.
 */
declare function listLocalSkills(roots?: SkillRootInfo[]): Promise<SkillListResult>;
/**
 * List every skill the manager can show.
 * @param registry - the runtime skill registry when the Host composition provides one.
 */
declare function listSkills(registry: SkillRegistryFace | undefined, roots?: SkillRootInfo[]): Promise<SkillListResult>;

/** Read one skill file, including its complete content. */
declare function readSkillDocument(registry: SkillRegistryFace | undefined, path: string, roots?: SkillRootInfo[]): Promise<SkillDocumentInfo>;
/** Read one runtime skill (including path-less virtual skills) by its registry name. */
declare function readRuntimeSkillDocument(registry: SkillRegistryFace | undefined, name: string): Promise<SkillDocumentInfo>;
/**
 * Save one skill file in form mode or raw mode.
 * @param registry - runtime registry for read-back.
 * @param request - path plus either form fields or complete content.
 */
declare function saveSkillDocument(registry: SkillRegistryFace | undefined, request: SkillSaveRequest, roots?: SkillRootInfo[]): Promise<SkillDocumentInfo>;
/** Create a directory-bundle skill in one writable root. */
declare function createSkillDocument(registry: SkillRegistryFace | undefined, request: SkillCreateRequest, roots?: SkillRootInfo[]): Promise<SkillDocumentInfo>;
/** Delete a skill directory bundle or flat skill file. */
declare function deleteSkillDocument(path: string, roots?: SkillRootInfo[]): Promise<void>;

/**
 * Minimal model-facing tool scaffolding for the Host half.
 *
 * The plugin ships no `@deepseek-ai/*` runtime import: a profile install
 * resolves the plugin from the profile directory, where the Harness packages
 * are not necessarily visible. These definitions therefore speak the registry's
 * plain `ToolDefinition` shape directly. The helpers only narrow arguments and
 * render canonical JSON; the registry and the executor pipeline own the rest.
 */
/** One model-facing text block. */
interface ToolTextBlock {
    type: 'text';
    text: string;
}
/** The execution facts the tool bodies use. */
interface ToolRunContextFace {
    /** Caller-owned cancellation. */
    signal: AbortSignal;
    /** The Agent on whose behalf the call runs, when the executor supplies one. */
    agent?: unknown;
}
/** The subset of `ToolDefinition` this plugin builds. */
interface ToolDefinitionFace {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
    output: {
        schema: Record<string, unknown>;
        render(args: unknown, value: unknown): ToolTextBlock[];
    };
    execute(args: unknown, exec: ToolRunContextFace): Promise<unknown>;
}
/** A tool failure with a stable machine-readable code. */
declare class ToolError extends Error {
    /** Stable code the caller can branch on. */
    readonly code: string;
    constructor(code: string, message: string);
}

/**
 * Bind one MCP session tool call to the Agent that initiated it.
 *
 * DSH's MCP client sends only the tool name and arguments over HTTP; it does
 * not carry the calling Agent. A `tools/execute` wrapper around this plugin's
 * own session tool serializes those calls and records `exec.agent.id` while
 * the nested MCP request reaches our in-Host server.
 */

/** The current session of a nested management tool call. */
declare class SessionCallContext {
    private active;
    private queue;
    /** The session id recorded for the in-flight management call, if any. */
    current(): string | undefined;
    /** Serialize one call and hold its session while the nested call runs. */
    run<T>(sessionId: string, task: () => Promise<T>): Promise<T>;
}
/**
 * Attach the execute wrapper for one dynamic tool name.
 * Only calls to this plugin's own session tool are serialized; every other
 * tool call passes straight through.
 */
declare function attachSessionCallContext(ctx: HostContext, context: SessionCallContext, toolName: () => string | undefined): void;

/**
 * Shared constants, shapes, and text helpers for session visibility.
 */
/** Code points kept from a tool or group description in compact output. */
declare const MAX_COMPACT_DESCRIPTION = 200;
/** The Agent shape visibility calculations need. */
interface VisibilityAgent {
    id: string;
    session?: {
        header?: {
            agentPreset?: string;
        };
    };
    ctx?: {
        tools?: unknown;
    };
}
/** Truncate text to a code-point budget, adding an ellipsis when shortened. */
declare function truncateDescription(text: string, max?: number): {
    text: string;
    truncated: boolean;
};

/** One stored custom group. */
interface ToolGroupRecord {
    name: string;
    description?: string;
    createdAt: string;
    updatedAt: string;
}
/** The complete stored document. */
interface ToolGroupDocument {
    version: 1;
    groups: Record<string, ToolGroupRecord>;
    assignments: Record<string, string>;
    /** Optional description for the virtual `default` group. */
    defaultDescription?: string;
    /** Optional descriptions for virtual MCP groups, keyed by MCP server name. */
    mcpDescriptions?: Record<string, string>;
}
/**
 * Normalize one stored document.
 *
 * Structural damage throws (the Host quarantines the file). Individual bad
 * groups and assignments are dropped with a warning so one hand-edited row
 * cannot hide the rest.
 */
declare function normalizeToolGroupDocument(input: unknown): {
    document: ToolGroupDocument;
    warnings: string[];
};
/** Normalize a user-facing group name; throws a user-facing error when invalid. */
declare function normalizeGroupName(input: unknown): string;
/** Normalize a user-facing group description; empty clears, missing is handled by callers. */
declare function normalizeGroupDescription(input: unknown): string | undefined;

/** One read result, including the degraded states the routes must expose. */
interface ToolGroupRead {
    document: ToolGroupDocument;
    warnings: string[];
    writeBlocked: boolean;
    /** False when the file existed but could not be trusted; health stays `unknown`. */
    readable: boolean;
}
/** Resolve the group document under `$DSH_HOME`. */
declare function toolGroupsPath(environment?: NodeJS.ProcessEnv, home?: string): string;
/** Schema versions of the tool-group document. */
declare const TOOL_GROUP_VERSION = 1;
/** Versioned codec for the tool-group document. */
declare const TOOL_GROUP_CODEC: VersionedCodec<{
    document: ToolGroupDocument;
    warnings: string[];
}>;
/** Read the document synchronously, for plugin startup. */
declare function readToolGroupsSync(path?: string): ToolGroupRead;
/** Read the document asynchronously, for route mutations. */
declare function readToolGroups(path?: string): Promise<ToolGroupRead>;
/** Atomically replace the document. */
declare function writeToolGroups(path: string, document: ToolGroupDocument): Promise<void>;
/** One serialized mutation queue, local to the store. */
declare class ToolGroupStore {
    private readonly path;
    private readonly protection;
    private document;
    private warnings;
    private writeBlocked;
    private loaded;
    private readable;
    private queue;
    constructor(path?: string, protection?: () => ProtectionConfig | undefined);
    /** Load the startup snapshot synchronously. */
    loadSync(): void;
    /** Load the snapshot asynchronously. */
    load(): Promise<void>;
    private applyRead;
    /** The current document. */
    current(): ToolGroupDocument;
    /** Non-fatal load warnings plus the blocked state. */
    status(): {
        warnings: string[];
        writeBlocked: boolean;
        loaded: boolean;
        readable: boolean;
    };
    /** Effective group for one tool. */
    groupOf(tool: string): string;
    /** The raw assignment, or undefined when the tool follows default. */
    assignedGroupOf(tool: string): string | undefined;
    private serialized;
    private assertWritable;
    private generateId;
    /** Create one custom group. */
    createGroup(nameInput: unknown, descriptionInput?: unknown): Promise<ToolGroupRecord & {
        id: string;
    }>;
    /** Update a group's name and/or description; the default group accepts description only. */
    saveGroup(id: string, patch: {
        name?: unknown;
        description?: unknown;
    }): Promise<ToolGroupRecord | undefined>;
    /** Rename one custom group. */
    renameGroup(id: string, nameInput: unknown): Promise<ToolGroupRecord>;
    /** Save or clear one MCP virtual group's description. */
    saveMcpDescription(nameInput: unknown, descriptionInput: unknown): Promise<string | undefined>;
    /** Delete one custom group; its members fall back to default. */
    deleteGroup(id: string): Promise<{
        members: string[];
    }>;
    /**
     * Move one tool to a group.
     * @param knownTools - current inventory names; the cap only counts resolvable members.
     */
    assignTool(toolInput: string, group: string, knownTools?: ReadonlySet<string>): Promise<void>;
    /** Move several tools in one write; one invalid member aborts the whole batch. */
    assignTools(toolInputs: readonly string[], group: string, knownTools?: ReadonlySet<string>): Promise<void>;
    /** Remove an assignment without touching policy or the group itself. */
    clearAssignment(toolInput: string): Promise<void>;
}

/** Whether a group id currently exists, including the virtual default. */
declare function hasToolGroup(document: ToolGroupDocument, id: string): boolean;
/** Human label for one group. */
declare function toolGroupLabel(document: ToolGroupDocument, id: string): string;
/** The raw stored assignment, without protection or fallback. */
declare function assignedGroupOf(document: ToolGroupDocument, tool: string): string | undefined;
/** The effective group after protection overrides and fallback. */
declare function effectiveGroupOf(document: ToolGroupDocument, protection: ProtectionConfig | undefined, tool: string): string;
/** Merge tool- and group-level locks into the capabilities the tool row shows. */
declare function protectionOf(protection: ProtectionConfig | undefined, tool: string, group: string): {
    group: string;
    locked: ProtectionLock[];
    injection: ProtectionInjection;
};
/** Resolve one group's display name, or undefined when it is not a group. */
declare function groupNameOf(document: ToolGroupDocument, id: string): string | undefined;
/** Resolve one group's description, including the virtual default group. */
declare function groupDescriptionOf(document: ToolGroupDocument, id: string): string | undefined;
/** Resolve one MCP virtual group's description. */
declare function mcpDescriptionOf(document: ToolGroupDocument, server: string): string | undefined;

/** Build the group rows the Other page renders from the current inventory. */
declare function buildToolGroups(document: ToolGroupDocument, policy: InjectionPolicy, protection: ProtectionConfig | undefined, tools: readonly string[]): ToolGroupInfo[];
/** Synthesize the reserved PTC transport tool the panel always shows. */
declare function runCodeTool(protection: ProtectionConfig | undefined): OtherToolInfo;
/** Enrich one collector row with group and protection data. */
declare function enrichTool(tool: Omit<OtherToolInfo, 'group' | 'protection' | 'enforceable'>, document: ToolGroupDocument, protection: ProtectionConfig | undefined, enforceable: boolean): OtherToolInfo;

/** Versioned codec for one session sidecar document. */
declare const SESSION_VISIBILITY_CODEC: VersionedCodec<SessionVisibilityState>;
/** The directory holding all session sidecar files. */
declare function sessionsDir(environment?: NodeJS.ProcessEnv, home?: string): string;
/** The file path for one session id. */
declare function sessionStatePath(sessionId: string, environment?: NodeJS.ProcessEnv, home?: string): string;
/** Load, read, quarantine, and reconcile session sidecars. */
declare class SessionVisibilityStore {
    private readonly dir;
    private readonly logger?;
    private readonly states;
    private readonly blocked;
    private queue;
    constructor(dir?: string, logger?: {
        warn(message: string): void;
    } | undefined);
    private filePath;
    /** Load the startup snapshot synchronously. */
    loadSync(): void;
    private quarantineSync;
    /** The in-memory state for one session; never returned by reference. */
    state(sessionId: string): SessionVisibilityState;
    /** Replace one session's state after a successful write. */
    set(sessionId: string, state: SessionVisibilityState): Promise<void>;
    /** Drop one session's in-memory state (used when the cleanup removes its sidecar). */
    forget(sessionId: string): void;
    /** Remove sidecars whose session no longer exists; returns removed session ids. */
    reconcile(existing: ReadonlySet<string>): Promise<string[]>;
}

/** The visibility service interface used by the Host routes/tools. */
interface SessionVisibilityOptions {
    /** Effective group for non-MCP tools; matches the policy compiler's resolver. */
    groupOf: (tool: string) => string | undefined;
    /** Runtime protection document (resolved for the registered own-server name). */
    protection: () => ProtectionConfig | undefined;
    /** Definitions observed before policy masks hid restricted tools. */
    observedTools?: () => readonly ToolDefinitionLike[];
    logger?: {
        warn(message: string): void;
    };
}
declare class SessionVisibilityService {
    private readonly host;
    private readonly policy;
    private readonly groups;
    private readonly store;
    private readonly options;
    constructor(host: HostContext, policy: McpPolicyController, groups: ToolGroupStore, store: SessionVisibilityStore, options: SessionVisibilityOptions);
    /** The state read by the deny compiler and tool actions. */
    stateOf(sessionId: string): SessionVisibilityState;
    /** One Agent's preset with the same projection-first fallback as the policy controller. */
    private presetFor;
    /** The live Agent for a session, when one is still registered. */
    private liveAgent;
    /** Server names this Host currently knows about, used to resolve MCP public names. */
    private knownMcpServers;
    /**
     * All tools with their effective group. Non-MCP tools come from the
     * collector; MCP tools come from the global registry plus the observed
     * catalog, which retains metadata after an Agent's mask hides them.
     */
    private inventory;
    /**
     * Names the Agent can actually see or hide. When the registry does not expose
     * per-Agent restrictable names, treat every collected inventory name as
     * available (the same global fallback the deny compiler uses).
     */
    private availableFor;
    private deniedFor;
    private groupRows;
    /** Tool-side visibility of one group for the Agent's preset. */
    private visibilityOf;
    private isNeverProtected;
    private isAlwaysProtected;
    private cleanState;
    private persist;
    /** Hidden-loadable members of an on-demand group that are still denied. */
    private hiddenLoadable;
    /** List on-demand hidden groups as a group-level catalog (no tool expansion). */
    catalog(sessionId: string, agent?: VisibilityAgent): SessionCatalogResult;
    /** Browse one group's tool names plus compact descriptions. */
    browse(sessionId: string, groupIdInput: string, agent?: VisibilityAgent): SessionGroupBrowseResult;
    /** Load one on-demand group for this session. */
    load(sessionId: string, groupIdInput: string, agent?: VisibilityAgent): Promise<SessionLoadGroupResult>;
    /** Load one on-demand tool (including one MCP tool) for this session. */
    loadTool(sessionId: string, toolInput: string, agent?: VisibilityAgent): Promise<SessionLoadToolResult>;
    /** Build the dynamic system-prompt context: only on-demand hidden groups. */
    promptText(agent?: VisibilityAgent): string;
    /** Reconcile sidecars with all known sessions when the Host exposes the query service. */
    reconcileSessions(): Promise<void>;
}

/**
 * Dynamic hidden-group prompt context registration.
 */

/** Register the dynamic hidden-group prompt context. */
declare function attachSessionVisibilityPrompt(ctx: HostContext, service: SessionVisibilityService): void;

/**
 * Shared helpers for the model-facing management tools.
 */

/** Optional collaborators for the session visibility tool. */
interface ToolManagerToolDeps {
    sessionVisibility?: SessionVisibilityService;
    sessionCallContext?: SessionCallContext;
}

/** The model-facing tool definitions this plugin exposes. */
declare function createToolManagerTools(ctx: HostContext, policy: McpPolicyController, deps?: ToolManagerToolDeps): ToolDefinitionFace[];

/** Update the registration name after the MCP manager accepts or releases it. */
declare function setRegisteredMcpServerName(name: string | undefined): void;
/** The current own-server registration name, if any. */
declare function registeredMcpServerName(): string | undefined;
/** The public name of this plugin's own `issue_manage`, once registered. */
declare function issueManagePublicName(): string | undefined;
/** The public name of this plugin's own `session_visibility_manage`, once registered. */
declare function sessionVisibilityPublicName(): string | undefined;

/** The Host-internal MCP server for the tool manager. */
declare class ToolManagerMcpServer {
    private readonly ctx;
    private server;
    private readonly token;
    private readonly tools;
    private readonly streams;
    private protocolVersion;
    private sessionId;
    constructor(ctx: HostContext, policy: McpPolicyController, deps?: ToolManagerToolDeps);
    /** The path the MCP client must use; it contains the per-process token. */
    get path(): string;
    /** Start on a random loopback port; returns the URL registered with the manager. */
    start(): Promise<{
        port: number;
        url: string;
    }>;
    /** End open streams and close the listener. */
    close(): Promise<void>;
    /** Dispatch one HTTP request. */
    private handle;
    /** Keep a Streamable HTTP GET channel open for server-initiated messages. */
    private openStream;
    /** Answer one JSON-RPC message; notifications produce no response. */
    private handleMessage;
    /** Answer the MCP handshake and retain the negotiated protocol version. */
    private initialize;
    /** Project the management tools onto the MCP tools/list shape. */
    private toolList;
    /** Execute one management tool and map its result to MCP content. */
    private callTool;
}

interface AttachMcpServerOptions {
    toolDeps?: ToolManagerToolDeps;
    /** Called after the registration name is set or cleared, so protection can re-expand. */
    onRegistrationChange?: (name: string | undefined) => void;
}
declare function attachMcpServer(ctx: HostContext, policy: McpPolicyController, options?: AttachMcpServerOptions): void;

/** DEV test-mode contracts: marks a human sets, and the panel reads. */
/** What can be marked for DEV testing. */
type DevTargetKind = 'mcp-server' | 'mcp-tool' | 'skill' | 'tool' | 'tool-group';
/** One human-set DEV mark. */
interface DevTarget {
    kind: DevTargetKind;
    /** Server key, full public MCP tool name, Skill name, or public tool name. */
    name: string;
}
/** `GET /dev-targets` answer. */
interface DevTargetsResult {
    targets: DevTarget[];
    warnings: string[];
    /** Present when the mark file must not be overwritten. */
    writeBlocked?: boolean;
}

/**
 * Shared issue-report contracts.
 *
 * The Agent reports a defect against one tool or skill; the panel reads the
 * same records. Targets stay structural so the Host can validate them against
 * the live registry and the browser can render a stable label without parsing
 * a combined string.
 */
/** What an issue is about. */
type IssueTargetKind = 'mcp' | 'skill' | 'tool' | 'unbound';
/** Lifecycle of one issue. `archived` is human-only and only reachable from `resolved`. */
type IssueStatus = 'open' | 'resolved' | 'dismissed' | 'archived';
/** Who performed a state change. Archiving is reserved for `human`. */
type IssueActor = 'agent' | 'human';
/** How much the issue hurts. */
type IssueSeverity = 'suggestion' | 'normal' | 'severe' | 'blocking';
/** One report target, normalized by the Host. */
interface IssueTarget {
    kind: IssueTargetKind;
    /** mcp/tool: public tool name; skill: frontmatter name; unbound: reported text. */
    name: string;
    /** mcp only: display split of the public name; never the identity. */
    server?: string;
    /** mcp only: display split of the public name; never the identity. */
    tool?: string;
    /** skill only: absolute SKILL.md path. */
    path?: string;
    /** skill only: scanned root key. */
    rootKey?: string;
    /** skill only: whether the resolved file may be edited. */
    writable?: boolean;
    /** skill only: discovery source (`user-dsh`, `bundled`, …). */
    source?: string;
}
/** One stored issue. */
interface IssueRecord {
    id: string;
    target: IssueTarget;
    title: string;
    detail: string;
    evidence?: string;
    status: IssueStatus;
    /** Impact; old records default to `normal` when read. */
    severity: IssueSeverity;
    /** `manual` after an explicit severity change by a person or the Agent; repeat reports must not override it. */
    severitySource?: 'report' | 'manual';
    /** How many reports hit this target + normalized title. */
    count: number;
    firstSeen: string;
    lastSeen: string;
    /** Set when a resolved issue received a new report and reopened. */
    reopenedAt?: string;
    /** Short fix note supplied when the issue was marked resolved. */
    resolution?: string;
    /** Set when the issue was marked resolved. */
    resolvedAt?: string;
    /** Who marked the issue resolved. */
    resolvedBy?: IssueActor;
    /** Set by a person when a resolved issue is archived. */
    archivedAt?: string;
}
/** Aggregate counts shown on the tab and in the list header. */
interface IssueCounts {
    open: number;
    resolved: number;
    dismissed: number;
    archived: number;
    total: number;
}
/** `GET /dsh-tool-manage/issues` answer. */
interface IssueListResult {
    issues: IssueRecord[];
    counts: IssueCounts;
    warnings: string[];
    /** True when the stored document could not be quarantined, so writes are refused. */
    writeBlocked?: boolean;
}
/** One prompt template document. */
interface IssueSettings {
    version: 1;
    promptTemplate: string;
    /** Whether the MCP issue tool may delete issues. Defaults to false. */
    allowMcpDelete: boolean;
}
/** Fields one report writes. */
interface IssueReportInput {
    target: IssueTarget;
    title: string;
    detail: string;
    evidence?: string;
    severity?: IssueSeverity;
}

/** One read plus non-fatal problems. */
interface DevTargetRead extends DevTargetsResult {
    writeBlocked?: boolean;
}
/** The path of the mark document. */
declare function devTargetsPath(environment?: NodeJS.ProcessEnv, home?: string): string;
/** Versioned codec for the DEV marks document. */
declare const DEV_TARGETS_CODEC: VersionedCodec<{
    targets: DevTarget[];
    warnings: string[];
}>;
/** Validate one stored or incoming mark. */
declare function normalizeDevTarget(raw: unknown): DevTarget | undefined;
/** Read the mark document; a missing file yields an empty set. */
declare function readDevTargets(path?: string): Promise<DevTargetRead>;
/** The match a tool execution produced. */
interface DevMatch {
    /** Effective mark key (a server mark shadows tool marks). */
    key: string;
    label: string;
    target: IssueTarget;
}
/**
 * Match one execution against the marks. A group mark covers current and
 * future members and wins over a per-tool mark; server marks shadow tool marks.
 * @param resolveGroup - current tool -> group id; omit or return undefined for
 *   MCP tools and the `skill` dispatcher, which are not group members.
 */
declare function matchDevTarget(targets: readonly DevTarget[], execName: string, args: unknown, resolveGroup?: (tool: string) => string | undefined): DevMatch | undefined;
/** The reminder text, with the exact issue_manage name the session can call. */
declare function devNoticeText(match: DevMatch, issueToolName: string): string;
/** The in-memory snapshot plus atomic writers. */
declare class DevTargetStore {
    private readonly path;
    private snapshot;
    private groupResolver;
    constructor(path?: string);
    /** Install the current tool -> group resolver used by group marks. */
    setGroupResolver(resolver: ((tool: string) => string | undefined) | undefined): void;
    /** Load the snapshot from disk. */
    load(): Promise<DevTargetsResult>;
    /** The current snapshot. */
    list(): DevTargetsResult;
    /** Match one execution against the current snapshot. */
    match(execName: string, args: unknown): DevMatch | undefined;
    /** Add or remove one mark. */
    set(kind: DevTargetKind, name: string, enabled: boolean): Promise<DevTargetsResult>;
}

/** Register the reminder hook; disposed with the plugin scope. */
declare function attachDevMode(ctx: HostContext, store: DevTargetStore): void;

/**
 * In-memory connection-state timeline for the MCP fleet.
 *
 * The manager publishes transitions on `mcp-manager/status` with no history and
 * no timestamps, so a server that sits in `connecting` or loops through
 * `reconnecting` looks opaque from the panel. The Host subscribes once at load
 * time and keeps a small ring per server; the panel reads it on demand to show
 * what actually happened before the user opened the dialog.
 *
 * Nothing is persisted: this is diagnostic context, not configuration, and a
 * Host restart legitimately forgets it.
 */

/** Project the manager's status onto the compact event the panel renders. */
declare function statusEventOf(status: unknown, at: number): McpStatusEvent | undefined;
/** A bounded, in-memory ring of status transitions keyed by server name. */
declare class McpStatusLog {
    private readonly now;
    private readonly byServer;
    /**
     * @param now - clock seam so a check can produce deterministic timestamps.
     */
    constructor(now?: () => number);
    /**
     * Append one transition, ignoring a repeat of the state the server is already in.
     *
     * A repeated publication with identical facts adds no information; a new
     * `attempt`, error text, or state does, because that is what the user asked
     * the panel to explain.
     * @param name - configured or registered server name.
     * @param status - the status the manager published.
     */
    record(name: string, status: unknown): void;
    /**
     * Read one server's timeline, or every timeline when no name is given.
     * @param name - configured or registered server name.
     * @returns the retained events, oldest first.
     */
    read(name: string): McpStatusEvent[];
    read(): Record<string, McpStatusEvent[]>;
    /** Forget one server, or all of them when no name is given. */
    clear(name?: string): void;
}

/**
 * Shared HTTP plumbing for the tool manager routes.
 */

/** Host services the new routes need beyond the policy controller. */
interface ToolManagerRouteDeps {
    protection: () => {
        config?: ProtectionConfig;
        status: ProtectionStatusInfo;
    };
    groups: ToolGroupStore;
    /** Connection-state history recorded at the Host; absent in checks that only mount routes. */
    statusLog?: McpStatusLog;
}

/** List every user state document and its schema health. */
declare const STATE_DOCUMENTS_PATH = "/dsh-tool-manage/state-documents";
/** Export one state document with its raw text. */
declare const STATE_DOCUMENT_EXPORT_PATH = "/dsh-tool-manage/state-document/export";
/** Back up and reset one state document after explicit confirmation. */
declare const STATE_DOCUMENT_RESET_PATH = "/dsh-tool-manage/state-document/reset";

/**
 * Host routes for the tool manager.
 *
 * Skills live on the Host's filesystem, so the browser asks the Host; MCP tool
 * metadata lives in the Host's tool registry, so it too does. Every route is
 * admitted by the web server's `required` policy (browser token plus Host/Origin
 * trust) and speaks bounded JSON.
 */

/** Register every dsh-tool-manage route on the Host web server. */
declare function attachToolManagerRoutes(ctx: HostContext, policy: McpPolicyController, devStore: DevTargetStore, deps: ToolManagerRouteDeps): void;

/** Resolve `$DSH_HOME` the same way every state file does. */
declare function dshHome(environment?: NodeJS.ProcessEnv, home?: string): string;
/** Resolve the state directory, migrating the pre-rename name once. */
declare function stateDir(environment?: NodeJS.ProcessEnv, home?: string): string;
/** Resolve one file inside the state directory. */
declare function statePath(name: string, environment?: NodeJS.ProcessEnv, home?: string): string;

/**
 * One-shot diagnostic capture for a configured stdio MCP server.
 *
 * The MCP client's stdio transport inherits the child's stderr into the Host
 * process, so the panel can never see the live child's terminal output: a
 * crashing `npx …` prints its stack trace to a supervisor log the user is not
 * looking at, and the panel only shows "connecting" or a generic failure. The
 * only way to surface real output from inside a plugin is to run the configured
 * command once more with both channels collected.
 *
 * The capture is deliberately narrow:
 * - one configured stdio entry, never a plugin-registered one (no command here),
 * - a bounded window, then the managed process range is terminated,
 * - bounded output, redacted with every resolved credential and secret-shaped
 *   environment value,
 * - no MCP handshake. This reproduces "what the process prints on its own",
 *   which is exactly the question the panel cannot answer; the existing probe
 *   answers "does the handshake work".
 */

/** Replace every known secret value in one captured text. */
declare function redactDiagnostic(text: string, secrets: readonly string[]): string;
/**
 * Run one configured stdio server's command with both channels collected.
 * @param ctx - Host services (subprocess, credentials).
 * @param name - configured `servers` key.
 * @param options - optional capture window in milliseconds.
 * @returns the captured streams and the facts that explain them.
 * @throws when the server is unknown, plugin-provided, not stdio, or the composition has no subprocess service.
 */
declare function diagnoseMcpServer(ctx: HostContext, name: string, options?: {
    windowMs?: number;
}): Promise<McpDiagnoseResult>;

/**
 * Host-side administration of the `mcp-manager` server fleet.
 *
 * The browser edits the same entries through the settings form service; this
 * module reads and writes the one stored copy in the profile patch. It never
 * keeps its own list: a write goes through `ctx.settings.replace`, so the
 * manager validates the entry and rebuilds the connection, and a concurrent
 * edit surfaces as a revision conflict rather than a lost update.
 */

/** One configured server plus the runtime facts the tools can prove. */
interface McpServerSummary {
    name: string;
    /** Whether the entry belongs to the stored `mcp-manager` config. */
    configured: boolean;
    /** Whether a plugin registered the entry for its own lifetime. */
    registered: boolean;
    enabled: boolean;
    transport: string;
    /** `command` for stdio, `url` for streamable-http. */
    endpoint: string;
    status?: unknown;
    tools: string[];
}
/** The stored `mcp-manager` config plus the revision a later write must match. */
interface McpConfigSnapshot {
    ns: string;
    revision: number;
    servers: McpServerMap;
}
/**
 * Read the stored server map and its revision.
 *
 * The row id is `mcp-manager` in every shipped profile; a renamed row is found
 * by the shape of its projected value instead.
 */
declare function readMcpConfig(ctx: HostContext): McpConfigSnapshot | undefined;
/** List configured, registered, and retained servers with their tool names. */
declare function listMcpServers(ctx: HostContext): {
    servers: McpServerSummary[];
    warnings: string[];
    complete: boolean;
};
/** Read one server's stored entry, or undefined when it is only registered. */
declare function findMcpEntry(ctx: HostContext, name: string): McpServerEntry | undefined;
/** Drop cross-transport fields, fill defaults, and validate the name. */
declare function mergeMcpEntry(base: McpServerEntry | undefined, patch: Record<string, unknown>): McpServerEntry;
/** Create or update one configured server; registered servers are read-only. */
declare function upsertMcpServer(ctx: HostContext, name: string, patch: Record<string, unknown>): Promise<McpServerEntry>;
/** Remove one configured server. */
declare function removeMcpServer(ctx: HostContext, name: string): Promise<void>;
/** Probe one configured or registered server without touching its live instance. */
declare function probeMcpServer(ctx: HostContext, name: string, options: {
    signal?: AbortSignal;
    timeoutMs?: number;
}): Promise<unknown>;
/** Rebuild one server from its current entry. */
declare function restartMcpServer(ctx: HostContext, name: string): Promise<void>;

/**
 * MCP server entry rules shared by the browser form and the Host tools.
 *
 * The panel and the agent tools edit the same `mcp-manager` config, so the
 * default entry and the cross-transport cleanup must not drift apart. Both
 * callers import this module; the manager still owns the final validation.
 */

/** A fresh stdio entry with the manager's schema defaults. */
declare function defaultMcpEntry(): McpServerEntry;
/**
 * Fill every required field from a stored entry that may predate the current
 * shape. The settings row can carry entries written by an older release, by
 * another surface, or by hand in `cordis.patch.yml`; the manager fills its own
 * schema defaults but leaves `reconnect` untouched, so a read-only projection
 * must not assume the full form shape. Unlike {@link mergeMcpEntry}, this never
 * rejects the entry: a read path has to keep listing the rest of the fleet.
 */
declare function coerceMcpEntry(raw: unknown): McpServerEntry;
/** Drop cross-transport fields and empty optional numbers before writing. */
declare function normalizeMcpEntry(entry: McpServerEntry): McpServerEntry;

/**
 * MCP tool-name helpers shared by the tool route and the injection policy.
 *
 * A public MCP tool is `mcp__<server>__<tool>`; the server segment is the
 * manager's `serverName`, which may itself contain underscores, so parsing and
 * formatting stay in one place.
 */

/** Split one public MCP tool name into its server and raw tool segments. */
declare function splitMcpToolName(name: string): {
    server: string;
    tool: string;
} | undefined;
/**
 * Resolve the server that owns one public MCP tool name.
 *
 * Known server names are preferred (longest prefix wins, so `a__b` beats `a`
 * and server names containing `__` stay intact). When none matches, fall back
 * to the conventional first-segment split for servers this host has not seen
 * in policy, manager, or settings yet.
 */
declare function resolveMcpServer(name: string, knownServers: Iterable<string>): string | undefined;
/** Build the public tool name for one server and raw tool. */
declare function mcpToolName(server: string, tool: string): string;
/** Group the host's MCP tool definitions by server name. */
declare function groupMcpTools(definitions: readonly {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
}[]): McpToolsResult;

/**
 * Read every non-MCP tool the Host currently exposes.
 *
 * The registry has no owner metadata per definition, so the collector reports
 * what it can prove: the name, the model-facing description and schema, whether
 * the Host global plane defines it, and which live preset scopes can see it.
 * MCP tools belong to the MCP tab and are filtered out here.
 */

/** The collector row before the route adds group and protection state. */
type CollectedOtherTool = Omit<OtherToolInfo, 'group' | 'protection' | 'enforceable'>;
/** The collector answer. */
interface CollectedOtherTools {
    tools: CollectedOtherTool[];
    warnings: string[];
    /** False when a registry or an agent scope could not be read completely. */
    complete: boolean;
}
/** The Host services this collector reads. */
interface OtherToolsHost {
    get(name: string): unknown;
    on?(event: string, listener: (payload: unknown) => void): () => void;
}
/**
 * Collect the non-MCP tool catalog.
 * @param host - the plugin Host context.
 * @returns sorted tools plus non-fatal read problems and a completeness flag.
 */
declare function collectOtherTools(host: OtherToolsHost): CollectedOtherTools;

/**
 * `{{name}}` tokens and their `${credential:NAME}` translation.
 *
 * The panel and the model speak `{{name}}`: short, readable, and safe to embed
 * inside a longer string such as `Bearer {{token}}`. The MCP client resolves
 * only `${credential:NAME}` at connection time, so the Host rewrites one form
 * into the other at the storage boundary. Rewriting is per token and
 * conditional: a token whose name no variable declares stays literal text,
 * which makes a half-typed template harmless and keeps `Bearer {{x}}` working
 * once `x` exists.
 */
/** Whether a raw string could name a variable at all (and thus a credential ref). */
declare function isVariableName(value: string): boolean;
/** The fields of an MCP entry whose strings the MCP client expands at connect time. */
interface TemplatedEntry {
    command?: string;
    args?: string[];
    cwd?: string;
    url?: string;
    env?: Record<string, string>;
    headers?: Record<string, string>;
}
/**
 * Rewrite every `{{name}}` the store knows into `${credential:NAME}`.
 * @param value - any configuration string, possibly with tokens inside a longer text.
 * @param known - whether the store declares that variable.
 * @returns the native template string; unknown tokens are preserved verbatim.
 */
declare function toNativeToken(value: string, known: (name: string) => boolean): string;
/**
 * Rewrite every `${credential:NAME}` that a variable declares back into `{{NAME}}` for display.
 * @param value - stored configuration string.
 * @param known - whether the store declares that variable.
 * @returns the readable form; native templates this plugin does not own stay as they are.
 */
declare function toSugarToken(value: string, known: (name: string) => boolean): string;

/** The one metadata document version this build writes. */
declare const VARIABLES_VERSION = 1;
/** One variable's metadata; the value itself is in the credential store. */
interface VariableRecord {
    label: string;
    description: string;
    source: VariableSource;
    /** The model's permissions; the human panel always has all three. */
    permissions: VariablePermissions;
    createdAt: string;
    updatedAt: string;
}
/** The metadata document. */
interface VariableDocument {
    version: 1;
    variables: Record<string, VariableRecord>;
}
/** Services this module reaches. */
interface VariableHost {
    get(name: string): unknown;
}
/** Resolve the metadata file under `$DSH_HOME`. */
declare function variablesPath(environment?: NodeJS.ProcessEnv, home?: string): string;
/**
 * Versioned codec for the variable metadata document. Documents written before
 * the version field existed are treated as version 1.
 */
declare const VARIABLES_CODEC: VersionedCodec<VariableDocument>;
/** What a newly created variable lets the model do: rotate but not read or delete. */
declare function defaultPermissions(): VariablePermissions;
/** Read the metadata document; a missing file is an empty one. */
declare function readVariableDocument(path?: string): Promise<VariableDocument>;
/** The names the document declares, for token rewriting. */
declare function variableNames(): Promise<(name: string) => boolean>;
/**
 * Rewrite `{{name}}` tokens a variable declares into native templates.
 * @param entry - an MCP entry's template-capable fields.
 * @returns the same shape with native templates; unknown tokens are untouched.
 */
declare function entryToNative<T extends TemplatedEntry>(entry: T): Promise<T>;
/**
 * Rewrite native templates this plugin owns back into `{{name}}` for display.
 * @param entry - a stored MCP entry.
 */
declare function entryToSugar<T extends TemplatedEntry>(entry: T): Promise<T>;
/**
 * List every variable for one actor.
 * @param host - services the module reaches.
 * @param actor - who is asking; decides the value and the effective permissions.
 */
declare function listVariables(host: VariableHost, actor: VariableActor): Promise<{
    variables: VariableSummaryInfo[];
    warnings: string[];
}>;
/**
 * Read one variable for one actor, requiring only that it exists.
 * @param host - services the module reaches.
 * @param name - the variable name.
 * @param actor - who is asking.
 */
declare function getVariable(host: VariableHost, name: string, actor: VariableActor): Promise<VariableSummaryInfo>;
/**
 * Create or update one variable.
 *
 * Creating requires the credential reference to be free: silently overwriting a
 * reference another surface already stores would change that surface's
 * credentials. Editing changes only what was sent and never resurrects a value.
 * @param host - services the module reaches.
 * @param input - the requested fields.
 * @param actor - who is writing; decides the permission checks and the source.
 */
declare function saveVariable(host: VariableHost, input: VariableSaveRequest, actor: VariableActor): Promise<VariableSummaryInfo>;
/**
 * Remove one variable and its stored value.
 * @param host - services the module reaches.
 * @param name - the variable name.
 * @param actor - who is deleting; requires the delete permission.
 */
declare function deleteVariable(host: VariableHost, name: string, actor: VariableActor): Promise<void>;

/** Document shape version. */
declare const DOCUMENT_VERSION = 1;
declare const MAX_ISSUE_TITLE = 200;
declare const MAX_ISSUE_DETAIL = 4000;
declare const MAX_ISSUE_EVIDENCE = 2000;
declare const MAX_ISSUE_RESOLUTION = 2000;
/** One stored document. */
interface IssueDocument {
    version: typeof DOCUMENT_VERSION;
    issues: IssueRecord[];
}
/** Result of one read, including non-fatal problems. */
interface IssueReadResult {
    document: IssueDocument;
    warnings: string[];
    /** True when the file cannot be quarantined or has an unsupported version. */
    writeBlocked: boolean;
}
/** Filter options accepted by `listIssues`. */
interface IssueListOptions {
    status?: IssueStatus;
    kind?: IssueTargetKind;
    severity?: IssueSeverity;
}
/** The path of the issues document. */
declare function issuesPath(environment?: NodeJS.ProcessEnv, home?: string): string;
/** Versioned codec for the issues document. */
declare const ISSUE_CODEC: VersionedCodec<{
    document: IssueDocument;
    warnings: string[];
}>;
/** Read the document; a missing file is an empty one. */
declare function readIssueDocument(path?: string): Promise<IssueReadResult>;
/** Read and filter every issue. */
declare function listIssues(options?: IssueListOptions): Promise<IssueListResult>;

/**
 * Validate one reported target against the live registry and fill in what the
 * panel needs. Unknown names are rejected so a typo cannot create an orphan;
 * genuinely unidentified defects use `kind: 'unbound'`.
 */
declare function resolveIssueTarget(ctx: HostContext, raw: IssueTarget): Promise<IssueTarget>;

/** One report result. */
interface IssueReportResult {
    issue: IssueRecord;
    created: boolean;
    reopened: boolean;
}
/** Record one report, deduplicating against the same target and normalized title. */
declare function reportIssue(ctx: HostContext, input: IssueReportInput): Promise<IssueReportResult>;
/** Fields one update may change. */
interface IssueUpdatePatch {
    status?: IssueStatus;
    severity?: IssueSeverity;
    kind?: IssueTargetKind;
    /** Required when an Agent marks an issue resolved; optional for a person. */
    resolution?: string;
}
/**
 * Read one issue in full, including detail, evidence, and resolution.
 * Used by the Agent `get` action; the panel reads the whole list.
 */
declare function getIssue(id: string): Promise<IssueRecord>;
/** Delete one issue atomically. The Agent tool gates this behind the delete setting. */
declare function deleteIssue(id: string): Promise<string>;
/**
 * Update one issue atomically. Shared by the human panel (routes) and the
 * Agent tool; `actor` decides who may archive. Defaults to `human` so the
 * existing panel routes keep their authority.
 */
declare function updateIssue(id: string, patch: IssueUpdatePatch, actor?: IssueActor): Promise<IssueRecord>;
/** Change one issue's severity; shared by panel and Agent. */
declare function setIssueSeverity(id: string, severity: IssueSeverity): Promise<IssueRecord>;
/** Change one issue's target kind; shared by panel and Agent. */
declare function setIssueKind(id: string, kind: IssueTargetKind): Promise<IssueRecord>;
/** Read only the status counts, for the panel tab badge. */
declare function countIssues(): Promise<IssueCounts>;
/** Result of one batch status change. */
interface IssueStatusBatchResult {
    issues: IssueRecord[];
    missing: string[];
}
/** Change many statuses in one read/write transaction; ids are capped to keep one request bounded. */
declare function setIssueStatuses(ids: readonly string[], status: IssueStatus): Promise<IssueStatusBatchResult>;
/** Change one issue's status; shared by panel (human) and Agent. */
declare function setIssueStatus(id: string, status: IssueStatus, options?: {
    actor?: IssueActor;
    resolution?: string;
}): Promise<IssueRecord>;

/** One read plus non-fatal problems. */
interface IssueSettingsRead {
    settings: IssueSettings;
    warnings: string[];
    /** True when the existing file must not be overwritten. */
    writeBlocked: boolean;
}
/** The path of the settings document. */
declare function issueSettingsPath(environment?: NodeJS.ProcessEnv, home?: string): string;
/** The built-in document. */
declare function defaultIssueSettings(): IssueSettings;
/** Read the template; a missing file yields the built-in one. */
declare function readIssueSettings(path?: string): Promise<IssueSettingsRead>;
/** Persist the template. */
declare function saveIssueSettings(template: string, path?: string): Promise<IssueSettings>;
/** Patch one or both settings fields without dropping the other. */
declare function updateIssueSettings(patch: {
    promptTemplate?: string;
    allowMcpDelete?: boolean;
}, path?: string): Promise<IssueSettings>;

/** The stored document version. */
declare const PROMPT_SETTINGS_VERSION = 1;
/** Versioned codec shared by the prompt-template settings documents. */
declare const PROMPT_SETTINGS_CODEC: VersionedCodec<Record<string, unknown>>;
/** One settings file's identity and limits. */
interface PromptSettingsSpec {
    fileName: string;
    defaultTemplate: string;
    maxLength: number;
}
/** One read plus non-fatal problems. */
interface PromptSettingsRead {
    promptTemplate: string;
    warnings: string[];
    /** True when the existing file must not be overwritten. */
    writeBlocked: boolean;
    /** The parsed document fields beyond `version` and `promptTemplate`. */
    extra: Record<string, unknown>;
}
/** Resolve one settings document under `$DSH_HOME`. */
declare function promptSettingsPath(fileName: string, environment?: NodeJS.ProcessEnv, home?: string): string;
/** Read the template; a missing file yields the built-in one. */
declare function readPromptSettings(spec: PromptSettingsSpec, path?: string): Promise<PromptSettingsRead>;
/** Persist the template. */
declare function savePromptSettings(spec: PromptSettingsSpec, template: string, path?: string, extra?: Record<string, unknown>): Promise<string>;

/** Schema version of the skill-roots document. */
declare const SKILL_ROOTS_VERSION = 1;
/** Resolve the settings file under `$DSH_HOME/dsh-tool-manage`. */
declare function skillRootsPath(environment?: NodeJS.ProcessEnv, home?: string): string;
/** One read plus non-fatal problems and the write-blocked flag. */
interface SkillRootsRead {
    directories: string[];
    warnings: string[];
    writeBlocked: boolean;
}
/**
 * Versioned codec for the skill-roots document. Documents written before the
 * version field existed are treated as version 1.
 */
declare const SKILL_ROOTS_CODEC: VersionedCodec<string[]>;
/** Read the configured directories plus the degraded-file state. */
declare function readSkillRootsWithStatus(path?: string): Promise<SkillRootsRead>;
/** Read the configured directories, tolerating a missing or damaged file. */
declare function readCustomSkillDirectories(path?: string): Promise<string[]>;
/** All roots: built-ins in display order, then custom directories. */
declare function allSkillRoots(): Promise<SkillRootInfo[]>;
/** Persist the custom list. Unknown fields are discarded. */
declare function saveCustomSkillDirectories(input: unknown): Promise<string[]>;

/**
 * Prompt assembly for the issue "one-click handle" flow.
 *
 * The template is user-editable and stored by the Host; this module only
 * performs literal placeholder replacement. It never evaluates template text
 * and never calls a model, so rendering is deterministic and testable.
 */

/** Built-in template used until the user saves their own. */
declare const DEFAULT_ISSUE_PROMPT_TEMPLATE = "\u8BF7\u5904\u7406\u4EE5\u4E0B {{count}} \u4E2A\u95EE\u9898\u3002\u5B83\u4EEC\u662F AI \u5728\u4F7F\u7528\u4E2D\u4E0A\u62A5\u3001\u7531\u4EBA\u7B5B\u9009\u786E\u8BA4\u7684\uFF1B\u5148\u786E\u8BA4\u95EE\u9898\u771F\u5B9E\u5B58\u5728\uFF0C\u518D\u52A8\u624B\u3002\n\n{{issues}}\n\n\u989D\u5916\u8981\u6C42\uFF1A\n{{extra}}\n\n\u8981\u6C42\uFF1A\n1. \u5148\u590D\u73B0\u6216\u786E\u8BA4\u95EE\u9898\uFF1B\u65E0\u6CD5\u590D\u73B0\u5C31\u8BF4\u660E\u539F\u56E0\u5E76\u505C\u4E0B\u3002\n2. \u6709\u672C\u5730\u53EF\u5199\u6587\u4EF6\u7684\uFF08Skill\uFF09\uFF0C\u5148\u8BFB\u5BF9\u5E94\u6587\u4EF6\uFF0C\u53EA\u6539\u4E0E\u8BE5\u95EE\u9898\u76F8\u5173\u7684\u90E8\u5206\uFF0C\u4FDD\u6301\u5176\u5B83\u5185\u5BB9\u4E0D\u53D8\u3002\n3. MCP \u5DE5\u5177\u3001\u53EA\u8BFB Skill \u548C\u7CFB\u7EDF\u5DE5\u5177\u53EA\u505A\u8BCA\u65AD/\u8BB0\u5F55\uFF0C\u4E0D\u8981\u4FEE\u6539\u4E0A\u6E38\u6E90\u7801\uFF1B\u7ED9\u51FA\u590D\u73B0\u6B65\u9AA4\u3001\u8BC1\u636E\u548C\u4FEE\u590D\u5EFA\u8BAE\u3002\n4. \u73AF\u5883\u7C7B\u95EE\u9898\u5148\u6536\u96C6\u7248\u672C\u3001\u65E5\u5FD7\u3001\u914D\u7F6E\u7B49\u8BC1\u636E\uFF0C\u518D\u7ED9\u7ED3\u8BBA\u3002\n5. \u5982\u679C\u5F53\u524D\u5DE5\u4F5C\u533A\u6216\u6C99\u7BB1\u6CA1\u6709\u5199\u6743\u9650\uFF0C\u5148\u505C\u4E0B\u5E76\u544A\u8BC9\u6211\u3002\n6. \u5904\u7406\u5B8C\u8BF4\u660E\u6539\u4E86\u4EC0\u4E48\u3001\u4E3A\u4EC0\u4E48\uFF1B\u786E\u8BA4\u4FEE\u590D\u540E\u8C03\u7528 issue_manage \u7684 resolve \u52A8\u4F5C\uFF08id + \u4E00\u53E5\u4FEE\u590D\u8BF4\u660E\uFF09\uFF0C\u628A\u4EBA\u4F5C\u4E3A\u6700\u540E\u4E00\u9053\u5BA1\u6838\u3001\u7531\u4EBA\u5728\u9762\u677F\u5F52\u6863\u3002\u65E0\u6CD5\u590D\u73B0\u6216\u6CA1\u6709\u4FEE\u590D\u5C31\u4E0D\u8981\u6807\u8BB0\u5DF2\u89E3\u51B3\u3002";
/** Hard cap, matching the Host-side validation. */
declare const MAX_ISSUE_PROMPT_TEMPLATE = 20000;
/** Labels the client injects so the shared module stays language-neutral. */
interface IssuePromptLabels {
    severity: (severity: IssueSeverity) => string;
    target: (target: IssueTarget) => string;
    handling: (issue: IssueRecord) => string;
}
/**
 * Render the final prompt.
 * @param template - user template with `{{issues}}`, `{{extra}}`, `{{count}}`.
 * @param issues - selected issues, in display order.
 * @param extra - free-form instruction; empty becomes a placeholder sentence.
 * @param labels - localized severity/target/handling labels.
 * @returns the prompt with every known placeholder replaced.
 */
declare function renderIssuePrompt(template: string, issues: readonly IssueRecord[], extra: string, labels: IssuePromptLabels): string;

/** Minimal shape of one streamed LLM chunk the collector reads. */
interface LlmChunkLike {
    type?: unknown;
    text?: unknown;
    reason?: {
        kind?: unknown;
        failure?: {
            message?: unknown;
            code?: unknown;
        };
    };
}
/** Minimal host surface needed for generation. */
interface DescriptionHost {
    get(name: string): unknown;
}
/** One generated description plus whether it hit the stored length cap. */
interface GeneratedDescription {
    text: string;
    truncated: boolean;
}
/** Default budget for one one-shot generation. */
declare const DESCRIPTION_GENERATION_TIMEOUT_MS = 90000;
/** Optional cancellation and timeout override. */
interface GenerateDescriptionOptions {
    signal?: AbortSignal;
    timeoutMs?: number;
}
/** Collect text deltas until the stream reaches its terminal finish chunk. */
declare function collectDescriptionText(stream: AsyncIterable<LlmChunkLike>): Promise<string>;
/**
 * Generate one description from a rendered prompt.
 * @param host - plugin host context exposing `llm` and `agentDefaultModel`.
 * @param prompt - rendered prompt text.
 * @param options - optional cancellation and timeout override.
 */
declare function generateDescription(host: DescriptionHost, prompt: string, options?: GenerateDescriptionOptions): Promise<GeneratedDescription>;

/** One read plus non-fatal problems. */
interface DescriptionSettingsRead {
    settings: DescriptionSettings;
    warnings: string[];
    /** True when the existing file must not be overwritten. */
    writeBlocked: boolean;
}
/** The path of the settings document. */
declare function descriptionSettingsPath(environment?: NodeJS.ProcessEnv, home?: string): string;
/** The built-in document. */
declare function defaultDescriptionSettings(): DescriptionSettings;
/** Read the template; a missing file yields the built-in one. */
declare function readDescriptionSettings(path?: string): Promise<DescriptionSettingsRead>;
/** Persist the template. */
declare function saveDescriptionSettings(template: string, path?: string): Promise<DescriptionSettings>;

/** The shipped protection document path. */
declare function protectionPath(): string;
/**
 * Expand the logical own-server protection rules to the public MCP names that
 * the running DSH actually exposes. The package document never writes a
 * name that depends on which server-name fallback won.
 */
declare function resolveServerProtection(config: ProtectionConfig | undefined, serverName: string | undefined): ProtectionConfig | undefined;
/** Read and validate the document synchronously (plugin startup). */
declare function loadProtectionSync(path?: string): {
    config?: ProtectionConfig;
    status: ProtectionStatusInfo;
};
/** Read and validate the document asynchronously (routes and tests). */
declare function loadProtection(path?: string): Promise<{
    config?: ProtectionConfig;
    status: ProtectionStatusInfo;
}>;

/** Minimum delay between real cleanups. */
declare const CLEANUP_INTERVAL_MS: number;
/** Fallback TTL for a sidecar when `listSessions()` is unavailable. */
declare const SIDECAR_TTL_MS: number;
/** @deprecated alias kept for tests; same value as {@link SIDECAR_TTL_MS}. */
declare const TTL_MS: number;
/** Fallback maximum number of sidecars kept when `listSessions()` is unavailable. */
declare const MAX_SIDECARS = 500;
/** Age after which a leftover `.tmp` file is removed. */
declare const TMP_MAX_AGE_MS: number;
/** Age after which a `.corrupt-*` quarantine file is removed. */
declare const CORRUPT_MAX_AGE_MS: number;
/** Durable cleanup timestamp marker kept in the sessions directory. */
declare const CLEANUP_MARKER = ".last-cleanup";
/** Logger face used by the cleanup. */
interface CleanupLogger {
    warn(message: string): void;
}
/** Injected dependencies for one cleanup instance. */
interface SidecarCleanupOptions {
    /** Sessions sidecar directory. */
    dir: string;
    /** Clock, injectable for tests. */
    now?: () => number;
    /** Failure sink; cleanup failures never throw. */
    logger?: CleanupLogger;
    /**
     * Resolve the live session ids. Return `undefined` when `sessionQuery` is
     * unavailable so the TTL/count fallback runs instead.
     */
    listSessions?: () => Promise<ReadonlySet<string> | undefined> | ReadonlySet<string> | undefined;
    /** Called after a session sidecar is removed so memory can drop the session. */
    onRemoved?: (sessionId: string) => void;
}
/** What one cleanup pass removed. */
interface CleanupResult {
    ran: boolean;
    removedOrphans: string[];
    removedEmpty: string[];
    removedByTtl: string[];
    removedByLimit: string[];
    removedCorrupt: string[];
    removedTmp: string[];
}
/** Parse the durable marker; accept `{lastCleanupAt}` or a raw timestamp/date. */
declare function parseCleanupMarker(text: string): number | undefined;
/** Whether a real cleanup is due at `now`. */
declare function isCleanupDue(lastCleanupAt: number | undefined, now: number): boolean;
/** One single-flight, durable-marker sidecar cleanup. */
declare class SidecarCleanup {
    private readonly options;
    private readonly now;
    private timer;
    private inFlight;
    constructor(options: SidecarCleanupOptions);
    /**
     * Trigger the startup check and the 24-hour unref timer. Returns a disposer
     * that stops the timer.
     */
    start(): () => void;
    /** Stop the timer. */
    dispose(): void;
    /**
     * Run the cleanup when due. Concurrent callers share the same in-flight run;
     * failures are logged and resolved with `ran: false`.
     */
    maybeRun(): Promise<CleanupResult>;
    private markerPath;
    private readLastCleanup;
    private writeMarker;
    private runOnce;
    private listSessions;
    private readValidSidecars;
    private removeExpired;
    private removeSidecar;
    private fallbackCleanup;
}

/** Probe one state document; missing files are healthy (`ok`). */
declare function probeStateDocument(file: string, dir?: string): Promise<StateDocumentInfo | undefined>;
/** List every registered state document with its probe result. */
declare function listStateDocuments(dir?: string): Promise<StateDocumentsResult>;
/** Export one state document; throws for an unknown id. */
declare function exportStateDocument(file: string, dir?: string): Promise<StateDocumentInfo>;
/** Dependencies needed to reset a state document. */
interface StateDocumentResetDeps {
    policy: McpPolicyController;
    groups: ToolGroupStore;
    devStore: DevTargetStore;
    /** State directory override for tests; defaults to the resolved `$DSH_HOME` directory. */
    dir?: string;
}
/**
 * Back up one document and write an empty current-version document. The
 * policy controller and the in-memory stores are reloaded afterwards.
 */
declare function resetStateDocument(file: string, deps: StateDocumentResetDeps): Promise<StateDocumentInfo>;

/**
 * Health projection for persisted injection rules.
 *
 * A rule is `invalid` only when its owner container is known and the target is
 * provably gone. A partial inventory (an unreadable tool scope, an MCP manager
 * that has not mounted, a missing skill registry) yields `unknown`, which the
 * panel must not offer to batch-delete.
 */

/** De-duplicate and sort issues: invalid first, then by source/owner/name. */
declare function sortIssues(issues: readonly ConfigIssue[]): ConfigIssue[];
/** Issues owned by the Other tools page. */
declare function toolGroupIssues(document: ToolGroupDocument, policy: InjectionPolicy, tools: readonly string[], options: {
    groupsReadable: boolean;
    toolsComplete: boolean;
}): ConfigIssue[];
/** Issues owned by the MCP page. */
declare function mcpIssues(policy: InjectionPolicy, servers: readonly string[], complete: boolean): ConfigIssue[];
/** Issues owned by the Skills page. */
declare function skillIssues(policy: InjectionPolicy, skills: readonly string[], complete: boolean): ConfigIssue[];

/**
 * dsh-tool-manage — Host half.
 *
 * One Loader row with no configuration of its own. It adds the management
 * routes the browser panel calls: skill discovery/read/save/create/delete on
 * the global skill roots, MCP tool metadata, variables, the preset roster, and
 * the MCP/skill injection policy. MCP server entries themselves stay in the
 * `mcp-manager` row's volatile Config, which the panel edits through the
 * settings service — this plugin never keeps a second copy.
 *
 * @module @hcstar/dsh-tool-manage
 */

/** Register the management routes; headless compositions without a web server simply get none. */
declare function apply(ctx: HostContext): void;

export { CLEANUP_INTERVAL_MS, CLEANUP_MARKER, CORRUPT_MAX_AGE_MS, DEFAULT_DESCRIPTION_PROMPT_TEMPLATE, DEFAULT_ISSUE_PROMPT_TEMPLATE, DESCRIPTION_GENERATION_TIMEOUT_MS, DEV_TARGETS_CODEC, DevTargetStore, ISSUE_CODEC, MAX_COMPACT_DESCRIPTION, MAX_DESCRIPTION_PROMPT_TEMPLATE, MAX_DESCRIPTION_TOOLS, MAX_DESCRIPTION_TOOL_CHARS, MAX_ISSUE_DETAIL, MAX_ISSUE_EVIDENCE, MAX_ISSUE_PROMPT_TEMPLATE, MAX_ISSUE_RESOLUTION, MAX_ISSUE_TITLE, MAX_SESSION_TOOL_ENTRIES, MAX_SIDECARS, MCP_GROUP_PREFIX, McpPolicyController, McpStatusLog, POLICY_CODEC, POLICY_MIN_VERSION, POLICY_VERSION, PROMPT_SETTINGS_CODEC, PROMPT_SETTINGS_VERSION, SESSION_VISIBILITY_CODEC, SESSION_VISIBILITY_VERSION, SIDECAR_TTL_MS, SKILL_ROOTS_CODEC, SKILL_ROOTS_VERSION, STATE_DOCUMENTS_PATH, STATE_DOCUMENT_EXPORT_PATH, STATE_DOCUMENT_RESET_PATH, SessionCallContext, SessionVisibilityService, SessionVisibilityStore, SidecarCleanup, TMP_MAX_AGE_MS, TOOL_GROUP_CODEC, TOOL_GROUP_VERSION, TTL_MS, ToolError, ToolGroupStore, ToolManagerMcpServer, VARIABLES_CODEC, VARIABLES_VERSION, allSkillRoots, apply, applySkillFields, assignedGroupOf, attachDevMode, attachMcpServer, attachSessionCallContext, attachSessionVisibilityPrompt, attachToolManagerRoutes, buildToolGroups, clampDescription, coerceMcpEntry, collectDescriptionText, collectOtherTools, compileSkillHides, compileToolDeny, countIssues, createSkillContent, createSkillDocument, createToolManagerTools, decodeVersionedDocument, decodeVersionedText, defaultDescriptionSettings, defaultIssueSettings, defaultMcpEntry, defaultPermissions, defaultSkillRoots, deleteIssue, deleteSkillDocument, deleteVariable, descriptionSettingsPath, devNoticeText, devTargetsPath, diagnoseMcpServer, dshHome, effectiveGroupOf, emptyPolicy, emptySessionVisibilityState, enrichTool, entryToNative, entryToSugar, exportStateDocument, findMcpEntry, generateDescription, getIssue, getVariable, groupDescriptionOf, groupMcpTools, groupNameOf, hasToolGroup, hasVisibleTool, identitySteps, isCleanupDue, isInside, isMcpGroupId, isSessionGroupId, isNotFound as isStateFileNotFound, isVariableName, issueManagePublicName, issueSettingsPath, issuesPath, listIssues, listLocalSkills, listMcpServers, listSkills, listStateDocuments, listVariables, loadProtection, loadProtectionSync, matchDevTarget, mcpDescriptionOf, mcpGroupId, mcpIssues, mcpToolName, mergeMcpEntry, normalizeDevTarget, normalizeGroupDescription, normalizeGroupName, normalizeMcpEntry, normalizePolicy, normalizeProtection, normalizeSessionVisibilityState, normalizeToolGroupDocument, issueManagePublicName as ownIssueManagePublicName, sessionVisibilityPublicName as ownSessionVisibilityPublicName, parseCleanupMarker, parseSkillDocument, parseYamlScalars, policyPath, probeMcpServer, probeStateDocument, promptSettingsPath, protectionOf, protectionPath, readCustomSkillDirectories, readDescriptionSettings, readDevTargets, readIssueDocument, readIssueSettings, readMcpConfig, readPromptSettings, readRuntimeSkillDocument, readSkillDocument, readSkillRootsWithStatus, readToolGroups, readToolGroupsSync, readVariableDocument, readVersionedFile, readVersionedFileSync, redactDiagnostic, registeredMcpServerName, removeMcpServer, renderDescriptionPrompt, renderDescriptionTools, renderIssuePrompt, reportIssue, resetStateDocument, resolveIssueTarget, resolveMcpServer, resolveServerProtection, restartMcpServer, restrictableToolNames, runCodeTool, saveCustomSkillDirectories, saveDescriptionSettings, saveIssueSettings, savePromptSettings, saveSkillDocument, saveVariable, errorMessage as schemaErrorMessage, sessionStatePath, sessionVisibilityPublicName, sessionsDir, setIssueKind, setIssueSeverity, setIssueStatus, setIssueStatuses, setRegisteredMcpServerName, skillIssues, skillRootsPath, sortIssues, splitDocument, splitMcpToolName, stateDir, statePath, statusEventOf, summarizeSkillFile, toNativeToken, toSugarToken, toolDefinitions, toolGroupIssues, toolGroupLabel, toolGroupsPath, truncateDescription, unsupportedMessage, updateIssue, updateIssueSettings, upsertMcpServer, variableNames, variablesPath, writeToolGroups };
export type { CleanupLogger, CleanupResult, DecodeResult, FileReadResult, IssueUpdatePatch, ProtectionConfig, ProtectionInjection, ProtectionLock, ProtectionStatusInfo, SchemaMigration, SessionBrowseTool, SessionCatalogGroup, SessionCatalogResult, SessionGroupBrowseResult, SessionLoadGroupResult, SessionLoadToolResult, SessionVisibilityState, SidecarCleanupOptions, StateDocumentResetDeps, ToolDefinitionLike, ToolRegistryFace, VersionedCodec };
