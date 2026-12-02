// src/host/mcp-server.ts
import { randomBytes } from "crypto";
import { createServer } from "http";

// src/shared/identity.ts
var SERVER_NAME = "dsh-tool-manage";
var LEGACY_SERVER_NAME = "tool-manager";
var ROUTE_BASE = "dsh-tool-manage";

// src/shared/variables.ts
var VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
var SUGAR_TOKEN = /\{\{\s*([^{}]+?)\s*\}\}/g;
var NATIVE_TOKEN = /\$\{credential:([A-Za-z_][A-Za-z0-9_]*)\}/g;
function isVariableName(value) {
  return VARIABLE_NAME.test(value);
}
function mapEntryStrings(entry, map) {
  const next = { ...entry };
  if (typeof entry.command === "string") next.command = map(entry.command);
  if (Array.isArray(entry.args)) next.args = entry.args.map(map);
  if (typeof entry.cwd === "string") next.cwd = map(entry.cwd);
  if (typeof entry.url === "string") next.url = map(entry.url);
  if (entry.env !== void 0) {
    next.env = Object.fromEntries(Object.entries(entry.env).map(([key, value]) => [key, map(value)]));
  }
  if (entry.headers !== void 0) {
    next.headers = Object.fromEntries(Object.entries(entry.headers).map(([key, value]) => [key, map(value)]));
  }
  return next;
}
function toNativeToken(value, known) {
  return value.replace(
    SUGAR_TOKEN,
    (match, name) => isVariableName(name) && known(name) ? `\${credential:${name}}` : match
  );
}
function toSugarToken(value, known) {
  return value.replace(NATIVE_TOKEN, (match, name) => known(name) ? `{{${name}}}` : match);
}

// src/shared/mcp.ts
var MCP_SERVER_NAME = /^[A-Za-z0-9_-]{1,32}$/;
var DEFAULT_RECONNECT = {
  enabled: true,
  initialDelayMs: 500,
  maxDelayMs: 3e4,
  maxAttempts: 10
};
function defaultMcpEntry() {
  return {
    transport: "stdio",
    command: "",
    args: [],
    env: {},
    cwd: "",
    url: "",
    headers: {},
    enabled: true,
    startupTimeoutMs: 3e4,
    reconnect: { ...DEFAULT_RECONNECT }
  };
}
function isMcpTransport(value) {
  return value === "stdio" || value === "streamable-http";
}
function isRecord(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
function stringOr(value, fallback) {
  return typeof value === "string" ? value : fallback;
}
function stringArrayOr(value, fallback) {
  return Array.isArray(value) ? value.filter((item) => typeof item === "string") : fallback;
}
function stringMapOr(value, fallback) {
  if (!isRecord(value)) return fallback;
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === "string") out[key] = item;
  }
  return out;
}
function positiveOr(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}
function coerceMcpEntry(raw) {
  const base = defaultMcpEntry();
  if (!isRecord(raw)) return base;
  const transport = isMcpTransport(raw["transport"]) ? raw["transport"] : base.transport;
  const reconnectRaw = isRecord(raw["reconnect"]) ? raw["reconnect"] : {};
  const reconnect = {
    enabled: typeof reconnectRaw["enabled"] === "boolean" ? reconnectRaw["enabled"] : DEFAULT_RECONNECT.enabled,
    initialDelayMs: positiveOr(reconnectRaw["initialDelayMs"], DEFAULT_RECONNECT.initialDelayMs),
    maxDelayMs: positiveOr(reconnectRaw["maxDelayMs"], DEFAULT_RECONNECT.maxDelayMs),
    maxAttempts: positiveOr(reconnectRaw["maxAttempts"], DEFAULT_RECONNECT.maxAttempts)
  };
  const toolCallTimeoutMs = positiveOr(raw["toolCallTimeoutMs"], 0);
  const closeTimeoutMs = positiveOr(raw["closeTimeoutMs"], 0);
  const toolLoading = raw["toolLoading"];
  const oauth = isRecord(raw["oauth"]) ? raw["oauth"] : void 0;
  return normalizeMcpEntry({
    transport,
    command: stringOr(raw["command"], base.command),
    args: stringArrayOr(raw["args"], base.args),
    env: stringMapOr(raw["env"], base.env),
    cwd: stringOr(raw["cwd"], base.cwd),
    url: stringOr(raw["url"], base.url),
    headers: stringMapOr(raw["headers"], base.headers),
    enabled: typeof raw["enabled"] === "boolean" ? raw["enabled"] : base.enabled,
    startupTimeoutMs: positiveOr(raw["startupTimeoutMs"], base.startupTimeoutMs),
    ...toolCallTimeoutMs > 0 ? { toolCallTimeoutMs } : {},
    ...closeTimeoutMs > 0 ? { closeTimeoutMs } : {},
    reconnect,
    ...toolLoading === "eager" || toolLoading === "on-demand" ? { toolLoading } : {},
    ...oauth === void 0 ? {} : { oauth }
  });
}
function cloneMcpEntry(entry) {
  return structuredClone(entry);
}
function normalizeMcpEntry(entry) {
  const next = cloneMcpEntry(entry);
  if (next.transport === "stdio") {
    next.url = "";
    next.headers = {};
  } else {
    next.command = "";
    next.args = [];
    next.env = {};
    next.cwd = "";
  }
  next.args = next.args.filter((arg) => arg !== "");
  if (next.toolCallTimeoutMs === void 0 || !Number.isFinite(next.toolCallTimeoutMs) || next.toolCallTimeoutMs <= 0) {
    delete next.toolCallTimeoutMs;
  }
  if (next.closeTimeoutMs !== void 0 && (!Number.isFinite(next.closeTimeoutMs) || next.closeTimeoutMs <= 0)) {
    delete next.closeTimeoutMs;
  }
  if (!Number.isFinite(next.startupTimeoutMs) || next.startupTimeoutMs <= 0) next.startupTimeoutMs = 3e4;
  return next;
}

// src/host/mcp-tools.ts
var MCP_TOOL_PREFIX = "mcp__";
function splitMcpToolName(name) {
  if (!name.startsWith(MCP_TOOL_PREFIX)) return void 0;
  const rest = name.slice(MCP_TOOL_PREFIX.length);
  const separator = rest.indexOf("__");
  if (separator <= 0) return void 0;
  const server = rest.slice(0, separator);
  const tool = rest.slice(separator + 2);
  if (tool === "") return void 0;
  return { server, tool };
}
function mcpToolName(server, tool) {
  return `${MCP_TOOL_PREFIX}${server}__${tool}`;
}
function groupMcpTools(definitions) {
  const servers = {};
  for (const definition of definitions) {
    const parsed = splitMcpToolName(definition.name);
    if (parsed === void 0) continue;
    const list = servers[parsed.server] ?? [];
    list.push({ name: parsed.tool, description: definition.description, parameters: definition.parameters });
    servers[parsed.server] = list;
  }
  for (const list of Object.values(servers)) list.sort((left, right) => left.name.localeCompare(right.name));
  return { servers };
}

// src/host/tool-kit.ts
function asRecord(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return void 0;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null ? value : void 0;
}
function argsRecord(args) {
  const record = asRecord(args);
  if (record === void 0) throw new Error("arguments must be a JSON object");
  return record;
}
function readString(record, key) {
  const value = record[key];
  if (value === void 0) return void 0;
  if (typeof value !== "string") throw new Error(`argument "${key}" must be a string`);
  return value;
}
function requireString(record, key) {
  const value = readString(record, key);
  if (value === void 0 || value.trim() === "") throw new Error(`argument "${key}" is required`);
  return value;
}
function readEnum(record, key, values) {
  const value = record[key];
  if (value === void 0) return void 0;
  if (typeof value !== "string" || !values.includes(value)) {
    throw new Error(`argument "${key}" must be one of ${values.join(", ")}`);
  }
  return value;
}
function requireEnum(record, key, values) {
  const value = readEnum(record, key, values);
  if (value === void 0) throw new Error(`argument "${key}" is required`);
  return value;
}
function readBoolean(record, key) {
  const value = record[key];
  if (value === void 0) return void 0;
  if (typeof value !== "boolean") throw new Error(`argument "${key}" must be a boolean`);
  return value;
}
function readNumber(record, key) {
  const value = record[key];
  if (value === void 0) return void 0;
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`argument "${key}" must be a finite number`);
  return value;
}
function readStringArray(record, key) {
  const value = record[key];
  if (value === void 0) return void 0;
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new Error(`argument "${key}" must be an array of strings`);
  }
  return value;
}
function readObject(record, key) {
  const value = record[key];
  if (value === void 0) return void 0;
  const object = asRecord(value);
  if (object === void 0) throw new Error(`argument "${key}" must be an object`);
  return object;
}
function renderJson(value) {
  const text = JSON.stringify(value, null, 2);
  return [{ type: "text", text: text === void 0 ? "null" : text }];
}
var ToolError = class extends Error {
  /** Stable code the caller can branch on. */
  code;
  constructor(code, message) {
    super(message);
    this.name = "ToolError";
    this.code = code;
  }
};
function requireConfirm(record, action) {
  if (record["confirm"] !== true) {
    throw new ToolError("confirmation_required", `${action} requires "confirm": true`);
  }
}

// src/host/mcp-config.ts
function settingsOf(ctx) {
  const value = ctx.get("settings");
  if (typeof value !== "object" || value === null) return void 0;
  return typeof Reflect.get(value, "describe") === "function" ? value : void 0;
}
function managerOf(ctx) {
  const value = ctx.get("mcpManager");
  if (typeof value !== "object" || value === null) return void 0;
  return value;
}
function readMcpConfig(ctx) {
  const settings = settingsOf(ctx);
  if (settings === void 0) return void 0;
  try {
    const descriptors = settings.describe();
    const exact = descriptors.find((descriptor2) => descriptor2.ns === "mcp-manager");
    const shaped = descriptors.find((descriptor2) => {
      const value2 = asRecord(descriptor2.value);
      return value2 !== void 0 && asRecord(value2["servers"]) !== void 0;
    });
    const descriptor = exact ?? shaped;
    if (descriptor === void 0) return void 0;
    const value = asRecord(descriptor.value);
    const raw = value === void 0 ? {} : asRecord(value["servers"]) ?? {};
    const servers = {};
    for (const [name, entry] of Object.entries(raw)) servers[name] = coerceMcpEntry(entry);
    return { ns: descriptor.ns, revision: descriptor.revision, servers };
  } catch {
    return void 0;
  }
}
function liveMcpServers(ctx) {
  try {
    const raw = managerOf(ctx)?.config?.servers?.get() ?? {};
    const servers = {};
    for (const [name, entry] of Object.entries(raw)) servers[name] = coerceMcpEntry(entry);
    return servers;
  } catch {
    return {};
  }
}
function listMcpServers(ctx) {
  const warnings = [];
  const snapshot = readMcpConfig(ctx);
  const servers = snapshot?.servers ?? liveMcpServers(ctx);
  const manager = managerOf(ctx);
  let views = [];
  if (manager?.list !== void 0) {
    try {
      views = manager.list();
    } catch (error) {
      warnings.push(`\u8BFB\u53D6 MCP \u8FD0\u884C\u72B6\u6001\u5931\u8D25\uFF1A${messageOf(error)}`);
    }
  }
  let tools = {};
  try {
    const registry = ctx.get("tools");
    tools = groupMcpTools(registry?.definitions() ?? []).servers;
  } catch (error) {
    warnings.push(`\u8BFB\u53D6 MCP \u5DE5\u5177\u5931\u8D25\uFF1A${messageOf(error)}`);
  }
  const viewByName = new Map(views.map((view) => [view.name, view]));
  const names = /* @__PURE__ */ new Set([...Object.keys(servers), ...viewByName.keys()]);
  const out = [];
  for (const name of [...names].sort((left, right) => left.localeCompare(right))) {
    const entry = servers[name];
    const view = viewByName.get(name);
    out.push({
      name,
      configured: entry !== void 0,
      registered: entry === void 0 && view !== void 0,
      // A plugin-registered server has no stored entry; its durable switch is
      // the live instance, so report that instead of assuming "enabled".
      enabled: entry?.enabled ?? view?.status?.state !== "disabled",
      transport: entry?.transport ?? "unknown",
      endpoint: entry === void 0 ? "" : entry.transport === "stdio" ? entry.command : entry.url,
      ...view === void 0 ? {} : { status: view.status },
      tools: (tools[name] ?? []).map((tool) => tool.name)
    });
  }
  return { servers: out, warnings };
}
function findMcpEntry(ctx, name) {
  return (readMcpConfig(ctx)?.servers ?? liveMcpServers(ctx))[name];
}
function mergeMcpEntry(base, patch) {
  const source = base ?? defaultMcpEntry();
  const transport = patch["transport"] === void 0 ? source.transport : patch["transport"];
  if (!isMcpTransport(transport)) throw new Error('entry.transport must be "stdio" or "streamable-http"');
  const reconnectSource = source.reconnect ?? DEFAULT_RECONNECT;
  const reconnectPatch = asRecord(patch["reconnect"]);
  const reconnect = {
    enabled: readBoolean2(reconnectPatch, "enabled") ?? reconnectSource.enabled,
    initialDelayMs: readPositive(reconnectPatch, "initialDelayMs") ?? reconnectSource.initialDelayMs,
    maxDelayMs: readPositive(reconnectPatch, "maxDelayMs") ?? reconnectSource.maxDelayMs,
    maxAttempts: readPositive(reconnectPatch, "maxAttempts") ?? reconnectSource.maxAttempts
  };
  const toolCallTimeoutMs = optionalPositive(patch, "toolCallTimeoutMs", source.toolCallTimeoutMs);
  const closeTimeoutMs = optionalPositive(patch, "closeTimeoutMs", source.closeTimeoutMs);
  const toolLoading = patch["toolLoading"] ?? source.toolLoading;
  if (toolLoading !== void 0 && toolLoading !== "eager" && toolLoading !== "on-demand") {
    throw new Error('entry.toolLoading must be "eager" or "on-demand"');
  }
  const oauth = patch["oauth"] === void 0 ? source.oauth : asRecord(patch["oauth"]);
  const next = normalizeMcpEntry({
    transport,
    command: readString2(patch, "command") ?? source.command,
    args: readStringArray2(patch, "args") ?? source.args,
    env: readStringMap(patch, "env") ?? source.env,
    cwd: readString2(patch, "cwd") ?? source.cwd,
    url: readString2(patch, "url") ?? source.url,
    headers: readStringMap(patch, "headers") ?? source.headers,
    enabled: readBoolean2(patch, "enabled") ?? source.enabled,
    startupTimeoutMs: readPositive(patch, "startupTimeoutMs") ?? source.startupTimeoutMs,
    ...toolCallTimeoutMs === void 0 ? {} : { toolCallTimeoutMs },
    ...closeTimeoutMs === void 0 ? {} : { closeTimeoutMs },
    reconnect,
    ...toolLoading === void 0 ? {} : { toolLoading },
    ...oauth === void 0 ? {} : { oauth }
  });
  if (next.transport === "stdio" && next.command.trim() === "") {
    throw new Error("a stdio server requires a non-empty command");
  }
  if (next.transport === "streamable-http" && next.url.trim() === "") {
    throw new Error("a streamable-http server requires a non-empty url");
  }
  return next;
}
function isConflict(error) {
  return typeof error === "object" && error !== null && Reflect.get(error, "code") === "SETTINGS_CONFLICT";
}
function isNestedTransaction(error) {
  return error instanceof Error && error.message.includes("HMR transactions cannot be nested");
}
async function writeMcpServers(ctx, mutate) {
  const settings = settingsOf(ctx);
  if (settings === void 0) throw new Error("settings service is unavailable; MCP servers cannot be saved");
  let lastError;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const snapshot = readMcpConfig(ctx);
    if (snapshot === void 0) throw new Error("mcp-manager settings row is unavailable");
    const next = mutate(snapshot.servers);
    try {
      await settings.replace(snapshot.ns, { servers: next }, snapshot.revision);
      return next;
    } catch (error) {
      lastError = error;
      if (isNestedTransaction(error)) {
        throw new ToolError(
          "unavailable",
          "MCP \u914D\u7F6E\u5199\u5165\u88AB\u5BBF\u4E3B\u7684\u914D\u7F6E\u4E8B\u52A1\u62D2\u7EDD\uFF08HMR transactions cannot be nested\uFF09\u3002\u8BF7\u4ECE\u300C\u5DE5\u5177\u7BA1\u7406 \u2192 MCP \u670D\u52A1\u300D\u9762\u677F\u4FEE\u6539\uFF1BAgent \u5DE5\u5177\u65E0\u6CD5\u5728\u914D\u7F6E\u4E8B\u52A1\u5185\u5199\u5BBF\u4E3B\u914D\u7F6E\u3002"
        );
      }
      if (attempt > 0 || !isConflict(error)) throw error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
async function upsertMcpServer(ctx, name, patch) {
  if (!MCP_SERVER_NAME.test(name)) {
    throw new Error("server name must match /^[A-Za-z0-9_-]{1,32}$/");
  }
  const manager = managerOf(ctx);
  if (manager?.list !== void 0) {
    const view = manager.list().find((candidate) => candidate.name === name);
    if (view !== void 0 && !view.configured) {
      throw new Error(`server "${name}" is contributed by a plugin and cannot be edited here`);
    }
  }
  let entry;
  await writeMcpServers(ctx, (servers) => {
    entry = mergeMcpEntry(servers[name], patch);
    return { ...servers, [name]: entry };
  });
  return entry;
}
async function removeMcpServer(ctx, name) {
  const snapshot = readMcpConfig(ctx);
  if (snapshot === void 0) {
    throw new Error("settings service is unavailable; MCP servers cannot be removed");
  }
  if (!Object.hasOwn(snapshot.servers, name)) {
    const view = managerOf(ctx)?.list?.().find((candidate) => candidate.name === name);
    if (view !== void 0) throw new Error(`server "${name}" is contributed by a plugin and cannot be removed here`);
    throw new Error(`unknown MCP server "${name}"`);
  }
  await writeMcpServers(ctx, (servers) => {
    const next = { ...servers };
    delete next[name];
    return next;
  });
}
async function probeMcpServer(ctx, name, options) {
  const manager = managerOf(ctx);
  if (manager?.probe === void 0) throw new Error("mcpManager service is unavailable; the server cannot be probed");
  return await manager.probe(name, {
    ...options.signal === void 0 ? {} : { signal: options.signal },
    ...options.timeoutMs === void 0 ? {} : { timeoutMs: options.timeoutMs }
  });
}
async function restartMcpServer(ctx, name) {
  const manager = managerOf(ctx);
  if (manager?.restart === void 0)
    throw new Error("mcpManager service is unavailable; the server cannot be restarted");
  await manager.restart(name);
}
function mcpServerTools(ctx, name) {
  try {
    const registry = ctx.get("tools");
    return groupMcpTools(registry?.definitions() ?? []).servers[name] ?? [];
  } catch {
    return [];
  }
}
function readString2(patch, key) {
  const value = patch[key];
  if (value === void 0) return void 0;
  if (typeof value !== "string") throw new Error(`entry.${key} must be a string`);
  return value;
}
function readBoolean2(patch, key) {
  if (patch === void 0) return void 0;
  const value = patch[key];
  if (value === void 0) return void 0;
  if (typeof value !== "boolean") throw new Error(`entry.${key} must be a boolean`);
  return value;
}
function readPositive(patch, key) {
  if (patch === void 0) return void 0;
  const value = patch[key];
  if (value === void 0) return void 0;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new Error(`entry.${key} must be a positive finite number`);
  }
  return value;
}
function optionalPositive(patch, key, fallback) {
  if (!Object.hasOwn(patch, key)) return fallback;
  const value = patch[key];
  if (value === null) return void 0;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new Error(`entry.${key} must be a positive finite number or null`);
  }
  return value;
}
function readStringArray2(patch, key) {
  const value = patch[key];
  if (value === void 0) return void 0;
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new Error(`entry.${key} must be an array of strings`);
  }
  return value;
}
function readStringMap(patch, key) {
  const value = patch[key];
  if (value === void 0) return void 0;
  const map = asRecord(value);
  if (map === void 0) throw new Error(`entry.${key} must be an object of strings`);
  const out = {};
  for (const [entryKey, entryValue] of Object.entries(map)) {
    if (typeof entryValue !== "string") throw new Error(`entry.${key}.${entryKey} must be a string`);
    out[entryKey] = entryValue;
  }
  return out;
}
function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

