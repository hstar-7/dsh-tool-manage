import { IncomingMessage, ServerResponse } from 'node:http';

/**
 * Shared wire contracts for the tool manager's Host routes and browser bundle.
 *
 * The Host owns the only authoritative view of the filesystem and of the tool
 * registry; the browser renders these shapes without re-deriving them.
 */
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
/** `GET /dsh-tool-manage/skills` answer. */
interface SkillListResult {
    roots: SkillRootInfo[];
    skills: SkillSummaryInfo[];
    /** Non-fatal discovery problems (unreadable roots, provider failures). */
    warnings: string[];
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
/** One MCP server's injection rule: a default plus per-preset overrides. */
interface McpInjectionRule {
    /** Used when a preset has no explicit entry. */
    default: boolean;
    /** Explicit overrides; an absent key follows `default`. */
    presets: Record<string, boolean>;
}
/**
 * Injection policy, stored by the Host beside the profile.
 *
 * Version 5 drops the per-preset tool/skill masks: the panel no longer has a
 * preset page, and MCP servers and skills each carry their own injection rule
 * instead of one preset-wide mask list.
 */
interface InjectionPolicy {
    version: 5;
    /** Per-MCP-server injection across Agent presets. */
    mcp: Record<string, McpInjectionRule>;
    /** Per-skill injection across Agent presets, keyed by skill name. */
    skillInjection: Record<string, McpInjectionRule>;
    /**
     * Optional per-server text glyphs. A missing key falls back to the server's
     * first character; values may be one or two letters or an emoji.
     */
    icons: Record<string, string>;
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
}
/** `GET /dsh-tool-manage/tools` answer. */
interface OtherToolsResult {
    tools: OtherToolInfo[];
    /** Non-fatal problems while reading agent scopes. */
    warnings: string[];
}
/** One actor a variable's permission applies to: the human at the panel, or the model. */
type VariableActor = 'human' | 'ai';
/** What one actor may do with one variable. */
interface VariablePermissions {
    /** Whether the value may be read; while false the wire carries a mask instead. */
    read: boolean;
    /** Whether the label, description, value, or permissions may be changed. */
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
    /** Both permission sets, so the editor can show and change them. */
    permissions: Record<VariableActor, VariablePermissions>;
    /** The asking actor's own effective permissions. */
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
    permissions?: {
        human?: Partial<VariablePermissions>;
        ai?: Partial<VariablePermissions>;
    };
}

/** The one policy document version this build writes. */
declare const POLICY_VERSION = 5;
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
        tools?: {
            restrict(filter: {
                deny?: readonly string[];
            }): () => void;
        };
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
/** The Host services the policy uses. */
interface PolicyHost {
    on(event: string, listener: (...args: unknown[]) => void): () => void;
    get(name: string): unknown;
    logger?: {
        warn(message: string): void;
    };
}
/** Resolve the policy file under `$DSH_HOME`. */
declare function policyPath(environment?: NodeJS.ProcessEnv, home?: string): string;
/** A document with no narrowing: every preset sees everything. */
declare function emptyPolicy(): InjectionPolicy;
/** Validate and copy a whole policy document, accepting every shipped version. */
declare function normalizePolicy(input: unknown): InjectionPolicy;
/** Compute the global tool names one preset must not see. */
declare function compileToolDeny(policy: InjectionPolicy, presetId: string | undefined, toolNames: readonly string[]): string[];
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
/** Live narrowing of the tool registry and skill catalog, one set per Agent. */
declare class McpPolicyController {
    private readonly host;
    private readonly path;
    private policy;
    private readonly toolMasks;
    private readonly toolSignatures;
    private readonly skillMasks;
    private readonly skillSignatures;
    private timer;
    private defaultId;
    private loadError;
    private backupPath;
    private writeBlocked;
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
    /** The current document, for the panel and the Agent tools. */
    current(): InjectionPolicy;
    /** Load state when the stored document could not be used as-is. */
    status(): PolicyStatusInfo;
    /** Persist a complete document and re-apply it to every live Agent. */
    save(input: unknown): Promise<InjectionPolicy>;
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
    tools?: {
        definitions(scope?: unknown): readonly {
            name: string;
            description: string;
            parameters: Record<string, unknown>;
        }[];
    };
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

/** The seven model-facing tool definitions this plugin exposes. */
declare function createToolManagerTools(ctx: HostContext, policy: McpPolicyController): ToolDefinitionFace[];

/** The Host-internal MCP server for the tool manager. */
declare class ToolManagerMcpServer {
    private readonly ctx;
    private server;
    private readonly token;
    private readonly tools;
    private readonly streams;
    private protocolVersion;
    private sessionId;
    constructor(ctx: HostContext, policy: McpPolicyController);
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
/**
 * Start the in-Host MCP server and register it with the MCP manager.
 *
 * Registration makes the server visible on the MCP page as a plugin-provided
 * entry and publishes its tools as `mcp__<serverName>__*`. A profile that has
 * no MCP manager simply gets no server: the panel's routes still work.
 */
declare function attachMcpServer(ctx: HostContext, policy: McpPolicyController): void;

/** Resolve `$DSH_HOME` the same way every state file does. */
declare function dshHome(environment?: NodeJS.ProcessEnv, home?: string): string;
/** Resolve the state directory, migrating the pre-rename name once. */
declare function stateDir(environment?: NodeJS.ProcessEnv, home?: string): string;
/** Resolve one file inside the state directory. */
declare function statePath(name: string, environment?: NodeJS.ProcessEnv, home?: string): string;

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

/** The Host services this collector reads. */
interface OtherToolsHost {
    get(name: string): unknown;
    on?(event: string, listener: (payload: unknown) => void): () => void;
}
/**
 * Collect the non-MCP tool catalog.
 * @param host - the plugin Host context.
 * @returns sorted tools plus non-fatal read problems.
 */
declare function collectOtherTools(host: OtherToolsHost): OtherToolsResult;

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

/** Services this module reaches. */
interface VariableHost {
    get(name: string): unknown;
}
/** Resolve the metadata file under `$DSH_HOME`. */
declare function variablesPath(environment?: NodeJS.ProcessEnv, home?: string): string;
/** What a newly created variable allows: the owner keeps everything, the model may rotate but not read or delete. */
declare function defaultPermissions(): Record<VariableActor, VariablePermissions>;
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
/** Lifecycle of one issue. */
type IssueStatus = 'open' | 'resolved' | 'dismissed';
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
    /** Set to `human` when a person changes severity; later reports must not raise it again. */
    severitySource?: 'agent' | 'human';
    /** How many reports hit this target + normalized title. */
    count: number;
    firstSeen: string;
    lastSeen: string;
    /** Set when a resolved issue received a new report and reopened. */
    reopenedAt?: string;
}
/** Aggregate counts shown on the tab and in the list header. */
interface IssueCounts {
    open: number;
    resolved: number;
    dismissed: number;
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
}
/** Fields one report writes. */
interface IssueReportInput {
    target: IssueTarget;
    title: string;
    detail: string;
    evidence?: string;
    severity?: IssueSeverity;
}

/** Document shape version. */
declare const DOCUMENT_VERSION = 1;
declare const MAX_ISSUE_TITLE = 200;
declare const MAX_ISSUE_DETAIL = 4000;
declare const MAX_ISSUE_EVIDENCE = 2000;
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
/** Change one issue's severity; the panel is the only caller. */
declare function setIssueSeverity(id: string, severity: IssueSeverity): Promise<IssueRecord>;
/** Read only the status counts, for the panel tab badge. */
declare function countIssues(): Promise<IssueCounts>;
/** Result of one batch status change. */
interface IssueStatusBatchResult {
    issues: IssueRecord[];
    missing: string[];
}
/** Change many statuses in one read/write transaction; ids are capped to keep one request bounded. */
declare function setIssueStatuses(ids: readonly string[], status: IssueStatus): Promise<IssueStatusBatchResult>;
/** Change one issue's status; the panel is the only caller. */
declare function setIssueStatus(id: string, status: IssueStatus): Promise<IssueRecord>;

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

/**
 * Prompt assembly for the issue "one-click handle" flow.
 *
 * The template is user-editable and stored by the Host; this module only
 * performs literal placeholder replacement. It never evaluates template text
 * and never calls a model, so rendering is deterministic and testable.
 */

/** Built-in template used until the user saves their own. */
declare const DEFAULT_ISSUE_PROMPT_TEMPLATE = "\u8BF7\u5904\u7406\u4EE5\u4E0B {{count}} \u4E2A\u95EE\u9898\u3002\u5B83\u4EEC\u662F AI \u5728\u4F7F\u7528\u4E2D\u4E0A\u62A5\u3001\u7531\u4EBA\u7B5B\u9009\u786E\u8BA4\u7684\uFF1B\u5148\u786E\u8BA4\u95EE\u9898\u771F\u5B9E\u5B58\u5728\uFF0C\u518D\u52A8\u624B\u3002\n\n{{issues}}\n\n\u989D\u5916\u8981\u6C42\uFF1A\n{{extra}}\n\n\u8981\u6C42\uFF1A\n1. \u5148\u590D\u73B0\u6216\u786E\u8BA4\u95EE\u9898\uFF1B\u65E0\u6CD5\u590D\u73B0\u5C31\u8BF4\u660E\u539F\u56E0\u5E76\u505C\u4E0B\u3002\n2. \u6709\u672C\u5730\u53EF\u5199\u6587\u4EF6\u7684\uFF08Skill\uFF09\uFF0C\u5148\u8BFB\u5BF9\u5E94\u6587\u4EF6\uFF0C\u53EA\u6539\u4E0E\u8BE5\u95EE\u9898\u76F8\u5173\u7684\u90E8\u5206\uFF0C\u4FDD\u6301\u5176\u5B83\u5185\u5BB9\u4E0D\u53D8\u3002\n3. MCP \u5DE5\u5177\u3001\u53EA\u8BFB Skill \u548C\u7CFB\u7EDF\u5DE5\u5177\u53EA\u505A\u8BCA\u65AD/\u8BB0\u5F55\uFF0C\u4E0D\u8981\u4FEE\u6539\u4E0A\u6E38\u6E90\u7801\uFF1B\u7ED9\u51FA\u590D\u73B0\u6B65\u9AA4\u3001\u8BC1\u636E\u548C\u4FEE\u590D\u5EFA\u8BAE\u3002\n4. \u73AF\u5883\u7C7B\u95EE\u9898\u5148\u6536\u96C6\u7248\u672C\u3001\u65E5\u5FD7\u3001\u914D\u7F6E\u7B49\u8BC1\u636E\uFF0C\u518D\u7ED9\u7ED3\u8BBA\u3002\n5. \u5982\u679C\u5F53\u524D\u5DE5\u4F5C\u533A\u6216\u6C99\u7BB1\u6CA1\u6709\u5199\u6743\u9650\uFF0C\u5148\u505C\u4E0B\u5E76\u544A\u8BC9\u6211\u3002\n6. \u5904\u7406\u5B8C\u8BF4\u660E\u6539\u4E86\u4EC0\u4E48\u3001\u4E3A\u4EC0\u4E48\uFF0C\u5E76\u63D0\u9192\u6211\u56DE\u201C\u5DE5\u5177\u7BA1\u7406 \u2192 \u95EE\u9898\u201D\u66F4\u65B0\u5BF9\u5E94\u8BB0\u5F55\u7684\u72B6\u6001\u3002";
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

export { DEFAULT_ISSUE_PROMPT_TEMPLATE, MAX_ISSUE_DETAIL, MAX_ISSUE_EVIDENCE, MAX_ISSUE_PROMPT_TEMPLATE, MAX_ISSUE_TITLE, McpPolicyController, POLICY_VERSION, ToolError, ToolManagerMcpServer, apply, applySkillFields, attachMcpServer, coerceMcpEntry, collectOtherTools, compileSkillHides, compileToolDeny, countIssues, createSkillContent, createSkillDocument, createToolManagerTools, defaultIssueSettings, defaultMcpEntry, defaultPermissions, defaultSkillRoots, deleteSkillDocument, deleteVariable, dshHome, emptyPolicy, entryToNative, entryToSugar, findMcpEntry, getVariable, groupMcpTools, isInside, isVariableName, issueSettingsPath, issuesPath, listIssues, listLocalSkills, listMcpServers, listSkills, listVariables, mcpToolName, mergeMcpEntry, normalizeMcpEntry, normalizePolicy, parseSkillDocument, parseYamlScalars, policyPath, probeMcpServer, readIssueDocument, readIssueSettings, readMcpConfig, readSkillDocument, removeMcpServer, renderIssuePrompt, reportIssue, resolveIssueTarget, restartMcpServer, saveIssueSettings, saveSkillDocument, saveVariable, setIssueSeverity, setIssueStatus, setIssueStatuses, splitDocument, splitMcpToolName, stateDir, statePath, summarizeSkillFile, toNativeToken, toSugarToken, upsertMcpServer, variableNames, variablesPath };