// src/host/other-tools.ts
var MAX_TOOLS = 500;
function presetOf(host, agent) {
  try {
    const registry = host.get("agentPresets");
    const selected = registry?.presetForSession?.(agent.session);
    if (typeof selected === "string" && selected !== "") return selected;
  } catch {
  }
  const header = agent.session?.header?.agentPreset;
  return typeof header === "string" && header !== "" ? header : void 0;
}
function remember(map, definition, preset, global) {
  if (definition.name.startsWith(MCP_TOOL_PREFIX)) return;
  if (definition.name === "run_code") return;
  const existing = map.get(definition.name);
  if (existing === void 0) {
    map.set(definition.name, {
      name: definition.name,
      description: definition.description,
      parameters: definition.parameters,
      global,
      presets: preset === void 0 ? [] : [preset]
    });
    return;
  }
  if (global) existing.global = true;
  if (preset !== void 0 && !existing.presets.includes(preset)) existing.presets.push(preset);
}
function collectOtherTools(host) {
  const map = /* @__PURE__ */ new Map();
  const warnings = [];
  try {
    const tools2 = host.get("tools");
    for (const definition of tools2?.definitions() ?? []) remember(map, definition, void 0, true);
  } catch (error) {
    warnings.push(`\u5168\u5C40\u5DE5\u5177\u6CE8\u518C\u8868\u8BFB\u53D6\u5931\u8D25\uFF1A${error instanceof Error ? error.message : String(error)}`);
  }
  let agents = [];
  try {
    agents = host.get("agents")?.list() ?? [];
  } catch {
    agents = [];
  }
  for (const agent of agents) {
    const preset = presetOf(host, agent);
    try {
      const tools2 = agent.ctx.tools;
      for (const definition of tools2?.definitions() ?? []) remember(map, definition, preset, false);
    } catch {
    }
  }
  const tools = [...map.values()].sort((left, right) => left.name.localeCompare(right.name)).slice(0, MAX_TOOLS);
  if (map.size > MAX_TOOLS) warnings.push(`\u5DE5\u5177\u6570\u91CF\u8D85\u8FC7 ${String(MAX_TOOLS)}\uFF0C\u53EA\u5C55\u793A\u524D ${String(MAX_TOOLS)} \u4E2A\u3002`);
  return { tools, warnings };
}

// src/host/skills.ts
import { homedir } from "os";
import { basename, dirname, isAbsolute, join, relative, sep } from "path";
import { mkdir, readFile, readdir, realpath, rm, stat, unlink, writeFile } from "fs/promises";

// src/host/frontmatter.ts
var SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
var TOP_KEY = /^([A-Za-z0-9_-]+):(.*)$/;
function normalize(raw) {
  return raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
}
function splitDocument(raw) {
  const text = normalize(raw);
  const lines = text.split("\n");
  if (lines[0] !== "---") return void 0;
  let close = -1;
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index] === "---") {
      close = index;
      break;
    }
  }
  if (close < 0) return void 0;
  return { yamlLines: lines.slice(1, close), body: lines.slice(close + 1).join("\n") };
}
function parseScalar(raw) {
  const value = raw.trim();
  if (value === "") return "";
  if (value === "true") return true;
  if (value === "false") return false;
  if (value === "null" || value === "~") return null;
  if (value.startsWith('"')) {
    try {
      return JSON.parse(value);
    } catch {
      return value.replace(/^"|"$/g, "").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    }
  }
  if (value.startsWith("'")) {
    return value.replace(/^'|'$/g, "").replace(/''/g, "'");
  }
  const comment = value.indexOf(" #");
  return comment < 0 ? value : value.slice(0, comment).trim();
}
function parseYamlScalars(lines) {
  const out = {};
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const match = TOP_KEY.exec(line);
    if (match === null) continue;
    const key = match[1];
    if (key === void 0) continue;
    let value = (match[2] ?? "").trim();
    const blockScalar = value === "" || value.startsWith("|") || value.startsWith(">");
    if (!blockScalar) {
      out[key] = parseScalar(value);
      continue;
    }
    const block = [];
    let cursor = index + 1;
    for (; cursor < lines.length; cursor += 1) {
      const candidate = lines[cursor] ?? "";
      if (candidate === "") {
        block.push("");
        continue;
      }
      if (!/^\s/.test(candidate)) break;
      block.push(candidate);
    }
    index = cursor - 1;
    if (block.length === 0) {
      out[key] = "";
      continue;
    }
    const indents = block.filter((entry) => entry.trim() !== "").map((entry) => /^\s*/.exec(entry)?.[0].length ?? 0);
    const indent = indents.length === 0 ? 0 : Math.min(...indents);
    const dedented = block.map((entry) => entry.slice(Math.min(indent, entry.length)));
    value = value.startsWith(">") ? dedented.join(" ").replace(/[ \t]+/g, " ").trim() : dedented.join("\n").replace(/\n+$/, "");
    out[key] = value;
  }
  return out;
}
function stringField(data, key) {
  const value = data[key];
  return typeof value === "string" && value.length > 0 ? value : void 0;
}
function booleanField(data, key) {
  const value = data[key];
  if (value === void 0 || value === null) return void 0;
  if (typeof value === "boolean") return value;
  return "invalid";
}
function parseSkillDocument(raw, fallbackName) {
  const split = splitDocument(raw);
  if (split === void 0) {
    return {
      name: fallbackName,
      description: "",
      disableModelInvocation: false,
      userInvocable: true,
      body: normalize(raw).replace(/^\n+/, ""),
      valid: false,
      issue: "\u7F3A\u5C11 YAML frontmatter\uFF08\u6587\u4EF6\u5FC5\u987B\u4EE5 --- \u5F00\u5934\u5E76\u95ED\u5408\uFF09"
    };
  }
  const data = parseYamlScalars(split.yamlLines);
  const declaredName = stringField(data, "name");
  const description = stringField(data, "description");
  const whenToUse = stringField(data, "whenToUse");
  const modelFlag = booleanField(data, "disable-model-invocation");
  const userFlag = booleanField(data, "user-invocable");
  const issues = [];
  if (declaredName === void 0) issues.push("\u7F3A\u5C11 name");
  else if (!SKILL_NAME_PATTERN.test(declaredName)) issues.push(`name "${declaredName}" \u4E0D\u662F kebab-case`);
  if (description === void 0) issues.push("\u7F3A\u5C11 description");
  if (modelFlag === "invalid") issues.push("disable-model-invocation \u5FC5\u987B\u662F\u5E03\u5C14\u503C");
  if (userFlag === "invalid") issues.push("user-invocable \u5FC5\u987B\u662F\u5E03\u5C14\u503C");
  return {
    name: declaredName ?? fallbackName,
    description: description ?? "",
    ...whenToUse === void 0 ? {} : { whenToUse },
    disableModelInvocation: modelFlag === true,
    userInvocable: userFlag !== false,
    body: split.body.replace(/^\n+/, "").replace(/\s+$/, "\n"),
    valid: issues.length === 0,
    ...issues.length === 0 ? {} : { issue: issues.join("\uFF1B") }
  };
}
function quote(value) {
  return JSON.stringify(value);
}
function entriesOf(lines) {
  const entries = [];
  for (const line of lines) {
    const match = TOP_KEY.exec(line);
    if (match !== null) {
      const key = match[1];
      entries.push({ key: key === void 0 ? null : key, lines: [line] });
      continue;
    }
    const last = entries[entries.length - 1];
    if (last === void 0) entries.push({ key: null, lines: [line] });
    else last.lines.push(line);
  }
  return entries;
}
var MANAGED_KEYS = /* @__PURE__ */ new Set(["name", "description", "whenToUse", "disable-model-invocation", "user-invocable"]);
function fieldLines(fields) {
  const lines = [];
  lines.push(["name", quote(fields.name)]);
  lines.push(["description", quote(fields.description)]);
  if (fields.whenToUse.trim() !== "") lines.push(["whenToUse", quote(fields.whenToUse.trim())]);
  if (fields.disableModelInvocation) lines.push(["disable-model-invocation", "true"]);
  if (!fields.userInvocable) lines.push(["user-invocable", "false"]);
  return lines;
}
function applySkillFields(raw, fields, body) {
  const split = splitDocument(raw);
  if (split === void 0) return createSkillContent({ ...fields, body });
  const owned = new Map(fieldLines(fields));
  const entries = entriesOf(split.yamlLines);
  const emitted = /* @__PURE__ */ new Set();
  const next = [];
  for (const entry of entries) {
    if (entry.key === null || !MANAGED_KEYS.has(entry.key)) {
      next.push(...entry.lines);
      continue;
    }
    if (emitted.has(entry.key)) continue;
    emitted.add(entry.key);
    const line = owned.get(entry.key);
    if (line !== void 0) next.push(`${entry.key}: ${line}`);
  }
  for (const [key, line] of owned) {
    if (!emitted.has(key)) next.push(`${key}: ${line}`);
  }
  return envelope(next, body);
}
function createSkillContent(input) {
  return envelope(
    fieldLines(input).map(([key, line]) => `${key}: ${line}`),
    input.body
  );
}
function envelope(lines, body) {
  const cleanBody = body.replace(/^\n+/, "").replace(/\s+$/, "");
  return `---
${lines.join("\n")}
---

${cleanBody === "" ? "" : `${cleanBody}
`}`;
}

// src/host/skills.ts
function skillRegistryOf(host) {
  const value = host.get("skills");
  if (typeof value !== "object" || value === null) return void 0;
  const list = Reflect.get(value, "list");
  return typeof list === "function" ? value : void 0;
}
var MAX_SKILL_BYTES = 1e6;
function defaultSkillRoots(environment = process.env, home = homedir()) {
  const dshHome2 = environment.DSH_HOME?.trim() || join(home, ".dsh");
  const agentsHome = environment.DSH_AGENTS_HOME?.trim() || join(home, ".agents");
  return [
    { key: "user-dsh", label: "DSH \u5168\u5C40", path: join(dshHome2, "skills"), writable: true, exists: false },
    { key: "user-agents", label: "\u5171\u4EAB Agent", path: join(agentsHome, "skills"), writable: true, exists: false }
  ];
}
var MAX_RESOURCE_ENTRIES = 300;
async function walkResources(directory, base, prefix, depth, out) {
  if (out.length >= MAX_RESOURCE_ENTRIES || depth > 8) return;
  let entries;
  try {
    entries = await readdir(join(directory, ...prefix.split("/").filter(Boolean)), { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((left, right) => {
    const leftDir = left.isDirectory() ? 0 : 1;
    const rightDir = right.isDirectory() ? 0 : 1;
    return leftDir - rightDir || left.name.localeCompare(right.name);
  });
  for (const entry of entries) {
    if (out.length >= MAX_RESOURCE_ENTRIES) return;
    if (entry.name === "SKILL.md" || entry.name.startsWith(".")) continue;
    if (entry.isSymbolicLink()) continue;
    const relative2 = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      out.push({ name: entry.name, path: relative2, bytes: 0, directory: true });
      await walkResources(directory, base, relative2, depth + 1, out);
      continue;
    }
    try {
      const info = await stat(join(base, ...relative2.split("/")));
      out.push({ name: entry.name, path: relative2, bytes: info.size, directory: false });
    } catch {
      out.push({ name: entry.name, path: relative2, bytes: 0, directory: false });
    }
  }
}
async function listResources(directory) {
  const out = [];
  await walkResources(directory, directory, "", 0, out);
  return out;
}
async function summarizeSkillFile(filePath, root, fallbackName, directory) {
  const [raw, info] = await Promise.all([readFile(filePath, "utf8"), stat(filePath)]);
  const parsed = parseSkillDocument(raw, fallbackName);
  const resources = directory === void 0 ? [] : await listResources(directory);
  return {
    name: parsed.name,
    description: parsed.description,
    ...parsed.whenToUse === void 0 ? {} : { whenToUse: parsed.whenToUse },
    path: filePath,
    ...directory === void 0 ? {} : { dir: directory },
    source: root.key,
    sourceLabel: root.label,
    rootKey: root.key,
    writable: root.writable,
    valid: parsed.valid,
    ...parsed.issue === void 0 ? {} : { issue: parsed.issue },
    modelInvocable: !parsed.disableModelInvocation,
    userInvocable: parsed.userInvocable,
    bytes: info.size,
    resources
  };
}
async function scanRoot(root) {
  const warnings = [];
  let entries;
  try {
    entries = await readdir(root.path, { withFileTypes: true });
  } catch (error) {
    const code = error.code;
    if (code !== "ENOENT" && code !== "ENOTDIR") warnings.push(`${root.label}\uFF08${root.path}\uFF09\u65E0\u6CD5\u8BFB\u53D6`);
    return { skills: [], warnings };
  }
  const skills = [];
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    if (entry.name.startsWith(".")) continue;
    if (entry.isDirectory()) {
      const file2 = join(root.path, entry.name, "SKILL.md");
      try {
        const info = await stat(file2);
        if (!info.isFile()) continue;
        skills.push(await summarizeSkillFile(file2, root, entry.name, join(root.path, entry.name)));
      } catch (error) {
        if (error.code !== "ENOENT") warnings.push(`${entry.name}/SKILL.md \u65E0\u6CD5\u8BFB\u53D6`);
      }
      continue;
    }
    if (!entry.name.endsWith(".md")) continue;
    const file = join(root.path, entry.name);
    try {
      skills.push(await summarizeSkillFile(file, root, basename(entry.name, ".md")));
    } catch {
      warnings.push(`${entry.name} \u65E0\u6CD5\u8BFB\u53D6`);
    }
  }
  return { skills, warnings };
}
function runtimeLabel(summary) {
  if (summary.provider.startsWith("dsh-") && summary.provider.includes("office")) return "\u5185\u7F6E Office";
  if (summary.source === "bundled") return "\u5185\u7F6E Skills";
  return "\u8FD0\u884C\u65F6\u6280\u80FD";
}
async function runtimeSkills(registry) {
  if (registry === void 0) return { skills: [] };
  try {
    const list = await registry.list();
    const skills = [];
    for (const summary of list) {
      if (summary.path === void 0) continue;
      let bytes = 0;
      try {
        bytes = (await stat(summary.path)).size;
      } catch {
        continue;
      }
      skills.push({
        name: summary.name,
        description: summary.description,
        ...summary.whenToUse === void 0 ? {} : { whenToUse: summary.whenToUse },
        path: summary.path,
        source: summary.source,
        sourceLabel: runtimeLabel(summary),
        writable: false,
        valid: true,
        modelInvocable: summary.invocation.modelInvocable,
        userInvocable: summary.invocation.userInvocable,
        bytes,
        resources: []
      });
    }
    return { skills };
  } catch {
    return { skills: [], warning: "\u8BFB\u53D6\u8FD0\u884C\u65F6\u6280\u80FD\u76EE\u5F55\u5931\u8D25" };
  }
}
function isInside(root, candidate) {
  const rel = relative(root, candidate);
  return rel === "" || !rel.startsWith("..") && !isAbsolute(rel);
}
async function listLocalSkills(roots = defaultSkillRoots()) {
  const warnings = [];
  const byName = /* @__PURE__ */ new Map();
  const order = [];
  for (const root of roots) {
    try {
      root.exists = (await stat(root.path)).isDirectory();
    } catch {
      root.exists = false;
    }
    const scan = await scanRoot(root);
    warnings.push(...scan.warnings);
    for (const skill of scan.skills) {
      if (!byName.has(skill.name)) order.push(skill.name);
      byName.set(skill.name, skill);
    }
  }
  const rank = new Map(roots.map((root, index) => [root.key, index]));
  const skills = order.map((name) => byName.get(name)).filter((skill) => skill !== void 0).sort((left, right) => {
    const leftRank = rank.get(left.rootKey ?? "") ?? roots.length;
    const rightRank = rank.get(right.rootKey ?? "") ?? roots.length;
    if (leftRank !== rightRank) return leftRank - rightRank;
    return left.name.localeCompare(right.name);
  });
  return { roots, skills, warnings };
}
async function listSkills(registry, roots = defaultSkillRoots()) {
  const local = await listLocalSkills(roots);
  const warnings = [...local.warnings];
  const byName = new Map(local.skills.map((skill) => [skill.name, skill]));
  const order = local.skills.map((skill) => skill.name);
  const runtime = await runtimeSkills(registry);
  warnings.push(...runtime.warning === void 0 ? [] : [runtime.warning]);
  for (const skill of runtime.skills) {
    if (byName.has(skill.name)) {
      warnings.push(`\u6280\u80FD ${skill.name} \u88AB\u8FD0\u884C\u65F6\u63D0\u4F9B\u8005\u8986\u76D6\uFF0C\u5217\u8868\u4E2D\u663E\u793A\u53EA\u8BFB\u7248\u672C`);
    } else {
      order.push(skill.name);
    }
    byName.set(skill.name, skill);
  }
  const rank = new Map(local.roots.map((root, index) => [root.key, index]));
  const skills = order.map((name) => byName.get(name)).filter((skill) => skill !== void 0).sort((left, right) => {
    const leftRank = rank.get(left.rootKey ?? "") ?? local.roots.length;
    const rightRank = rank.get(right.rootKey ?? "") ?? local.roots.length;
    if (leftRank !== rightRank) return leftRank - rightRank;
    return left.name.localeCompare(right.name);
  });
  return { roots: local.roots, skills, warnings };
}
async function resolveSkillFile(requested, roots = defaultSkillRoots()) {
  for (const root of roots) {
    let realRoot;
    try {
      realRoot = await realpath(root.path);
    } catch {
      continue;
    }
    let file;
    try {
      file = await realpath(requested);
    } catch {
      continue;
    }
    if (!isInside(realRoot, file)) continue;
    const parts = relative(realRoot, file).split(sep);
    if (parts.length === 2 && parts[1] === "SKILL.md") {
      const directory = dirname(file);
      try {
        if (!(await stat(directory)).isDirectory()) continue;
      } catch {
        continue;
      }
      return { root, file, directory };
    }
    if (parts.length === 1 && parts[0] !== void 0 && parts[0].endsWith(".md")) {
      return { root, file };
    }
  }
  return void 0;
}
async function isRuntimeSkillFile(path, registry) {
  if (registry === void 0) return false;
  try {
    const list = await registry.list();
    let real;
    try {
      real = await realpath(path);
    } catch {
      return false;
    }
    for (const summary of list) {
      if (summary.path === void 0) continue;
      try {
        if (await realpath(summary.path) === real) return true;
      } catch {
        continue;
      }
    }
  } catch {
    return false;
  }
  return false;
}
async function readSkillDocument(registry, path, roots = defaultSkillRoots()) {
  const local = await resolveSkillFile(path, roots);
  if (local !== void 0) {
    const fallback = local.directory === void 0 ? basename(local.file, ".md") : basename(local.directory);
    const summary = await summarizeSkillFile(local.file, local.root, fallback, local.directory);
    const content = await readFile(local.file, "utf8");
    if (Buffer.byteLength(content, "utf8") > MAX_SKILL_BYTES) throw new Error("\u6280\u80FD\u6587\u4EF6\u8D85\u8FC7 1 MB");
    const parsed = parseSkillDocument(content, fallback);
    return { ...summary, content, body: parsed.body };
  }
  if (await isRuntimeSkillFile(path, registry)) {
    const content = await readFile(path, "utf8");
    const fallback = basename(dirname(path));
    const parsed = parseSkillDocument(content, fallback);
    return {
      name: parsed.name,
      description: parsed.description,
      ...parsed.whenToUse === void 0 ? {} : { whenToUse: parsed.whenToUse },
      path,
      source: "runtime",
      sourceLabel: "\u8FD0\u884C\u65F6\u6280\u80FD",
      writable: false,
      valid: parsed.valid,
      ...parsed.issue === void 0 ? {} : { issue: parsed.issue },
      modelInvocable: !parsed.disableModelInvocation,
      userInvocable: parsed.userInvocable,
      bytes: Buffer.byteLength(content, "utf8"),
      resources: [],
      content,
      body: parsed.body
    };
  }
  throw new Error("\u8BE5\u6280\u80FD\u6587\u4EF6\u4E0D\u5728\u53EF\u7BA1\u7406\u7684\u76EE\u5F55\u4E2D");
}
async function saveSkillDocument(registry, request, roots = defaultSkillRoots()) {
  const resolved = await resolveSkillFile(request.path, roots);
  if (resolved === void 0) throw new Error("\u8BE5\u6280\u80FD\u6587\u4EF6\u4E0D\u5728\u53EF\u7BA1\u7406\u7684\u76EE\u5F55\u4E2D");
  if (!resolved.root.writable) throw new Error("\u8BE5\u76EE\u5F55\u662F\u53EA\u8BFB\u7684");
  const current = await readFile(resolved.file, "utf8");
  let next;
  if (request.content !== void 0) {
    if (Buffer.byteLength(request.content, "utf8") > MAX_SKILL_BYTES) throw new Error("\u6280\u80FD\u6587\u4EF6\u8D85\u8FC7 1 MB");
    next = request.content;
  } else {
    if (request.fields === void 0) throw new Error("\u7F3A\u5C11\u8981\u4FDD\u5B58\u7684\u5B57\u6BB5");
    const fields = validateFields(request.fields);
    next = applySkillFields(current, fields, request.body ?? "");
    if (Buffer.byteLength(next, "utf8") > MAX_SKILL_BYTES) throw new Error("\u6280\u80FD\u6587\u4EF6\u8D85\u8FC7 1 MB");
  }
  await writeFile(resolved.file, next, "utf8");
  return await readSkillDocument(registry, resolved.file, roots);
}
function validateFields(fields) {
  const name = fields.name.trim();
  if (!SKILL_NAME_PATTERN.test(name)) throw new Error("\u6280\u80FD\u540D\u5FC5\u987B\u662F\u5C0F\u5199 kebab-case\uFF08\u4F8B\u5982 my-skill\uFF09");
  const description = fields.description.trim();
  if (description === "") throw new Error("\u63CF\u8FF0\u4E0D\u80FD\u4E3A\u7A7A");
  return { ...fields, name, description, whenToUse: fields.whenToUse.trim() };
}
async function createSkillDocument(registry, request, roots = defaultSkillRoots()) {
  const fields = validateFields({
    name: request.name,
    description: request.description,
    whenToUse: request.whenToUse ?? "",
    disableModelInvocation: request.disableModelInvocation === true,
    userInvocable: request.userInvocable !== false
  });
  const root = roots.find((candidate) => candidate.key === request.rootKey);
  if (root === void 0 || !root.writable) throw new Error("\u76EE\u6807\u76EE\u5F55\u4E0D\u53EF\u5199");
  await mkdir(root.path, { recursive: true });
  const realRoot = await realpath(root.path);
  const flat = join(realRoot, `${fields.name}.md`);
  try {
    await stat(flat);
    throw new Error(`\u5DF2\u5B58\u5728\u540C\u540D\u6280\u80FD\u6587\u4EF6 ${fields.name}.md`);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const directory = join(realRoot, fields.name);
  try {
    await stat(directory);
    throw new Error(`\u5DF2\u5B58\u5728\u540C\u540D\u6280\u80FD\u76EE\u5F55 ${fields.name}/`);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const requestedBody = request.body?.trim() ?? "";
  const body = requestedBody === "" ? `# ${fields.name}
` : requestedBody;
  const content = createSkillContent({ ...fields, body });
  await mkdir(directory);
  try {
    await writeFile(join(directory, "SKILL.md"), content, "utf8");
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
  return await readSkillDocument(registry, join(directory, "SKILL.md"), roots);
}
async function deleteSkillDocument(path, roots = defaultSkillRoots()) {
  const resolved = await resolveSkillFile(path, roots);
  if (resolved === void 0) throw new Error("\u8BE5\u6280\u80FD\u6587\u4EF6\u4E0D\u5728\u53EF\u7BA1\u7406\u7684\u76EE\u5F55\u4E2D");
  if (!resolved.root.writable) throw new Error("\u8BE5\u76EE\u5F55\u662F\u53EA\u8BFB\u7684");
  if (resolved.directory === void 0) {
    await unlink(resolved.file);
    return;
  }
  const realRoot = await realpath(resolved.root.path);
  if (dirname(resolved.directory) !== realRoot) throw new Error("\u62D2\u7EDD\u5220\u9664\u975E\u6280\u80FD\u76EE\u5F55");
  await rm(resolved.directory, { recursive: true, force: false });
}
async function readSkillResource(registry, skillPath, resource, roots = defaultSkillRoots()) {
  const resolved = await resolveSkillFile(skillPath, roots);
  if (resolved === void 0 || resolved.directory === void 0) {
    throw new Error("\u8BE5\u6280\u80FD\u6CA1\u6709\u53EF\u6D4F\u89C8\u7684\u76EE\u5F55");
  }
  const parts = resource.split("/");
  if (resource.trim() === "" || isAbsolute(resource) || parts.some((part) => part === ".." || part === "")) {
    throw new Error("\u8D44\u6E90\u8DEF\u5F84\u65E0\u6548");
  }
  let realDir;
  let file;
  try {
    realDir = await realpath(resolved.directory);
    file = await realpath(join(resolved.directory, ...parts));
  } catch {
    throw new Error("\u8D44\u6E90\u6587\u4EF6\u4E0D\u5B58\u5728");
  }
  if (!isInside(realDir, file)) throw new Error("\u8D44\u6E90\u6587\u4EF6\u4E0D\u5728\u6280\u80FD\u76EE\u5F55\u4E2D");
  const info = await stat(file);
  if (!info.isFile()) throw new Error("\u8BE5\u8DEF\u5F84\u4E0D\u662F\u6587\u4EF6");
  if (info.size > MAX_SKILL_BYTES) throw new Error("\u8D44\u6E90\u6587\u4EF6\u8D85\u8FC7 1 MB");
  const buffer = await readFile(file);
  const binary = buffer.includes(0);
  return {
    path: resource,
    bytes: info.size,
    ...binary ? {} : { content: buffer.toString("utf8") },
    binary
  };
}

// src/host/skill-roots.ts
import { createHash } from "crypto";
import { mkdir as mkdir2, readFile as readFile2, stat as stat2, writeFile as writeFile2 } from "fs/promises";
import { homedir as homedir3 } from "os";
import { basename as basename2, dirname as dirname2, isAbsolute as isAbsolute2, normalize as normalize2 } from "path";

// src/host/state.ts
import { existsSync, mkdirSync, renameSync } from "fs";
import { homedir as homedir2 } from "os";
import { join as join2 } from "path";
function dshHome(environment = process.env, home = homedir2()) {
  return environment.DSH_HOME?.trim() || join2(home, ".dsh");
}
function stateDir(environment = process.env, home = homedir2()) {
  const root = dshHome(environment, home);
  const next = join2(root, "dsh-tool-manage");
  const previous = join2(root, "tool-manager");
  if (existsSync(next) || !existsSync(previous)) return next;
  try {
    mkdirSync(root, { recursive: true });
    renameSync(previous, next);
    return next;
  } catch {
    return existsSync(next) ? next : previous;
  }
}
function statePath(name, environment = process.env, home = homedir2()) {
  return join2(stateDir(environment, home), name);
}

// src/host/skill-roots.ts
var MAX_CUSTOM_ROOTS = 20;
function customKey(path) {
  return `custom:${createHash("sha1").update(path).digest("hex").slice(0, 10)}`;
}
function skillRootsPath(environment = process.env, home = homedir3()) {
  return statePath("skill-roots.json", environment, home);
}
function normalizeDirectory(input) {
  if (typeof input !== "string") throw new Error("\u626B\u63CF\u76EE\u5F55\u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
  const value = input.trim();
  if (value === "") throw new Error("\u626B\u63CF\u76EE\u5F55\u4E0D\u80FD\u4E3A\u7A7A");
  if (!isAbsolute2(value)) throw new Error(`\u626B\u63CF\u76EE\u5F55\u5FC5\u987B\u662F\u7EDD\u5BF9\u8DEF\u5F84\uFF1A${value}`);
  const normalized = normalize2(value);
  if (normalized === "/" || normalized === "") throw new Error("\u4E0D\u80FD\u628A\u6587\u4EF6\u7CFB\u7EDF\u6839\u76EE\u5F55\u4F5C\u4E3A\u626B\u63CF\u76EE\u5F55");
  return normalized;
}
async function readCustomSkillDirectories() {
  let raw;
  try {
    raw = await readFile2(skillRootsPath(), "utf8");
  } catch {
    return [];
  }
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return [];
    const list = Reflect.get(parsed, "directories");
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const entry of list) {
      try {
        const path = normalizeDirectory(entry);
        if (!out.includes(path)) out.push(path);
      } catch {
      }
    }
    return out.slice(0, MAX_CUSTOM_ROOTS);
  } catch {
    return [];
  }
}
async function withExists(root) {
  return {
    ...root,
    exists: await stat2(root.path).then((info) => info.isDirectory()).catch(() => false)
  };
}
async function allSkillRoots() {
  const custom = await readCustomSkillDirectories();
  const builtIns = await Promise.all(defaultSkillRoots().map(withExists));
  const customRoots = await Promise.all(
    custom.map(
      async (path) => withExists({
        key: customKey(path),
        label: basename2(path) || path,
        path,
        writable: true,
        exists: false,
        custom: true
      })
    )
  );
  return [...builtIns, ...customRoots];
}
async function saveCustomSkillDirectories(input) {
  if (!Array.isArray(input)) throw new Error("directories \u5FC5\u987B\u662F\u6570\u7EC4");
  const out = [];
  for (const entry of input) {
    const path = normalizeDirectory(entry);
    if (!out.includes(path)) out.push(path);
    if (out.length > MAX_CUSTOM_ROOTS) throw new Error(`\u6700\u591A\u914D\u7F6E ${String(MAX_CUSTOM_ROOTS)} \u4E2A\u626B\u63CF\u76EE\u5F55`);
  }
  const file = skillRootsPath();
  await mkdir2(dirname2(file), { recursive: true });
  await writeFile2(file, `${JSON.stringify({ version: 1, directories: out }, null, 2)}
`, "utf8");
  return out;
}

// src/host/variables.ts
import { mkdir as mkdir3, readFile as readFile3, rename, writeFile as writeFile3 } from "fs/promises";
import { homedir as homedir4 } from "os";
import { dirname as dirname3 } from "path";
var DOCUMENT_VERSION = 1;
var MAX_NAME = 100;
var MAX_LABEL = 200;
var MAX_DESCRIPTION = 2e3;
var FALLBACK_MASK = "\u2022\u2022\u2022\u2022\u2022\u2022";
function variablesPath(environment = process.env, home = homedir4()) {
  return statePath("variables.json", environment, home);
}
function defaultPermissions() {
  return {
    human: { read: true, write: true, delete: true },
    ai: { read: false, write: true, delete: false }
  };
}
function emptyDocument() {
  return { version: DOCUMENT_VERSION, variables: {} };
}
function credentialsOf(host) {
  const value = host.get("credentials");
  if (typeof value !== "object" || value === null) return void 0;
  if (typeof Reflect.get(value, "set") !== "function") return void 0;
  return value;
}
function normalizePermissions(raw) {
  const base = defaultPermissions();
  if (typeof raw !== "object" || raw === null) return base;
  const pick = (actor) => {
    const source = Reflect.get(raw, actor);
    if (typeof source !== "object" || source === null) return base[actor];
    const flag = (key) => {
      const value = Reflect.get(source, key);
      return typeof value === "boolean" ? value : base[actor][key];
    };
    return { read: flag("read"), write: flag("write"), delete: flag("delete") };
  };
  return { human: pick("human"), ai: pick("ai") };
}
function normalizeRecord(raw, name) {
  if (typeof raw !== "object" || raw === null) throw new Error(`variables: "${name}" is not an object`);
  const record = raw;
  const source = record["source"];
  if (source !== "plugin" && source !== "manual" && source !== "ai") {
    throw new Error(`variables: "${name}" has an invalid source`);
  }
  const createdAt = typeof record["createdAt"] === "string" ? record["createdAt"] : (/* @__PURE__ */ new Date(0)).toISOString();
  const updatedAt = typeof record["updatedAt"] === "string" ? record["updatedAt"] : createdAt;
  return {
    label: typeof record["label"] === "string" ? record["label"].slice(0, MAX_LABEL) : "",
    description: typeof record["description"] === "string" ? record["description"].slice(0, MAX_DESCRIPTION) : "",
    source,
    permissions: normalizePermissions(record["permissions"]),
    createdAt,
    updatedAt
  };
}
async function readVariableDocument(path = variablesPath()) {
  let text;
  try {
    text = await readFile3(path, "utf8");
  } catch (error) {
    if (typeof error === "object" && error !== null && Reflect.get(error, "code") === "ENOENT") return emptyDocument();
    throw error;
  }
  const parsed = JSON.parse(text);
  if (typeof parsed !== "object" || parsed === null) throw new Error("variables: the document is not an object");
  const variables = Reflect.get(parsed, "variables");
  if (typeof variables !== "object" || variables === null) return emptyDocument();
  const out = {};
  for (const [name, record] of Object.entries(variables)) {
    if (!isVariableName(name)) continue;
    out[name] = normalizeRecord(record, name);
  }
  return { version: DOCUMENT_VERSION, variables: out };
}
async function writeVariableDocument(document, path = variablesPath()) {
  await mkdir3(dirname3(path), { recursive: true });
  const temporary = `${path}.${String(process.pid)}.tmp`;
  await writeFile3(temporary, `${JSON.stringify(document, null, 2)}
`, { encoding: "utf8", mode: 384 });
  await rename(temporary, path);
}
var writeTail = Promise.resolve();
function serialized(work) {
  const next = writeTail.then(work, work);
  writeTail = next.catch(() => void 0);
  return next;
}
async function variableNames() {
  const document = await readVariableDocument();
  const known = new Set(Object.keys(document.variables));
  return (name) => known.has(name);
}
async function entryToNative(entry) {
  const known = await variableNames();
  return mapEntryStrings(entry, (value) => toNativeToken(value, known));
}
async function entryToSugar(entry) {
  const known = await variableNames();
  return mapEntryStrings(entry, (value) => toSugarToken(value, known));
}
function permissionsFor(record, actor) {
  const permissions = record?.permissions ?? defaultPermissions();
  return { ...permissions[actor] };
}
async function summarize(credentials, name, record, actor) {
  const can = permissionsFor(record, actor);
  let configured = false;
  let credential = "unavailable";
  let masked = FALLBACK_MASK;
  let value;
  if (credentials !== void 0) {
    try {
      const info = await credentials.describe(name);
      configured = info.configured;
      credential = info.configured ? "present" : "missing";
      if (typeof info.masked === "string" && info.masked !== "") masked = info.masked;
      if (can.read && info.configured) value = (await credentials.resolve(name))?.value;
    } catch {
      credential = "unavailable";
    }
  }
  return {
    name,
    label: record.label,
    description: record.description,
    source: record.source,
    configured,
    credential,
    masked,
    ...value === void 0 ? {} : { value },
    permissions: { human: { ...record.permissions.human }, ai: { ...record.permissions.ai } },
    can,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt
  };
}
async function listVariables(host, actor) {
  const document = await readVariableDocument();
  const credentials = credentialsOf(host);
  const warnings = [];
  if (credentials === void 0) warnings.push("\u51ED\u636E\u670D\u52A1\u4E0D\u53EF\u7528\uFF1A\u53D8\u91CF\u503C\u65E0\u6CD5\u8BFB\u53D6\u6216\u4FDD\u5B58");
  const rows = [];
  for (const name of Object.keys(document.variables).sort((left, right) => left.localeCompare(right))) {
    const record = document.variables[name];
    if (record === void 0) continue;
    rows.push(await summarize(credentials, name, record, actor));
  }
  return { variables: rows, warnings };
}
async function getVariable(host, name, actor) {
  const document = await readVariableDocument();
  const record = document.variables[name];
  if (record === void 0) throw new Error(`\u53D8\u91CF "${name}" \u4E0D\u5B58\u5728`);
  return await summarize(credentialsOf(host), name, record, actor);
}
function bounded(value, limit, field) {
  if (value.length > limit) throw new Error(`${field} \u8D85\u8FC7 ${String(limit)} \u4E2A\u5B57\u7B26`);
  return value;
}
async function saveVariable(host, input, actor) {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!isVariableName(name)) throw new Error("\u53D8\u91CF\u540D\u5FC5\u987B\u662F POSIX \u6807\u8BC6\u7B26\uFF1A\u5B57\u6BCD\u6216\u4E0B\u5212\u7EBF\u5F00\u5934\uFF0C\u53EA\u542B\u5B57\u6BCD\u3001\u6570\u5B57\u3001\u4E0B\u5212\u7EBF");
  bounded(name, MAX_NAME, "\u53D8\u91CF\u540D");
  const credentials = credentialsOf(host);
  if (credentials === void 0) throw new Error("\u51ED\u636E\u670D\u52A1\u4E0D\u53EF\u7528\uFF1A\u53D8\u91CF\u65E0\u6CD5\u4FDD\u5B58");
  return await serialized(async () => {
    const document = await readVariableDocument();
    const existing = document.variables[name];
    const can = permissionsFor(existing, actor);
    if (existing !== void 0 && !can.write) throw new Error(`\u5F53\u524D\u8EAB\u4EFD\u6CA1\u6709\u4FEE\u6539\u53D8\u91CF "${name}" \u7684\u6743\u9650`);
    if (existing === void 0 && (await credentials.describe(name)).configured) {
      throw new Error(`\u51ED\u636E "${name}" \u5DF2\u88AB\u5176\u4ED6\u6765\u6E90\u4F7F\u7528\uFF1B\u8BF7\u6362\u4E00\u4E2A\u53D8\u91CF\u540D`);
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const record = existing ?? {
      label: "",
      description: "",
      source: actor === "ai" ? "ai" : "manual",
      permissions: defaultPermissions(),
      createdAt: now,
      updatedAt: now
    };
    if (typeof input.label === "string") record.label = bounded(input.label.trim(), MAX_LABEL, "\u663E\u793A\u540D");
    if (typeof input.description === "string") {
      record.description = bounded(input.description.trim(), MAX_DESCRIPTION, "\u63CF\u8FF0");
    }
    if (input.permissions !== void 0) {
      record.permissions = normalizePermissions({
        human: { ...record.permissions.human, ...input.permissions.human ?? {} },
        ai: { ...record.permissions.ai, ...input.permissions.ai ?? {} }
      });
    }
    record.updatedAt = now;
    document.variables[name] = record;
    await writeVariableDocument(document);
    if (typeof input.value === "string") {
      if (input.value.length > 0) await credentials.set(name, input.value);
      else await credentials.unset(name);
    }
    return await summarize(credentials, name, record, actor);
  });
}
async function deleteVariable(host, name, actor) {
  await serialized(async () => {
    const document = await readVariableDocument();
    const record = document.variables[name];
    if (record === void 0) throw new Error(`\u53D8\u91CF "${name}" \u4E0D\u5B58\u5728`);
    if (!permissionsFor(record, actor).delete) throw new Error(`\u5F53\u524D\u8EAB\u4EFD\u6CA1\u6709\u5220\u9664\u53D8\u91CF "${name}" \u7684\u6743\u9650`);
    const credentials = credentialsOf(host);
    if (credentials !== void 0) await credentials.unset(name);
    delete document.variables[name];
    await writeVariableDocument(document);
  });
}

// src/host/agent-tools.ts
function renderResult(_args, value) {
  return renderJson(value);
}
var SKILL_ACTIONS = ["list", "get", "create", "update", "delete", "read_resource"];
var SKILL_ROOT_ACTIONS = ["list", "set"];
var MCP_ACTIONS = [
  "list",
  "get",
  "create",
  "update",
  "delete",
  "test",
  "restart",
  "enable",
  "disable",
  "set_icon"
];
var VISIBILITY_ACTIONS = ["get", "set_mcp_injection", "set_skill_injection", "remove_injection"];
var CATALOG_ACTIONS = ["tools", "tool", "presets"];
var VARIABLE_ACTIONS = ["list", "get", "create", "update", "delete"];
function readBooleanMap(record, key) {
  const value = record[key];
  if (value === void 0) return {};
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ToolError("invalid_argument", `"${key}" must be an object of booleans`);
  }
  const out = {};
  for (const [name, enabled] of Object.entries(value)) {
    if (typeof enabled !== "boolean") {
      throw new ToolError("invalid_argument", `"${key}.${name}" must be a boolean`);
    }
    out[name] = enabled;
  }
  return out;
}
function presetOfAgent(ctx, agent) {
  const session = agent?.session;
  try {
    const presets = ctx.get("agentPresets");
    const selected = presets?.presetForSession?.(session);
    if (typeof selected === "string" && selected !== "") return selected;
  } catch {
  }
  const header = session?.header?.agentPreset;
  return typeof header === "string" && header !== "" ? header : void 0;
}
async function resolveSkill(ctx, options, roots) {
  const registry = skillRegistryOf(ctx);
  if (options.path !== void 0) {
    const document = await readSkillDocument(registry, options.path, roots);
    if (options.writable && !document.writable) throw new Error("this skill file is not writable");
    return { path: document.path ?? options.path, writable: document.writable };
  }
  const name = options.name;
  if (name === void 0 || name.trim() === "") throw new Error('provide "name" or "path"');
  const local = await listLocalSkills(roots);
  const candidates = local.skills.filter((skill) => skill.name === name && skill.path !== void 0);
  const localMatch = candidates.find((skill) => skill.writable) ?? candidates[0];
  if (localMatch?.path !== void 0) {
    if (options.writable && !localMatch.writable) throw new Error(`skill "${name}" is read-only`);
    return { path: localMatch.path, writable: localMatch.writable };
  }
  const all = await listSkills(registry, roots);
  const runtimeMatch = all.skills.find((skill) => skill.name === name && skill.path !== void 0);
  if (runtimeMatch?.path === void 0) throw new Error(`unknown skill "${name}"`);
  if (options.writable) throw new Error(`skill "${name}" is provided at runtime and is read-only`);
  return { path: runtimeMatch.path, writable: false };
}
function summarizeSkill(skill) {
  const truncated = skill.description.length > 240;
  return {
    name: skill.name,
    description: truncated ? `${skill.description.slice(0, 237)}\u2026` : skill.description,
    ...truncated ? { descriptionTruncated: true } : {},
    ...skill.path === void 0 ? {} : { path: skill.path },
    ...skill.dir === void 0 ? {} : { dir: skill.dir },
    source: skill.source,
    sourceLabel: skill.sourceLabel,
    ...skill.rootKey === void 0 ? {} : { rootKey: skill.rootKey },
    writable: skill.writable,
    valid: skill.valid,
    ...skill.issue === void 0 ? {} : { issue: skill.issue },
    modelInvocable: skill.modelInvocable,
    userInvocable: skill.userInvocable,
    bytes: skill.bytes,
    resources: skill.resources.map((resource) => resource.name)
  };
}
async function runSkillAction(ctx, args) {
  const action = requireEnum(args, "action", SKILL_ACTIONS);
  const registry = skillRegistryOf(ctx);
  const roots = await allSkillRoots();
  if (action === "list") {
    const result = await listSkills(registry, roots);
    return {
      roots: result.roots,
      skills: result.skills.map(summarizeSkill),
      warnings: result.warnings
    };
  }
  if (action === "get") {
    const resolved2 = await resolveSkill(
      ctx,
      {
        ...readString(args, "name") === void 0 ? {} : { name: readString(args, "name") },
        ...readString(args, "path") === void 0 ? {} : { path: readString(args, "path") },
        writable: false
      },
      roots
    );
    const document = await readSkillDocument(registry, resolved2.path, roots);
    return { skill: document };
  }
  if (action === "read_resource") {
    const resolved2 = await resolveSkill(
      ctx,
      {
        ...readString(args, "name") === void 0 ? {} : { name: readString(args, "name") },
        ...readString(args, "path") === void 0 ? {} : { path: readString(args, "path") },
        writable: false
      },
      roots
    );
    return { resource: await readSkillResource(registry, resolved2.path, requireString(args, "resource"), roots) };
  }
  if (action === "create") {
    const rootKey = requireString(args, "rootKey");
    const name = requireString(args, "name");
    const description = requireString(args, "description");
    const document = await createSkillDocument(
      registry,
      {
        rootKey,
        name,
        description,
        ...readString(args, "whenToUse") === void 0 ? {} : { whenToUse: readString(args, "whenToUse") },
        ...readString(args, "body") === void 0 ? {} : { body: readString(args, "body") },
        disableModelInvocation: readBoolean(args, "disableModelInvocation") === true,
        userInvocable: readBoolean(args, "userInvocable") !== false
      },
      roots
    );
    return { skill: document };
  }
  if (action === "update") {
    const resolved2 = await resolveSkill(
      ctx,
      {
        ...readString(args, "name") === void 0 ? {} : { name: readString(args, "name") },
        ...readString(args, "path") === void 0 ? {} : { path: readString(args, "path") },
        writable: true
      },
      roots
    );
    const content = readString(args, "content");
    const fields = {
      description: readString(args, "description"),
      whenToUse: readString(args, "whenToUse"),
      body: readString(args, "body"),
      disableModelInvocation: readBoolean(args, "disableModelInvocation"),
      userInvocable: readBoolean(args, "userInvocable")
    };
    const provided = Object.values(fields).some((value) => value !== void 0);
    if (content !== void 0 && provided) throw new Error('provide "content" or form fields, not both');
    if (content === void 0 && !provided) throw new Error('update requires "content" or at least one form field');
    if (content !== void 0) {
      return { skill: await saveSkillDocument(registry, { path: resolved2.path, content }, roots) };
    }
    const current = await readSkillDocument(registry, resolved2.path, roots);
    return {
      skill: await saveSkillDocument(
        registry,
        {
          path: resolved2.path,
          fields: {
            name: current.valid ? current.name : readString(args, "name") ?? current.name,
            description: fields.description ?? current.description,
            whenToUse: fields.whenToUse ?? current.whenToUse ?? "",
            disableModelInvocation: fields.disableModelInvocation ?? !current.modelInvocable,
            userInvocable: fields.userInvocable ?? current.userInvocable
          },
          body: fields.body ?? current.body
        },
        roots
      )
    };
  }
  requireConfirm(args, "delete");
  const resolved = await resolveSkill(
    ctx,
    {
      ...readString(args, "name") === void 0 ? {} : { name: readString(args, "name") },
      ...readString(args, "path") === void 0 ? {} : { path: readString(args, "path") },
      writable: true
    },
    roots
  );
  await deleteSkillDocument(resolved.path, roots);
  return { deleted: resolved.path };
}
function requireServer(ctx, name, options = {}) {
  const server = listMcpServers(ctx).servers.find((candidate) => candidate.name === name);
  if (server === void 0) throw new ToolError("not_found", `unknown MCP server "${name}"`);
  if (options.configured === true && !server.configured) {
    throw new ToolError("read_only", `server "${name}" is plugin-provided and cannot be edited here`);
  }
  return server;
}
async function displayEntry(entry) {
  return entry === void 0 ? void 0 : await entryToSugar(entry);
}
async function runMcpAction(ctx, policy, args, exec) {
  const action = requireEnum(args, "action", MCP_ACTIONS);
  if (action === "list") {
    const known = await variableNames();
    const listed = listMcpServers(ctx);
    return {
      ...listed,
      servers: listed.servers.map((server) => ({ ...server, endpoint: toSugarToken(server.endpoint, known) }))
    };
  }
  const name = requireString(args, "name");
  if (action === "get") {
    const server = requireServer(ctx, name);
    return {
      server: {
        ...server,
        ...server.configured ? { entry: await displayEntry(findMcpEntry(ctx, name)) } : {}
      },
      tools: mcpServerTools(ctx, name)
    };
  }
  if (action === "create") {
    const entry = readObject(args, "entry");
    if (entry === void 0) throw new ToolError("invalid_argument", 'create requires "entry"');
    const existing = listMcpServers(ctx).servers.find((candidate) => candidate.name === name);
    if (existing?.configured === true) throw new ToolError("conflict", `MCP server "${name}" already exists`);
    if (existing?.registered === true) throw new ToolError("read_only", `server "${name}" is plugin-provided`);
    return { name, entry: await displayEntry(await upsertMcpServer(ctx, name, await entryToNative(entry))) };
  }
  if (action === "update") {
    requireServer(ctx, name, { configured: true });
    const patch = readObject(args, "entry");
    if (patch === void 0 || Object.keys(patch).length === 0) {
      throw new ToolError("invalid_argument", 'update requires a non-empty "entry" patch');
    }
    return { name, entry: await displayEntry(await upsertMcpServer(ctx, name, await entryToNative(patch))) };
  }
  if (action === "delete") {
    requireConfirm(args, "delete");
    await removeMcpServer(ctx, name);
    return { deleted: name };
  }
  if (action === "test") {
    requireServer(ctx, name);
    const timeoutMs = readNumber(args, "timeoutMs");
    return {
      name,
      result: await probeMcpServer(ctx, name, {
        signal: exec.signal,
        ...timeoutMs === void 0 ? {} : { timeoutMs }
      })
    };
  }
  if (action === "restart") {
    requireServer(ctx, name);
    await restartMcpServer(ctx, name);
    return { restarted: name };
  }
  if (action === "enable" || action === "disable") {
    requireServer(ctx, name, { configured: true });
    const enabled = action === "enable";
    return { name, enabled, entry: await upsertMcpServer(ctx, name, { enabled }) };
  }
  requireServer(ctx, name);
  const icon = readString(args, "icon");
  if (icon === void 0) throw new ToolError("invalid_argument", 'set_icon requires "icon" (empty clears it)');
  const current = policy.current();
  const icons = { ...current.icons };
  const next = icon.trim();
  if (next === "") delete icons[name];
  else icons[name] = next;
  const saved = await policy.save({ ...current, icons });
  return { name, icon: next === "" ? null : next, policy: saved };
}
async function runSkillRootsAction(args) {
  const action = requireEnum(args, "action", SKILL_ROOT_ACTIONS);
  if (action === "set") {
    const directories = readStringArray(args, "directories");
    if (directories === void 0) throw new ToolError("invalid_argument", 'set requires "directories"');
    await saveCustomSkillDirectories(directories);
  }
  return { roots: await allSkillRoots() };
}
async function runVisibilityAction(policy, args) {
  const action = requireEnum(args, "action", VISIBILITY_ACTIONS);
  if (action === "get") {
    const status = policy.status();
    return {
      policy: policy.current(),
      ...Object.keys(status).length === 0 ? {} : { status }
    };
  }
  const next = JSON.parse(JSON.stringify(policy.current()));
  if (action === "remove_injection") {
    const kind = requireEnum(args, "kind", ["mcp", "skill"]);
    const name2 = requireString(args, "name");
    if (kind === "mcp") delete next.mcp[name2];
    else delete next.skillInjection[name2];
    return { policy: await policy.save(next) };
  }
  const key = action === "set_mcp_injection" ? "mcp" : "skillInjection";
  const name = requireString(args, action === "set_mcp_injection" ? "server" : "skill");
  const fallback = readBoolean(args, "default");
  if (fallback === void 0) throw new ToolError("invalid_argument", 'argument "default" is required');
  const existing = next[key][name];
  const presets = args["presets"] === void 0 ? existing?.presets ?? {} : readBooleanMap(args, "presets");
  next[key][name] = { default: fallback, presets };
  return { policy: await policy.save(next) };
}
async function runCatalogAction(ctx, args, exec) {
  const action = requireEnum(args, "action", CATALOG_ACTIONS);
  if (action === "tools") {
    const { tools, warnings } = collectOtherTools(ctx);
    return {
      tools: tools.map(({ parameters: _parameters, ...tool }) => tool),
      warnings
    };
  }
  if (action === "tool") {
    const name = requireString(args, "name");
    const { tools, warnings } = collectOtherTools(ctx);
    const tool = tools.find((candidate) => candidate.name === name);
    if (tool === void 0) throw new ToolError("not_found", `unknown tool "${name}"`);
    return { tool, warnings };
  }
  const presets = ctx.get("agentPresets");
  const list = await presets?.list() ?? [];
  const defaultId = presets?.defaultId;
  const current = exec.agent === void 0 ? void 0 : presetOfAgent(ctx, exec.agent);
  return {
    presets: list.map((preset) => ({ ...preset, isDefault: preset.id === defaultId })),
    ...defaultId === void 0 ? {} : { defaultId },
    ...current === void 0 ? {} : { currentPreset: current }
  };
}
async function runVariableAction(ctx, args) {
  const action = requireEnum(args, "action", VARIABLE_ACTIONS);
  if (action === "list") return await listVariables(ctx, "ai");
  const name = requireString(args, "name");
  if (action === "get") return { variable: await getVariable(ctx, name, "ai") };
  if (action === "delete") {
    await deleteVariable(ctx, name, "ai");
    return { deleted: name };
  }
  const input = { name };
  const label = readString(args, "label");
  const description = readString(args, "description");
  const value = readString(args, "value");
  const permissions = readObject(args, "permissions");
  if (label !== void 0) input.label = label;
  if (description !== void 0) input.description = description;
  if (value !== void 0) input.value = value;
  if (permissions !== void 0) {
    const actorOf = (key) => {
      const raw = permissions[key];
      if (typeof raw !== "object" || raw === null) return void 0;
      const out = {};
      for (const flag of ["read", "write", "delete"]) {
        const flagValue = Reflect.get(raw, flag);
        if (typeof flagValue === "boolean") out[flag] = flagValue;
      }
      return out;
    };
    const human = actorOf("human");
    const ai = actorOf("ai");
    input.permissions = {
      ...human === void 0 ? {} : { human },
      ...ai === void 0 ? {} : { ai }
    };
  }
  return { variable: await saveVariable(ctx, input, "ai") };
}
function actionSchema(variants) {
  return {
    type: "object",
    oneOf: variants.map((variant) => ({
      type: "object",
      additionalProperties: false,
      properties: {
        action: { type: "string", const: variant.action, description: variant.description },
        ...variant.properties
      },
      required: ["action", ...variant.required ?? []]
    }))
  };
}
var MCP_ENTRY_SCHEMA = {
  type: "object",
  additionalProperties: true,
  properties: {
    transport: { type: "string", enum: ["stdio", "streamable-http"] },
    command: { type: "string", description: "stdio executable; no shell expansion." },
    args: { type: "array", items: { type: "string" } },
    env: { type: "object", additionalProperties: true },
    cwd: { type: "string" },
    url: { type: "string", description: "streamable-http endpoint." },
    headers: { type: "object", additionalProperties: true },
    enabled: { type: "boolean" },
    toolCallTimeoutMs: { type: "number" },
    startupTimeoutMs: { type: "number" },
    closeTimeoutMs: { type: "number" },
    toolLoading: { type: "string", enum: ["eager", "on-demand"] },
    reconnect: {
      type: "object",
      additionalProperties: false,
      properties: {
        enabled: { type: "boolean" },
        initialDelayMs: { type: "number" },
        maxDelayMs: { type: "number" },
        maxAttempts: { type: "number" }
      }
    },
    oauth: { type: "object", additionalProperties: true }
  }
};
var SKILL_FIELDS = {
  description: { type: "string", description: "Frontmatter description." },
  whenToUse: { type: "string", description: "Optional routing guidance." },
  body: { type: "string", description: "Markdown body below the frontmatter." },
  disableModelInvocation: { type: "boolean", description: "Hide the skill from the model catalog." },
  userInvocable: { type: "boolean", description: "Expose the skill as a user slash command; defaults true." }
};
var SKILL_TARGET = {
  name: { type: "string", description: "Frontmatter skill name." },
  path: { type: "string", description: "Absolute SKILL.md path; use when names collide." }
};
var PRESET_OVERRIDES_SCHEMA = {
  type: "object",
  additionalProperties: { type: "boolean" },
  description: "Explicit per-preset overrides; omitted presets follow default."
};
var VARIABLE_PERMISSIONS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    human: {
      type: "object",
      additionalProperties: false,
      properties: { read: { type: "boolean" }, write: { type: "boolean" }, delete: { type: "boolean" } }
    },
    ai: {
      type: "object",
      additionalProperties: false,
      properties: { read: { type: "boolean" }, write: { type: "boolean" }, delete: { type: "boolean" } }
    }
  }
};
function createToolManagerTools(ctx, policy) {
  return [
    {
      name: "mcp_manage",
      description: "Manage MCP servers in this profile. This is the only tool that creates, updates, deletes, enables, disables, tests, restarts, or labels MCP servers. `list` returns configured and plugin-provided servers with live status and tool names; `get` adds the stored entry and full tool schemas. Writes go through the shared settings queue, so the Host validates and rebuilds the connection without a restart. Plugin-provided servers are read-only except for test, restart, and label. If the Host rejects a write as a nested configuration transaction, make that change in the panel instead. Entry strings may embed `{{name}}` variables; the Host stores them as native credential templates.",
      parameters: actionSchema([
        { action: "list", description: "List configured and plugin-provided servers with status and tool names." },
        {
          action: "get",
          description: "Read one server with its entry, status, and tool schemas.",
          properties: { name: { type: "string" } },
          required: ["name"]
        },
        {
          action: "create",
          description: "Create a new configured server; fails if the name already exists.",
          properties: { name: { type: "string" }, entry: MCP_ENTRY_SCHEMA },
          required: ["name", "entry"]
        },
        {
          action: "update",
          description: "Patch an existing configured server; omitted entry fields keep their values.",
          properties: { name: { type: "string" }, entry: MCP_ENTRY_SCHEMA },
          required: ["name", "entry"]
        },
        {
          action: "delete",
          description: "Delete a configured server after explicit confirmation.",
          properties: {
            name: { type: "string" },
            confirm: { type: "boolean", description: "Must be true." }
          },
          required: ["name", "confirm"]
        },
        {
          action: "test",
          description: "Test one server connection without restarting it.",
          properties: { name: { type: "string" }, timeoutMs: { type: "number" } },
          required: ["name"]
        },
        {
          action: "restart",
          description: "Rebuild one connected server from its current entry.",
          properties: { name: { type: "string" } },
          required: ["name"]
        },
        {
          action: "enable",
          description: "Enable a configured server and rebuild its connection.",
          properties: { name: { type: "string" } },
          required: ["name"]
        },
        {
          action: "disable",
          description: "Disable a configured server and unregister its tools; the entry is kept.",
          properties: { name: { type: "string" } },
          required: ["name"]
        },
        {
          action: "set_icon",
          description: "Set or clear the short text/emoji label shown in the MCP list.",
          properties: {
            name: { type: "string" },
            icon: { type: "string", description: "1\u20138 code points; an empty string clears it." }
          },
          required: ["name", "icon"]
        }
      ]),
      output: { schema: {}, render: renderResult },
      async execute(rawArgs, exec) {
        return await runMcpAction(ctx, policy, argsRecord(rawArgs), exec);
      }
    },
    {
      name: "skill_manage",
      description: "Manage Agent Skill files in the writable skill roots. This tool owns Skill content and resource reads; scan-directory configuration lives in `skill_roots`. `list` discovers roots and summaries; `get` returns one complete document plus its resource tree; `read_resource` returns one non-SKILL.md file. `update` preserves unknown frontmatter; pass `content` to replace the whole file or form fields to rewrite only the owned keys. Runtime and bundled skills are read-only; delete requires explicit confirmation.",
      parameters: actionSchema([
        { action: "list", description: "List writable roots and one summary per skill." },
        {
          action: "get",
          description: "Read one full skill document, including resource entries.",
          properties: SKILL_TARGET
        },
        {
          action: "create",
          description: "Create a directory-bundle skill in one writable root.",
          properties: {
            rootKey: { type: "string", description: "Writable root key from list." },
            name: { type: "string" },
            ...SKILL_FIELDS
          },
          required: ["rootKey", "name", "description"]
        },
        {
          action: "update",
          description: "Update one skill by form fields or a raw document.",
          properties: {
            ...SKILL_TARGET,
            ...SKILL_FIELDS,
            content: { type: "string", description: "Complete file text; mutually exclusive with form fields." }
          }
        },
        {
          action: "delete",
          description: "Delete one skill or flat skill file after explicit confirmation.",
          properties: { ...SKILL_TARGET, confirm: { type: "boolean", description: "Must be true." } },
          required: ["confirm"]
        },
        {
          action: "read_resource",
          description: "Read one file below a skill directory (never executes it).",
          properties: {
            ...SKILL_TARGET,
            resource: { type: "string", description: "Relative path inside the skill directory." }
          },
          required: ["resource"]
        }
      ]),
      output: { schema: {}, render: renderResult },
      async execute(rawArgs) {
        return await runSkillAction(ctx, argsRecord(rawArgs));
      }
    },
    {
      name: "skill_roots",
      description: "Read or replace the custom directories scanned for Agent Skills. Built-in roots are fixed. These directories are discovery settings, not injection rules; use `visibility_manage` for those. Paths must be absolute and are capped at 20.",
      parameters: actionSchema([
        { action: "list", description: "List built-in and custom skill roots." },
        {
          action: "set",
          description: "Replace the complete custom-root list; [] clears it.",
          properties: {
            directories: { type: "array", items: { type: "string" } }
          },
          required: ["directories"]
        }
      ]),
      output: { schema: {}, render: renderResult },
      async execute(rawArgs) {
        return await runSkillRootsAction(argsRecord(rawArgs));
      }
    },
    {
      name: "visibility_manage",
      description: "Read or patch the Agent visibility policy. This tool only changes policy slices: one preset tool block, one preset skill block, or one MCP/Skill injection rule. It never edits registry definitions and never replaces the whole policy document. Use `catalog` to inspect what exists before writing rules; use `get` to inspect the current document.",
      parameters: actionSchema([
        { action: "get", description: "Read the complete normalized policy document." },
        {
          action: "set_mcp_injection",
          description: "Set one MCP server\u2019s default and per-preset injection rule.",
          properties: {
            server: { type: "string" },
            default: { type: "boolean" },
            presets: PRESET_OVERRIDES_SCHEMA
          },
          required: ["server", "default"]
        },
        {
          action: "set_skill_injection",
          description: "Set one skill\u2019s default and per-preset injection rule.",
          properties: {
            skill: { type: "string" },
            default: { type: "boolean" },
            presets: PRESET_OVERRIDES_SCHEMA
          },
          required: ["skill", "default"]
        },
        {
          action: "remove_injection",
          description: "Remove an MCP or Skill injection rule.",
          properties: {
            kind: { type: "string", enum: ["mcp", "skill"] },
            name: { type: "string" }
          },
          required: ["kind", "name"]
        }
      ]),
      output: { schema: {}, render: renderResult },
      async execute(rawArgs) {
        return await runVisibilityAction(policy, argsRecord(rawArgs));
      }
    },
    {
      name: "catalog",
      description: "Read-only projection of tools and Agent presets. `tools` lists every non-MCP registry tool; `tool` adds its argument schema; `presets` lists presets, the default, and the caller\u2019s current preset \u2014 use it to name presets for `visibility_manage`. This tool never writes; registry definitions are owned by plugins.",
      parameters: actionSchema([
        { action: "tools", description: "List every non-MCP registry tool without schemas." },
        {
          action: "tool",
          description: "Read one tool with its full argument schema.",
          properties: { name: { type: "string" } },
          required: ["name"]
        },
        { action: "presets", description: "List Agent presets, the default, and the caller\u2019s current preset." }
      ]),
      output: { schema: {}, render: renderResult },
      async execute(rawArgs, exec) {
        return await runCatalogAction(ctx, argsRecord(rawArgs), exec);
      }
    },
    {
      name: "variable_manage",
      description: "Manage variables: named strings the MCP forms reference as `{{name}}`. Values live in the Harness credential store, never in the MCP settings file; an MCP entry stores `${credential:NAME}` and the client resolves it at connect time. Each variable carries separate human/model permissions, and the model default is read=no, write=yes, delete=no: `list` and `get` therefore return metadata plus a mask, while `create`/`update` may still store a value. `value` is optional on update and keeps the stored value; an empty string clears it.",
      parameters: actionSchema([
        { action: "list", description: "List variables with metadata, masks, and permissions." },
        {
          action: "get",
          description: "Read one variable; the value appears only when the model may read it.",
          properties: { name: { type: "string" } },
          required: ["name"]
        },
        {
          action: "create",
          description: "Create a variable and optionally store its value.",
          properties: {
            name: { type: "string", description: "POSIX identifier; also the {{name}} token." },
            label: { type: "string" },
            description: { type: "string" },
            value: { type: "string", description: "Secret value; omit to declare it without a value." },
            permissions: VARIABLE_PERMISSIONS_SCHEMA
          },
          required: ["name"]
        },
        {
          action: "update",
          description: "Update one variable; omitted fields keep their values.",
          properties: {
            name: { type: "string" },
            label: { type: "string" },
            description: { type: "string" },
            value: { type: "string", description: "New value; empty string clears it." },
            permissions: VARIABLE_PERMISSIONS_SCHEMA
          },
          required: ["name"]
        },
        {
          action: "delete",
          description: "Delete a variable and its stored value.",
          properties: { name: { type: "string" } },
          required: ["name"]
        }
      ]),
      output: { schema: {}, render: renderResult },
      async execute(rawArgs) {
        return await runVariableAction(ctx, argsRecord(rawArgs));
      }
    }
  ];
}

// src/host/mcp-server.ts
var SUPPORTED_PROTOCOL_VERSIONS = /* @__PURE__ */ new Set(["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"]);
var DEFAULT_PROTOCOL_VERSION = "2025-06-18";
var SERVER_INFO = { name: SERVER_NAME, version: "0.1.1" };
var MAX_BODY_BYTES = 4e6;
var SSE_HEARTBEAT_MS = 25e3;
function success(id, result) {
  return { jsonrpc: "2.0", id, result };
}
function failure(id, code, message) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}
function isRecord2(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isLoopback(address) {
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}
function messageOf2(error) {
  return error instanceof Error ? error.message : String(error);
}
async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = chunk;
    size += buffer.byteLength;
    if (size > MAX_BODY_BYTES) throw new Error("request body is too large");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks, size).toString("utf8");
}
function sendJson(res, status, payload, headers = {}) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
  res.end(JSON.stringify(payload));
}
var ToolManagerMcpServer = class {
  constructor(ctx, policy) {
    this.ctx = ctx;
    this.tools = createToolManagerTools(ctx, policy);
  }
  ctx;
  server;
  token = randomBytes(18).toString("base64url");
  tools;
  streams = /* @__PURE__ */ new Set();
  protocolVersion = DEFAULT_PROTOCOL_VERSION;
  sessionId;
  /** The path the MCP client must use; it contains the per-process token. */
  get path() {
    return `/mcp/${this.token}`;
  }
  /** Start on a random loopback port; returns the URL registered with the manager. */
  async start() {
    if (this.server !== void 0) throw new Error("MCP server is already started");
    const server = createServer((req, res) => {
      void this.handle(req, res).catch((error) => {
        if (!res.headersSent) sendJson(res, 500, failure(null, -32603, messageOf2(error)));
        else res.end();
      });
    });
    this.server = server;
    await new Promise((resolve, reject) => {
      const onError = (error) => {
        server.off("listening", onListening);
        reject(error);
      };
      const onListening = () => {
        server.off("error", onError);
        resolve();
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(0, "127.0.0.1");
    });
    const address = server.address();
    return { port: address.port, url: `http://127.0.0.1:${address.port}${this.path}` };
  }
  /** End open streams and close the listener. */
  async close() {
    for (const stream of this.streams) {
      try {
        stream.end();
      } catch {
      }
    }
    this.streams.clear();
    const server = this.server;
    this.server = void 0;
    if (server === void 0) return;
    await new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections?.();
    });
  }
  /** Dispatch one HTTP request. */
  async handle(req, res) {
    if (!isLoopback(req.socket.remoteAddress)) {
      sendJson(res, 403, failure(null, -32e3, "loopback access only"));
      return;
    }
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== this.path) {
      sendJson(res, 404, failure(null, -32e3, "not found"));
      return;
    }
    if (req.method === "GET") {
      this.openStream(req, res);
      return;
    }
    if (req.method === "DELETE") {
      res.statusCode = 405;
      res.setHeader("allow", "POST, GET, DELETE");
      res.end();
      return;
    }
    if (req.method !== "POST") {
      res.statusCode = 405;
      res.setHeader("allow", "POST, GET, DELETE");
      res.end();
      return;
    }
    const contentType = String(req.headers["content-type"] ?? "");
    if (!contentType.toLowerCase().includes("application/json")) {
      sendJson(res, 415, failure(null, -32e3, "content-type must be application/json"));
      return;
    }
    let payload;
    try {
      payload = JSON.parse(await readBody(req));
    } catch (error) {
      sendJson(res, 400, failure(null, -32700, messageOf2(error)));
      return;
    }
    const messages = Array.isArray(payload) ? payload : [payload];
    const controller = new AbortController();
    res.once("close", () => controller.abort());
    const responses = [];
    for (const message of messages) {
      const response = await this.handleMessage(message, controller.signal);
      if (response !== void 0) responses.push(response);
    }
    if (responses.length === 0) {
      res.statusCode = 202;
      res.end();
      return;
    }
    const headers = { "mcp-protocol-version": this.protocolVersion };
    if (this.sessionId !== void 0) headers["mcp-session-id"] = this.sessionId;
    sendJson(res, 200, Array.isArray(payload) ? responses : responses[0], headers);
  }
  /** Keep a Streamable HTTP GET channel open for server-initiated messages. */
  openStream(req, res) {
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-store",
      connection: "keep-alive"
    });
    res.write(": connected\n\n");
    this.streams.add(res);
    const timer = setInterval(() => {
      if (!res.writableEnded) res.write(": ping\n\n");
    }, SSE_HEARTBEAT_MS);
    timer.unref?.();
    req.once("close", () => {
      clearInterval(timer);
      this.streams.delete(res);
      try {
        res.end();
      } catch {
      }
    });
  }
  /** Answer one JSON-RPC message; notifications produce no response. */
  async handleMessage(message, signal) {
    if (!isRecord2(message)) return failure(null, -32600, "invalid request");
    const request = message;
    const { id, method } = request;
    if (typeof method !== "string") return void 0;
    if (id === void 0) {
      return void 0;
    }
    if (method === "initialize") return this.initialize(id, request.params);
    if (method === "ping") return success(id, {});
    if (method === "tools/list") return success(id, { tools: this.toolList() });
    if (method === "tools/call") return await this.callTool(id, request.params, signal);
    if (method === "resources/list") return success(id, { resources: [] });
    if (method === "resources/templates/list") return success(id, { resourceTemplates: [] });
    if (method === "prompts/list") return success(id, { prompts: [] });
    return failure(id, -32601, `method not found: ${method}`);
  }
  /** Answer the MCP handshake and retain the negotiated protocol version. */
  initialize(id, params) {
    const offered = isRecord2(params) && typeof params["protocolVersion"] === "string" ? params["protocolVersion"] : "";
    const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.has(offered) ? offered : DEFAULT_PROTOCOL_VERSION;
    this.protocolVersion = protocolVersion;
    this.sessionId = randomBytes(18).toString("base64url");
    return success(id, {
      protocolVersion,
      capabilities: { tools: {} },
      serverInfo: SERVER_INFO,
      instructions: "Manage this DeepSeek Harness profile: MCP servers, Agent Skill files and scan roots, per-preset visibility/injection policy, and read-only tool/preset catalogs."
    });
  }
  /** Project the management tools onto the MCP tools/list shape. */
  toolList() {
    return this.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.parameters
    }));
  }
  /** Execute one management tool and map its result to MCP content. */
  async callTool(id, params, signal) {
    if (!isRecord2(params) || typeof params["name"] !== "string") {
      return failure(id, -32602, "tools/call requires a tool name");
    }
    const name = params["name"];
    const tool = this.tools.find((candidate) => candidate.name === name);
    if (tool === void 0) return failure(id, -32602, `unknown tool: ${name}`);
    const args = params["arguments"] === void 0 ? {} : params["arguments"];
    try {
      const value = await tool.execute(args, { signal });
      const content = tool.output.render(args, value).map((block) => ({ type: "text", text: block.text }));
      return success(id, { content });
    } catch (error) {
      const failure2 = error instanceof ToolError ? { ok: false, error: { code: error.code, message: error.message } } : { ok: false, error: { code: "internal", message: messageOf2(error) } };
      return success(id, { content: [{ type: "text", text: JSON.stringify(failure2) }], isError: true });
    }
  }
};
function attachMcpServer(ctx, policy) {
  ctx.inject(["mcpManager"], (child) => {
    const manager = child.mcpManager;
    if (manager === void 0 || typeof manager.register !== "function") return;
    const server = new ToolManagerMcpServer(ctx, policy);
    let disposeRegistration;
    let disposed = false;
    child.effect(
      () => () => {
        disposed = true;
        try {
          disposeRegistration?.();
        } catch {
        }
        void server.close();
      },
      "dsh-tool-manage: MCP server"
    );
    void server.start().then(({ url }) => {
      if (disposed) {
        void server.close();
        return;
      }
      let lastError;
      for (const name of [SERVER_NAME, `${SERVER_NAME}-local`]) {
        try {
          disposeRegistration = manager.register(name, {
            transport: "streamable-http",
            url,
            startupTimeoutMs: 1e4,
            toolLoading: "eager"
          });
          return;
        } catch (error) {
          lastError = error;
        }
      }
      ctx.logger?.warn(`dsh-tool-manage: could not register its MCP server: ${String(lastError)}`);
      void server.close();
    }).catch((error) => {
      ctx.logger?.warn(`dsh-tool-manage: could not start its MCP server: ${messageOf2(error)}`);
      void server.close();
    });
  });
}

// src/host/policy.ts
import { mkdir as mkdir4, readFile as readFile4, rename as rename2, writeFile as writeFile4 } from "fs/promises";
import { homedir as homedir5 } from "os";
import { dirname as dirname4 } from "path";
var POLICY_VERSION = 5;
var PRESET_ID_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;
var MAX_PRESETS = 200;
var MAX_MCP_SERVERS = 200;
var SKILL_INJECTION_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
var MAX_ICON_CODE_POINTS = 8;
var IMMUTABLE_TOOLS = /* @__PURE__ */ new Set(["run_code"]);
function isNotFound(error) {
  return typeof error === "object" && error !== null && Reflect.get(error, "code") === "ENOENT";
}
function messageOf3(error) {
  return error instanceof Error ? error.message : String(error);
}
function policyPath(environment = process.env, home = homedir5()) {
  return statePath("policy.json", environment, home);
}
function emptyPolicy() {
  return { version: POLICY_VERSION, mcp: {}, skillInjection: {}, icons: {} };
}
function normalizeMcpInjection(raw) {
  if (raw === void 0 || raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) throw new Error('policy: "mcp" must be an object');
  const entries = Object.entries(raw);
  if (entries.length > MAX_MCP_SERVERS) throw new Error("policy: too many MCP servers");
  const out = {};
  for (const [server, value] of entries) {
    if (!MCP_SERVER_NAME.test(server)) throw new Error(`policy: invalid MCP server name "${server}"`);
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new Error(`policy: MCP server "${server}" must be an object`);
    }
    const record = value;
    const fallback = record["default"];
    if (fallback !== void 0 && typeof fallback !== "boolean") {
      throw new Error(`policy: MCP server "${server}" default must be a boolean`);
    }
    const presets = {};
    const rawPresets = record["presets"];
    if (rawPresets !== void 0 && rawPresets !== null) {
      if (typeof rawPresets !== "object" || Array.isArray(rawPresets)) {
        throw new Error(`policy: MCP server "${server}" presets must be an object`);
      }
      const presetEntries = Object.entries(rawPresets);
      if (presetEntries.length > MAX_PRESETS) throw new Error(`policy: MCP server "${server}" has too many presets`);
      for (const [presetId, enabled] of presetEntries) {
        if (!PRESET_ID_PATTERN.test(presetId)) {
          throw new Error(`policy: invalid preset id "${presetId}" on MCP server "${server}"`);
        }
        if (typeof enabled !== "boolean") {
          throw new Error(`policy: MCP server "${server}" preset "${presetId}" must be a boolean`);
        }
        presets[presetId] = enabled;
      }
    }
    out[server] = { default: fallback ?? true, presets };
  }
  return out;
}
function normalizeIcons(raw) {
  if (raw === void 0 || raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) throw new Error('policy: "icons" must be an object');
  const entries = Object.entries(raw);
  if (entries.length > MAX_MCP_SERVERS) throw new Error("policy: too many MCP icons");
  const out = {};
  for (const [server, value] of entries) {
    if (!MCP_SERVER_NAME.test(server)) throw new Error(`policy: invalid MCP server name "${server}"`);
    if (typeof value !== "string") throw new Error(`policy: MCP icon "${server}" must be a string`);
    const glyph = value.trim();
    if (glyph === "") continue;
    if (Array.from(glyph).length > MAX_ICON_CODE_POINTS) {
      throw new Error(`policy: MCP icon "${server}" is too long`);
    }
    out[server] = glyph;
  }
  return out;
}
function normalizeSkillInjection(raw) {
  if (raw === void 0 || raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) throw new Error('policy: "skillInjection" must be an object');
  const entries = Object.entries(raw);
  if (entries.length > MAX_MCP_SERVERS) throw new Error("policy: too many skill injection rules");
  const out = {};
  for (const [skill, value] of entries) {
    if (!SKILL_INJECTION_NAME.test(skill)) throw new Error(`policy: invalid skill name "${skill}"`);
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new Error(`policy: skill "${skill}" must be an object`);
    }
    const record = value;
    const fallback = record["default"];
    if (fallback !== void 0 && typeof fallback !== "boolean") {
      throw new Error(`policy: skill "${skill}" default must be a boolean`);
    }
    const presets = {};
    const rawPresets = record["presets"];
    if (rawPresets !== void 0 && rawPresets !== null) {
      if (typeof rawPresets !== "object" || Array.isArray(rawPresets)) {
        throw new Error(`policy: skill "${skill}" presets must be an object`);
      }
      for (const [presetId, enabled] of Object.entries(rawPresets)) {
        if (!PRESET_ID_PATTERN.test(presetId))
          throw new Error(`policy: invalid preset id "${presetId}" on skill "${skill}"`);
        if (typeof enabled !== "boolean")
          throw new Error(`policy: skill "${skill}" preset "${presetId}" must be a boolean`);
        presets[presetId] = enabled;
      }
    }
    out[skill] = { default: fallback ?? true, presets };
  }
  return out;
}
function normalizePolicy(input) {
  if (typeof input !== "object" || input === null) throw new Error("policy: expected an object");
  const record = input;
  const version = record["version"] ?? POLICY_VERSION;
  if (version !== 1 && version !== 3 && version !== 4 && version !== POLICY_VERSION) {
    throw new Error(`policy: unsupported version ${String(version)}`);
  }
  const carriesInjection = version === 4 || version === POLICY_VERSION;
  const mcp = carriesInjection ? normalizeMcpInjection(record["mcp"]) : {};
  const skillInjection = carriesInjection ? normalizeSkillInjection(record["skillInjection"]) : {};
  const icons = carriesInjection ? normalizeIcons(record["icons"]) : {};
  const legacyRule = mcp[LEGACY_SERVER_NAME];
  if (legacyRule !== void 0 && mcp[SERVER_NAME] === void 0) {
    mcp[SERVER_NAME] = legacyRule;
    delete mcp[LEGACY_SERVER_NAME];
  }
  const legacyIcon = icons[LEGACY_SERVER_NAME];
  if (legacyIcon !== void 0 && icons[SERVER_NAME] === void 0) {
    icons[SERVER_NAME] = legacyIcon;
    delete icons[LEGACY_SERVER_NAME];
  }
  return { version: POLICY_VERSION, mcp, skillInjection, icons };
}
function mcpInjectionDenied(policy, presetId, name) {
  if (presetId === void 0) return false;
  let hit;
  for (const [server, rule] of Object.entries(policy.mcp)) {
    if (!name.startsWith(`mcp__${server}__`)) continue;
    if (hit === void 0 || server.length > hit.server.length) hit = { server, rule };
  }
  if (hit === void 0) return false;
  return (hit.rule.presets[presetId] ?? hit.rule.default) === false;
}
function compileToolDeny(policy, presetId, toolNames) {
  return toolNames.filter((name) => !IMMUTABLE_TOOLS.has(name) && mcpInjectionDenied(policy, presetId, name)).sort();
}
function compileSkillHides(policy, presetId, skills) {
  return skills.filter((skill) => {
    if (presetId === void 0) return false;
    const rule = policy.skillInjection[skill.name];
    return rule !== void 0 && (rule.presets[presetId] ?? rule.default) === false;
  }).map((skill) => ({
    name: skill.name,
    description: skill.description,
    source: "runtime",
    modelInvocable: true
  })).sort((a, b) => a.name.localeCompare(b.name));
}
var McpPolicyController = class {
  constructor(host, path) {
    this.host = host;
    this.path = path;
  }
  host;
  path;
  policy = emptyPolicy();
  toolMasks = /* @__PURE__ */ new Map();
  toolSignatures = /* @__PURE__ */ new Map();
  skillMasks = /* @__PURE__ */ new Map();
  skillSignatures = /* @__PURE__ */ new Map();
  timer;
  defaultId;
  loadError;
  backupPath;
  writeBlocked = false;
  /** Load the document and start watching agents, presets, tools, and skills. */
  async start() {
    await this.load();
    try {
      const presets = this.host.get("agentPresets");
      this.defaultId = presets?.defaultId;
    } catch {
      this.defaultId = void 0;
    }
    this.host.on("agent/created", (...args) => {
      const agent = args[0]?.agent;
      if (agent !== void 0) this.applyAgent(agent);
    });
    this.host.on("agent/disposed", (...args) => {
      const id = args[0]?.agent.id;
      if (id !== void 0) this.release(id);
    });
    this.host.on("agent-preset/selected", (...args) => {
      const sessionId = typeof args[0] === "string" ? args[0] : void 0;
      if (sessionId === void 0) return;
      const agent = this.agentById(sessionId);
      if (agent !== void 0) this.applyAgent(agent);
    });
    this.host.on("tools/change", () => this.schedule());
    this.host.on("skills/change", () => this.schedule());
    this.applyAll();
  }
  /**
   * Load the stored document, distinguishing a first run from a broken file.
   * A broken file is moved aside and reported; the in-memory policy stays empty
   * so a later save cannot silently replace the user's rules without a backup.
   * When the file cannot even be moved, saves are refused instead.
   */
  async load() {
    let text;
    try {
      text = await readFile4(this.path, "utf8");
    } catch (error) {
      if (isNotFound(error)) {
        this.policy = emptyPolicy();
        return;
      }
      await this.quarantine(error);
      return;
    }
    try {
      this.policy = normalizePolicy(JSON.parse(text));
    } catch (error) {
      await this.quarantine(error);
    }
  }
  /** Preserve one unreadable policy file and publish the degraded state. */
  async quarantine(error) {
    this.policy = emptyPolicy();
    this.loadError = `\u6CE8\u5165\u7B56\u7565\u6587\u4EF6\u65E0\u6CD5\u8BFB\u53D6\uFF1A${messageOf3(error)}`;
    const stamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-");
    const backup = `${this.path}.corrupt-${stamp}`;
    try {
      await rename2(this.path, backup);
      this.backupPath = backup;
      this.host.logger?.warn(`dsh-tool-manage: ${this.loadError}; moved to ${backup}`);
    } catch (renameError) {
      if (isNotFound(renameError)) return;
      this.writeBlocked = true;
      this.host.logger?.warn(
        `dsh-tool-manage: ${this.loadError}; could not move it aside (${messageOf3(renameError)}), so policy saves are disabled`
      );
    }
  }
  /** The current document, for the panel and the Agent tools. */
  current() {
    return this.policy;
  }
  /** Load state when the stored document could not be used as-is. */
  status() {
    return {
      ...this.loadError === void 0 ? {} : { error: this.loadError },
      ...this.backupPath === void 0 ? {} : { backupPath: this.backupPath },
      ...this.writeBlocked ? { writeBlocked: true } : {}
    };
  }
  /** Persist a complete document and re-apply it to every live Agent. */
  async save(input) {
    if (this.writeBlocked) {
      throw new Error(`\u7B56\u7565\u6587\u4EF6\u635F\u574F\u4E14\u65E0\u6CD5\u5907\u4EFD\uFF0C\u5DF2\u62D2\u7EDD\u8986\u76D6\uFF1A${this.loadError ?? this.path}`);
    }
    const next = normalizePolicy(input);
    await mkdir4(dirname4(this.path), { recursive: true });
    await writeFile4(this.path, `${JSON.stringify(next, null, 2)}
`, "utf8");
    this.policy = next;
    this.loadError = void 0;
    this.backupPath = void 0;
    this.applyAll();
    return this.policy;
  }
  /** Stop the debounce timer (the Host owns the rest through effect scopes). */
  dispose() {
    if (this.timer !== void 0) clearTimeout(this.timer);
    this.timer = void 0;
    for (const id of [...this.toolMasks.keys()]) this.release(id);
  }
  schedule() {
    if (this.timer !== void 0) return;
    this.timer = setTimeout(() => {
      this.timer = void 0;
      this.applyAll();
    }, 40);
    this.timer.unref?.();
  }
  agentById(sessionId) {
    try {
      const agents = this.host.get("agents")?.list() ?? [];
      return agents.find((agent) => agent.id === sessionId);
    } catch {
      return void 0;
    }
  }
  /**
   * The preset the Agent currently runs under. A Session's creation header is
   * only the initial fact: a switch writes `agent-preset/selected`, which the
   * presets registry projects. Read that projection first.
   */
  presetOf(agent) {
    try {
      const presets = this.host.get("agentPresets");
      const selected = presets?.presetForSession?.(agent.session);
      if (typeof selected === "string" && selected !== "") return selected;
    } catch {
    }
    return agent.session.header.agentPreset;
  }
  globalToolNames() {
    try {
      const tools = this.host.get("tools");
      return (tools?.definitions() ?? []).map((definition) => definition.name);
    } catch {
      return [];
    }
  }
  applyAll() {
    const live = /* @__PURE__ */ new Set();
    let agents = [];
    try {
      agents = this.host.get("agents")?.list() ?? [];
    } catch {
      agents = [];
    }
    for (const agent of agents) {
      live.add(agent.id);
      this.applyAgent(agent);
    }
    for (const id of [...this.toolMasks.keys()]) {
      if (!live.has(id)) this.release(id);
    }
    for (const id of [...this.skillMasks.keys()]) {
      if (!live.has(id)) this.release(id);
    }
  }
  applyAgent(agent) {
    const preset = this.presetOf(agent) ?? this.defaultId;
    this.applyTools(agent, preset);
    void this.applySkills(agent, preset).catch(() => {
    });
  }
  applyTools(agent, preset) {
    const deny = compileToolDeny(this.policy, preset, this.globalToolNames());
    const signature = deny.join("\n");
    if (this.toolSignatures.get(agent.id) === signature) return;
    this.releaseTools(agent.id);
    this.toolSignatures.set(agent.id, signature);
    if (deny.length === 0) return;
    try {
      const dispose = agent.ctx.tools?.restrict({ deny });
      if (dispose !== void 0) this.toolMasks.set(agent.id, dispose);
    } catch {
    }
  }
  async applySkills(agent, preset) {
    const skills = agent.ctx.skills;
    if (skills === void 0) return;
    let visible = [];
    try {
      visible = await skills.list({ scope: agent, cwd: process.cwd() });
    } catch {
      return;
    }
    const hidden = compileSkillHides(this.policy, preset, visible);
    const signature = hidden.map((skill) => skill.name).join("\n");
    if (this.skillSignatures.get(agent.id) === signature) return;
    this.releaseSkills(agent.id);
    this.skillSignatures.set(agent.id, signature);
    const disposers = [];
    for (const skill of hidden) {
      try {
        const dispose = skills.register({
          name: skill.name,
          description: skill.description || "Hidden by the tool manager.",
          content: "",
          source: "runtime",
          invocation: { modelInvocable: false, userInvocable: false }
        });
        disposers.push(dispose);
      } catch {
      }
    }
    if (disposers.length > 0) this.skillMasks.set(agent.id, disposers);
  }
  release(id) {
    this.releaseTools(id);
    this.releaseSkills(id);
    this.toolSignatures.delete(id);
    this.skillSignatures.delete(id);
  }
  releaseTools(id) {
    const dispose = this.toolMasks.get(id);
    this.toolMasks.delete(id);
    if (dispose === void 0) return;
    try {
      dispose();
    } catch {
    }
  }
  releaseSkills(id) {
    const disposers = this.skillMasks.get(id);
    this.skillMasks.delete(id);
    if (disposers === void 0) return;
    for (const dispose of disposers) {
      try {
        dispose();
      } catch {
      }
    }
  }
};

// src/host/routes.ts
var BASE = `/${ROUTE_BASE}`;
var SKILLS_PATH = `${BASE}/skills`;
var SKILL_READ_PATH = `${BASE}/skill/read`;
var SKILL_RESOURCE_PATH = `${BASE}/skill/resource`;
var SKILL_ROOTS_PATH = `${BASE}/skill/roots`;
var SKILL_SAVE_PATH = `${BASE}/skill/save`;
var SKILL_CREATE_PATH = `${BASE}/skill/create`;
var SKILL_DELETE_PATH = `${BASE}/skill/delete`;
var MCP_TOOLS_PATH = `${BASE}/mcp/tools`;
var PRESETS_PATH = `${BASE}/presets`;
var POLICY_PATH = `${BASE}/policy`;
var OTHER_TOOLS_PATH = `${BASE}/tools`;
var VARIABLES_PATH = `${BASE}/variables`;
var VARIABLE_SAVE_PATH = `${BASE}/variable/save`;
var VARIABLE_DELETE_PATH = `${BASE}/variable/delete`;
var MAX_BODY_BYTES2 = 4e6;
function sendJson2(res, status, payload) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(payload));
}
async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = chunk;
    size += buffer.byteLength;
    if (size > MAX_BODY_BYTES2) {
      req.resume();
      return void 0;
    }
    chunks.push(buffer);
  }
  if (size === 0) return void 0;
  try {
    return JSON.parse(Buffer.concat(chunks, size).toString("utf8"));
  } catch {
    return void 0;
  }
}
function messageOf4(error) {
  return error instanceof Error ? error.message : String(error);
}
function stringOf(body, key) {
  if (typeof body !== "object" || body === null) return void 0;
  const value = Reflect.get(body, key);
  return typeof value === "string" ? value : void 0;
}
function attachToolManagerRoutes(ctx, policy) {
  ctx.inject(["webServer"], (child) => {
    const register = (path, handler) => {
      child.effect(
        () => child.webServer.register({
          kind: "exact",
          path,
          auth: "required",
          handler: async (req, res) => {
            try {
              await handler(req, res);
            } catch (error) {
              sendJson2(res, 400, { ok: false, error: messageOf4(error) });
            }
          }
        }),
        `dsh-tool-manage: ${path}`
      );
    };
    const requirePost = (req, res) => {
      if (req.method === "POST") return true;
      res.statusCode = 405;
      res.setHeader("allow", "POST");
      res.end();
      return false;
    };
    const requireGet = (req, res) => {
      if (req.method === "GET") return true;
      res.statusCode = 405;
      res.setHeader("allow", "GET");
      res.end();
      return false;
    };
    register(SKILLS_PATH, async (req, res) => {
      if (!requireGet(req, res)) return;
      const roots = await allSkillRoots();
      sendJson2(res, 200, { ok: true, ...await listSkills(skillRegistryOf(ctx), roots) });
    });
    register(SKILL_ROOTS_PATH, async (req, res) => {
      if (req.method === "GET") {
        const roots = await allSkillRoots();
        sendJson2(res, 200, {
          ok: true,
          roots,
          directories: roots.filter((root) => root.custom === true).map((root) => root.path)
        });
        return;
      }
      if (req.method !== "POST") {
        res.statusCode = 405;
        res.setHeader("allow", "GET, POST");
        res.end();
        return;
      }
      const body = await readJson(req);
      const directories = typeof body === "object" && body !== null ? Reflect.get(body, "directories") : void 0;
      await saveCustomSkillDirectories(directories);
      sendJson2(res, 200, { ok: true, roots: await allSkillRoots() });
    });
    register(SKILL_RESOURCE_PATH, async (req, res) => {
      if (!requirePost(req, res)) return;
      const body = await readJson(req);
      const path = stringOf(body, "path");
      const resource = stringOf(body, "resource");
      if (path === void 0 || resource === void 0) {
        sendJson2(res, 400, { ok: false, error: "\u7F3A\u5C11 path / resource" });
        return;
      }
      sendJson2(res, 200, {
        ok: true,
        resource: await readSkillResource(skillRegistryOf(ctx), path, resource, await allSkillRoots())
      });
    });
    register(SKILL_READ_PATH, async (req, res) => {
      if (!requirePost(req, res)) return;
      const body = await readJson(req);
      const path = stringOf(body, "path");
      if (path === void 0) {
        sendJson2(res, 400, { ok: false, error: "\u7F3A\u5C11 path" });
        return;
      }
      sendJson2(res, 200, {
        ok: true,
        skill: await readSkillDocument(skillRegistryOf(ctx), path, await allSkillRoots())
      });
    });
    register(SKILL_SAVE_PATH, async (req, res) => {
      if (!requirePost(req, res)) return;
      const body = await readJson(req);
      if (typeof body !== "object" || body === null) {
        sendJson2(res, 400, { ok: false, error: "\u8BF7\u6C42\u4F53\u65E0\u6548" });
        return;
      }
      const path = stringOf(body, "path");
      if (path === void 0) {
        sendJson2(res, 400, { ok: false, error: "\u7F3A\u5C11 path" });
        return;
      }
      const content = stringOf(body, "content");
      const fields = Reflect.get(body, "fields");
      const bodyText = stringOf(body, "body");
      const skill = await saveSkillDocument(
        skillRegistryOf(ctx),
        fields === void 0 ? { path, ...content === void 0 ? {} : { content } } : {
          path,
          fields,
          body: bodyText ?? ""
        },
        await allSkillRoots()
      );
      sendJson2(res, 200, { ok: true, skill });
    });
    register(SKILL_CREATE_PATH, async (req, res) => {
      if (!requirePost(req, res)) return;
      const body = await readJson(req);
      if (typeof body !== "object" || body === null) {
        sendJson2(res, 400, { ok: false, error: "\u8BF7\u6C42\u4F53\u65E0\u6548" });
        return;
      }
      const rootKey = stringOf(body, "rootKey");
      const name = stringOf(body, "name");
      const description = stringOf(body, "description");
      if (rootKey === void 0 || name === void 0 || description === void 0) {
        sendJson2(res, 400, { ok: false, error: "\u7F3A\u5C11 rootKey / name / description" });
        return;
      }
      const whenToUse = stringOf(body, "whenToUse");
      const bodyText = stringOf(body, "body");
      const skill = await createSkillDocument(
        skillRegistryOf(ctx),
        {
          rootKey,
          name,
          description,
          ...whenToUse === void 0 ? {} : { whenToUse },
          ...bodyText === void 0 ? {} : { body: bodyText },
          disableModelInvocation: Reflect.get(body, "disableModelInvocation") === true,
          userInvocable: Reflect.get(body, "userInvocable") !== false
        },
        await allSkillRoots()
      );
      sendJson2(res, 200, { ok: true, skill });
    });
    register(SKILL_DELETE_PATH, async (req, res) => {
      if (!requirePost(req, res)) return;
      const body = await readJson(req);
      const path = stringOf(body, "path");
      if (path === void 0) {
        sendJson2(res, 400, { ok: false, error: "\u7F3A\u5C11 path" });
        return;
      }
      await deleteSkillDocument(path, await allSkillRoots());
      sendJson2(res, 200, { ok: true });
    });
    register(VARIABLES_PATH, async (req, res) => {
      if (!requireGet(req, res)) return;
      sendJson2(res, 200, { ok: true, ...await listVariables(ctx, "human") });
    });
    register(VARIABLE_SAVE_PATH, async (req, res) => {
      if (!requirePost(req, res)) return;
      const body = await readJson(req);
      const name = stringOf(body, "name");
      if (name === void 0) {
        sendJson2(res, 400, { ok: false, error: "\u7F3A\u5C11 name" });
        return;
      }
      const record = typeof body === "object" && body !== null ? body : {};
      const variable = await saveVariable(
        ctx,
        {
          name,
          ...stringOf(body, "label") === void 0 ? {} : { label: stringOf(body, "label") },
          ...stringOf(body, "description") === void 0 ? {} : { description: stringOf(body, "description") },
          ...stringOf(body, "value") === void 0 ? {} : { value: stringOf(body, "value") },
          ...record["permissions"] === void 0 ? {} : { permissions: record["permissions"] }
        },
        "human"
      );
      sendJson2(res, 200, { ok: true, variable });
    });
    register(VARIABLE_DELETE_PATH, async (req, res) => {
      if (!requirePost(req, res)) return;
      const body = await readJson(req);
      const name = stringOf(body, "name");
      if (name === void 0) {
        sendJson2(res, 400, { ok: false, error: "\u7F3A\u5C11 name" });
        return;
      }
      await deleteVariable(ctx, name, "human");
      sendJson2(res, 200, { ok: true });
    });
    register(PRESETS_PATH, async (req, res) => {
      if (!requireGet(req, res)) return;
      const presets = ctx.get("agentPresets");
      const list = await presets?.list() ?? [];
      const defaultId = presets?.defaultId;
      sendJson2(res, 200, {
        ok: true,
        presets: list.map((preset) => ({ ...preset, isDefault: preset.id === defaultId })),
        ...defaultId === void 0 ? {} : { defaultId }
      });
    });
    register(POLICY_PATH, async (req, res) => {
      if (req.method === "GET") {
        const status = policy.status();
        sendJson2(res, 200, {
          ok: true,
          policy: policy.current(),
          ...Object.keys(status).length === 0 ? {} : { status }
        });
        return;
      }
      if (req.method !== "PUT") {
        res.statusCode = 405;
        res.setHeader("allow", "GET, PUT");
        res.end();
        return;
      }
      const body = await readJson(req);
      if (typeof body !== "object" || body === null) {
        sendJson2(res, 400, { ok: false, error: "\u8BF7\u6C42\u4F53\u65E0\u6548" });
        return;
      }
      sendJson2(res, 200, { ok: true, policy: await policy.save(Reflect.get(body, "policy")) });
    });
    register(MCP_TOOLS_PATH, async (req, res) => {
      if (!requireGet(req, res)) return;
      const value = ctx.get("tools");
      const tools = typeof value === "object" && value !== null && typeof Reflect.get(value, "definitions") === "function" ? value : void 0;
      sendJson2(res, 200, { ok: true, ...groupMcpTools(tools?.definitions() ?? []) });
    });
    register(OTHER_TOOLS_PATH, async (req, res) => {
      if (!requireGet(req, res)) return;
      const { tools, warnings } = collectOtherTools(ctx);
      sendJson2(res, 200, { ok: true, tools, warnings });
    });
  });
}

// src/host/index.ts
function apply(ctx) {
  const policy = new McpPolicyController(ctx, policyPath());
  ctx.effect(() => () => policy.dispose(), "dsh-tool-manage: policy controller");
  void policy.start().catch((error) => {
    ctx.logger?.warn(`dsh-tool-manage: policy controller failed to start: ${String(error)}`);
  });
  attachToolManagerRoutes(ctx, policy);
  attachMcpServer(ctx, policy);
}
export {
  McpPolicyController,
  POLICY_VERSION,
  ToolManagerMcpServer,
  apply,
  applySkillFields,
  attachMcpServer,
  coerceMcpEntry,
  collectOtherTools,
  compileSkillHides,
  compileToolDeny,
  createSkillContent,
  createSkillDocument,
  createToolManagerTools,
  defaultMcpEntry,
  defaultPermissions,
  defaultSkillRoots,
  deleteSkillDocument,
  deleteVariable,
  dshHome,
  emptyPolicy,
  entryToNative,
  entryToSugar,
  findMcpEntry,
  getVariable,
  groupMcpTools,
  isInside,
  isVariableName,
  listLocalSkills,
  listMcpServers,
  listSkills,
  listVariables,
  mcpToolName,
  mergeMcpEntry,
  normalizeMcpEntry,
  normalizePolicy,
  parseSkillDocument,
  parseYamlScalars,
  policyPath,
  probeMcpServer,
  readMcpConfig,
  readSkillDocument,
  removeMcpServer,
  restartMcpServer,
  saveSkillDocument,
  saveVariable,
  splitDocument,
  splitMcpToolName,
  stateDir,
  statePath,
  summarizeSkillFile,
  toNativeToken,
  toSugarToken,
  upsertMcpServer,
  variableNames,
  variablesPath
};
//# sourceMappingURL=index.js.map