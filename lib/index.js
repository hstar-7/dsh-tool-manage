// src/host/dev-mode.ts
import { randomUUID } from "crypto";

// src/host/dev-targets.ts
import { mkdir, readFile, rename, writeFile } from "fs/promises";
import { homedir as homedir2 } from "os";
import { dirname } from "path";

// src/host/state.ts
import { existsSync, mkdirSync, renameSync } from "fs";
import { homedir } from "os";
import { join } from "path";
function dshHome(environment = process.env, home = homedir()) {
  return environment.DSH_HOME?.trim() || join(home, ".dsh");
}
function stateDir(environment = process.env, home = homedir()) {
  const root = dshHome(environment, home);
  const next = join(root, "dsh-tool-manage");
  const previous = join(root, "tool-manager");
  if (existsSync(next) || !existsSync(previous)) return next;
  try {
    mkdirSync(root, { recursive: true });
    renameSync(previous, next);
    return next;
  } catch {
    return existsSync(next) ? next : previous;
  }
}
function statePath(name, environment = process.env, home = homedir()) {
  return join(stateDir(environment, home), name);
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

// src/host/dev-targets.ts
var DOCUMENT_VERSION = 1;
var MAX_TARGETS = 1e3;
var MAX_NAME = 300;
var KINDS = ["mcp-server", "mcp-tool", "skill", "tool", "tool-group"];
function devTargetsPath(environment = process.env, home = homedir2()) {
  return statePath("dev-targets.json", environment, home);
}
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function normalizeDevTarget(raw) {
  if (!isRecord(raw)) return void 0;
  const kind = raw["kind"];
  const name = raw["name"];
  if (typeof kind !== "string" || !KINDS.includes(kind)) return void 0;
  if (typeof name !== "string") return void 0;
  const trimmed = name.trim();
  if (trimmed === "" || trimmed.length > MAX_NAME) return void 0;
  return { kind, name: trimmed };
}
async function quarantine(path, reason) {
  const backup = `${path}.corrupt-${String(Date.now())}`;
  try {
    await rename(path, backup);
    return { warnings: [`dev-targets.json \u65E0\u6CD5\u89E3\u6790\uFF08${reason}\uFF09\uFF0C\u5DF2\u79FB\u5230 ${backup}`], writeBlocked: false };
  } catch (error) {
    return {
      warnings: [
        `dev-targets.json \u65E0\u6CD5\u89E3\u6790\uFF08${reason}\uFF09\uFF0C\u4E14\u65E0\u6CD5\u79FB\u5230\u4E00\u8FB9\uFF08${error instanceof Error ? error.message : String(error)}\uFF09\uFF1B\u5DF2\u62D2\u7EDD\u5199\u5165\u3002`
      ],
      writeBlocked: true
    };
  }
}
async function readDevTargets(path = devTargetsPath()) {
  let text;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (typeof error === "object" && error !== null && Reflect.get(error, "code") === "ENOENT") {
      return { targets: [], warnings: [] };
    }
    throw error;
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { targets: [], ...await quarantine(path, "\u4E0D\u662F\u6709\u6548 JSON") };
  }
  if (!isRecord(parsed)) return { targets: [], ...await quarantine(path, "\u4E0D\u662F\u5BF9\u8C61") };
  const version = parsed["version"];
  if (version !== DOCUMENT_VERSION) {
    return {
      targets: [],
      warnings: [`dev-targets.json \u7248\u672C ${String(version)} \u4E0D\u53D7\u652F\u6301\uFF1B\u4E3A\u907F\u514D\u8986\u76D6\uFF0C\u5DF2\u62D2\u7EDD\u5199\u5165\u3002`],
      writeBlocked: true
    };
  }
  const rawTargets = parsed["targets"];
  if (!Array.isArray(rawTargets)) {
    return { targets: [], ...await quarantine(path, "targets \u4E0D\u662F\u6570\u7EC4") };
  }
  const warnings = [];
  const seen = /* @__PURE__ */ new Set();
  const targets = [];
  for (const raw of rawTargets) {
    const target = normalizeDevTarget(raw);
    if (target === void 0) {
      warnings.push("dev-targets.json \u4E2D\u6709\u65E0\u6548\u6807\u8BB0\uFF0C\u5DF2\u5FFD\u7565");
      continue;
    }
    const key = `${target.kind}:${target.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push(target);
  }
  return { targets, warnings };
}
async function writeDevTargets(path, targets) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${String(process.pid)}.${Math.random().toString(36).slice(2)}.tmp`;
  await writeFile(temporary, `${JSON.stringify({ version: DOCUMENT_VERSION, targets }, null, 2)}
`, {
    encoding: "utf8",
    mode: 384
  });
  await rename(temporary, path);
}
function matchDevTarget(targets, execName, args, resolveGroup) {
  if (execName !== "skill" && !execName.startsWith("mcp__") && resolveGroup !== void 0) {
    const group = resolveGroup(execName);
    if (group !== void 0) {
      const mark = targets.find((target) => target.kind === "tool-group" && target.name === group);
      if (mark !== void 0) {
        return {
          key: `tool-group:${group}`,
          label: `\u5DE5\u5177\u7EC4 ${group}\uFF08\u5DE5\u5177 ${execName}\uFF09`,
          target: { kind: "tool", name: execName }
        };
      }
    }
  }
  if (execName === "skill") {
    if (!isRecord(args) || typeof args["name"] !== "string") return void 0;
    const name = args["name"].trim();
    if (name === "") return void 0;
    const mark = targets.find((target) => target.kind === "skill" && target.name === name);
    if (mark === void 0) return void 0;
    return { key: `skill:${name}`, label: `Skill ${name}`, target: { kind: "skill", name } };
  }
  if (execName.startsWith("mcp__")) {
    const servers = targets.filter((target) => target.kind === "mcp-server").map((target) => target.name).sort((left, right) => right.length - left.length);
    for (const server of servers) {
      if (!execName.startsWith(`mcp__${server}__`)) continue;
      return {
        key: `mcp-server:${server}`,
        label: `MCP \u670D\u52A1 ${server}\uFF08\u5DE5\u5177 ${execName}\uFF09`,
        target: { kind: "mcp", name: execName }
      };
    }
    const tool2 = targets.find((target) => target.kind === "mcp-tool" && target.name === execName);
    if (tool2 === void 0) return void 0;
    return { key: `mcp-tool:${execName}`, label: `MCP \u5DE5\u5177 ${execName}`, target: { kind: "mcp", name: execName } };
  }
  const tool = targets.find((target) => target.kind === "tool" && target.name === execName);
  if (tool === void 0) return void 0;
  return { key: `tool:${execName}`, label: `\u5DE5\u5177 ${execName}`, target: { kind: "tool", name: execName } };
}
function devNoticeText(match, issueToolName) {
  return `\u3010\u6D4B\u8BD5\u6A21\u5F0F\u3011\u53D1\u73B0\u771F\u5B9E\u95EE\u9898\u8BF7\u7528 ${issueToolName} \u4E0A\u62A5\uFF0Ctarget: ${JSON.stringify(match.target)}\uFF1B\u65E0\u95EE\u9898\u8BF7\u5FFD\u7565\u3002`;
}
var queue = Promise.resolve();
function serialized(task) {
  const run = queue.then(task, task);
  queue = run.catch(() => void 0);
  return run;
}
var DevTargetStore = class {
  constructor(path = devTargetsPath()) {
    this.path = path;
  }
  path;
  snapshot = { targets: [], warnings: [] };
  groupResolver;
  /** Install the current tool -> group resolver used by group marks. */
  setGroupResolver(resolver) {
    this.groupResolver = resolver;
  }
  /** Load the snapshot from disk. */
  async load() {
    const read = await readDevTargets(this.path);
    this.snapshot = {
      targets: read.targets,
      warnings: read.warnings,
      ...read.writeBlocked === true ? { writeBlocked: true } : {}
    };
    return this.snapshot;
  }
  /** The current snapshot. */
  list() {
    return {
      targets: [...this.snapshot.targets],
      warnings: [...this.snapshot.warnings],
      ...this.snapshot.writeBlocked === true ? { writeBlocked: true } : {}
    };
  }
  /** Match one execution against the current snapshot. */
  match(execName, args) {
    return matchDevTarget(this.snapshot.targets, execName, args, this.groupResolver);
  }
  /** Add or remove one mark. */
  async set(kind, name, enabled) {
    if (!KINDS.includes(kind)) {
      throw new ToolError("invalid_argument", `"kind" must be one of ${KINDS.join(", ")}`);
    }
    const target = normalizeDevTarget({ kind, name });
    if (target === void 0) {
      throw new ToolError("invalid_argument", '"name" is required and must be at most 300 characters');
    }
    return await serialized(async () => {
      const read = await readDevTargets(this.path);
      if (read.writeBlocked === true) {
        throw new ToolError("read_only", read.warnings.join("\uFF1B") || "dev-targets.json \u5F53\u524D\u4E0D\u53EF\u5199");
      }
      const key = `${target.kind}:${target.name}`;
      const targets = read.targets.filter((candidate) => `${candidate.kind}:${candidate.name}` !== key);
      if (enabled) {
        if (targets.length >= MAX_TARGETS) {
          throw new ToolError("limit", `dev-targets.json already holds ${String(MAX_TARGETS)} marks`);
        }
        targets.push(target);
      }
      await writeDevTargets(this.path, targets);
      this.snapshot = { targets, warnings: read.warnings };
      return this.list();
    });
  }
};

// src/host/mcp-server.ts
import { randomBytes as randomBytes3 } from "crypto";
import { createServer } from "http";

// src/shared/identity.ts
var SERVER_NAME = "dsh-tool-manage";
var SERVER_NAME_LOCAL = `${SERVER_NAME}-local`;
var OWN_SERVER_NAMES = [SERVER_NAME, SERVER_NAME_LOCAL];
var ISSUE_MANAGE_TOOL = "issue_manage";
var SESSION_VISIBILITY_TOOL = "session_visibility_manage";
var LEGACY_SERVER_NAME = "tool-manager";
var ROUTE_BASE = "dsh-tool-manage";

// src/shared/version.ts
var VERSION = true ? "0.8.0" : "0.0.0";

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

// src/host/issues.ts
import { randomBytes } from "crypto";
import { mkdir as mkdir4, readFile as readFile4, rename as rename2, writeFile as writeFile4 } from "fs/promises";
import { homedir as homedir5 } from "os";
import { dirname as dirname4 } from "path";

// src/shared/issues.ts
var SEVERITY_RANK = {
  suggestion: 0,
  normal: 1,
  severe: 2,
  blocking: 3
};
function maxSeverity(left, right) {
  return SEVERITY_RANK[left] >= SEVERITY_RANK[right] ? left : right;
}
function isIssueSeverity(value) {
  return value === "suggestion" || value === "normal" || value === "severe" || value === "blocking";
}
function isIssueTargetKind(value) {
  return value === "mcp" || value === "skill" || value === "tool" || value === "unbound";
}
function normalizeIssueTitle(title) {
  return title.trim().replace(/\s+/g, " ").toLowerCase();
}
function issueTargetKey(target) {
  if (target.kind === "mcp") return `mcp:${target.name}`;
  if (target.kind === "tool") return `tool:${target.name}`;
  if (target.kind === "skill") return `skill:${target.path ?? target.name}`;
  return `unbound:${normalizeIssueTitle(target.name)}`;
}

// src/host/tool-registry.ts
function objectOf(value) {
  return typeof value === "object" && value !== null ? value : void 0;
}
function faceOf(tools) {
  return objectOf(tools);
}
function stringsOf(value) {
  if (value === void 0 || value === null || typeof value !== "object" || !(Symbol.iterator in value)) {
    return void 0;
  }
  const out = [];
  for (const item of value) {
    if (typeof item === "string") out.push(item);
  }
  return out;
}
function asDefinition(value) {
  const record = objectOf(value);
  if (record === void 0 || typeof record.name !== "string" || record.name === "") return void 0;
  const description = typeof record.description === "string" ? record.description : "";
  const parameters = Array.isArray(record.parameters) ? {} : objectOf(record.parameters) ?? {};
  return { name: record.name, description, parameters };
}
function definitionsOf(values) {
  const out = [];
  for (const value of values) {
    const record = objectOf(value);
    if (record !== void 0 && !("name" in record) && Array.isArray(record.definitions)) {
      for (const inner of record.definitions) {
        const definition2 = asDefinition(inner);
        if (definition2 !== void 0) out.push(definition2);
      }
      continue;
    }
    const definition = asDefinition(value);
    if (definition !== void 0) out.push(definition);
  }
  return out;
}
function toolDefinitions(tools, scope) {
  const face = faceOf(tools);
  if (face === void 0) return [];
  if (typeof face.definitions === "function") {
    return definitionsOf(face.definitions(scope));
  }
  if (typeof face.visible === "function") {
    const visible = face.visible(scope);
    if (visible instanceof Map) return definitionsOf(visible.values());
    if (Array.isArray(visible)) return definitionsOf(visible);
    if (visible !== null && typeof visible === "object" && Symbol.iterator in visible) {
      return definitionsOf(visible);
    }
    return [];
  }
  if (typeof face.view === "function") {
    const view = objectOf(face.view(scope));
    const visible = view?.["visible"];
    if (visible instanceof Map) return definitionsOf(visible.values());
    if (Array.isArray(visible)) return definitionsOf(visible);
    return [];
  }
  if (typeof face.getAll === "function") {
    return definitionsOf(face.getAll(scope));
  }
  return [];
}
function restrictableToolNames(tools, scope) {
  const face = faceOf(tools);
  if (face === void 0) return void 0;
  if (typeof face.names === "function") {
    const names = objectOf(face.names(scope));
    const restrictable = stringsOf(names?.["restrictable"]);
    if (restrictable !== void 0) return restrictable;
  }
  if (typeof face.view === "function") {
    const view = objectOf(face.view(scope));
    const restrictable = stringsOf(view?.["restrictableNames"]);
    if (restrictable !== void 0) return restrictable;
  }
  return void 0;
}
function hasVisibleTool(tools, name, scope) {
  const face = faceOf(tools);
  if (face === void 0) return false;
  if (typeof face.visible === "function") {
    const visible = face.visible(scope);
    if (visible instanceof Map) return visible.has(name);
    if (Array.isArray(visible)) {
      return visible.some((value) => {
        const record = objectOf(value);
        if (record !== void 0 && !("name" in record) && Array.isArray(record.definitions)) {
          return record.definitions.some((inner) => asDefinition(inner)?.name === name);
        }
        return asDefinition(value)?.name === name;
      });
    }
    if (visible !== null && typeof visible === "object" && Symbol.iterator in visible) {
      for (const value of visible) {
        if (asDefinition(value)?.name === name) return true;
      }
      return false;
    }
  }
  if (typeof face.view === "function") {
    const view = objectOf(face.view(scope));
    const visible = view?.["visible"];
    if (visible instanceof Map) return visible.has(name);
    if (Array.isArray(visible)) return visible.some((value) => asDefinition(value)?.name === name);
  }
  if (typeof face.get === "function") return face.get(name, scope) !== void 0;
  if (typeof face.getAll === "function") {
    return face.getAll(scope).some((value) => asDefinition(value)?.name === name);
  }
  return false;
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
function resolveMcpServer(name, knownServers) {
  if (!name.startsWith(MCP_TOOL_PREFIX)) return void 0;
  let hit;
  for (const server of knownServers) {
    if (server === "" || !name.startsWith(`${MCP_TOOL_PREFIX}${server}__`)) continue;
    if (hit === void 0 || server.length > hit.length) hit = server;
  }
  return hit ?? splitMcpToolName(name)?.server;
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

// src/host/skill-roots.ts
import { createHash } from "crypto";
import { mkdir as mkdir3, readFile as readFile3, stat as stat2, writeFile as writeFile3 } from "fs/promises";
import { homedir as homedir4 } from "os";
import { basename as basename2, dirname as dirname3, isAbsolute as isAbsolute2, normalize as normalize2 } from "path";

// src/host/skills.ts
import { homedir as homedir3 } from "os";
import { basename, dirname as dirname2, isAbsolute, join as join2, relative, sep } from "path";
import { mkdir as mkdir2, readFile as readFile2, readdir, realpath, rm, stat, unlink, writeFile as writeFile2 } from "fs/promises";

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
    const indent2 = indents.length === 0 ? 0 : Math.min(...indents);
    const dedented = block.map((entry) => entry.slice(Math.min(indent2, entry.length)));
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
function defaultSkillRoots(environment = process.env, home = homedir3()) {
  const dshHome2 = environment.DSH_HOME?.trim() || join2(home, ".dsh");
  const agentsHome = environment.DSH_AGENTS_HOME?.trim() || join2(home, ".agents");
  return [
    { key: "user-dsh", label: "DSH \u5168\u5C40", path: join2(dshHome2, "skills"), writable: true, exists: false },
    { key: "user-agents", label: "\u5171\u4EAB Agent", path: join2(agentsHome, "skills"), writable: true, exists: false }
  ];
}
var MAX_RESOURCE_ENTRIES = 300;
async function walkResources(directory, base, prefix, depth, out) {
  if (out.length >= MAX_RESOURCE_ENTRIES || depth > 8) return;
  let entries;
  try {
    entries = await readdir(join2(directory, ...prefix.split("/").filter(Boolean)), { withFileTypes: true });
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
      const info = await stat(join2(base, ...relative2.split("/")));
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
  const [raw, info] = await Promise.all([readFile2(filePath, "utf8"), stat(filePath)]);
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
      const file2 = join2(root.path, entry.name, "SKILL.md");
      try {
        const info = await stat(file2);
        if (!info.isFile()) continue;
        skills.push(await summarizeSkillFile(file2, root, entry.name, join2(root.path, entry.name)));
      } catch (error) {
        if (error.code !== "ENOENT") warnings.push(`${entry.name}/SKILL.md \u65E0\u6CD5\u8BFB\u53D6`);
      }
      continue;
    }
    if (!entry.name.endsWith(".md")) continue;
    const file = join2(root.path, entry.name);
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
      let bytes = 0;
      if (summary.path !== void 0) {
        try {
          bytes = (await stat(summary.path)).size;
        } catch {
          continue;
        }
      }
      skills.push({
        name: summary.name,
        description: summary.description,
        ...summary.whenToUse === void 0 ? {} : { whenToUse: summary.whenToUse },
        ...summary.path === void 0 ? {} : { path: summary.path },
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
  const rank2 = new Map(roots.map((root, index) => [root.key, index]));
  const skills = order.map((name) => byName.get(name)).filter((skill) => skill !== void 0).sort((left, right) => {
    const leftRank = rank2.get(left.rootKey ?? "") ?? roots.length;
    const rightRank = rank2.get(right.rootKey ?? "") ?? roots.length;
    if (leftRank !== rightRank) return leftRank - rightRank;
    return left.name.localeCompare(right.name);
  });
  return { roots, skills, warnings, complete: warnings.length === 0, issues: [] };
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
  const rank2 = new Map(local.roots.map((root, index) => [root.key, index]));
  const skills = order.map((name) => byName.get(name)).filter((skill) => skill !== void 0).sort((left, right) => {
    const leftRank = rank2.get(left.rootKey ?? "") ?? local.roots.length;
    const rightRank = rank2.get(right.rootKey ?? "") ?? local.roots.length;
    if (leftRank !== rightRank) return leftRank - rightRank;
    return left.name.localeCompare(right.name);
  });
  return {
    roots: local.roots,
    skills,
    warnings,
    complete: warnings.length === 0 && registry !== void 0,
    issues: []
  };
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
      const directory = dirname2(file);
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
    const content = await readFile2(local.file, "utf8");
    if (Buffer.byteLength(content, "utf8") > MAX_SKILL_BYTES) throw new Error("\u6280\u80FD\u6587\u4EF6\u8D85\u8FC7 1 MB");
    const parsed = parseSkillDocument(content, fallback);
    return { ...summary, content, body: parsed.body };
  }
  if (await isRuntimeSkillFile(path, registry)) {
    const content = await readFile2(path, "utf8");
    const fallback = basename(dirname2(path));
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
async function readRuntimeSkillDocument(registry, name) {
  if (registry?.get === void 0) throw new Error("\u8FD0\u884C\u65F6\u6280\u80FD\u76EE\u5F55\u4E0D\u53EF\u8BFB\u53D6");
  const definition = await registry.get(name);
  if (definition === void 0) throw new Error(`\u672A\u77E5\u6280\u80FD ${name}`);
  const content = definition.content;
  if (Buffer.byteLength(content, "utf8") > MAX_SKILL_BYTES) throw new Error("\u6280\u80FD\u6587\u4EF6\u8D85\u8FC7 1 MB");
  return {
    name: definition.name,
    description: definition.description,
    ...definition.whenToUse === void 0 ? {} : { whenToUse: definition.whenToUse },
    ...definition.path === void 0 ? {} : { path: definition.path },
    source: definition.source,
    sourceLabel: runtimeLabel(definition),
    writable: false,
    valid: true,
    modelInvocable: definition.invocation.modelInvocable,
    userInvocable: definition.invocation.userInvocable,
    bytes: Buffer.byteLength(content, "utf8"),
    resources: [],
    content,
    body: content
  };
}
async function saveSkillDocument(registry, request, roots = defaultSkillRoots()) {
  const resolved = await resolveSkillFile(request.path, roots);
  if (resolved === void 0) throw new Error("\u8BE5\u6280\u80FD\u6587\u4EF6\u4E0D\u5728\u53EF\u7BA1\u7406\u7684\u76EE\u5F55\u4E2D");
  if (!resolved.root.writable) throw new Error("\u8BE5\u76EE\u5F55\u662F\u53EA\u8BFB\u7684");
  const current = await readFile2(resolved.file, "utf8");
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
  await writeFile2(resolved.file, next, "utf8");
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
  await mkdir2(root.path, { recursive: true });
  const realRoot = await realpath(root.path);
  const flat = join2(realRoot, `${fields.name}.md`);
  try {
    await stat(flat);
    throw new Error(`\u5DF2\u5B58\u5728\u540C\u540D\u6280\u80FD\u6587\u4EF6 ${fields.name}.md`);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const directory = join2(realRoot, fields.name);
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
  await mkdir2(directory);
  try {
    await writeFile2(join2(directory, "SKILL.md"), content, "utf8");
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
  return await readSkillDocument(registry, join2(directory, "SKILL.md"), roots);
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
  if (dirname2(resolved.directory) !== realRoot) throw new Error("\u62D2\u7EDD\u5220\u9664\u975E\u6280\u80FD\u76EE\u5F55");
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
    file = await realpath(join2(resolved.directory, ...parts));
  } catch {
    throw new Error("\u8D44\u6E90\u6587\u4EF6\u4E0D\u5B58\u5728");
  }
  if (!isInside(realDir, file)) throw new Error("\u8D44\u6E90\u6587\u4EF6\u4E0D\u5728\u6280\u80FD\u76EE\u5F55\u4E2D");
  const info = await stat(file);
  if (!info.isFile()) throw new Error("\u8BE5\u8DEF\u5F84\u4E0D\u662F\u6587\u4EF6");
  if (info.size > MAX_SKILL_BYTES) throw new Error("\u8D44\u6E90\u6587\u4EF6\u8D85\u8FC7 1 MB");
  const buffer = await readFile2(file);
  const binary = buffer.includes(0);
  return {
    path: resource,
    bytes: info.size,
    ...binary ? {} : { content: buffer.toString("utf8") },
    binary
  };
}

// src/host/skill-roots.ts
var MAX_CUSTOM_ROOTS = 20;
function customKey(path) {
  return `custom:${createHash("sha1").update(path).digest("hex").slice(0, 10)}`;
}
function skillRootsPath(environment = process.env, home = homedir4()) {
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
    raw = await readFile3(skillRootsPath(), "utf8");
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
  await mkdir3(dirname3(file), { recursive: true });
  await writeFile3(file, `${JSON.stringify({ version: 1, directories: out }, null, 2)}
`, "utf8");
  return out;
}

// src/host/issues.ts
var DOCUMENT_VERSION2 = 1;
var MAX_ISSUES = 500;
var MAX_NAME2 = 200;
var MAX_ISSUE_TITLE = 200;
var MAX_ISSUE_DETAIL = 4e3;
var MAX_ISSUE_EVIDENCE = 2e3;
var MAX_ISSUE_RESOLUTION = 2e3;
var TARGET_KINDS = ["mcp", "skill", "tool", "unbound"];
var STATUSES = ["open", "resolved", "dismissed", "archived"];
function issuesPath(environment = process.env, home = homedir5()) {
  return statePath("issues.json", environment, home);
}
function emptyDocument() {
  return { version: DOCUMENT_VERSION2, issues: [] };
}
function clampText(value, max) {
  return value.length <= max ? value : value.slice(0, max);
}
function positiveInteger(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) && value >= 1 ? Math.floor(value) : fallback;
}
function normalizeDate(value) {
  if (typeof value !== "string") return (/* @__PURE__ */ new Date(0)).toISOString();
  const time = Date.parse(value);
  return Number.isNaN(time) ? (/* @__PURE__ */ new Date(0)).toISOString() : new Date(time).toISOString();
}
function normalizeStoredTarget(raw, warnings, id) {
  if (typeof raw !== "object" || raw === null) {
    warnings.push(`\u95EE\u9898 ${id} \u7684\u76EE\u6807\u65E0\u6548\uFF0C\u5DF2\u8DF3\u8FC7`);
    return void 0;
  }
  const kind = Reflect.get(raw, "kind");
  const name = Reflect.get(raw, "name");
  if (typeof kind !== "string" || !TARGET_KINDS.includes(kind)) {
    warnings.push(`\u95EE\u9898 ${id} \u7684\u76EE\u6807\u7C7B\u578B\u65E0\u6548\uFF0C\u5DF2\u8DF3\u8FC7`);
    return void 0;
  }
  if (typeof name !== "string" || kind !== "unbound" && name.trim() === "") {
    warnings.push(`\u95EE\u9898 ${id} \u7684\u76EE\u6807\u540D\u79F0\u4E3A\u7A7A\uFF0C\u5DF2\u8DF3\u8FC7`);
    return void 0;
  }
  const target = { kind, name: clampText(name.trim(), MAX_NAME2) };
  if (kind === "mcp") {
    const parsed = splitMcpToolName(target.name);
    if (parsed !== void 0) {
      target.server = parsed.server;
      target.tool = parsed.tool;
    }
  }
  if (kind === "skill") {
    const path = Reflect.get(raw, "path");
    const rootKey = Reflect.get(raw, "rootKey");
    const writable = Reflect.get(raw, "writable");
    const source = Reflect.get(raw, "source");
    if (typeof path === "string" && path !== "") target.path = path;
    if (typeof rootKey === "string" && rootKey !== "") target.rootKey = rootKey;
    if (typeof writable === "boolean") target.writable = writable;
    if (typeof source === "string" && source !== "") target.source = source;
  }
  return target;
}
function normalizeStoredIssue(raw, index, warnings) {
  if (typeof raw !== "object" || raw === null) {
    warnings.push(`\u7B2C ${String(index + 1)} \u6761\u95EE\u9898\u4E0D\u662F\u5BF9\u8C61\uFF0C\u5DF2\u8DF3\u8FC7`);
    return void 0;
  }
  const id = Reflect.get(raw, "id");
  if (typeof id !== "string" || id === "") {
    warnings.push(`\u7B2C ${String(index + 1)} \u6761\u95EE\u9898\u7F3A\u5C11 id\uFF0C\u5DF2\u8DF3\u8FC7`);
    return void 0;
  }
  const target = normalizeStoredTarget(Reflect.get(raw, "target"), warnings, id);
  if (target === void 0) return void 0;
  const title = Reflect.get(raw, "title");
  const detail = Reflect.get(raw, "detail");
  if (typeof title !== "string" || title.trim() === "") {
    warnings.push(`\u95EE\u9898 ${id} \u7F3A\u5C11\u6807\u9898\uFF0C\u5DF2\u8DF3\u8FC7`);
    return void 0;
  }
  if (typeof detail !== "string") {
    warnings.push(`\u95EE\u9898 ${id} \u7F3A\u5C11\u8BE6\u60C5\uFF0C\u5DF2\u8DF3\u8FC7`);
    return void 0;
  }
  const severityValue = Reflect.get(raw, "severity");
  const severity = isIssueSeverity(severityValue) ? severityValue : "normal";
  const sourceValue = Reflect.get(raw, "severitySource");
  const severitySource = sourceValue === "human" || sourceValue === "manual" ? "manual" : "report";
  const statusValue = Reflect.get(raw, "status");
  const status = typeof statusValue === "string" && STATUSES.includes(statusValue) ? statusValue : "open";
  if (status !== statusValue) warnings.push(`\u95EE\u9898 ${id} \u7684\u72B6\u6001\u65E0\u6548\uFF0C\u5DF2\u6309 open \u5904\u7406`);
  const evidence = Reflect.get(raw, "evidence");
  const reopenedAt = Reflect.get(raw, "reopenedAt");
  const resolution = Reflect.get(raw, "resolution");
  const resolvedAt = Reflect.get(raw, "resolvedAt");
  const resolvedBy = Reflect.get(raw, "resolvedBy");
  const archivedAt = Reflect.get(raw, "archivedAt");
  const record = {
    id,
    target,
    title: clampText(title.trim(), MAX_ISSUE_TITLE),
    detail: clampText(detail, MAX_ISSUE_DETAIL),
    status,
    severity,
    severitySource,
    count: positiveInteger(Reflect.get(raw, "count"), 1),
    firstSeen: normalizeDate(Reflect.get(raw, "firstSeen")),
    lastSeen: normalizeDate(Reflect.get(raw, "lastSeen"))
  };
  if (typeof evidence === "string" && evidence !== "") record.evidence = clampText(evidence, MAX_ISSUE_EVIDENCE);
  if (typeof reopenedAt === "string") record.reopenedAt = normalizeDate(reopenedAt);
  if (typeof resolution === "string" && resolution.trim() !== "") {
    record.resolution = clampText(resolution, MAX_ISSUE_RESOLUTION);
  }
  if (typeof resolvedAt === "string") record.resolvedAt = normalizeDate(resolvedAt);
  if (resolvedBy === "agent" || resolvedBy === "human") record.resolvedBy = resolvedBy;
  if (typeof archivedAt === "string") record.archivedAt = normalizeDate(archivedAt);
  return record;
}
async function quarantine2(path, reason) {
  const backup = `${path}.corrupt-${String(Date.now())}`;
  try {
    await rename2(path, backup);
    return {
      document: emptyDocument(),
      warnings: [`issues.json \u65E0\u6CD5\u89E3\u6790\uFF08${reason}\uFF09\uFF0C\u5DF2\u79FB\u5230 ${backup}`],
      writeBlocked: false
    };
  } catch (error) {
    if (typeof error === "object" && error !== null && Reflect.get(error, "code") === "ENOENT") {
      return {
        document: emptyDocument(),
        warnings: [`issues.json \u65E0\u6CD5\u89E3\u6790\uFF08${reason}\uFF09\uFF0C\u5DF2\u88AB\u53E6\u4E00\u4E2A\u8BFB\u53D6\u9694\u79BB\u3002`],
        writeBlocked: false
      };
    }
    return {
      document: emptyDocument(),
      warnings: [
        `issues.json \u65E0\u6CD5\u89E3\u6790\uFF08${reason}\uFF09\uFF0C\u4E14\u65E0\u6CD5\u79FB\u5230\u4E00\u8FB9\uFF08${error instanceof Error ? error.message : String(error)}\uFF09\uFF1B\u4E3A\u907F\u514D\u8986\u76D6\u8BC1\u636E\uFF0C\u5DF2\u62D2\u7EDD\u5199\u5165\u3002`
      ],
      writeBlocked: true
    };
  }
}
async function readIssueDocument(path = issuesPath()) {
  let text;
  try {
    text = await readFile4(path, "utf8");
  } catch (error) {
    if (typeof error === "object" && error !== null && Reflect.get(error, "code") === "ENOENT") {
      return { document: emptyDocument(), warnings: [], writeBlocked: false };
    }
    throw error;
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return await quarantine2(path, "\u4E0D\u662F\u6709\u6548 JSON");
  }
  if (typeof parsed !== "object" || parsed === null) return await quarantine2(path, "\u4E0D\u662F\u5BF9\u8C61");
  const version = Reflect.get(parsed, "version");
  if (version !== DOCUMENT_VERSION2) {
    return {
      document: emptyDocument(),
      warnings: [`issues.json \u7248\u672C ${String(version)} \u4E0D\u53D7\u652F\u6301\uFF1B\u4E3A\u907F\u514D\u8986\u76D6\uFF0C\u5DF2\u62D2\u7EDD\u5199\u5165\u3002`],
      writeBlocked: true
    };
  }
  const list = Reflect.get(parsed, "issues");
  if (!Array.isArray(list)) return await quarantine2(path, "issues \u4E0D\u662F\u6570\u7EC4");
  const warnings = [];
  const issues = [];
  for (const [index, raw] of list.entries()) {
    const record = normalizeStoredIssue(raw, index, warnings);
    if (record !== void 0) issues.push(record);
  }
  return { document: { version: DOCUMENT_VERSION2, issues }, warnings, writeBlocked: false };
}
async function writeIssueDocument(document, path = issuesPath()) {
  await mkdir4(dirname4(path), { recursive: true });
  const temporary = `${path}.${String(process.pid)}.tmp`;
  await writeFile4(temporary, `${JSON.stringify(document, null, 2)}
`, { encoding: "utf8", mode: 384 });
  await rename2(temporary, path);
}
var writeTail = Promise.resolve();
function serialized2(work) {
  const next = writeTail.then(work, work);
  writeTail = next.catch(() => void 0);
  return next;
}
function countOf(issues) {
  let open = 0;
  let resolved = 0;
  let dismissed = 0;
  let archived = 0;
  for (const issue of issues) {
    if (issue.status === "open") open += 1;
    else if (issue.status === "resolved") resolved += 1;
    else if (issue.status === "dismissed") dismissed += 1;
    else archived += 1;
  }
  return { open, resolved, dismissed, archived, total: issues.length };
}
function rank(status) {
  if (status === "open") return 0;
  if (status === "resolved") return 1;
  if (status === "dismissed") return 2;
  return 3;
}
async function listIssues(options = {}) {
  const read = await readIssueDocument();
  const counts = countOf(read.document.issues);
  const filtered = read.document.issues.filter(
    (issue) => (options.status === void 0 || issue.status === options.status) && (options.kind === void 0 || issue.target.kind === options.kind) && (options.severity === void 0 || issue.severity === options.severity)
  );
  const issues = [...filtered].sort((left, right) => {
    const byStatus = rank(left.status) - rank(right.status);
    if (byStatus !== 0) return byStatus;
    const bySeverity = SEVERITY_RANK[right.severity] - SEVERITY_RANK[left.severity];
    if (bySeverity !== 0) return bySeverity;
    return Date.parse(right.lastSeen) - Date.parse(left.lastSeen);
  });
  return {
    issues,
    counts,
    warnings: read.warnings,
    ...read.writeBlocked ? { writeBlocked: true } : {}
  };
}
function requireText(field, value, max) {
  if (typeof value !== "string") throw new ToolError("invalid_argument", `"${field}" must be a string`);
  const trimmed = value.trim();
  if (trimmed === "") throw new ToolError("invalid_argument", `"${field}" is required`);
  if (trimmed.length > max) {
    throw new ToolError("invalid_argument", `"${field}" is longer than ${String(max)} characters`);
  }
  return trimmed;
}
function collectToolNames(ctx) {
  const names = /* @__PURE__ */ new Set();
  const read = (tools, scope) => {
    try {
      for (const definition of toolDefinitions(tools, scope)) names.add(definition.name);
    } catch {
    }
  };
  read(ctx.get("tools"));
  let agents = [];
  try {
    agents = ctx.get("agents")?.list?.() ?? [];
  } catch {
    agents = [];
  }
  for (const agent of agents) read(agent.ctx?.tools, agent);
  return names;
}
function suggestions(name, pool) {
  const needle = name.toLowerCase();
  const matches = [];
  for (const candidate of pool) {
    const lower = candidate.toLowerCase();
    if (lower.includes(needle) || needle.includes(lower)) matches.push(candidate);
    if (matches.length >= 5) break;
  }
  return matches;
}
function notFound(kind, name, pool, extra) {
  const near = suggestions(name, pool);
  const hint = near.length === 0 ? "" : `; similar names: ${near.join(", ")}`;
  throw new ToolError(
    "not_found",
    `unknown ${kind} "${name}"${hint}. ${extra} If you cannot identify the target, call again with target.kind="unbound" and the observed name.`
  );
}
async function resolveSkillTarget(ctx, name) {
  const roots = await allSkillRoots();
  const local = await listLocalSkills(roots);
  const candidates = local.skills.filter((skill) => skill.name === name);
  const match = candidates.find((skill) => skill.writable) ?? candidates[0];
  if (match !== void 0) {
    return {
      kind: "skill",
      name,
      ...match.path === void 0 ? {} : { path: match.path },
      ...match.rootKey === void 0 ? {} : { rootKey: match.rootKey },
      writable: match.writable,
      source: match.source
    };
  }
  const all = await listSkills(skillRegistryOf(ctx), roots);
  const runtime = all.skills.find((skill) => skill.name === name);
  if (runtime === void 0) {
    notFound(
      "skill",
      name,
      all.skills.map((skill) => skill.name),
      "Call skill_manage list to see the current skills."
    );
  }
  return {
    kind: "skill",
    name,
    ...runtime.path === void 0 ? {} : { path: runtime.path },
    ...runtime.rootKey === void 0 ? {} : { rootKey: runtime.rootKey },
    writable: runtime.writable,
    source: runtime.source
  };
}
async function resolveIssueTarget(ctx, raw) {
  const kind = raw.kind;
  if (!TARGET_KINDS.includes(kind)) {
    throw new ToolError("invalid_argument", `"target.kind" must be one of ${TARGET_KINDS.join(", ")}`);
  }
  if (kind === "unbound") {
    const name2 = typeof raw.name === "string" ? raw.name.trim() : "";
    if (name2.length > MAX_NAME2) {
      throw new ToolError("invalid_argument", `"target.name" is longer than ${String(MAX_NAME2)} characters`);
    }
    return { kind, name: name2 };
  }
  const name = requireText("target.name", raw.name, MAX_NAME2);
  const tools = collectToolNames(ctx);
  if (kind === "mcp") {
    if (!name.startsWith("mcp__")) {
      throw new ToolError("invalid_argument", `"mcp" targets use the public name mcp__<server>__<tool>; got "${name}"`);
    }
    if (!tools.has(name)) notFound("mcp", name, tools, "Use the exact public tool name the model sees.");
    const parsed = splitMcpToolName(name);
    return {
      kind,
      name,
      ...parsed === void 0 ? {} : { server: parsed.server, tool: parsed.tool }
    };
  }
  if (kind === "tool") {
    if (name.startsWith("mcp__")) {
      throw new ToolError("invalid_argument", `"${name}" is an MCP tool; use target.kind="mcp" instead`);
    }
    if (!tools.has(name)) notFound("tool", name, tools, "Use the exact public tool name the model sees.");
    return { kind, name };
  }
  return await resolveSkillTarget(ctx, name);
}
async function reportIssue(ctx, input) {
  const target = await resolveIssueTarget(ctx, input.target);
  const title = requireText("title", input.title, MAX_ISSUE_TITLE);
  const detail = requireText("detail", input.detail, MAX_ISSUE_DETAIL);
  const evidence = input.evidence === void 0 || input.evidence.trim() === "" ? void 0 : requireText("evidence", input.evidence, MAX_ISSUE_EVIDENCE);
  const severity = input.severity ?? "normal";
  if (!isIssueSeverity(severity)) {
    throw new ToolError("invalid_argument", '"severity" must be suggestion, normal, severe, or blocking');
  }
  const key = issueTargetKey(target);
  const normalized = normalizeIssueTitle(title);
  return await serialized2(async () => {
    const read = await readIssueDocument();
    if (read.writeBlocked) {
      throw new ToolError("read_only", read.warnings.join("\uFF1B") || "issues.json \u5F53\u524D\u4E0D\u53EF\u5199");
    }
    const issues = read.document.issues;
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const existing = issues.find(
      (issue2) => issueTargetKey(issue2.target) === key && normalizeIssueTitle(issue2.title) === normalized
    );
    if (existing !== void 0) {
      existing.count += 1;
      existing.lastSeen = now;
      if (existing.severitySource !== "manual") {
        existing.severity = maxSeverity(existing.severity, severity);
        existing.severitySource = "report";
      }
      const reopened = existing.status === "resolved" || existing.status === "archived";
      if (reopened) {
        existing.status = "open";
        existing.reopenedAt = now;
        delete existing.resolution;
        delete existing.resolvedAt;
        delete existing.resolvedBy;
        delete existing.archivedAt;
      }
      if (existing.evidence === void 0 && evidence !== void 0) existing.evidence = evidence;
      await writeIssueDocument({ version: DOCUMENT_VERSION2, issues });
      return { issue: existing, created: false, reopened };
    }
    if (issues.length >= MAX_ISSUES) {
      const closed = issues.filter((issue2) => issue2.status !== "open").sort((left, right) => Date.parse(left.lastSeen) - Date.parse(right.lastSeen));
      while (issues.length >= MAX_ISSUES && closed.length > 0) {
        const victim = closed.shift();
        if (victim === void 0) break;
        const index = issues.indexOf(victim);
        if (index >= 0) issues.splice(index, 1);
      }
      if (issues.length >= MAX_ISSUES) {
        throw new ToolError("limit", `issues.json already holds ${String(MAX_ISSUES)} open reports; resolve some first`);
      }
    }
    const issue = {
      id: `iss_${Date.now().toString(36)}_${randomBytes(4).toString("hex")}`,
      target,
      title,
      detail,
      status: "open",
      severity,
      severitySource: "report",
      count: 1,
      firstSeen: now,
      lastSeen: now,
      ...evidence === void 0 ? {} : { evidence }
    };
    issues.push(issue);
    await writeIssueDocument({ version: DOCUMENT_VERSION2, issues });
    return { issue, created: true, reopened: false };
  });
}
function readResolution(value) {
  return requireText("resolution", value, MAX_ISSUE_RESOLUTION);
}
function applyStatusChange(issue, status, actor, now, resolution) {
  if (status === "archived") {
    if (actor !== "human") {
      throw new ToolError("invalid_argument", "archived is human-only; the Agent can mark an issue resolved instead");
    }
    if (issue.status !== "resolved") {
      throw new ToolError("invalid_argument", "only a resolved issue can be archived; mark it resolved first");
    }
    issue.status = "archived";
    issue.archivedAt = now;
    return;
  }
  if (issue.status === "archived") delete issue.archivedAt;
  issue.status = status;
  if (status === "resolved") {
    issue.resolvedAt = now;
    issue.resolvedBy = actor;
    if (resolution !== void 0) issue.resolution = resolution;
    return;
  }
  delete issue.resolution;
  delete issue.resolvedAt;
  delete issue.resolvedBy;
}
async function getIssue(id) {
  const read = await readIssueDocument();
  const issue = read.document.issues.find((candidate) => candidate.id === id);
  if (issue === void 0) throw new ToolError("not_found", `unknown issue "${id}"`);
  return issue;
}
async function deleteIssue(id) {
  return await serialized2(async () => {
    const read = await readIssueDocument();
    if (read.writeBlocked) {
      throw new ToolError("read_only", read.warnings.join("\uFF1B") || "issues.json \u5F53\u524D\u4E0D\u53EF\u5199");
    }
    const index = read.document.issues.findIndex((candidate) => candidate.id === id);
    if (index < 0) throw new ToolError("not_found", `unknown issue "${id}"`);
    read.document.issues.splice(index, 1);
    await writeIssueDocument({ version: DOCUMENT_VERSION2, issues: read.document.issues });
    return id;
  });
}
async function updateIssue(id, patch, actor = "human") {
  const { status, severity, kind } = patch;
  const resolution = patch.resolution === void 0 ? void 0 : readResolution(patch.resolution);
  if (status === void 0 && severity === void 0 && kind === void 0 && resolution === void 0) {
    throw new ToolError("invalid_argument", "nothing to update; pass status, severity, kind, or resolution");
  }
  if (status !== void 0 && !STATUSES.includes(status)) {
    throw new ToolError("invalid_argument", `"status" must be one of ${STATUSES.join(", ")}`);
  }
  if (severity !== void 0 && !isIssueSeverity(severity)) {
    throw new ToolError("invalid_argument", '"severity" must be suggestion, normal, severe, or blocking');
  }
  if (kind !== void 0 && !isIssueTargetKind(kind)) {
    throw new ToolError("invalid_argument", '"kind" must be mcp, skill, tool, or unbound');
  }
  if (resolution !== void 0 && status !== "resolved") {
    throw new ToolError("invalid_argument", '"resolution" requires status="resolved"');
  }
  if (actor === "agent" && status === "archived") {
    throw new ToolError("invalid_argument", "archived is human-only; the Agent can mark an issue resolved instead");
  }
  if (actor === "agent" && status === "resolved" && resolution === void 0) {
    throw new ToolError("invalid_argument", 'marking an issue resolved requires "resolution" (a short fix note)');
  }
  return await serialized2(async () => {
    const read = await readIssueDocument();
    if (read.writeBlocked) {
      throw new ToolError("read_only", read.warnings.join("\uFF1B") || "issues.json \u5F53\u524D\u4E0D\u53EF\u5199");
    }
    const issue = read.document.issues.find((candidate) => candidate.id === id);
    if (issue === void 0) throw new ToolError("not_found", `unknown issue "${id}"`);
    const now = (/* @__PURE__ */ new Date()).toISOString();
    if (status !== void 0) applyStatusChange(issue, status, actor, now, resolution);
    if (severity !== void 0) {
      issue.severity = severity;
      issue.severitySource = "manual";
    }
    if (kind !== void 0) issue.target.kind = kind;
    await writeIssueDocument({ version: DOCUMENT_VERSION2, issues: read.document.issues });
    return issue;
  });
}
async function setIssueSeverity(id, severity) {
  return await updateIssue(id, { severity }, "human");
}
async function setIssueKind(id, kind) {
  return await updateIssue(id, { kind }, "human");
}
async function countIssues() {
  const read = await readIssueDocument();
  return countOf(read.document.issues);
}
async function setIssueStatuses(ids, status) {
  if (!Array.isArray(ids) || ids.length === 0) {
    throw new ToolError("invalid_argument", '"ids" must be a non-empty array');
  }
  if (ids.length > 500) {
    throw new ToolError("invalid_argument", '"ids" holds more than 500 entries');
  }
  if (!STATUSES.includes(status)) {
    throw new ToolError("invalid_argument", `"status" must be one of ${STATUSES.join(", ")}`);
  }
  return await serialized2(async () => {
    const read = await readIssueDocument();
    if (read.writeBlocked) {
      throw new ToolError("read_only", read.warnings.join("\uFF1B") || "issues.json \u5F53\u524D\u4E0D\u53EF\u5199");
    }
    const wanted = new Set(ids);
    const changed = [];
    const missing = [];
    const found = [];
    for (const id of wanted) {
      const issue = read.document.issues.find((candidate) => candidate.id === id);
      if (issue === void 0) {
        missing.push(id);
        continue;
      }
      if (status === "archived" && issue.status !== "resolved") {
        throw new ToolError("invalid_argument", `issue "${id}" is not resolved; only resolved issues can be archived`);
      }
      found.push(issue);
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    for (const issue of found) {
      applyStatusChange(issue, status, "human", now);
      changed.push(issue);
    }
    if (changed.length > 0) {
      await writeIssueDocument({ version: DOCUMENT_VERSION2, issues: read.document.issues });
    }
    return { issues: changed, missing };
  });
}
async function setIssueStatus(id, status, options = {}) {
  return await updateIssue(
    id,
    { status, ...options.resolution === void 0 ? {} : { resolution: options.resolution } },
    options.actor ?? "human"
  );
}

// src/host/issue-settings.ts
import { homedir as homedir7 } from "os";

// src/shared/issue-prompt.ts
var DEFAULT_ISSUE_PROMPT_TEMPLATE = `\u8BF7\u5904\u7406\u4EE5\u4E0B {{count}} \u4E2A\u95EE\u9898\u3002\u5B83\u4EEC\u662F AI \u5728\u4F7F\u7528\u4E2D\u4E0A\u62A5\u3001\u7531\u4EBA\u7B5B\u9009\u786E\u8BA4\u7684\uFF1B\u5148\u786E\u8BA4\u95EE\u9898\u771F\u5B9E\u5B58\u5728\uFF0C\u518D\u52A8\u624B\u3002

{{issues}}

\u989D\u5916\u8981\u6C42\uFF1A
{{extra}}

\u8981\u6C42\uFF1A
1. \u5148\u590D\u73B0\u6216\u786E\u8BA4\u95EE\u9898\uFF1B\u65E0\u6CD5\u590D\u73B0\u5C31\u8BF4\u660E\u539F\u56E0\u5E76\u505C\u4E0B\u3002
2. \u6709\u672C\u5730\u53EF\u5199\u6587\u4EF6\u7684\uFF08Skill\uFF09\uFF0C\u5148\u8BFB\u5BF9\u5E94\u6587\u4EF6\uFF0C\u53EA\u6539\u4E0E\u8BE5\u95EE\u9898\u76F8\u5173\u7684\u90E8\u5206\uFF0C\u4FDD\u6301\u5176\u5B83\u5185\u5BB9\u4E0D\u53D8\u3002
3. MCP \u5DE5\u5177\u3001\u53EA\u8BFB Skill \u548C\u7CFB\u7EDF\u5DE5\u5177\u53EA\u505A\u8BCA\u65AD/\u8BB0\u5F55\uFF0C\u4E0D\u8981\u4FEE\u6539\u4E0A\u6E38\u6E90\u7801\uFF1B\u7ED9\u51FA\u590D\u73B0\u6B65\u9AA4\u3001\u8BC1\u636E\u548C\u4FEE\u590D\u5EFA\u8BAE\u3002
4. \u73AF\u5883\u7C7B\u95EE\u9898\u5148\u6536\u96C6\u7248\u672C\u3001\u65E5\u5FD7\u3001\u914D\u7F6E\u7B49\u8BC1\u636E\uFF0C\u518D\u7ED9\u7ED3\u8BBA\u3002
5. \u5982\u679C\u5F53\u524D\u5DE5\u4F5C\u533A\u6216\u6C99\u7BB1\u6CA1\u6709\u5199\u6743\u9650\uFF0C\u5148\u505C\u4E0B\u5E76\u544A\u8BC9\u6211\u3002
6. \u5904\u7406\u5B8C\u8BF4\u660E\u6539\u4E86\u4EC0\u4E48\u3001\u4E3A\u4EC0\u4E48\uFF1B\u786E\u8BA4\u4FEE\u590D\u540E\u8C03\u7528 issue_manage \u7684 resolve \u52A8\u4F5C\uFF08id + \u4E00\u53E5\u4FEE\u590D\u8BF4\u660E\uFF09\uFF0C\u628A\u4EBA\u4F5C\u4E3A\u6700\u540E\u4E00\u9053\u5BA1\u6838\u3001\u7531\u4EBA\u5728\u9762\u677F\u5F52\u6863\u3002\u65E0\u6CD5\u590D\u73B0\u6216\u6CA1\u6709\u4FEE\u590D\u5C31\u4E0D\u8981\u6807\u8BB0\u5DF2\u89E3\u51B3\u3002`;
var MAX_ISSUE_PROMPT_TEMPLATE = 2e4;
function indent(text, prefix) {
  return text.split("\n").map((line) => `${prefix}${line}`).join("\n");
}
function renderIssueBlock(issue, index, labels) {
  const lines = [
    `## ${String(index + 1)}. [${labels.severity(issue.severity)}] ${issue.title}`,
    `- ID: ${issue.id}`,
    `- Target: ${labels.target(issue.target)}`
  ];
  if (issue.target.path !== void 0) lines.push(`- File: ${issue.target.path}`);
  lines.push(`- Seen: ${String(issue.count)}`);
  lines.push("- Detail:", indent(issue.detail, "  "));
  if (issue.evidence !== void 0) lines.push("- Evidence:", indent(issue.evidence, "  "));
  lines.push(`- Handling: ${labels.handling(issue)}`);
  return lines.join("\n");
}
function renderIssuePrompt(template, issues, extra, labels) {
  const source = template.trim() === "" ? DEFAULT_ISSUE_PROMPT_TEMPLATE : template;
  const blocks = issues.map((issue, index) => renderIssueBlock(issue, index, labels)).join("\n\n");
  const extraText = extra.trim() === "" ? "\uFF08\u65E0\u989D\u5916\u8981\u6C42\uFF09" : extra.trim();
  const values = {
    issues: blocks,
    extra: extraText,
    count: String(issues.length)
  };
  let prompt = source.replace(
    /\{\{(issues|extra|count)\}\}/g,
    (_match, key) => values[key]
  );
  if (!source.includes("{{issues}}")) prompt += `

${blocks}`;
  if (!source.includes("{{extra}}") && extra.trim() !== "") prompt += `

\u989D\u5916\u8981\u6C42\uFF1A
${extra.trim()}`;
  return prompt.trim();
}

// src/host/prompt-settings.ts
import { randomBytes as randomBytes2 } from "crypto";
import { mkdir as mkdir5, readFile as readFile5, rename as rename3, writeFile as writeFile5 } from "fs/promises";
import { homedir as homedir6 } from "os";
import { dirname as dirname5 } from "path";
var PROMPT_SETTINGS_VERSION = 1;
var writeQueue = Promise.resolve();
function enqueue(task) {
  const run = writeQueue.then(task, task);
  writeQueue = run.then(
    () => void 0,
    () => void 0
  );
  return run;
}
function promptSettingsPath(fileName, environment = process.env, home = homedir6()) {
  return statePath(fileName, environment, home);
}
function defaultRead(spec) {
  return { promptTemplate: spec.defaultTemplate, warnings: [], writeBlocked: false, extra: {} };
}
async function quarantine3(spec, path, reason) {
  const backup = `${path}.corrupt-${String(Date.now())}`;
  try {
    await rename3(path, backup);
    return { warnings: [`${spec.fileName} \u65E0\u6CD5\u89E3\u6790\uFF08${reason}\uFF09\uFF0C\u5DF2\u79FB\u5230 ${backup}`], writeBlocked: false };
  } catch (error) {
    return {
      warnings: [
        `${spec.fileName} \u65E0\u6CD5\u89E3\u6790\uFF08${reason}\uFF09\uFF0C\u4E14\u65E0\u6CD5\u79FB\u5230\u4E00\u8FB9\uFF08${error instanceof Error ? error.message : String(error)}\uFF09\uFF1B\u5DF2\u62D2\u7EDD\u5199\u5165\u3002`
      ],
      writeBlocked: true
    };
  }
}
async function readPromptSettings(spec, path = promptSettingsPath(spec.fileName)) {
  let text;
  try {
    text = await readFile5(path, "utf8");
  } catch (error) {
    if (typeof error === "object" && error !== null && Reflect.get(error, "code") === "ENOENT") {
      return defaultRead(spec);
    }
    throw error;
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ...defaultRead(spec), ...await quarantine3(spec, path, "\u4E0D\u662F\u6709\u6548 JSON") };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { ...defaultRead(spec), ...await quarantine3(spec, path, "\u4E0D\u662F\u5BF9\u8C61") };
  }
  const version = Reflect.get(parsed, "version");
  if (version !== PROMPT_SETTINGS_VERSION) {
    return {
      ...defaultRead(spec),
      warnings: [`${spec.fileName} \u7248\u672C ${String(version)} \u4E0D\u53D7\u652F\u6301\uFF1B\u4E3A\u907F\u514D\u8986\u76D6\uFF0C\u5DF2\u62D2\u7EDD\u5199\u5165\u3002`],
      writeBlocked: true
    };
  }
  const template = Reflect.get(parsed, "promptTemplate");
  if (typeof template !== "string" || template.trim() === "" || template.length > spec.maxLength) {
    return {
      ...defaultRead(spec),
      warnings: [`${spec.fileName} \u7684 promptTemplate \u65E0\u6548\uFF0C\u5DF2\u4F7F\u7528\u9ED8\u8BA4\u6A21\u677F\u3002`],
      writeBlocked: false
    };
  }
  return {
    promptTemplate: template,
    warnings: [],
    writeBlocked: false,
    extra: { ...parsed }
  };
}
async function savePromptSettings(spec, template, path = promptSettingsPath(spec.fileName), extra = {}) {
  if (typeof template !== "string" || template.trim() === "") {
    throw new ToolError("invalid_argument", '"promptTemplate" is required');
  }
  if (template.length > spec.maxLength) {
    throw new ToolError("invalid_argument", `"promptTemplate" is longer than ${String(spec.maxLength)} characters`);
  }
  return await enqueue(async () => {
    const current = await readPromptSettings(spec, path);
    if (current.writeBlocked) {
      throw new ToolError("read_only", current.warnings.join("\uFF1B") || `${spec.fileName} \u5F53\u524D\u4E0D\u53EF\u5199`);
    }
    const extras = { ...extra };
    delete extras["version"];
    delete extras["promptTemplate"];
    const settings = { version: PROMPT_SETTINGS_VERSION, promptTemplate: template, ...extras };
    await mkdir5(dirname5(path), { recursive: true });
    const temporary = `${path}.${String(process.pid)}.${randomBytes2(3).toString("hex")}.tmp`;
    await writeFile5(temporary, `${JSON.stringify(settings, null, 2)}
`, { encoding: "utf8", mode: 384 });
    await rename3(temporary, path);
    return template;
  });
}

// src/host/issue-settings.ts
var SPEC = {
  fileName: "issue-settings.json",
  defaultTemplate: DEFAULT_ISSUE_PROMPT_TEMPLATE,
  maxLength: MAX_ISSUE_PROMPT_TEMPLATE
};
function issueSettingsPath(environment = process.env, home = homedir7()) {
  return promptSettingsPath(SPEC.fileName, environment, home);
}
function defaultIssueSettings() {
  return { version: 1, promptTemplate: DEFAULT_ISSUE_PROMPT_TEMPLATE, allowMcpDelete: false };
}
function readAllowMcpDelete(value, warnings) {
  if (value === void 0) return false;
  if (typeof value === "boolean") return value;
  warnings.push("issue-settings.json \u7684 allowMcpDelete \u65E0\u6548\uFF0C\u5DF2\u6309\u5173\u95ED\u5904\u7406\u3002");
  return false;
}
async function readIssueSettings(path = issueSettingsPath()) {
  const read = await readPromptSettings(SPEC, path);
  const warnings = [...read.warnings];
  const allowMcpDelete = readAllowMcpDelete(read.extra["allowMcpDelete"], warnings);
  return {
    settings: { version: 1, promptTemplate: read.promptTemplate, allowMcpDelete },
    warnings,
    writeBlocked: read.writeBlocked
  };
}
async function persistIssueSettings(promptTemplate, allowMcpDelete, path) {
  const saved = await savePromptSettings(SPEC, promptTemplate, path, { allowMcpDelete });
  return { version: 1, promptTemplate: saved, allowMcpDelete };
}
async function saveIssueSettings(template, path = issueSettingsPath()) {
  const current = await readIssueSettings(path);
  return await persistIssueSettings(template, current.settings.allowMcpDelete, path);
}
async function updateIssueSettings(patch, path = issueSettingsPath()) {
  if (patch.promptTemplate === void 0 && patch.allowMcpDelete === void 0) {
    throw new ToolError("invalid_argument", "nothing to update; pass promptTemplate or allowMcpDelete");
  }
  if (patch.allowMcpDelete !== void 0 && typeof patch.allowMcpDelete !== "boolean") {
    throw new ToolError("invalid_argument", '"allowMcpDelete" must be a boolean');
  }
  const current = await readIssueSettings(path);
  return await persistIssueSettings(
    patch.promptTemplate ?? current.settings.promptTemplate,
    patch.allowMcpDelete ?? current.settings.allowMcpDelete,
    path
  );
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
function isRecord2(value) {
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
  if (!isRecord2(value)) return fallback;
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
  if (!isRecord2(raw)) return base;
  const transport = isMcpTransport(raw["transport"]) ? raw["transport"] : base.transport;
  const reconnectRaw = isRecord2(raw["reconnect"]) ? raw["reconnect"] : {};
  const reconnect = {
    enabled: typeof reconnectRaw["enabled"] === "boolean" ? reconnectRaw["enabled"] : DEFAULT_RECONNECT.enabled,
    initialDelayMs: positiveOr(reconnectRaw["initialDelayMs"], DEFAULT_RECONNECT.initialDelayMs),
    maxDelayMs: positiveOr(reconnectRaw["maxDelayMs"], DEFAULT_RECONNECT.maxDelayMs),
    maxAttempts: positiveOr(reconnectRaw["maxAttempts"], DEFAULT_RECONNECT.maxAttempts)
  };
  const toolCallTimeoutMs = positiveOr(raw["toolCallTimeoutMs"], 0);
  const closeTimeoutMs = positiveOr(raw["closeTimeoutMs"], 0);
  const toolLoading = raw["toolLoading"];
  const oauth = isRecord2(raw["oauth"]) ? raw["oauth"] : void 0;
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
function configuredMcpServerNames(ctx) {
  const host = ctx;
  const names = /* @__PURE__ */ new Set();
  try {
    const snapshot = readMcpConfig(host);
    for (const name of Object.keys(snapshot?.servers ?? {})) names.add(name);
  } catch {
  }
  try {
    const manager = managerOf(host);
    for (const view of manager?.list?.() ?? []) {
      const name = asRecord(view)?.["name"];
      if (typeof name === "string" && name !== "") names.add(name);
    }
    for (const name of Object.keys(manager?.config?.servers?.get() ?? {})) names.add(name);
  } catch {
  }
  return [...names];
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
  const manager = managerOf(ctx);
  const servers = snapshot?.servers ?? liveMcpServers(ctx);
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
    tools = groupMcpTools(toolDefinitions(ctx.get("tools"))).servers;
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
  return {
    servers: out,
    warnings,
    complete: warnings.length === 0 && (snapshot !== void 0 || manager !== void 0)
  };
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
    return groupMcpTools(toolDefinitions(ctx.get("tools"))).servers[name] ?? [];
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
    for (const definition of toolDefinitions(host.get("tools"))) remember(map, definition, void 0, true);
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
      for (const definition of toolDefinitions(agent.ctx.tools, agent)) remember(map, definition, preset, false);
    } catch {
    }
  }
  const tools = [...map.values()].sort((left, right) => left.name.localeCompare(right.name)).slice(0, MAX_TOOLS);
  if (map.size > MAX_TOOLS) warnings.push(`\u5DE5\u5177\u6570\u91CF\u8D85\u8FC7 ${String(MAX_TOOLS)}\uFF0C\u53EA\u5C55\u793A\u524D ${String(MAX_TOOLS)} \u4E2A\u3002`);
  return { tools, warnings, complete: warnings.length === 0 };
}

// src/host/variables.ts
import { mkdir as mkdir6, readFile as readFile6, rename as rename4, writeFile as writeFile6 } from "fs/promises";
import { homedir as homedir8 } from "os";
import { dirname as dirname6 } from "path";
var DOCUMENT_VERSION3 = 1;
var MAX_NAME3 = 100;
var MAX_LABEL = 200;
var MAX_DESCRIPTION = 2e3;
var FALLBACK_MASK = "\u2022\u2022\u2022\u2022\u2022\u2022";
function variablesPath(environment = process.env, home = homedir8()) {
  return statePath("variables.json", environment, home);
}
function defaultPermissions() {
  return {
    human: { read: true, write: true, delete: true },
    ai: { read: false, write: true, delete: false }
  };
}
function emptyDocument2() {
  return { version: DOCUMENT_VERSION3, variables: {} };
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
    text = await readFile6(path, "utf8");
  } catch (error) {
    if (typeof error === "object" && error !== null && Reflect.get(error, "code") === "ENOENT") return emptyDocument2();
    throw error;
  }
  const parsed = JSON.parse(text);
  if (typeof parsed !== "object" || parsed === null) throw new Error("variables: the document is not an object");
  const variables = Reflect.get(parsed, "variables");
  if (typeof variables !== "object" || variables === null) return emptyDocument2();
  const out = {};
  for (const [name, record] of Object.entries(variables)) {
    if (!isVariableName(name)) continue;
    out[name] = normalizeRecord(record, name);
  }
  return { version: DOCUMENT_VERSION3, variables: out };
}
async function writeVariableDocument(document, path = variablesPath()) {
  await mkdir6(dirname6(path), { recursive: true });
  const temporary = `${path}.${String(process.pid)}.tmp`;
  await writeFile6(temporary, `${JSON.stringify(document, null, 2)}
`, { encoding: "utf8", mode: 384 });
  await rename4(temporary, path);
}
var writeTail2 = Promise.resolve();
function serialized3(work) {
  const next = writeTail2.then(work, work);
  writeTail2 = next.catch(() => void 0);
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
  bounded(name, MAX_NAME3, "\u53D8\u91CF\u540D");
  const credentials = credentialsOf(host);
  if (credentials === void 0) throw new Error("\u51ED\u636E\u670D\u52A1\u4E0D\u53EF\u7528\uFF1A\u53D8\u91CF\u65E0\u6CD5\u4FDD\u5B58");
  return await serialized3(async () => {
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
  await serialized3(async () => {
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
var SKILL_ACTIONS = ["list", "get", "create", "update", "delete", "read_resource", "list_roots", "set_roots"];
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
var VISIBILITY_ACTIONS = ["get", "set_injection", "remove_injection", "tools", "tool", "presets"];
var CATALOG_ACTIONS = ["tools", "tool", "presets"];
var VARIABLE_ACTIONS = ["list", "get", "create", "update", "delete"];
var ISSUE_ACTIONS = ["report", "list", "get", "resolve", "update", "delete"];
var SESSION_ACTIONS = ["list", "group_tools", "tools", "unlock_group", "unlock_tool"];
var SESSION_FORMATS = ["text", "json"];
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
    return { name: document.name, path: document.path ?? options.path, writable: document.writable };
  }
  const name = options.name;
  if (name === void 0 || name.trim() === "") throw new Error('provide "name" or "path"');
  const local = await listLocalSkills(roots);
  const candidates = local.skills.filter((skill) => skill.name === name && skill.path !== void 0);
  const localMatch = candidates.find((skill) => skill.writable) ?? candidates[0];
  if (localMatch?.path !== void 0) {
    if (options.writable && !localMatch.writable) throw new Error(`skill "${name}" is read-only`);
    return { name: localMatch.name, path: localMatch.path, writable: localMatch.writable };
  }
  const all = await listSkills(registry, roots);
  const runtimeMatch = all.skills.find((skill) => skill.name === name);
  if (runtimeMatch === void 0) throw new Error(`unknown skill "${name}"`);
  if (options.writable) throw new Error(`skill "${name}" is provided at runtime and is read-only`);
  return {
    name: runtimeMatch.name,
    ...runtimeMatch.path === void 0 ? {} : { path: runtimeMatch.path },
    writable: false
  };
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
  if (action === "list_roots" || action === "set_roots") return await runSkillRootsAction(action, args);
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
    const document = resolved2.path === void 0 ? await readRuntimeSkillDocument(registry, resolved2.name) : await readSkillDocument(registry, resolved2.path, roots);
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
    if (resolved2.path === void 0) throw new Error("this skill has no resource directory");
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
    if (resolved2.path === void 0) throw new Error("this skill is provided at runtime and is read-only");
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
  if (resolved.path === void 0) throw new Error("this skill is provided at runtime and is read-only");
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
async function runSkillRootsAction(action, args) {
  if (action === "set_roots") {
    const directories = readStringArray(args, "directories");
    if (directories === void 0) throw new ToolError("invalid_argument", 'set_roots requires "directories"');
    await saveCustomSkillDirectories(directories);
  }
  return { roots: await allSkillRoots() };
}
async function runVisibilityAction(ctx, policy, args, exec) {
  const action = requireEnum(args, "action", VISIBILITY_ACTIONS);
  if (action === "get") {
    const status = policy.status();
    return {
      policy: policy.current(),
      ...Object.keys(status).length === 0 ? {} : { status }
    };
  }
  if (action === "tools" || action === "tool" || action === "presets") return await runCatalogAction(ctx, args, exec);
  const next = JSON.parse(JSON.stringify(policy.current()));
  if (action === "remove_injection") {
    const kind2 = requireEnum(args, "kind", ["mcp", "skill"]);
    const name2 = requireString(args, "name");
    if (kind2 === "mcp") delete next.mcp[name2];
    else delete next.skillInjection[name2];
    return { policy: await policy.save(next) };
  }
  const kind = requireEnum(args, "kind", ["mcp", "skill"]);
  const key = kind === "mcp" ? "mcp" : "skillInjection";
  const name = requireString(args, "name");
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
function issueRow(issue) {
  return {
    id: issue.id,
    target: issue.target,
    title: issue.title,
    status: issue.status,
    severity: issue.severity,
    count: issue.count,
    lastSeen: issue.lastSeen
  };
}
async function runIssueAction(ctx, args) {
  const action = requireEnum(args, "action", ISSUE_ACTIONS);
  if (action === "list") {
    const status = readEnum(args, "status", ["open", "resolved", "dismissed", "archived"]);
    const kind2 = readEnum(args, "kind", ["mcp", "skill", "tool", "unbound"]);
    const severity2 = readEnum(args, "severity", ["suggestion", "normal", "severe", "blocking"]);
    const limit = Math.min(Math.max(Math.floor(readNumber(args, "limit") ?? 20), 1), 100);
    const result = await listIssues({
      ...status === void 0 ? {} : { status },
      ...kind2 === void 0 ? {} : { kind: kind2 },
      ...severity2 === void 0 ? {} : { severity: severity2 }
    });
    return {
      issues: result.issues.slice(0, limit).map(issueRow),
      counts: result.counts,
      warnings: result.warnings,
      ...result.writeBlocked === true ? { writeBlocked: true } : {}
    };
  }
  if (action === "get") {
    return { issue: await getIssue(requireString(args, "id")) };
  }
  if (action === "resolve") {
    const id = requireString(args, "id");
    const resolution = requireString(args, "resolution");
    return { issue: await updateIssue(id, { status: "resolved", resolution }, "agent") };
  }
  if (action === "update") {
    const id = requireString(args, "id");
    const status = readEnum(args, "status", ["open", "dismissed"]);
    const severity2 = readEnum(args, "severity", ["suggestion", "normal", "severe", "blocking"]);
    const kind2 = readEnum(args, "kind", ["mcp", "skill", "tool", "unbound"]);
    if (status === void 0 && severity2 === void 0 && kind2 === void 0) {
      throw new ToolError("invalid_argument", "update requires status, severity, or kind");
    }
    return {
      issue: await updateIssue(
        id,
        {
          ...status === void 0 ? {} : { status },
          ...severity2 === void 0 ? {} : { severity: severity2 },
          ...kind2 === void 0 ? {} : { kind: kind2 }
        },
        "agent"
      )
    };
  }
  if (action === "delete") {
    const settings = await readIssueSettings();
    if (!settings.settings.allowMcpDelete) {
      throw new ToolError(
        "protected",
        'MCP issue deletion is disabled; enable "Allow MCP tools to delete issues" in Tool manager settings before using delete.'
      );
    }
    return { deleted: await deleteIssue(requireString(args, "id")) };
  }
  const target = readObject(args, "target");
  if (target === void 0) throw new ToolError("invalid_argument", '"target" is required');
  const kind = requireEnum(target, "kind", ["mcp", "skill", "tool", "unbound"]);
  const name = readString(target, "name") ?? "";
  const evidence = readString(args, "evidence");
  const severity = readEnum(args, "severity", ["suggestion", "normal", "severe", "blocking"]);
  return await reportIssue(ctx, {
    target: { kind, name },
    title: requireString(args, "title"),
    detail: requireString(args, "detail"),
    ...evidence === void 0 ? {} : { evidence },
    ...severity === void 0 ? {} : { severity }
  });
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
    url: { type: "string" },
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
  description: { type: "string" },
  whenToUse: { type: "string", description: "Optional routing guidance." },
  body: { type: "string" },
  disableModelInvocation: { type: "boolean" },
  userInvocable: { type: "boolean", description: "Default true." }
};
var SKILL_TARGET = {
  name: { type: "string", description: "Frontmatter name." },
  path: { type: "string", description: "Absolute SKILL.md path; use when names collide." }
};
var PRESET_OVERRIDES_SCHEMA = {
  type: "object",
  additionalProperties: { type: "boolean" },
  description: "Per-preset overrides; omitted inherit default."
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
var ISSUE_TARGET_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    kind: {
      type: "string",
      enum: ["mcp", "skill", "tool", "unbound"],
      description: "mcp: MCP tool; skill: Agent Skill; tool: core/plugin tool; unbound: general/unknown issue."
    },
    name: {
      type: "string",
      description: "Exact public name: mcp__<server>__<tool>, skill frontmatter name, or tool name; omit for general unbound issues."
    }
  },
  required: ["kind"]
};
var SESSION_FORMAT_SCHEMA = {
  type: "string",
  enum: ["text", "json"],
  description: "Output format; default text, json returns the canonical object."
};
function recordOf(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value : {};
}
function arrayOf(value) {
  return Array.isArray(value) ? value.filter((item) => typeof item === "object" && item !== null) : [];
}
function renderSessionText(action, value) {
  const record = recordOf(value);
  if (action === "list") {
    const groups = arrayOf(record["groups"]);
    const unlocked = groups.filter((group) => group["unlocked"] === true).length;
    const lines = [`\u5DE5\u5177\u7EC4\uFF08\u5171 ${String(groups.length)} \u7EC4\uFF0C\u5DF2\u89E3\u9501 ${String(unlocked)} \u7EC4\uFF09\uFF1A`];
    for (const group of groups) {
      const id = typeof group["id"] === "string" ? group["id"] : "";
      const name = typeof group["name"] === "string" ? group["name"] : id;
      const description = typeof group["description"] === "string" && group["description"] !== "" ? `\uFF1B${group["description"]}` : "";
      lines.push(
        `- ${name === id ? name : `${name}\uFF08${id}\uFF09`}\uFF1A${String(group["toolCount"] ?? 0)} \u4E2A\u5DE5\u5177\uFF0C${group["unlocked"] === true ? "\u5DF2\u89E3\u9501" : "\u672A\u89E3\u9501"}${description}`
      );
    }
    return lines.join("\n");
  }
  if (action === "group_tools") {
    const groupId = typeof record["groupId"] === "string" ? record["groupId"] : "";
    const name = typeof record["name"] === "string" ? record["name"] : groupId;
    const description = typeof record["description"] === "string" && record["description"] !== "" ? `
\u63CF\u8FF0\uFF1A${record["description"]}` : "";
    const visible = arrayOf(record["visible"]).map((tool) => typeof tool["name"] === "string" ? tool["name"] : "").filter((tool) => tool !== "");
    const hidden = arrayOf(record["hidden"]);
    const lines = [
      `\u5DE5\u5177\u7EC4 ${name === groupId ? name : `${name}\uFF08${groupId}\uFF09`}\uFF1A${record["unlocked"] === true ? "\u5DF2\u89E3\u9501" : "\u672A\u89E3\u9501"}${description}`,
      `\u5DF2\u53EF\u89C1\uFF1A${visible.length === 0 ? "\uFF08\u65E0\uFF09" : visible.join(", ")}`,
      `\u9690\u85CF\uFF08${String(hidden.length)}\uFF09\uFF1A`
    ];
    for (const tool of hidden) {
      const toolName = typeof tool["name"] === "string" ? tool["name"] : "";
      const toolDescription = typeof tool["description"] === "string" ? tool["description"] : "";
      lines.push(
        `- ${toolName}${toolDescription === "" ? "" : `\uFF1A${toolDescription}`}${tool["descriptionTruncated"] === true ? "\uFF08\u5DF2\u622A\u65AD\uFF09" : ""}`
      );
    }
    return lines.join("\n");
  }
  if (action === "tools") {
    const details = arrayOf(record["tools"]);
    const missing = Array.isArray(record["missing"]) ? record["missing"].filter((item) => typeof item === "string") : [];
    const lines = [];
    for (const tool of details) {
      const name = typeof tool["name"] === "string" ? tool["name"] : "";
      const group = typeof tool["group"] === "string" ? tool["group"] : "";
      lines.push(
        `${name}\uFF08\u7EC4 ${group}\uFF0C${tool["visible"] === true ? "\u53EF\u89C1" : "\u9690\u85CF"}\uFF09`,
        `\u63CF\u8FF0\uFF1A${typeof tool["description"] === "string" && tool["description"] !== "" ? tool["description"] : "\uFF08\u65E0\uFF09"}`,
        `\u53C2\u6570\uFF1A${JSON.stringify(tool["parameters"] ?? {})}`
      );
    }
    if (missing.length > 0) lines.push(`\u672A\u627E\u5230\uFF1A${missing.join(", ")}`);
    return lines.length === 0 ? "\uFF08\u6CA1\u6709\u67E5\u8BE2\u5230\u5DE5\u5177\uFF09" : lines.join("\n");
  }
  if (action === "unlock_group") {
    const groups = Array.isArray(record["unlockedGroups"]) ? record["unlockedGroups"].filter((item) => typeof item === "string") : [];
    return `\u5DF2\u89E3\u9501\u5DE5\u5177\u7EC4 ${typeof record["groupId"] === "string" ? record["groupId"] : ""}\u3002
\u5F53\u524D\u5DF2\u89E3\u9501\u7EC4\uFF1A${groups.length === 0 ? "\uFF08\u65E0\uFF09" : groups.join(", ")}`;
  }
  if (action === "unlock_tool") {
    const tools = Array.isArray(record["unlockedTools"]) ? record["unlockedTools"].filter((item) => typeof item === "string") : [];
    return `\u5DF2\u89E3\u9501\u5DE5\u5177 ${typeof record["tool"] === "string" ? record["tool"] : ""}\u3002
\u5F53\u524D\u5DF2\u89E3\u9501\u5DE5\u5177\uFF1A${tools.length === 0 ? "\uFF08\u65E0\uFF09" : tools.join(", ")}`;
  }
  return JSON.stringify(value, null, 2);
}
function renderSessionResult(args, value) {
  let format = "text";
  let action = "";
  try {
    const record = argsRecord(args);
    format = readEnum(record, "format", SESSION_FORMATS) ?? "text";
    action = typeof record["action"] === "string" ? record["action"] : "";
  } catch {
  }
  if (format === "json") return renderJson(value);
  return [{ type: "text", text: renderSessionText(action, value) }];
}
async function runSessionAction(args, exec, deps) {
  readEnum(args, "format", SESSION_FORMATS);
  const action = requireEnum(args, "action", SESSION_ACTIONS);
  const service = deps.sessionVisibility;
  if (service === void 0) {
    throw new ToolError("read_only", "\u4F1A\u8BDD\u7EA7\u53EF\u89C1\u6027\u670D\u52A1\u4E0D\u53EF\u7528");
  }
  const execAgent = exec.agent;
  const sessionId = typeof execAgent?.id === "string" ? execAgent.id : deps.sessionCallContext?.current();
  if (sessionId === void 0) {
    throw new ToolError("context_unavailable", "session_visibility_manage requires a live session context");
  }
  const agent = exec.agent;
  if (action === "list") return { groups: service.list(sessionId, agent) };
  if (action === "group_tools") {
    return service.groupTools(sessionId, requireString(args, "groupId"), agent);
  }
  if (action === "tools") {
    const names = readStringArray(args, "names");
    if (names === void 0 || names.length === 0) {
      throw new ToolError("invalid_argument", 'tools requires a non-empty "names" array');
    }
    if (names.some((name) => name.trim() === "")) {
      throw new ToolError("invalid_argument", '"names" entries must be non-empty');
    }
    return service.tools(sessionId, names, agent);
  }
  if (action === "unlock_group") {
    return await service.unlockGroup(sessionId, requireString(args, "groupId"), agent);
  }
  return await service.unlockTool(sessionId, requireString(args, "tool"));
}
function createToolManagerTools(ctx, policy, deps = {}) {
  return [
    {
      name: "mcp_manage",
      description: "Manage MCP servers. Only this tool changes entries; plugin-provided servers are read-only except test/restart/label. Writes go through the settings queue; nested configuration transactions must use the panel. Entries may embed `{{name}}` variables.",
      parameters: actionSchema([
        { action: "list", description: "Servers with status and tools." },
        {
          action: "get",
          description: "One server, status, and tool schemas.",
          properties: { name: { type: "string" } },
          required: ["name"]
        },
        {
          action: "create",
          description: "Create a configured server.",
          properties: { name: { type: "string" }, entry: MCP_ENTRY_SCHEMA },
          required: ["name", "entry"]
        },
        {
          action: "update",
          description: "Patch; omitted fields kept.",
          properties: { name: { type: "string" }, entry: MCP_ENTRY_SCHEMA },
          required: ["name", "entry"]
        },
        {
          action: "delete",
          description: "Delete server.",
          properties: {
            name: { type: "string" },
            confirm: { type: "boolean", description: "Must be true." }
          },
          required: ["name", "confirm"]
        },
        {
          action: "test",
          description: "Test connection without restart.",
          properties: { name: { type: "string" }, timeoutMs: { type: "number" } },
          required: ["name"]
        },
        {
          action: "restart",
          description: "Restart server.",
          properties: { name: { type: "string" } },
          required: ["name"]
        },
        {
          action: "enable",
          description: "Enable and rebuild connection.",
          properties: { name: { type: "string" } },
          required: ["name"]
        },
        {
          action: "disable",
          description: "Disable; unregister tools, keep entry.",
          properties: { name: { type: "string" } },
          required: ["name"]
        },
        {
          action: "set_icon",
          description: "Set list label.",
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
      description: "Manage Agent Skill files and custom scan roots. Runtime and bundled skills are read-only; unknown frontmatter is preserved. Built-in roots are fixed.",
      parameters: actionSchema([
        { action: "list", description: "Writable roots and skill summaries." },
        {
          action: "get",
          description: "Full skill and resource entries.",
          properties: SKILL_TARGET
        },
        {
          action: "create",
          description: "Create a directory-bundle skill.",
          properties: {
            rootKey: { type: "string", description: "Writable root key from list." },
            name: { type: "string" },
            ...SKILL_FIELDS
          },
          required: ["rootKey", "name", "description"]
        },
        {
          action: "update",
          description: "Patch fields or replace file.",
          properties: {
            ...SKILL_TARGET,
            ...SKILL_FIELDS,
            content: { type: "string", description: "Complete file text; mutually exclusive with form fields." }
          }
        },
        {
          action: "delete",
          description: "Delete skill or file.",
          properties: { ...SKILL_TARGET, confirm: { type: "boolean", description: "Must be true." } },
          required: ["confirm"]
        },
        {
          action: "read_resource",
          description: "Read one resource file.",
          properties: {
            ...SKILL_TARGET,
            resource: { type: "string", description: "Relative path inside the skill directory." }
          },
          required: ["resource"]
        },
        { action: "list_roots", description: "List skill roots." },
        {
          action: "set_roots",
          description: "Replace custom roots; absolute, max 20; [] clears.",
          properties: {
            directories: { type: "array", items: { type: "string" } }
          },
          required: ["directories"]
        }
      ]),
      output: { schema: {}, render: renderResult },
      async execute(rawArgs) {
        return await runSkillAction(ctx, argsRecord(rawArgs));
      }
    },
    {
      name: "visibility_manage",
      description: "Read or patch MCP/Skill injection rules in the Agent visibility policy; also inspect tools and presets. Never edits registry definitions or replaces the whole policy.",
      parameters: actionSchema([
        { action: "get", description: "Read policy." },
        {
          action: "set_injection",
          description: "Set MCP or Skill injection.",
          properties: {
            kind: { type: "string", enum: ["mcp", "skill"] },
            name: { type: "string" },
            default: { type: "boolean" },
            presets: PRESET_OVERRIDES_SCHEMA
          },
          required: ["kind", "name", "default"]
        },
        {
          action: "remove_injection",
          description: "Remove injection rule.",
          properties: {
            kind: { type: "string", enum: ["mcp", "skill"] },
            name: { type: "string" }
          },
          required: ["kind", "name"]
        },
        { action: "tools", description: "List non-MCP tools." },
        {
          action: "tool",
          description: "One tool with argument schema.",
          properties: { name: { type: "string" } },
          required: ["name"]
        },
        { action: "presets", description: "Presets, default, and current." }
      ]),
      output: { schema: {}, render: renderResult },
      async execute(rawArgs, exec) {
        return await runVisibilityAction(ctx, policy, argsRecord(rawArgs), exec);
      }
    },
    {
      name: SESSION_VISIBILITY_TOOL,
      description: "Inspect hidden tool groups (including MCP server groups) and temporarily unlock a group or one tool for the current session. Unlocks never override protection and disappear with the session. Use group_tools to browse a group, tools for full metadata, unlock_group or unlock_tool to unlock. format=text is compact (default); format=json returns the canonical object.",
      parameters: actionSchema([
        {
          action: "list",
          description: "List all tool groups and their session unlock state.",
          properties: { format: SESSION_FORMAT_SCHEMA }
        },
        {
          action: "group_tools",
          description: "Visible tools as names only; hidden tools with compact descriptions.",
          properties: { groupId: { type: "string" }, format: SESSION_FORMAT_SCHEMA },
          required: ["groupId"]
        },
        {
          action: "tools",
          description: "Full metadata for up to 20 tools; unknown names are returned in missing.",
          properties: {
            names: { type: "array", items: { type: "string" } },
            format: SESSION_FORMAT_SCHEMA
          },
          required: ["names"]
        },
        {
          action: "unlock_group",
          description: "Temporarily unlock a group for this session; refused when protection forbids it.",
          properties: { groupId: { type: "string" }, format: SESSION_FORMAT_SCHEMA },
          required: ["groupId"]
        },
        {
          action: "unlock_tool",
          description: "Temporarily unlock one tool (including one MCP tool) for this session.",
          properties: { tool: { type: "string" }, format: SESSION_FORMAT_SCHEMA },
          required: ["tool"]
        }
      ]),
      output: { schema: {}, render: renderSessionResult },
      async execute(rawArgs, exec) {
        return await runSessionAction(argsRecord(rawArgs), exec, deps);
      }
    },
    {
      name: "variable_manage",
      description: "Manage MCP variables (`{{name}}` tokens). Values live in the credential store, never MCP settings; entries store `${credential:NAME}`. Model defaults: read=no, write=yes, delete=no; `list`/`get` mask values unless readable. Update keeps omitted fields; empty value clears.",
      parameters: actionSchema([
        { action: "list", description: "List variables and permissions." },
        {
          action: "get",
          description: "One variable; masked unless readable.",
          properties: { name: { type: "string" } },
          required: ["name"]
        },
        {
          action: "create",
          description: "Create variable; value optional.",
          properties: {
            name: { type: "string", description: "POSIX identifier and {{name}} token." },
            label: { type: "string" },
            description: { type: "string" },
            value: { type: "string", description: "Secret value; omit to declare it without a value." },
            permissions: VARIABLE_PERMISSIONS_SCHEMA
          },
          required: ["name"]
        },
        {
          action: "update",
          description: "Patch variable.",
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
          description: "Delete variable and stored value.",
          properties: { name: { type: "string" } },
          required: ["name"]
        }
      ]),
      output: { schema: {}, render: renderResult },
      async execute(rawArgs) {
        return await runVariableAction(ctx, argsRecord(rawArgs));
      }
    },
    {
      name: "issue_manage",
      description: "Issue entry for the Tool manager plugin: record and manage problems with skills, tools, and MCP servers; never edits tools or skills. When using a skill, tool, or MCP tool, if you hit a problem and confirm it actually exists, report it with its target, title, and detail; no reproduction steps or evidence are required. Reports resolve against the live registry; use kind=unbound for general/environment issues. Test mode: calling a target marked in test mode returns a short reminder with that target; use it with report only when a real problem exists. Same target and normalized title increments count; resolved or archived reports reopen on repeat. The Agent can report, list, get, resolve with a fix note, update, and delete; prefer resolve/dismiss over delete, and delete only works when enabled in settings. Only a person archives a resolved issue.",
      parameters: actionSchema([
        {
          action: "report",
          description: "Report a problem actually hit while using a skill, tool, or MCP tool; describe the problem, no evidence required.",
          properties: {
            target: ISSUE_TARGET_SCHEMA,
            title: { type: "string", description: "One-line symptom; max 200 chars." },
            detail: { type: "string", description: "What happened and expected; max 4000 chars." },
            evidence: {
              type: "string",
              description: "Optional args, error, or repro; max 2000 chars."
            },
            severity: {
              type: "string",
              enum: ["suggestion", "normal", "severe", "blocking"],
              description: "Default normal; repeat may escalate."
            }
          },
          required: ["target", "title", "detail"]
        },
        {
          action: "list",
          description: "List reports, newest open first; archived issues are queryable too.",
          properties: {
            status: { type: "string", enum: ["open", "resolved", "dismissed", "archived"] },
            kind: { type: "string", enum: ["mcp", "skill", "tool", "unbound"] },
            severity: { type: "string", enum: ["suggestion", "normal", "severe", "blocking"] },
            limit: { type: "number", description: "1\u2013100; default 20." }
          }
        },
        {
          action: "get",
          description: "Read one issue in full, including detail, evidence, and resolution.",
          properties: { id: { type: "string" } },
          required: ["id"]
        },
        {
          action: "resolve",
          description: "Mark an issue resolved with a short fix note; a person later reviews and archives it.",
          properties: {
            id: { type: "string" },
            resolution: {
              type: "string",
              description: "What was fixed or why it no longer reproduces; max 2000 chars."
            }
          },
          required: ["id", "resolution"]
        },
        {
          action: "update",
          description: "Reopen or dismiss an issue, or change its severity/kind; archived is human-only.",
          properties: {
            id: { type: "string" },
            status: { type: "string", enum: ["open", "dismissed"] },
            severity: { type: "string", enum: ["suggestion", "normal", "severe", "blocking"] },
            kind: { type: "string", enum: ["mcp", "skill", "tool", "unbound"] }
          },
          required: ["id"]
        },
        {
          action: "delete",
          description: "Delete one issue; prefer resolve or dismiss, and delete only works when enabled in settings.",
          properties: { id: { type: "string" } },
          required: ["id"]
        }
      ]),
      output: { schema: {}, render: renderResult },
      async execute(rawArgs) {
        return await runIssueAction(ctx, argsRecord(rawArgs));
      }
    }
  ];
}

// src/host/own-server.ts
var registeredServerName;
function setRegisteredMcpServerName(name) {
  registeredServerName = name;
}
function registeredMcpServerName() {
  return registeredServerName;
}
function ownToolPublicName(tool) {
  return registeredServerName === void 0 ? void 0 : `mcp__${registeredServerName}__${tool}`;
}
function issueManagePublicName() {
  return ownToolPublicName(ISSUE_MANAGE_TOOL);
}
function sessionVisibilityPublicName() {
  return ownToolPublicName(SESSION_VISIBILITY_TOOL);
}

// src/host/mcp-server.ts
var SUPPORTED_PROTOCOL_VERSIONS = /* @__PURE__ */ new Set(["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"]);
var DEFAULT_PROTOCOL_VERSION = "2025-06-18";
var SERVER_INFO = { name: SERVER_NAME, version: VERSION };
var MAX_BODY_BYTES = 4e6;
var SSE_HEARTBEAT_MS = 25e3;
function success(id, result) {
  return { jsonrpc: "2.0", id, result };
}
function failure(id, code, message) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}
function isRecord3(value) {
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
  constructor(ctx, policy, deps = {}) {
    this.ctx = ctx;
    this.tools = createToolManagerTools(ctx, policy, deps);
  }
  ctx;
  server;
  token = randomBytes3(18).toString("base64url");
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
    if (!isRecord3(message)) return failure(null, -32600, "invalid request");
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
    const offered = isRecord3(params) && typeof params["protocolVersion"] === "string" ? params["protocolVersion"] : "";
    const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.has(offered) ? offered : DEFAULT_PROTOCOL_VERSION;
    this.protocolVersion = protocolVersion;
    this.sessionId = randomBytes3(18).toString("base64url");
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
    if (!isRecord3(params) || typeof params["name"] !== "string") {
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
function attachMcpServer(ctx, policy, options = {}) {
  ctx.inject(["mcpManager"], (child) => {
    const manager = child.mcpManager;
    if (manager === void 0 || typeof manager.register !== "function") return;
    const server = new ToolManagerMcpServer(ctx, policy, options.toolDeps);
    let disposeRegistration;
    let disposed = false;
    child.effect(
      () => () => {
        disposed = true;
        setRegisteredMcpServerName(void 0);
        options.onRegistrationChange?.(void 0);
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
      for (const name of OWN_SERVER_NAMES) {
        try {
          disposeRegistration = manager.register(name, {
            transport: "streamable-http",
            url,
            startupTimeoutMs: 1e4,
            toolLoading: "eager"
          });
          setRegisteredMcpServerName(name);
          options.onRegistrationChange?.(name);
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

// src/host/dev-mode.ts
var SKIP_CODES = /* @__PURE__ */ new Set(["POLICY_DENIED", "ABORTED", "CANCELLED", "UNKNOWN_TOOL"]);
function executed(result) {
  if (result.isError !== true) return true;
  const code = result.error?.info?.code;
  return code === void 0 || !SKIP_CODES.has(code);
}
function attachDevMode(ctx, store) {
  const seen = /* @__PURE__ */ new WeakMap();
  let warnedMissing = false;
  const listener = async (execRaw, _resultRaw, nextRaw) => {
    const next = nextRaw;
    const downstream = await next();
    const exec = execRaw;
    if (typeof exec.name !== "string") return downstream;
    if (exec.agent === void 0) return downstream;
    const issueTool = issueManagePublicName();
    if (issueTool === void 0) {
      if (!warnedMissing) {
        warnedMissing = true;
        ctx.logger?.warn("dsh-tool-manage: DEV marks exist but issue_manage is not registered");
      }
      return downstream;
    }
    if (exec.name === issueTool) return downstream;
    const match = store.match(exec.name, exec.arguments);
    if (match === void 0) return downstream;
    if (!executed(downstream)) return downstream;
    if (!hasVisibleTool(ctx.get("tools"), issueTool, exec.agent)) return downstream;
    let agentSeen = seen.get(exec.agent);
    if (agentSeen === void 0) {
      agentSeen = /* @__PURE__ */ new Set();
      seen.set(exec.agent, agentSeen);
    }
    if (agentSeen.has(match.key)) return downstream;
    agentSeen.add(match.key);
    const reminder = {
      id: randomUUID(),
      role: "user",
      content: [{ type: "text", text: devNoticeText(match, issueTool) }],
      source: {
        kind: "dsh-tool-manage-dev",
        form: "notice",
        summary: `\u6D4B\u8BD5\u6A21\u5F0F\u63D0\u9192\uFF1A${match.label}`
      }
    };
    const existing = Array.isArray(downstream.additionalContexts) ? downstream.additionalContexts : [];
    return { ...downstream, additionalContexts: [reminder, ...existing] };
  };
  ctx.effect(
    () => ctx.on("tools/post-execute", listener),
    "dsh-tool-manage: DEV test mode"
  );
}

// src/host/mcp-status-log.ts
var MAX_PER_SERVER = 40;
var MAX_SERVERS = 64;
function textOf(status, key) {
  const value = Reflect.get(status, key);
  return typeof value === "string" ? value : void 0;
}
function numberOf(status, key) {
  const value = Reflect.get(status, key);
  return typeof value === "number" && Number.isFinite(value) ? value : void 0;
}
function statusEventOf(status, at) {
  if (typeof status !== "object" || status === null) return void 0;
  const state = textOf(status, "state");
  if (state === void 0) return void 0;
  const attempt = numberOf(status, "attempt");
  const toolCount = numberOf(status, "toolCount");
  const lastError = textOf(status, "lastError");
  const reason = textOf(status, "reason");
  return {
    at,
    state,
    ...attempt === void 0 ? {} : { attempt },
    ...toolCount === void 0 ? {} : { toolCount },
    ...lastError === void 0 ? {} : { lastError },
    ...reason === void 0 ? {} : { reason }
  };
}
var McpStatusLog = class {
  /**
   * @param now - clock seam so a check can produce deterministic timestamps.
   */
  constructor(now = Date.now) {
    this.now = now;
  }
  now;
  byServer = /* @__PURE__ */ new Map();
  /**
   * Append one transition, ignoring a repeat of the state the server is already in.
   *
   * A repeated publication with identical facts adds no information; a new
   * `attempt`, error text, or state does, because that is what the user asked
   * the panel to explain.
   * @param name - configured or registered server name.
   * @param status - the status the manager published.
   */
  record(name, status) {
    const event = statusEventOf(status, this.now());
    if (event === void 0) return;
    const list = this.byServer.get(name) ?? [];
    const last = list[list.length - 1];
    if (last !== void 0 && last.state === event.state && last.attempt === event.attempt && last.lastError === event.lastError) {
      return;
    }
    list.push(event);
    if (list.length > MAX_PER_SERVER) list.splice(0, list.length - MAX_PER_SERVER);
    this.byServer.set(name, list);
    if (this.byServer.size > MAX_SERVERS) {
      const oldest = this.byServer.keys().next().value;
      if (oldest !== void 0) this.byServer.delete(oldest);
    }
  }
  read(name) {
    if (name !== void 0) return [...this.byServer.get(name) ?? []];
    const out = {};
    for (const [key, events] of this.byServer) out[key] = [...events];
    return out;
  }
  /** Forget one server, or all of them when no name is given. */
  clear(name) {
    if (name === void 0) this.byServer.clear();
    else this.byServer.delete(name);
  }
};

// src/host/policy.ts
import { mkdir as mkdir7, readFile as readFile7, rename as rename5, writeFile as writeFile7 } from "fs/promises";
import { homedir as homedir9 } from "os";
import { dirname as dirname7 } from "path";

// src/shared/session-visibility.ts
var SESSION_VISIBILITY_VERSION = 1;
var MAX_SESSION_TOOL_ENTRIES = 200;
var MAX_TOOL_NAME = 200;
var GROUP_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
var MCP_GROUP_PREFIX = "mcp:";
function mcpGroupId(server) {
  return `${MCP_GROUP_PREFIX}${server}`;
}
function isMcpGroupId(value) {
  return value.startsWith(MCP_GROUP_PREFIX) && MCP_SERVER_NAME.test(value.slice(MCP_GROUP_PREFIX.length));
}
function isSessionGroupId(value) {
  return GROUP_ID.test(value) || isMcpGroupId(value);
}
function emptySessionVisibilityState() {
  return { version: 1, unlockedGroups: [], unlockedTools: [] };
}
function normalizeList(raw, label, validate) {
  if (raw === void 0) return [];
  if (!Array.isArray(raw)) throw new Error(`session-visibility: "${label}" must be an array`);
  const out = /* @__PURE__ */ new Set();
  for (const item of raw) {
    if (typeof item !== "string") throw new Error(`session-visibility: "${label}" entries must be strings`);
    const trimmed = item.trim();
    if (trimmed === "" || !validate(trimmed)) {
      throw new Error(`session-visibility: invalid entry in "${label}"`);
    }
    out.add(trimmed);
  }
  if (out.size > MAX_SESSION_TOOL_ENTRIES) {
    throw new Error(`session-visibility: "${label}" has too many entries`);
  }
  return [...out].sort();
}
function normalizeSessionVisibilityState(input) {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new Error("session-visibility: expected an object");
  }
  const record = input;
  if (record["version"] !== SESSION_VISIBILITY_VERSION) {
    throw new Error(`session-visibility: unsupported version ${String(record["version"])}`);
  }
  const unlockedGroups = normalizeList(record["unlockedGroups"], "unlockedGroups", isSessionGroupId);
  const unlockedTools = normalizeList(
    record["unlockedTools"],
    "unlockedTools",
    (value) => value.length <= MAX_TOOL_NAME && !value.includes("\n")
  );
  return { version: SESSION_VISIBILITY_VERSION, unlockedGroups, unlockedTools };
}

// src/host/policy.ts
var POLICY_VERSION = 6;
var PRESET_ID_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;
var MAX_PRESETS = 200;
var MAX_MCP_SERVERS = 200;
var SKILL_INJECTION_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
var MAX_ICON_CODE_POINTS = 8;
var TOOL_GROUP_KEY = /^[a-z0-9][a-z0-9_-]{0,63}$/;
function isNotFound(error) {
  return typeof error === "object" && error !== null && Reflect.get(error, "code") === "ENOENT";
}
function messageOf3(error) {
  return error instanceof Error ? error.message : String(error);
}
function policyPath(environment = process.env, home = homedir9()) {
  return statePath("policy.json", environment, home);
}
function emptyPolicy() {
  return { version: POLICY_VERSION, mcp: {}, skillInjection: {}, toolGroups: {}, icons: {} };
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
function normalizeToolGroupInjection(raw) {
  if (raw === void 0 || raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) throw new Error('policy: "toolGroups" must be an object');
  const entries = Object.entries(raw);
  if (entries.length > MAX_MCP_SERVERS) throw new Error("policy: too many tool groups");
  const out = {};
  for (const [group, value] of entries) {
    if (!TOOL_GROUP_KEY.test(group)) throw new Error(`policy: invalid tool group id "${group}"`);
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new Error(`policy: tool group "${group}" must be an object`);
    }
    const record = value;
    const fallback = record["default"];
    if (fallback !== void 0 && typeof fallback !== "boolean") {
      throw new Error(`policy: tool group "${group}" default must be a boolean`);
    }
    const presets = {};
    const rawPresets = record["presets"];
    if (rawPresets !== void 0 && rawPresets !== null) {
      if (typeof rawPresets !== "object" || Array.isArray(rawPresets)) {
        throw new Error(`policy: tool group "${group}" presets must be an object`);
      }
      for (const [presetId, enabled] of Object.entries(rawPresets)) {
        if (!PRESET_ID_PATTERN.test(presetId)) {
          throw new Error(`policy: invalid preset id "${presetId}" on tool group "${group}"`);
        }
        if (typeof enabled !== "boolean") {
          throw new Error(`policy: tool group "${group}" preset "${presetId}" must be a boolean`);
        }
        presets[presetId] = enabled;
      }
    }
    out[group] = { default: fallback ?? true, presets };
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
  if (version !== 1 && version !== 3 && version !== 4 && version !== 5 && version !== POLICY_VERSION) {
    throw new Error(`policy: unsupported version ${String(version)}`);
  }
  const carriesInjection = version === 4 || version === 5 || version === POLICY_VERSION;
  const mcp = carriesInjection ? normalizeMcpInjection(record["mcp"]) : {};
  const skillInjection = carriesInjection ? normalizeSkillInjection(record["skillInjection"]) : {};
  const toolGroups = version === POLICY_VERSION ? normalizeToolGroupInjection(record["toolGroups"]) : {};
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
  return { version: POLICY_VERSION, mcp, skillInjection, toolGroups, icons };
}
function policyMcpServer(policy, name) {
  let hit;
  for (const server of Object.keys(policy.mcp)) {
    if (!name.startsWith(`mcp__${server}__`)) continue;
    if (hit === void 0 || server.length > hit.length) hit = server;
  }
  return hit;
}
function ruleDenied(rule, presetId) {
  if (rule === void 0 || presetId === void 0) return false;
  return (rule.presets[presetId] ?? rule.default) === false;
}
function compileToolDeny(policy, presetId, toolNames, options = {}) {
  const { groupOf, protection, session, mcpServerOf } = options;
  const unlockedGroups = new Set(session?.unlockedGroups ?? []);
  const unlockedTools = new Set(session?.unlockedTools ?? []);
  return toolNames.filter((name) => {
    const toolRule = protection?.tools[name];
    if (toolRule?.injection === "always") return false;
    if (toolRule?.injection === "never") return true;
    const rawGroup = toolRule?.group ?? groupOf?.(name);
    const mcpTypedGroup = rawGroup !== void 0 && isMcpGroupId(rawGroup) ? rawGroup : void 0;
    if (rawGroup !== void 0 && mcpTypedGroup === void 0) {
      const groupProtection = protection?.groups[rawGroup];
      if (groupProtection?.injection === "always") return false;
      if (groupProtection?.injection === "never") return true;
      if (!ruleDenied(policy.toolGroups[rawGroup], presetId)) return false;
      if (unlockedTools.has(name) || unlockedGroups.has(rawGroup)) return false;
      return true;
    }
    if (unlockedTools.has(name)) return false;
    const server = mcpTypedGroup !== void 0 ? mcpTypedGroup.slice(MCP_GROUP_PREFIX.length) : mcpServerOf !== void 0 ? mcpServerOf(name) : policyMcpServer(policy, name);
    if (server === void 0) return false;
    if (unlockedGroups.has(mcpGroupId(server))) return false;
    return ruleDenied(policy.mcp[server], presetId);
  }).sort();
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
  observedTools = /* @__PURE__ */ new Map();
  skillMasks = /* @__PURE__ */ new Map();
  skillSignatures = /* @__PURE__ */ new Map();
  timer;
  defaultId;
  loadError;
  backupPath;
  writeBlocked = false;
  protectionConfig;
  protectionStatus = {};
  groupOfTool = () => void 0;
  denyModeValue = "restrictable";
  sessionState;
  applyErrors = /* @__PURE__ */ new Map();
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
      text = await readFile7(this.path, "utf8");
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
      await rename5(this.path, backup);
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
  /** Install the group/protection view used by the deny compiler and reapply. */
  setToolContext(input) {
    this.protectionConfig = input.protection;
    this.protectionStatus = input.protectionStatus;
    this.groupOfTool = input.groupOf;
    this.denyModeValue = input.denyMode;
    this.reapply();
  }
  /** Install the per-session unlock lookup used while compiling live Agents. */
  setSessionStateProvider(provider) {
    this.sessionState = provider;
    this.reapply();
  }
  /** Recompile every live Agent after a group or protection-affecting write. */
  reapply() {
    this.applyAll();
  }
  /** Whether deny uses the per-Agent restrictable set or the global fallback. */
  denyMode() {
    return this.denyModeValue;
  }
  /**
   * Model-facing definitions observed before this controller's masks were
   * installed. DSH hides restricted tools from getAll(), so this catalog keeps
   * the metadata needed to describe hidden tools to the model.
   */
  observedToolDefinitions() {
    return [...this.observedTools.values()];
  }
  /** The first current per-Agent apply failure, if any. */
  applyError() {
    return this.applyErrors.values().next().value;
  }
  setApplyError(id, message) {
    this.applyErrors.set(id, message);
    this.host.logger?.warn(`dsh-tool-manage: Agent ${id}: ${message}`);
  }
  clearApplyError(id) {
    this.applyErrors.delete(id);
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
    await mkdir7(dirname7(this.path), { recursive: true });
    await writeFile7(this.path, `${JSON.stringify(next, null, 2)}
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
      return toolDefinitions(this.host.get("tools")).map((definition) => definition.name);
    } catch {
      return [];
    }
  }
  /** Resolve one Agent's MCP tools against the server names this Host knows now. */
  mcpServerResolver() {
    const known = new Set(Object.keys(this.policy.mcp));
    try {
      for (const name of configuredMcpServerNames(this.host)) known.add(name);
    } catch {
    }
    return (toolName) => resolveMcpServer(toolName, known);
  }
  applyAll() {
    const live = /* @__PURE__ */ new Set();
    let agents = [];
    try {
      agents = this.host.get("agents")?.list() ?? [];
    } catch {
      agents = [];
    }
    const mcpServerOf = this.mcpServerResolver();
    for (const agent of agents) {
      live.add(agent.id);
      this.applyAgent(agent, mcpServerOf);
    }
    for (const id of [...this.toolMasks.keys()]) {
      if (!live.has(id)) this.release(id);
    }
    for (const id of [...this.skillMasks.keys()]) {
      if (!live.has(id)) this.release(id);
    }
    for (const id of [...this.applyErrors.keys()]) {
      if (!live.has(id)) this.applyErrors.delete(id);
    }
    if (live.size === 0) this.applyErrors.clear();
  }
  applyAgent(agent, mcpServerOf = this.mcpServerResolver()) {
    const preset = this.presetOf(agent) ?? this.defaultId;
    this.applyTools(agent, preset, mcpServerOf);
    void this.applySkills(agent, preset).catch(() => {
    });
  }
  applyTools(agent, preset, mcpServerOf) {
    if (this.protectionStatus.error !== void 0) {
      this.setApplyError(agent.id, `\u4FDD\u62A4\u914D\u7F6E\u4E0D\u53EF\u7528\uFF1A${this.protectionStatus.error}`);
      return;
    }
    const tools = agent.ctx.tools;
    if (tools === void 0) return;
    if (tools.restrict === void 0) {
      this.setApplyError(agent.id, "\u6CE8\u5165\u5E94\u7528\u5931\u8D25\uFF1A\u5DE5\u5177\u670D\u52A1\u4E0D\u652F\u6301 restrict");
      return;
    }
    for (const definition of toolDefinitions(tools, agent)) {
      this.observedTools.set(definition.name, definition);
    }
    const restrict = tools.restrict.bind(tools);
    let restrictable;
    try {
      restrictable = restrictableToolNames(tools, agent);
    } catch {
      restrictable = void 0;
    }
    if (restrictable === void 0) this.denyModeValue = "global";
    const names = restrictable === void 0 ? this.globalToolNames() : [...restrictable];
    const deny = compileToolDeny(this.policy, preset, names, {
      groupOf: this.groupOfTool,
      protection: this.protectionConfig,
      ...this.sessionState === void 0 ? {} : { session: this.sessionState(agent.id) },
      mcpServerOf
    });
    const signature = deny.join("\n");
    if (this.toolSignatures.get(agent.id) === signature) {
      this.clearApplyError(agent.id);
      return;
    }
    let next;
    if (deny.length > 0) {
      try {
        next = restrict({ deny });
      } catch (error) {
        this.setApplyError(agent.id, `\u6CE8\u5165\u5E94\u7528\u5931\u8D25\uFF1A${messageOf3(error)}`);
        return;
      }
    }
    this.releaseTools(agent.id);
    if (next !== void 0) this.toolMasks.set(agent.id, next);
    this.toolSignatures.set(agent.id, signature);
    this.clearApplyError(agent.id);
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
    this.applyErrors.delete(id);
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

// src/host/protection.ts
import { readFileSync } from "fs";
import { readFile as readFile8 } from "fs/promises";
import { existsSync as existsSync2 } from "fs";
import { dirname as dirname8, join as join3 } from "path";
import { fileURLToPath } from "url";

// src/shared/protection.ts
var LOCKS = ["rename", "delete", "groupTest", "group", "toolTest", "config"];
var INJECTIONS = ["configurable", "always", "never"];
var GROUP_ID2 = /^[a-z0-9][a-z0-9_-]{0,63}$/;
var MAX_TOOL_NAME2 = 200;
var MAX_GROUPS = 50;
var MAX_TOOLS2 = 500;
function isRecord4(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function normalizeLocks(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    if (!LOCKS.includes(entry)) continue;
    if (!out.includes(entry)) out.push(entry);
  }
  return out;
}
function normalizeInjection(raw) {
  return typeof raw === "string" && INJECTIONS.includes(raw) ? raw : "configurable";
}
function normalizeProtection(input) {
  if (!isRecord4(input)) throw new Error("protection: expected an object");
  if (input["version"] !== 1) throw new Error(`protection: unsupported version ${String(input["version"])}`);
  const rawGroups = input["groups"];
  if (rawGroups !== void 0 && !isRecord4(rawGroups)) throw new Error('protection: "groups" must be an object');
  const groups = {};
  for (const [id, raw] of Object.entries(rawGroups ?? {})) {
    if (!GROUP_ID2.test(id)) throw new Error(`protection: invalid group id "${id}"`);
    if (Object.keys(groups).length >= MAX_GROUPS) throw new Error("protection: too many groups");
    if (!isRecord4(raw)) throw new Error(`protection: group "${id}" must be an object`);
    groups[id] = { locked: normalizeLocks(raw["locked"]), injection: normalizeInjection(raw["injection"]) };
  }
  const rawTools = input["tools"];
  if (rawTools !== void 0 && !isRecord4(rawTools)) throw new Error('protection: "tools" must be an object');
  const tools = {};
  for (const [name, raw] of Object.entries(rawTools ?? {})) {
    const trimmed = name.trim();
    if (trimmed === "" || trimmed.length > MAX_TOOL_NAME2) throw new Error(`protection: invalid tool name "${name}"`);
    if (Object.keys(tools).length >= MAX_TOOLS2) throw new Error("protection: too many tools");
    if (!isRecord4(raw)) throw new Error(`protection: tool "${trimmed}" must be an object`);
    const group = raw["group"];
    if (group !== void 0 && (typeof group !== "string" || !GROUP_ID2.test(group))) {
      throw new Error(`protection: tool "${trimmed}" has an invalid group`);
    }
    tools[trimmed] = {
      ...group === void 0 ? {} : { group },
      locked: normalizeLocks(raw["locked"]),
      injection: normalizeInjection(raw["injection"])
    };
  }
  const rawServerTools = input["serverTools"];
  if (rawServerTools !== void 0 && !isRecord4(rawServerTools)) {
    throw new Error('protection: "serverTools" must be an object');
  }
  const serverTools = {};
  for (const [name, raw] of Object.entries(rawServerTools ?? {})) {
    const trimmed = name.trim();
    if (trimmed === "" || trimmed.length > MAX_TOOL_NAME2) {
      throw new Error(`protection: invalid server tool name "${name}"`);
    }
    if (Object.keys(serverTools).length >= MAX_TOOLS2) throw new Error("protection: too many server tools");
    if (!isRecord4(raw)) throw new Error(`protection: server tool "${trimmed}" must be an object`);
    const group = raw["group"];
    if (group !== void 0 && (typeof group !== "string" || !GROUP_ID2.test(group))) {
      throw new Error(`protection: server tool "${trimmed}" has an invalid group`);
    }
    serverTools[trimmed] = {
      ...group === void 0 ? {} : { group },
      locked: normalizeLocks(raw["locked"]),
      injection: normalizeInjection(raw["injection"])
    };
  }
  return { version: 1, groups, tools, ...Object.keys(serverTools).length === 0 ? {} : { serverTools } };
}

// src/host/protection.ts
function packageRoot() {
  let dir = dirname8(fileURLToPath(import.meta.url));
  for (let depth = 0; depth < 12; depth++) {
    if (existsSync2(join3(dir, "package.json"))) return dir;
    const parent = dirname8(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return process.cwd();
}
function protectionPath() {
  return join3(packageRoot(), "protection.json");
}
function assertUsable(config, path) {
  const runCode = config.tools["run_code"];
  if (runCode === void 0) {
    throw new Error("protection: tools.run_code must be declared; refusing to guess its group or injection");
  }
  if (runCode.injection !== "always") {
    throw new Error('protection: tools.run_code.injection must be "always"');
  }
  if (runCode.group !== void 0 && runCode.group !== "default") {
    throw new Error('protection: tools.run_code.group must be "default"');
  }
  if (config.groups["default"] === void 0) {
    throw new Error("protection: groups.default must be declared");
  }
  for (const logical of [ISSUE_MANAGE_TOOL, SESSION_VISIBILITY_TOOL]) {
    const rule = config.serverTools?.[logical];
    if (rule === void 0) {
      throw new Error(`protection: serverTools.${logical} must be declared`);
    }
    if (rule.injection !== "always") {
      throw new Error(`protection: serverTools.${logical}.injection must be "always"`);
    }
    if (rule.group !== void 0 && rule.group !== "default") {
      throw new Error(`protection: serverTools.${logical}.group must be "default"`);
    }
  }
  void path;
  return config;
}
function resolveServerProtection(config, serverName) {
  if (config === void 0 || serverName === void 0 || config.serverTools === void 0) return config;
  const tools = { ...config.tools };
  for (const [logical, rule] of Object.entries(config.serverTools)) {
    tools[`mcp__${serverName}__${logical}`] = rule;
  }
  return { ...config, tools };
}
function loadProtectionSync(path = protectionPath()) {
  try {
    const config = normalizeProtection(JSON.parse(readFileSync(path, "utf8")));
    return { config: assertUsable(config, path), status: { path } };
  } catch (error) {
    return {
      config: void 0,
      status: { error: error instanceof Error ? error.message : String(error), path }
    };
  }
}
async function loadProtection(path = protectionPath()) {
  try {
    const config = normalizeProtection(JSON.parse(await readFile8(path, "utf8")));
    return { config: assertUsable(config, path), status: { path } };
  } catch (error) {
    return {
      config: void 0,
      status: { error: error instanceof Error ? error.message : String(error), path }
    };
  }
}

// src/shared/tool-groups.ts
var DEFAULT_GROUP_ID = "default";
var TOOL_GROUP_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
var MAX_GROUP_NAME = 80;
var MAX_GROUP_DESCRIPTION = 500;
var MAX_MCP_DESCRIPTIONS = 200;
var MAX_GROUPS2 = 50;
var MAX_ASSIGNMENTS = 1e3;
function emptyToolGroupDocument() {
  return { version: 1, groups: {}, assignments: {} };
}
function normalizeToolGroupDocument(input) {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new Error("tool-groups: expected an object");
  }
  const record = input;
  if (record["version"] !== 1) throw new Error(`tool-groups: unsupported version ${String(record["version"])}`);
  const rawGroups = record["groups"];
  if (rawGroups !== void 0 && (typeof rawGroups !== "object" || rawGroups === null || Array.isArray(rawGroups))) {
    throw new Error('tool-groups: "groups" must be an object');
  }
  const warnings = [];
  const groups = {};
  const usedNames = /* @__PURE__ */ new Set();
  const now = (/* @__PURE__ */ new Date()).toISOString();
  for (const [id, raw] of Object.entries(rawGroups ?? {})) {
    if (id === DEFAULT_GROUP_ID || !TOOL_GROUP_ID.test(id)) {
      warnings.push(`\u5206\u7EC4 id "${id}" \u65E0\u6548\uFF0C\u5DF2\u5FFD\u7565`);
      continue;
    }
    if (Object.keys(groups).length >= MAX_GROUPS2) {
      warnings.push(`\u5206\u7EC4\u6570\u91CF\u8D85\u8FC7 ${String(MAX_GROUPS2)}\uFF0C\u591A\u4F59\u5206\u7EC4\u5DF2\u5FFD\u7565`);
      break;
    }
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      warnings.push(`\u5206\u7EC4 "${id}" \u4E0D\u662F\u5BF9\u8C61\uFF0C\u5DF2\u5FFD\u7565`);
      continue;
    }
    const item = raw;
    const name = typeof item["name"] === "string" ? item["name"].trim().replace(/\s+/g, " ") : "";
    if (name === "" || name.length > MAX_GROUP_NAME) {
      warnings.push(`\u5206\u7EC4 "${id}" \u540D\u79F0\u65E0\u6548\uFF0C\u5DF2\u5FFD\u7565`);
      continue;
    }
    if (name.toLowerCase() === DEFAULT_GROUP_ID) {
      warnings.push(`\u5206\u7EC4 "${id}" \u4F7F\u7528\u4E86\u4FDD\u7559\u540D\uFF0C\u5DF2\u5FFD\u7565`);
      continue;
    }
    if (usedNames.has(name.toLowerCase())) {
      warnings.push(`\u5206\u7EC4\u540D "${name}" \u91CD\u590D\uFF0C\u5DF2\u5FFD\u7565\u91CD\u590D\u9879`);
      continue;
    }
    usedNames.add(name.toLowerCase());
    const rawDescription = item["description"];
    let description;
    if (typeof rawDescription === "string") {
      const trimmedDescription = rawDescription.trim();
      if (trimmedDescription !== "") {
        if (trimmedDescription.length <= MAX_GROUP_DESCRIPTION) description = trimmedDescription;
        else warnings.push(`\u5206\u7EC4 "${id}" \u63CF\u8FF0\u8FC7\u957F\uFF0C\u5DF2\u5FFD\u7565`);
      }
    }
    groups[id] = {
      name,
      ...description === void 0 ? {} : { description },
      createdAt: typeof item["createdAt"] === "string" ? item["createdAt"] : now,
      updatedAt: typeof item["updatedAt"] === "string" ? item["updatedAt"] : now
    };
  }
  const rawDefaultDescription = record["defaultDescription"];
  let defaultDescription;
  if (rawDefaultDescription !== void 0) {
    if (typeof rawDefaultDescription !== "string") {
      warnings.push("\u9ED8\u8BA4\u5206\u7EC4\u63CF\u8FF0\u65E0\u6548\uFF0C\u5DF2\u5FFD\u7565");
    } else {
      const trimmed = rawDefaultDescription.trim();
      if (trimmed !== "") {
        if (trimmed.length <= MAX_GROUP_DESCRIPTION) defaultDescription = trimmed;
        else warnings.push("\u9ED8\u8BA4\u5206\u7EC4\u63CF\u8FF0\u8FC7\u957F\uFF0C\u5DF2\u5FFD\u7565");
      }
    }
  }
  const rawMcpDescriptions = record["mcpDescriptions"];
  const mcpDescriptions = {};
  if (rawMcpDescriptions !== void 0) {
    if (typeof rawMcpDescriptions !== "object" || rawMcpDescriptions === null || Array.isArray(rawMcpDescriptions)) {
      warnings.push("MCP \u5206\u7EC4\u63CF\u8FF0\u65E0\u6548\uFF0C\u5DF2\u5FFD\u7565");
    } else {
      for (const [rawServer, rawDescription] of Object.entries(rawMcpDescriptions)) {
        const server = rawServer.trim();
        if (!MCP_SERVER_NAME.test(server)) {
          warnings.push(`MCP \u670D\u52A1\u540D "${rawServer}" \u65E0\u6548\uFF0C\u63CF\u8FF0\u5DF2\u5FFD\u7565`);
          continue;
        }
        if (Object.keys(mcpDescriptions).length >= MAX_MCP_DESCRIPTIONS) {
          warnings.push(`MCP \u63CF\u8FF0\u6570\u91CF\u8D85\u8FC7 ${String(MAX_MCP_DESCRIPTIONS)}\uFF0C\u591A\u4F59\u9879\u5DF2\u5FFD\u7565`);
          break;
        }
        if (typeof rawDescription !== "string") {
          warnings.push(`MCP "${server}" \u63CF\u8FF0\u65E0\u6548\uFF0C\u5DF2\u5FFD\u7565`);
          continue;
        }
        const trimmed = rawDescription.trim();
        if (trimmed === "") continue;
        if (trimmed.length <= MAX_GROUP_DESCRIPTION) mcpDescriptions[server] = trimmed;
        else warnings.push(`MCP "${server}" \u63CF\u8FF0\u8FC7\u957F\uFF0C\u5DF2\u5FFD\u7565`);
      }
    }
  }
  const rawAssignments = record["assignments"];
  if (rawAssignments !== void 0 && (typeof rawAssignments !== "object" || rawAssignments === null || Array.isArray(rawAssignments))) {
    throw new Error('tool-groups: "assignments" must be an object');
  }
  const assignments = {};
  for (const [rawTool, rawGroup] of Object.entries(rawAssignments ?? {})) {
    const tool = rawTool.trim();
    if (tool === "" || tool.length > 200) {
      warnings.push(`\u5DE5\u5177\u540D "${rawTool}" \u65E0\u6548\uFF0C\u5206\u914D\u5DF2\u5FFD\u7565`);
      continue;
    }
    if (typeof rawGroup !== "string" || !TOOL_GROUP_ID.test(rawGroup)) {
      warnings.push(`\u5DE5\u5177 "${tool}" \u7684\u5206\u7EC4\u65E0\u6548\uFF0C\u5206\u914D\u5DF2\u5FFD\u7565`);
      continue;
    }
    if (rawGroup === DEFAULT_GROUP_ID) continue;
    assignments[tool] = rawGroup;
  }
  return {
    document: {
      version: 1,
      groups,
      assignments,
      ...defaultDescription === void 0 ? {} : { defaultDescription },
      ...Object.keys(mcpDescriptions).length === 0 ? {} : { mcpDescriptions }
    },
    warnings
  };
}
function normalizeGroupName(input) {
  if (typeof input !== "string") throw new Error("\u5206\u7EC4\u540D\u79F0\u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
  const name = input.trim().replace(/\s+/g, " ");
  if (name === "") throw new Error("\u5206\u7EC4\u540D\u79F0\u4E0D\u80FD\u4E3A\u7A7A");
  if (name.length > MAX_GROUP_NAME) throw new Error(`\u5206\u7EC4\u540D\u79F0\u4E0D\u80FD\u8D85\u8FC7 ${String(MAX_GROUP_NAME)} \u4E2A\u5B57\u7B26`);
  if (name.toLowerCase() === DEFAULT_GROUP_ID) throw new Error('"default" \u662F\u4FDD\u7559\u5206\u7EC4\u540D');
  return name;
}
function normalizeGroupDescription(input) {
  if (typeof input !== "string") throw new Error("\u5206\u7EC4\u63CF\u8FF0\u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
  const description = input.trim().replace(/\r\n/g, "\n");
  if (description === "") return void 0;
  if (description.length > MAX_GROUP_DESCRIPTION) {
    throw new Error(`\u5206\u7EC4\u63CF\u8FF0\u4E0D\u80FD\u8D85\u8FC7 ${String(MAX_GROUP_DESCRIPTION)} \u4E2A\u5B57\u7B26`);
  }
  return description;
}

// src/shared/description-prompt.ts
var DEFAULT_DESCRIPTION_PROMPT_TEMPLATE = `\u8BF7\u6839\u636E\u4E0B\u9762\u7684\u5DE5\u5177\u6E05\u5355\uFF0C\u5199\u4E00\u6BB5\u7B80\u6D01\u7684\u4E2D\u6587\u6982\u8FF0\uFF0C\u8BF4\u660E\u8FD9\u7EC4\u5DE5\u5177\u7684\u4E3B\u8981\u7528\u9014\u548C\u9002\u7528\u573A\u666F\u3002

\u76EE\u6807\u540D\u79F0\uFF1A{{name}}
\u5DE5\u5177\u6570\u91CF\uFF1A{{count}}

\u5DE5\u5177\u6E05\u5355\uFF1A
{{tools}}

\u8981\u6C42\uFF1A
1. \u53EA\u8F93\u51FA\u63CF\u8FF0\u6B63\u6587\uFF0C\u4E0D\u8981\u6807\u9898\u3001\u5F15\u53F7\u6216 Markdown \u4EE3\u7801\u5757\u3002
2. \u7528 1-3 \u53E5\u8BDD\u8BF4\u660E\u8FD9\u7EC4\u5DE5\u5177\u80FD\u505A\u4EC0\u4E48\u3001\u4EC0\u4E48\u65F6\u5019\u4F7F\u7528\u3002
3. \u4E0D\u8D85\u8FC7 500 \u4E2A\u5B57\u7B26\u3002
4. \u4E0D\u8981\u7F16\u9020\u6E05\u5355\u91CC\u6CA1\u6709\u7684\u4FE1\u606F\u3002`;
var MAX_DESCRIPTION_PROMPT_TEMPLATE = 2e4;
var MAX_DESCRIPTION_TOOL_CHARS = 1e3;
var MAX_DESCRIPTION_TOOLS = 200;
function truncateCodePoints(text, maxUnits) {
  if (text.length <= maxUnits) return text;
  let out = "";
  for (const char of text) {
    if (out.length + char.length > maxUnits - 1) break;
    out += char;
  }
  return `${out}\u2026`;
}
function renderDescriptionTools(tools) {
  const lines = tools.slice(0, MAX_DESCRIPTION_TOOLS).map((tool) => {
    const description = tool.description.trim();
    return `- ${tool.name}\uFF1A${description === "" ? "\uFF08\u65E0\u63CF\u8FF0\uFF09" : truncateCodePoints(description, MAX_DESCRIPTION_TOOL_CHARS)}`;
  });
  if (tools.length > MAX_DESCRIPTION_TOOLS) {
    lines.push(`- \uFF08\u53E6\u6709 ${String(tools.length - MAX_DESCRIPTION_TOOLS)} \u4E2A\u5DE5\u5177\u672A\u5217\u5165\uFF09`);
  }
  return lines.join("\n");
}
function renderDescriptionPrompt(template, input) {
  const source = template.trim() === "" ? DEFAULT_DESCRIPTION_PROMPT_TEMPLATE : template;
  const toolsText = renderDescriptionTools(input.tools);
  const values = {
    name: input.name,
    tools: toolsText,
    count: String(input.tools.length)
  };
  let prompt = source.replace(
    /\{\{(name|tools|count)\}\}/g,
    (_match, key) => values[key]
  );
  if (!source.includes("{{tools}}")) prompt += `

\u5DE5\u5177\u6E05\u5355\uFF1A
${toolsText}`;
  return prompt.trim();
}
function clampDescription(text) {
  const normalized = text.trim().replace(/\r\n/g, "\n");
  if (normalized.length <= MAX_GROUP_DESCRIPTION) return { text: normalized, truncated: false };
  let out = "";
  for (const char of normalized) {
    if (out.length + char.length > MAX_GROUP_DESCRIPTION) break;
    out += char;
  }
  return { text: out, truncated: true };
}

// src/host/description.ts
var DESCRIPTION_GENERATION_TIMEOUT_MS = 9e4;
function messageOf4(error) {
  return error instanceof Error ? error.message : String(error);
}
function llmOf(host) {
  const candidate = host.get("llm");
  if (typeof candidate !== "object" || candidate === null) throw new Error("\u5F53\u524D\u5BBF\u4E3B\u6CA1\u6709\u53EF\u7528\u7684\u6A21\u578B\u670D\u52A1");
  const stream = Reflect.get(candidate, "stream");
  if (typeof stream !== "function") throw new Error("\u5F53\u524D\u5BBF\u4E3B\u6CA1\u6709\u53EF\u7528\u7684\u6A21\u578B\u670D\u52A1");
  return candidate;
}
function selectionOf(host) {
  const candidate = host.get("agentDefaultModel");
  if (typeof candidate !== "object" || candidate === null) {
    throw new Error("\u5F53\u524D\u5BBF\u4E3B\u6CA1\u6709\u53EF\u7528\u7684\u9ED8\u8BA4\u6A21\u578B\uFF0C\u65E0\u6CD5\u751F\u6210\u63CF\u8FF0");
  }
  const service = candidate;
  const selection = typeof service.currentSelection === "function" ? service.currentSelection() : void 0;
  const provider = selection?.provider;
  const model = selection?.model;
  if (typeof provider !== "string" || provider === "" || typeof model !== "string" || model === "") {
    throw new Error("\u5F53\u524D\u5BBF\u4E3B\u6CA1\u6709\u53EF\u7528\u7684\u9ED8\u8BA4\u6A21\u578B\uFF0C\u65E0\u6CD5\u751F\u6210\u63CF\u8FF0");
  }
  const reasoningEffort = selection?.reasoningEffort;
  return {
    provider,
    model,
    ...typeof reasoningEffort === "string" && reasoningEffort !== "" ? { reasoningEffort } : {}
  };
}
function finishError(reason) {
  const kind = reason?.kind;
  if (kind === "aborted") return new Error("\u6A21\u578B\u751F\u6210\u5DF2\u53D6\u6D88");
  const message = reason?.failure?.message;
  const detail = typeof message === "string" && message !== "" ? `\uFF1A${message}` : "";
  return new Error(`\u6A21\u578B\u751F\u6210\u5931\u8D25${detail}`);
}
async function collectDescriptionText(stream) {
  let text = "";
  let finished = false;
  try {
    for await (const chunk of stream) {
      if (typeof chunk !== "object" || chunk === null) continue;
      if (chunk.type === "text-delta" && typeof chunk.text === "string") {
        text += chunk.text;
        continue;
      }
      if (chunk.type === "finish" && !finished) {
        finished = true;
        const kind = chunk.reason?.kind;
        if (kind === "error" || kind === "aborted") throw finishError(chunk.reason);
      }
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("\u6A21\u578B\u751F\u6210")) throw error;
    throw new Error(`\u6A21\u578B\u751F\u6210\u5931\u8D25\uFF1A${messageOf4(error)}`);
  }
  if (!finished) throw new Error("\u6A21\u578B\u6CA1\u6709\u8FD4\u56DE\u7ED3\u675F\u4FE1\u53F7");
  return text;
}
async function generateDescription(host, prompt, options = {}) {
  const llm = llmOf(host);
  const selection = selectionOf(host);
  const controller = new AbortController();
  let timer;
  const external = options.signal;
  let resolveCancelled;
  const cancelled = new Promise((resolve) => {
    resolveCancelled = () => {
      resolve({ kind: "cancelled" });
    };
  });
  const onAbort = () => {
    controller.abort();
    resolveCancelled?.();
  };
  if (external?.aborted === true) throw new Error("\u6A21\u578B\u751F\u6210\u5DF2\u53D6\u6D88");
  external?.addEventListener("abort", onAbort, { once: true });
  const timeoutMs = options.timeoutMs ?? DESCRIPTION_GENERATION_TIMEOUT_MS;
  let source;
  try {
    source = llm.stream({
      provider: selection.provider,
      model: selection.model,
      ...selection.reasoningEffort === void 0 ? {} : { reasoningEffort: selection.reasoningEffort },
      messages: [{ role: "user", content: [{ type: "text", text: prompt }] }],
      signal: controller.signal
    });
  } catch (error) {
    external?.removeEventListener("abort", onAbort);
    throw new Error(`\u6A21\u578B\u751F\u6210\u5931\u8D25\uFF1A${messageOf4(error)}`);
  }
  try {
    const consumption = collectDescriptionText(source).then(
      (text) => ({ kind: "text", text }),
      (error) => ({ kind: "error", error })
    );
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve({ kind: "timeout" });
      }, timeoutMs);
    });
    const outcome = await Promise.race([consumption, timeout, cancelled]);
    if (outcome.kind === "timeout") throw new Error("\u751F\u6210\u8D85\u65F6\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5");
    if (outcome.kind === "cancelled") throw new Error("\u6A21\u578B\u751F\u6210\u5DF2\u53D6\u6D88");
    if (outcome.kind === "error") throw outcome.error;
    const clamped = clampDescription(outcome.text);
    if (clamped.text === "") throw new Error("\u6A21\u578B\u672A\u8FD4\u56DE\u63CF\u8FF0\u5185\u5BB9");
    return clamped;
  } finally {
    if (timer !== void 0) clearTimeout(timer);
    external?.removeEventListener("abort", onAbort);
  }
}

// src/host/description-settings.ts
import { homedir as homedir10 } from "os";
var SPEC2 = {
  fileName: "description-settings.json",
  defaultTemplate: DEFAULT_DESCRIPTION_PROMPT_TEMPLATE,
  maxLength: MAX_DESCRIPTION_PROMPT_TEMPLATE
};
function descriptionSettingsPath(environment = process.env, home = homedir10()) {
  return promptSettingsPath(SPEC2.fileName, environment, home);
}
function defaultDescriptionSettings() {
  return { version: 1, promptTemplate: DEFAULT_DESCRIPTION_PROMPT_TEMPLATE };
}
async function readDescriptionSettings(path = descriptionSettingsPath()) {
  const read = await readPromptSettings(SPEC2, path);
  return {
    settings: { version: 1, promptTemplate: read.promptTemplate },
    warnings: read.warnings,
    writeBlocked: read.writeBlocked
  };
}
async function saveDescriptionSettings(template, path = descriptionSettingsPath()) {
  const saved = await savePromptSettings(SPEC2, template, path);
  return { version: 1, promptTemplate: saved };
}

// src/host/mcp-diagnose.ts
var CREDENTIAL_TEMPLATE = /\$\{credential:([^}]+)\}/g;
var DEFAULT_DIAGNOSE_WINDOW_MS = 5e3;
var MAX_DIAGNOSE_WINDOW_MS = 2e4;
var MIN_DIAGNOSE_WINDOW_MS = 800;
var OUTPUT_CAP_BYTES = 64 * 1024;
var TERMINATE_GRACE_MS = 2e3;
var SECRET_KEY = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH|COOKIE)/i;
var MIN_REDACT_LENGTH = 4;
var TemplateExpander = class {
  /**
   * @param resolve - credential lookup; absent means templates cannot be expanded.
   */
  constructor(resolve) {
    this.resolve = resolve;
  }
  resolve;
  values = /* @__PURE__ */ new Map();
  secrets = [];
  /**
   * Replace every `${credential:NAME}` with its value.
   * @param text - one entry field.
   * @returns the expanded text; an unresolvable template stays verbatim.
   */
  async expand(text) {
    const names = [...text.matchAll(CREDENTIAL_TEMPLATE)].map((match) => match[1] ?? "");
    if (names.length === 0) return text;
    let out = text;
    for (const name of names) {
      if (name === "") continue;
      if (!this.values.has(name)) {
        const resolved = this.resolve === void 0 ? void 0 : await this.resolve(name).catch(() => void 0);
        this.values.set(name, resolved);
        if (resolved !== void 0) this.secrets.push(resolved);
      }
      const value = this.values.get(name);
      if (value === void 0) continue;
      out = out.split(`\${credential:${name}}`).join(value);
    }
    return out;
  }
  /** Credential template names the entry referenced. */
  used() {
    return [...this.values.keys()];
  }
  /** Referenced templates that did not resolve. */
  unresolved() {
    return this.used().filter((name) => this.values.get(name) === void 0);
  }
  /** Resolved values, redacted from every captured text. */
  secretValues() {
    return [...this.secrets];
  }
};
function subprocessOf(ctx) {
  const value = ctx.get("subprocess");
  if (typeof value !== "object" || value === null) return void 0;
  if (typeof Reflect.get(value, "spawn") !== "function") return void 0;
  return value;
}
function windowOf(requested) {
  if (requested === void 0 || !Number.isFinite(requested)) return DEFAULT_DIAGNOSE_WINDOW_MS;
  return Math.min(MAX_DIAGNOSE_WINDOW_MS, Math.max(MIN_DIAGNOSE_WINDOW_MS, Math.round(requested)));
}
function redactDiagnostic(text, secrets) {
  let out = text;
  for (const secret of [...secrets].filter((value) => value.length >= MIN_REDACT_LENGTH).sort((a, b) => b.length - a.length)) {
    out = out.split(secret).join("[redacted]");
  }
  return out;
}
function readStream(reader) {
  if (reader === void 0) return { text: "", bytes: 0, truncated: false };
  const read = reader.readFrom(0);
  return { text: read.text, bytes: read.nextOffset, truncated: read.lossy };
}
function delay(ms) {
  return new Promise((resolve) => {
    setTimeout(() => resolve(void 0), ms);
  });
}
function noteOfCapture(result, envSecrets) {
  const notes = [];
  if (result.error !== void 0) {
    notes.push(`\u547D\u4EE4\u65E0\u6CD5\u542F\u52A8\uFF1A${result.error}`);
    return notes;
  }
  if (result.missingCredentials.length > 0) {
    notes.push(`\u672A\u89E3\u6790\u7684\u51ED\u636E\u6A21\u677F\uFF1A${result.missingCredentials.join("\u3001")}\uFF08\u5DF2\u6309\u539F\u6837\u4FDD\u7559\uFF09`);
  }
  if (result.timedOut) {
    notes.push(`\u8FDB\u7A0B\u5728 ${String(result.windowMs)}ms \u5185\u6CA1\u6709\u9000\u51FA\uFF0C\u5DF2\u7EC8\u6B62\uFF1B\u4EE5\u4E0A\u662F\u8FD9\u6BB5\u65F6\u95F4\u7684\u8F93\u51FA\u3002`);
  } else if (result.signal !== null) {
    notes.push(`\u8FDB\u7A0B\u88AB\u4FE1\u53F7 ${result.signal} \u7EC8\u6B62\u3002`);
  } else {
    notes.push(`\u8FDB\u7A0B\u5DF2\u9000\u51FA\uFF0C\u9000\u51FA\u7801 ${String(result.exitCode ?? "\u672A\u77E5")}\u3002`);
  }
  if (result.stdout.bytes > 0) {
    notes.push("\u6807\u51C6\u8F93\u51FA\u6709\u5185\u5BB9\uFF1Astdio MCP \u7684 stdout \u5C31\u662F JSON-RPC \u901A\u9053\uFF0C\u6253\u5370\u5176\u4ED6\u5185\u5BB9\u4F1A\u8BA9\u63E1\u624B\u5931\u8D25\u3002");
  }
  if (result.stderr.bytes === 0 && result.stdout.bytes === 0) {
    notes.push(
      "\u4E24\u4E2A\u901A\u9053\u90FD\u6CA1\u6709\u8F93\u51FA\uFF1Astdio \u670D\u52A1\u901A\u5E38\u53EA\u5728\u6536\u5230 MCP initialize \u540E\u624D\u6253\u5370\u65E5\u5FD7\uFF0C\u8FD9\u91CC\u53EA\u590D\u73B0\u5230\u201C\u8FDB\u7A0B\u542F\u52A8\u540E\u4FDD\u6301\u9759\u9ED8\u201D\u3002"
    );
  }
  if (envSecrets.length > 0) notes.push("\u5DF2\u4ECE\u8F93\u51FA\u4E2D\u906E\u76D6\u73AF\u5883\u53D8\u91CF\u91CC\u7684\u5BC6\u94A5\u503C\u3002");
  return notes;
}
async function diagnoseMcpServer(ctx, name, options = {}) {
  const entry = findMcpEntry(ctx, name);
  if (entry === void 0) {
    throw new Error(`\u672A\u627E\u5230\u53EF\u8BCA\u65AD\u7684 MCP \u670D\u52A1\u300C${name}\u300D\uFF1A\u5B83\u53EF\u80FD\u7531\u63D2\u4EF6\u63D0\u4F9B\uFF0C\u9762\u677F\u6CA1\u6709\u5B83\u7684\u547D\u4EE4`);
  }
  if (entry.transport !== "stdio") {
    throw new Error("\u53EA\u6709 stdio \u670D\u52A1\u6709\u7EC8\u7AEF\u8F93\u51FA\uFF1BHTTP \u670D\u52A1\u7684\u65E5\u5FD7\u5728\u670D\u52A1\u7AEF\u6216\u7F51\u7EDC\u5C42\uFF0C\u9762\u677F\u65E0\u6CD5\u4EE3\u6293");
  }
  const subprocess = subprocessOf(ctx);
  if (subprocess === void 0) {
    throw new Error("\u5F53\u524D\u7EC4\u5408\u6CA1\u6709\u6302\u8F7D subprocess \u670D\u52A1\uFF0C\u65E0\u6CD5\u6293\u53D6\u542F\u52A8\u65E5\u5FD7");
  }
  const windowMs = windowOf(options.windowMs);
  const credentials = credentialsOf(ctx);
  const expander = new TemplateExpander(
    credentials === void 0 ? void 0 : async (ref) => {
      const resolved = await credentials.resolve(ref);
      return resolved?.value;
    }
  );
  const command = await expander.expand(entry.command);
  const args = [];
  for (const arg of entry.args) args.push(await expander.expand(arg));
  const cwdText = await expander.expand(entry.cwd);
  const cwd = cwdText.trim() === "" ? process.cwd() : cwdText;
  const env = {};
  for (const [key, value] of Object.entries(entry.env)) env[key] = await expander.expand(value);
  const envSecrets = Object.entries(env).filter(([key]) => SECRET_KEY.test(key)).map(([, value]) => value).filter((value) => value.trim() !== "");
  const secrets = [.../* @__PURE__ */ new Set([...expander.secretValues(), ...envSecrets])];
  const commandLine = redactDiagnostic([command, ...args].join(" "), secrets);
  let executable = command;
  let error;
  try {
    if (subprocess.resolveExecutable !== void 0) executable = await subprocess.resolveExecutable(command);
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
  }
  const base = {
    name,
    commandLine,
    cwd,
    envKeys: Object.keys(env),
    credentials: expander.used(),
    missingCredentials: expander.unresolved(),
    windowMs,
    ...error === void 0 ? {} : { error }
  };
  if (error !== void 0) {
    const empty = { text: "", bytes: 0, truncated: false };
    const failed = {
      ...base,
      durationMs: 0,
      timedOut: false,
      exitCode: null,
      signal: null,
      stdout: empty,
      stderr: empty
    };
    return { ...failed, notes: noteOfCapture(failed, envSecrets) };
  }
  const startedAt = Date.now();
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, windowMs);
  let handle;
  try {
    handle = subprocess.spawn({
      argv: [executable, ...args],
      cwd,
      stdio: {
        // Keep stdin open: an EOF can end some servers before they log anything,
        // and this capture should reproduce a process waiting for its client.
        stdin: "pipe",
        stdout: { maxBytes: OUTPUT_CAP_BYTES },
        stderr: { maxBytes: OUTPUT_CAP_BYTES }
      },
      graceMs: TERMINATE_GRACE_MS,
      signal: controller.signal,
      ...Object.keys(env).length === 0 ? {} : { env }
    });
  } catch (cause) {
    clearTimeout(timer);
    error = cause instanceof Error ? cause.message : String(cause);
    const empty = { text: "", bytes: 0, truncated: false };
    const failed = {
      ...base,
      error,
      durationMs: Date.now() - startedAt,
      timedOut: false,
      exitCode: null,
      signal: null,
      stdout: empty,
      stderr: empty
    };
    return { ...failed, notes: noteOfCapture(failed, envSecrets) };
  }
  const settlement = await Promise.race([
    handle.done.then((outcome) => ({ outcome })),
    delay(windowMs + TERMINATE_GRACE_MS).then(() => void 0)
  ]);
  clearTimeout(timer);
  if (settlement === void 0) {
    timedOut = true;
    handle.terminate();
  }
  const durationMs = Date.now() - startedAt;
  const stdout = readStream(handle.collected.stdout);
  const stderr = readStream(handle.collected.stderr);
  stdout.text = redactDiagnostic(stdout.text, secrets);
  stderr.text = redactDiagnostic(stderr.text, secrets);
  const captured = {
    ...base,
    durationMs,
    timedOut,
    exitCode: settlement === void 0 ? null : settlement.outcome.exitCode,
    signal: settlement === void 0 ? null : settlement.outcome.signal,
    stdout,
    stderr
  };
  return { ...captured, notes: noteOfCapture(captured, envSecrets) };
}

// src/host/tool-groups.ts
import { readFileSync as readFileSync2, renameSync as renameSync2 } from "fs";
import { mkdir as mkdir8, readFile as readFile9, rename as rename6, writeFile as writeFile8 } from "fs/promises";
import { homedir as homedir11 } from "os";
import { dirname as dirname9 } from "path";
var ALLOW_ALL = { default: true, presets: {} };
function toolGroupsPath(environment = process.env, home = homedir11()) {
  return statePath("tool-groups.json", environment, home);
}
function isNotFound2(error) {
  return typeof error === "object" && error !== null && Reflect.get(error, "code") === "ENOENT";
}
function messageOf5(error) {
  return error instanceof Error ? error.message : String(error);
}
function quarantineSync(path, reason) {
  const backup = `${path}.corrupt-${String(Date.now())}`;
  try {
    renameSync2(path, backup);
    return {
      document: emptyToolGroupDocument(),
      warnings: [`tool-groups.json \u65E0\u6CD5\u89E3\u6790\uFF08${reason}\uFF09\uFF0C\u5DF2\u79FB\u5230 ${backup}`],
      writeBlocked: false,
      readable: false
    };
  } catch (error) {
    return {
      document: emptyToolGroupDocument(),
      warnings: [`tool-groups.json \u65E0\u6CD5\u89E3\u6790\uFF08${reason}\uFF09\uFF0C\u4E14\u65E0\u6CD5\u79FB\u5230\u4E00\u8FB9\uFF08${messageOf5(error)}\uFF09\uFF1B\u5DF2\u62D2\u7EDD\u5199\u5165\u3002`],
      writeBlocked: true,
      readable: false
    };
  }
}
async function quarantine4(path, reason) {
  const backup = `${path}.corrupt-${String(Date.now())}`;
  try {
    await rename6(path, backup);
    return {
      document: emptyToolGroupDocument(),
      warnings: [`tool-groups.json \u65E0\u6CD5\u89E3\u6790\uFF08${reason}\uFF09\uFF0C\u5DF2\u79FB\u5230 ${backup}`],
      writeBlocked: false,
      readable: false
    };
  } catch (error) {
    return {
      document: emptyToolGroupDocument(),
      warnings: [`tool-groups.json \u65E0\u6CD5\u89E3\u6790\uFF08${reason}\uFF09\uFF0C\u4E14\u65E0\u6CD5\u79FB\u5230\u4E00\u8FB9\uFF08${messageOf5(error)}\uFF09\uFF1B\u5DF2\u62D2\u7EDD\u5199\u5165\u3002`],
      writeBlocked: true,
      readable: false
    };
  }
}
function readToolGroupsSync(path = toolGroupsPath()) {
  let text;
  try {
    text = readFileSync2(path, "utf8");
  } catch (error) {
    if (isNotFound2(error)) {
      return { document: emptyToolGroupDocument(), warnings: [], writeBlocked: false, readable: true };
    }
    return {
      document: emptyToolGroupDocument(),
      warnings: [`tool-groups.json \u65E0\u6CD5\u8BFB\u53D6\uFF1A${messageOf5(error)}`],
      writeBlocked: true,
      readable: false
    };
  }
  try {
    const parsed = JSON.parse(text);
    const normalized = normalizeToolGroupDocument(parsed);
    return {
      document: normalized.document,
      warnings: normalized.warnings,
      writeBlocked: false,
      readable: true
    };
  } catch (error) {
    return quarantineSync(path, messageOf5(error));
  }
}
async function readToolGroups(path = toolGroupsPath()) {
  let text;
  try {
    text = await readFile9(path, "utf8");
  } catch (error) {
    if (isNotFound2(error)) {
      return { document: emptyToolGroupDocument(), warnings: [], writeBlocked: false, readable: true };
    }
    return {
      document: emptyToolGroupDocument(),
      warnings: [`tool-groups.json \u65E0\u6CD5\u8BFB\u53D6\uFF1A${messageOf5(error)}`],
      writeBlocked: true,
      readable: false
    };
  }
  try {
    const parsed = JSON.parse(text);
    const normalized = normalizeToolGroupDocument(parsed);
    return {
      document: normalized.document,
      warnings: normalized.warnings,
      writeBlocked: false,
      readable: true
    };
  } catch (error) {
    return quarantine4(path, messageOf5(error));
  }
}
async function writeToolGroups(path, document) {
  await mkdir8(dirname9(path), { recursive: true });
  const temporary = `${path}.${String(process.pid)}.${Math.random().toString(36).slice(2)}.tmp`;
  await writeFile8(temporary, `${JSON.stringify(document, null, 2)}
`, {
    encoding: "utf8",
    mode: 384
  });
  await rename6(temporary, path);
}
function hasToolGroup(document, id) {
  return id === DEFAULT_GROUP_ID || Object.hasOwn(document.groups, id);
}
function toolGroupLabel(document, id) {
  if (id === DEFAULT_GROUP_ID) return "default";
  return document.groups[id]?.name ?? id;
}
function assignedGroupOf(document, tool) {
  return document.assignments[tool];
}
function effectiveGroupOf(document, protection, tool) {
  const fixed = protection?.tools[tool]?.group;
  if (fixed !== void 0) return fixed;
  const assigned = document.assignments[tool];
  if (assigned === void 0 || assigned === DEFAULT_GROUP_ID) return DEFAULT_GROUP_ID;
  return Object.hasOwn(document.groups, assigned) ? assigned : DEFAULT_GROUP_ID;
}
function protectionOf(protection, tool, group) {
  const groupRule = protection?.groups[group];
  const toolRule = protection?.tools[tool];
  const locked = [];
  for (const lock of toolRule?.locked ?? []) if (!locked.includes(lock)) locked.push(lock);
  for (const lock of groupRule?.locked ?? []) {
    if ((lock === "group" || lock === "toolTest" || lock === "config") && !locked.includes(lock)) locked.push(lock);
  }
  return {
    group: toolRule?.group ?? group,
    locked,
    injection: toolRule?.injection ?? groupRule?.injection ?? "configurable"
  };
}
function buildToolGroups(document, policy, protection, tools) {
  const members = /* @__PURE__ */ new Map();
  const add = (id, tool) => {
    const list = members.get(id);
    if (list === void 0) members.set(id, [tool]);
    else list.push(tool);
  };
  for (const tool of tools) add(effectiveGroupOf(document, protection, tool), tool);
  const out = [];
  const defaultLocks = /* @__PURE__ */ new Set(["rename", "delete"]);
  for (const lock of protection?.groups[DEFAULT_GROUP_ID]?.locked ?? []) defaultLocks.add(lock);
  const defaultInjection = protection?.groups[DEFAULT_GROUP_ID]?.injection ?? "configurable";
  out.push({
    id: DEFAULT_GROUP_ID,
    name: DEFAULT_GROUP_ID,
    ...document.defaultDescription === void 0 ? {} : { description: document.defaultDescription },
    builtin: true,
    members: (members.get(DEFAULT_GROUP_ID) ?? []).sort((left, right) => left.localeCompare(right)),
    injection: policy.toolGroups[DEFAULT_GROUP_ID] ?? ALLOW_ALL,
    locked: [...defaultLocks],
    injectionMode: defaultInjection,
    protected: true
  });
  const custom = Object.entries(document.groups).sort((left, right) => left[1].name.localeCompare(right[1].name));
  for (const [id, record] of custom) {
    const locked = protection?.groups[id]?.locked ?? [];
    const injectionMode = protection?.groups[id]?.injection ?? "configurable";
    out.push({
      id,
      name: record.name,
      ...record.description === void 0 ? {} : { description: record.description },
      builtin: false,
      members: (members.get(id) ?? []).sort((left, right) => left.localeCompare(right)),
      injection: policy.toolGroups[id] ?? ALLOW_ALL,
      locked: [...locked],
      injectionMode,
      protected: locked.includes("delete") || injectionMode !== "configurable"
    });
  }
  return out;
}
function runCodeTool(protection) {
  return {
    name: "run_code",
    description: "PTC code executor (reserved core tool).",
    parameters: {},
    global: true,
    presets: [],
    group: protection?.tools["run_code"]?.group ?? DEFAULT_GROUP_ID,
    protection: protectionOf(protection, "run_code", DEFAULT_GROUP_ID),
    enforceable: false
  };
}
function enrichTool(tool, document, protection, enforceable) {
  const group = effectiveGroupOf(document, protection, tool.name);
  return { ...tool, group, protection: protectionOf(protection, tool.name, group), enforceable };
}
function groupNameOf(document, id) {
  if (id === DEFAULT_GROUP_ID) return "default";
  return document.groups[id]?.name;
}
function groupDescriptionOf(document, id) {
  if (id === DEFAULT_GROUP_ID) return document.defaultDescription;
  return document.groups[id]?.description;
}
function mcpDescriptionOf(document, server) {
  return document.mcpDescriptions?.[server];
}
var ToolGroupStore = class {
  constructor(path = toolGroupsPath(), protection = () => void 0) {
    this.path = path;
    this.protection = protection;
  }
  path;
  protection;
  document = emptyToolGroupDocument();
  warnings = [];
  writeBlocked = false;
  loaded = false;
  readable = false;
  queue = Promise.resolve();
  /** Load the startup snapshot synchronously. */
  loadSync() {
    const read = readToolGroupsSync(this.path);
    this.applyRead(read);
  }
  /** Load the snapshot asynchronously. */
  async load() {
    this.applyRead(await readToolGroups(this.path));
  }
  applyRead(read) {
    this.document = read.document;
    this.warnings = [...read.warnings];
    this.writeBlocked = read.writeBlocked;
    this.readable = read.readable;
    this.loaded = true;
  }
  /** The current document. */
  current() {
    return this.document;
  }
  /** Non-fatal load warnings plus the blocked state. */
  status() {
    return {
      warnings: [...this.warnings],
      writeBlocked: this.writeBlocked,
      loaded: this.loaded,
      readable: this.readable
    };
  }
  /** Effective group for one tool. */
  groupOf(tool) {
    return effectiveGroupOf(this.document, this.protection(), tool);
  }
  /** The raw assignment, or undefined when the tool follows default. */
  assignedGroupOf(tool) {
    return this.document.assignments[tool];
  }
  serialized(task) {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => void 0);
    return run;
  }
  assertWritable(read) {
    if (read.writeBlocked) throw new Error(read.warnings.join("\uFF1B") || "tool-groups.json \u5F53\u524D\u4E0D\u53EF\u5199");
  }
  generateId(name, document) {
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
    let base = slug === "" || slug === DEFAULT_GROUP_ID ? `g-${Math.random().toString(36).slice(2, 8)}` : slug;
    if (base === DEFAULT_GROUP_ID) base = `g-${Math.random().toString(36).slice(2, 8)}`;
    let id = base;
    let index = 2;
    while (Object.hasOwn(document.groups, id)) {
      id = `${base}-${String(index)}`;
      index++;
    }
    return id;
  }
  /** Create one custom group. */
  async createGroup(nameInput, descriptionInput) {
    const name = normalizeGroupName(nameInput);
    const description = descriptionInput === void 0 ? void 0 : normalizeGroupDescription(descriptionInput);
    return await this.serialized(async () => {
      const read = await readToolGroups(this.path);
      this.assertWritable(read);
      const document = read.document;
      if (Object.keys(document.groups).length >= MAX_GROUPS2) throw new Error(`\u5206\u7EC4\u6570\u91CF\u4E0D\u80FD\u8D85\u8FC7 ${String(MAX_GROUPS2)}`);
      if (Object.values(document.groups).some((group) => group.name.toLowerCase() === name.toLowerCase())) {
        throw new Error(`\u5206\u7EC4\u540D "${name}" \u5DF2\u5B58\u5728`);
      }
      const id = this.generateId(name, document);
      const now = (/* @__PURE__ */ new Date()).toISOString();
      const record = {
        name,
        ...description === void 0 ? {} : { description },
        createdAt: now,
        updatedAt: now
      };
      document.groups[id] = record;
      await writeToolGroups(this.path, document);
      this.applyRead({ document, warnings: read.warnings, writeBlocked: false, readable: true });
      return { id, ...record };
    });
  }
  /** Update a group's name and/or description; the default group accepts description only. */
  async saveGroup(id, patch) {
    if (id === DEFAULT_GROUP_ID && patch.name !== void 0) throw new Error("\u9ED8\u8BA4\u5206\u7EC4\u4E0D\u80FD\u6539\u540D");
    const nextName = patch.name === void 0 ? void 0 : normalizeGroupName(patch.name);
    const hasDescription = Object.prototype.hasOwnProperty.call(patch, "description");
    const nextDescription = hasDescription ? normalizeGroupDescription(patch.description) : void 0;
    return await this.serialized(async () => {
      const read = await readToolGroups(this.path);
      this.assertWritable(read);
      const document = read.document;
      if (id === DEFAULT_GROUP_ID) {
        if (!hasDescription) throw new Error("\u7F3A\u5C11\u8981\u4FEE\u6539\u7684\u5B57\u6BB5");
        if (nextDescription === void 0) delete document.defaultDescription;
        else document.defaultDescription = nextDescription;
        await writeToolGroups(this.path, document);
        this.applyRead({ document, warnings: read.warnings, writeBlocked: false, readable: true });
        return void 0;
      }
      const record = document.groups[id];
      if (record === void 0) throw new Error("\u5206\u7EC4\u4E0D\u5B58\u5728");
      if (nextName !== void 0) {
        if (this.protection()?.groups[id]?.locked.includes("rename") === true) throw new Error("\u8BE5\u5206\u7EC4\u53D7\u4FDD\u62A4\uFF0C\u4E0D\u80FD\u6539\u540D");
        if (Object.entries(document.groups).some(
          ([other, group]) => other !== id && group.name.toLowerCase() === nextName.toLowerCase()
        )) {
          throw new Error(`\u5206\u7EC4\u540D "${nextName}" \u5DF2\u5B58\u5728`);
        }
        record.name = nextName;
      }
      if (hasDescription) {
        if (nextDescription === void 0) delete record.description;
        else record.description = nextDescription;
      }
      if (nextName === void 0 && !hasDescription) throw new Error("\u7F3A\u5C11\u8981\u4FEE\u6539\u7684\u5B57\u6BB5");
      record.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
      await writeToolGroups(this.path, document);
      this.applyRead({ document, warnings: read.warnings, writeBlocked: false, readable: true });
      return record;
    });
  }
  /** Rename one custom group. */
  async renameGroup(id, nameInput) {
    const record = await this.saveGroup(id, { name: nameInput });
    if (record === void 0) throw new Error("\u5206\u7EC4\u4E0D\u5B58\u5728");
    return record;
  }
  /** Save or clear one MCP virtual group's description. */
  async saveMcpDescription(nameInput, descriptionInput) {
    if (typeof nameInput !== "string") throw new Error("MCP \u670D\u52A1\u540D\u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
    const name = nameInput.trim();
    if (!MCP_SERVER_NAME.test(name)) throw new Error("MCP \u670D\u52A1\u540D\u65E0\u6548");
    const nextDescription = normalizeGroupDescription(descriptionInput);
    return await this.serialized(async () => {
      const read = await readToolGroups(this.path);
      this.assertWritable(read);
      const document = read.document;
      const next = { ...document.mcpDescriptions ?? {} };
      if (nextDescription === void 0) delete next[name];
      else next[name] = nextDescription;
      if (Object.keys(next).length === 0) delete document.mcpDescriptions;
      else document.mcpDescriptions = next;
      await writeToolGroups(this.path, document);
      this.applyRead({ document, warnings: read.warnings, writeBlocked: false, readable: true });
      return nextDescription;
    });
  }
  /** Delete one custom group; its members fall back to default. */
  async deleteGroup(id) {
    return await this.serialized(async () => {
      const read = await readToolGroups(this.path);
      this.assertWritable(read);
      const document = read.document;
      if (id === DEFAULT_GROUP_ID) throw new Error("\u9ED8\u8BA4\u5206\u7EC4\u4E0D\u80FD\u5220\u9664");
      if (document.groups[id] === void 0) throw new Error("\u5206\u7EC4\u4E0D\u5B58\u5728");
      if (this.protection()?.groups[id]?.locked.includes("delete") === true) throw new Error("\u8BE5\u5206\u7EC4\u53D7\u4FDD\u62A4\uFF0C\u4E0D\u80FD\u5220\u9664");
      const members = Object.entries(document.assignments).filter(([, group]) => group === id).map(([tool]) => tool);
      delete document.groups[id];
      for (const tool of members) delete document.assignments[tool];
      await writeToolGroups(this.path, document);
      this.applyRead({ document, warnings: read.warnings, writeBlocked: false, readable: true });
      return { members };
    });
  }
  /**
   * Move one tool to a group.
   * @param knownTools - current inventory names; the cap only counts resolvable members.
   */
  async assignTool(toolInput, group, knownTools) {
    await this.assignTools([toolInput], group, knownTools);
  }
  /** Move several tools in one write; one invalid member aborts the whole batch. */
  async assignTools(toolInputs, group, knownTools) {
    const tools = [...new Set(toolInputs.map((input) => input.trim()).filter((input) => input !== ""))];
    if (tools.length === 0 || tools.some((tool) => tool.length > 200)) throw new Error("\u5DE5\u5177\u540D\u65E0\u6548");
    if (!TOOL_GROUP_ID.test(group)) throw new Error("\u76EE\u6807\u5206\u7EC4\u65E0\u6548");
    return await this.serialized(async () => {
      const read = await readToolGroups(this.path);
      this.assertWritable(read);
      const document = read.document;
      if (group !== DEFAULT_GROUP_ID && document.groups[group] === void 0) throw new Error("\u76EE\u6807\u5206\u7EC4\u4E0D\u5B58\u5728");
      const next = { ...document.assignments };
      for (const tool of tools) {
        const fixed = this.protection()?.tools[tool];
        if (fixed?.group !== void 0) throw new Error("\u8BE5\u5DE5\u5177\u7684\u5206\u7EC4\u7531\u4FDD\u62A4\u914D\u7F6E\u56FA\u5B9A\uFF0C\u4E0D\u80FD\u4FEE\u6539");
        if (fixed?.locked.includes("group") === true) throw new Error("\u8BE5\u5DE5\u5177\u53D7\u4FDD\u62A4\uFF0C\u4E0D\u80FD\u4FEE\u6539\u5206\u7EC4");
        if (group === DEFAULT_GROUP_ID) delete next[tool];
        else next[tool] = group;
      }
      const counted = Object.keys(next).filter((name) => knownTools === void 0 ? true : knownTools.has(name));
      if (counted.length > MAX_ASSIGNMENTS) throw new Error(`\u5DE5\u5177\u5206\u914D\u6570\u91CF\u4E0D\u80FD\u8D85\u8FC7 ${String(MAX_ASSIGNMENTS)}`);
      document.assignments = next;
      await writeToolGroups(this.path, document);
      this.applyRead({ document, warnings: read.warnings, writeBlocked: false, readable: true });
    });
  }
  /** Remove an assignment without touching policy or the group itself. */
  async clearAssignment(toolInput) {
    const tool = toolInput.trim();
    if (tool === "") throw new Error("\u5DE5\u5177\u540D\u65E0\u6548");
    return await this.serialized(async () => {
      const read = await readToolGroups(this.path);
      this.assertWritable(read);
      const document = read.document;
      if (!Object.hasOwn(document.assignments, tool)) return;
      delete document.assignments[tool];
      await writeToolGroups(this.path, document);
      this.applyRead({ document, warnings: read.warnings, writeBlocked: false, readable: true });
    });
  }
};

// src/host/config-health.ts
function keyOf(issue) {
  return `${issue.source}:${issue.kind}:${issue.owner}:${issue.name}`;
}
function sortIssues(issues) {
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const issue of issues) {
    const key = keyOf(issue);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(issue);
  }
  return out.sort((left, right) => {
    if (left.kind !== right.kind) return left.kind === "invalid" ? -1 : 1;
    if (left.source !== right.source) return left.source.localeCompare(right.source);
    if (left.owner !== right.owner) return left.owner.localeCompare(right.owner);
    return left.name.localeCompare(right.name);
  });
}
function toolGroupIssues(document, policy, tools, options) {
  const issues = [];
  const names = new Set(tools);
  for (const id of Object.keys(policy.toolGroups)) {
    if (id === DEFAULT_GROUP_ID) continue;
    if (!options.groupsReadable) {
      issues.push({
        source: "tool-group",
        kind: "unknown",
        owner: id,
        name: id,
        detail: "\u5206\u7EC4\u6587\u4EF6\u4E0D\u53EF\u8BFB\uFF0C\u6682\u65F6\u65E0\u6CD5\u5224\u65AD\u8FD9\u6761\u89C4\u5219\u662F\u5426\u4ECD\u7136\u6709\u6548"
      });
      continue;
    }
    if (!hasToolGroup(document, id)) {
      issues.push({
        source: "tool-group",
        kind: "invalid",
        owner: id,
        name: id,
        detail: `\u5206\u7EC4 ${toolGroupLabel(document, id)} \u5DF2\u4E0D\u5B58\u5728`
      });
    }
  }
  for (const [tool, group] of Object.entries(document.assignments)) {
    if (!options.groupsReadable) {
      issues.push({
        source: "tool-group",
        kind: "unknown",
        owner: group,
        name: tool,
        detail: "\u5206\u7EC4\u6587\u4EF6\u4E0D\u53EF\u8BFB\uFF0C\u6682\u65F6\u65E0\u6CD5\u5224\u65AD\u8FD9\u6761\u5206\u914D\u662F\u5426\u4ECD\u7136\u6709\u6548"
      });
      continue;
    }
    if (!hasToolGroup(document, group)) {
      issues.push({
        source: "tool-group",
        kind: "invalid",
        owner: group,
        name: tool,
        detail: "\u76EE\u6807\u5206\u7EC4\u5DF2\u4E0D\u5B58\u5728"
      });
      continue;
    }
    if (!names.has(tool)) {
      issues.push({
        source: "tool-group",
        kind: "unknown",
        owner: group,
        name: tool,
        detail: "\u5DE5\u5177\u4E0D\u5728\u5F53\u524D\u6E05\u5355\u4E2D\uFF0C\u53EF\u80FD\u662F\u9884\u8BBE\u4E13\u5C5E\u6216\u5DF2\u5378\u8F7D\uFF1B\u53EF\u6E05\u9664\u5206\u914D"
      });
    }
  }
  return sortIssues(issues);
}
function mcpIssues(policy, servers, complete) {
  const names = new Set(servers);
  const issues = [];
  for (const server of Object.keys(policy.mcp)) {
    if (complete && names.has(server)) continue;
    issues.push({
      source: "mcp",
      kind: complete ? "invalid" : "unknown",
      owner: server,
      name: server,
      detail: complete ? "MCP \u670D\u52A1\u5DF2\u4E0D\u5B58\u5728" : "MCP \u670D\u52A1\u6E05\u5355\u4E0D\u53EF\u8BFB\uFF0C\u6682\u65F6\u65E0\u6CD5\u5224\u65AD"
    });
  }
  return sortIssues(issues);
}
function skillIssues(policy, skills, complete) {
  const names = new Set(skills);
  const issues = [];
  for (const skill of Object.keys(policy.skillInjection)) {
    if (complete && names.has(skill)) continue;
    issues.push({
      source: "skill",
      kind: complete ? "invalid" : "unknown",
      owner: skill,
      name: skill,
      detail: complete ? "Skill \u5DF2\u4E0D\u5B58\u5728" : "Skill \u6E05\u5355\u4E0D\u53EF\u8BFB\uFF0C\u6682\u65F6\u65E0\u6CD5\u5224\u65AD"
    });
  }
  return sortIssues(issues);
}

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
var ISSUES_PATH = `${BASE}/issues`;
var ISSUE_STATUS_PATH = `${BASE}/issue/status`;
var ISSUE_STATUS_BATCH_PATH = `${BASE}/issue/status/batch`;
var ISSUE_SEVERITY_PATH = `${BASE}/issue/severity`;
var ISSUE_KIND_PATH = `${BASE}/issue/kind`;
var ISSUE_COUNTS_PATH = `${BASE}/issue/counts`;
var ISSUE_SETTINGS_PATH = `${BASE}/issue/settings`;
var MCP_DESCRIPTION_PATH = `${BASE}/mcp/description`;
var DESCRIPTION_SETTINGS_PATH = `${BASE}/description/settings`;
var DESCRIPTION_GENERATE_PATH = `${BASE}/description/generate`;
var MCP_SERVERS_PATH = `${BASE}/mcp/servers`;
var MCP_DIAGNOSE_PATH = `${BASE}/mcp/diagnose`;
var MCP_STATUS_LOG_PATH = `${BASE}/mcp/status-log`;
var DEV_TARGETS_PATH = `${BASE}/dev-targets`;
var DEV_TARGET_SET_PATH = `${BASE}/dev-target/set`;
var TOOL_GROUPS_PATH = `${BASE}/tool-groups`;
var TOOL_GROUP_SAVE_PATH = `${BASE}/tool-group/save`;
var TOOL_GROUP_DELETE_PATH = `${BASE}/tool-group/delete`;
var TOOL_GROUP_ASSIGN_PATH = `${BASE}/tool-group/assign`;
var CONFIG_ISSUE_DELETE_PATH = `${BASE}/config-issue/delete`;
var MAX_BODY_BYTES2 = 4e6;
function otherToolsPayload(ctx, policy, deps) {
  const collected = collectOtherTools(ctx);
  const protection = deps.protection();
  const document = deps.groups.current();
  const status = deps.groups.status();
  const tools = collected.tools.map(
    (tool) => enrichTool(tool, document, protection.config, policy.denyMode() === "restrictable")
  );
  if (!tools.some((tool) => tool.name === "run_code")) tools.push(runCodeTool(protection.config));
  const groups = buildToolGroups(
    document,
    policy.current(),
    protection.config,
    tools.map((tool) => tool.name)
  );
  const issues = toolGroupIssues(
    document,
    policy.current(),
    tools.map((tool) => tool.name),
    { groupsReadable: status.readable, toolsComplete: collected.complete }
  );
  const applyError = policy.applyError();
  return {
    tools,
    warnings: [...collected.warnings, ...status.warnings],
    complete: collected.complete,
    groups,
    assignments: { ...document.assignments },
    ...protection.status.error === void 0 ? {} : { protection: protection.status },
    issues,
    denyMode: policy.denyMode(),
    ...applyError === void 0 ? {} : { applyError }
  };
}
function assertProtectionWritable(deps) {
  const status = deps.protection().status;
  if (status.error !== void 0) throw new Error(`\u4FDD\u62A4\u914D\u7F6E\u4E0D\u53EF\u7528\uFF1A${status.error}`);
}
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
function messageOf6(error) {
  return error instanceof Error ? error.message : String(error);
}
function stringOf(body, key) {
  if (typeof body !== "object" || body === null) return void 0;
  const value = Reflect.get(body, key);
  return typeof value === "string" ? value : void 0;
}
function booleanOf(body, key) {
  if (typeof body !== "object" || body === null) return void 0;
  const value = Reflect.get(body, key);
  return typeof value === "boolean" ? value : void 0;
}
function hasField(body, key) {
  return typeof body === "object" && body !== null && Object.hasOwn(body, key);
}
function numberOf2(body, key) {
  if (typeof body !== "object" || body === null) return void 0;
  const value = Reflect.get(body, key);
  return typeof value === "number" && Number.isFinite(value) ? value : void 0;
}
function attachToolManagerRoutes(ctx, policy, devStore, deps) {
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
              sendJson2(res, 400, { ok: false, error: messageOf6(error) });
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
      const result = await listSkills(skillRegistryOf(ctx), roots);
      const complete = result.complete;
      const issues = skillIssues(
        policy.current(),
        result.skills.map((skill) => skill.name),
        complete
      );
      sendJson2(res, 200, { ok: true, ...result, complete, issues });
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
      const name = stringOf(body, "name");
      if (path === void 0 && name === void 0) {
        sendJson2(res, 400, { ok: false, error: "\u7F3A\u5C11 path / name" });
        return;
      }
      sendJson2(res, 200, {
        ok: true,
        skill: path === void 0 ? await readRuntimeSkillDocument(skillRegistryOf(ctx), name ?? "") : await readSkillDocument(skillRegistryOf(ctx), path, await allSkillRoots())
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
    register(ISSUES_PATH, async (req, res) => {
      if (!requireGet(req, res)) return;
      sendJson2(res, 200, { ok: true, ...await listIssues() });
    });
    register(ISSUE_STATUS_PATH, async (req, res) => {
      if (!requirePost(req, res)) return;
      const body = await readJson(req);
      const id = stringOf(body, "id");
      const status = stringOf(body, "status");
      if (id === void 0 || status === void 0) {
        sendJson2(res, 400, { ok: false, error: "\u7F3A\u5C11 id / status" });
        return;
      }
      const issue = await setIssueStatus(id, status);
      sendJson2(res, 200, { ok: true, issue });
    });
    register(ISSUE_STATUS_BATCH_PATH, async (req, res) => {
      if (!requirePost(req, res)) return;
      const body = await readJson(req);
      const ids = typeof body === "object" && body !== null ? Reflect.get(body, "ids") : void 0;
      const status = stringOf(body, "status");
      if (!Array.isArray(ids) || status === void 0) {
        sendJson2(res, 400, { ok: false, error: "\u7F3A\u5C11 ids / status" });
        return;
      }
      const result = await setIssueStatuses(ids, status);
      sendJson2(res, 200, { ok: true, issues: result.issues, missing: result.missing });
    });
    register(ISSUE_SEVERITY_PATH, async (req, res) => {
      if (!requirePost(req, res)) return;
      const body = await readJson(req);
      const id = stringOf(body, "id");
      const severity = stringOf(body, "severity");
      if (id === void 0 || severity === void 0) {
        sendJson2(res, 400, { ok: false, error: "\u7F3A\u5C11 id / severity" });
        return;
      }
      const issue = await setIssueSeverity(id, severity);
      sendJson2(res, 200, { ok: true, issue });
    });
    register(ISSUE_KIND_PATH, async (req, res) => {
      if (!requirePost(req, res)) return;
      const body = await readJson(req);
      const id = stringOf(body, "id");
      const kind = stringOf(body, "kind");
      if (id === void 0 || kind === void 0) {
        sendJson2(res, 400, { ok: false, error: "\u7F3A\u5C11 id / kind" });
        return;
      }
      const issue = await setIssueKind(id, kind);
      sendJson2(res, 200, { ok: true, issue });
    });
    register(ISSUE_COUNTS_PATH, async (req, res) => {
      if (!requireGet(req, res)) return;
      sendJson2(res, 200, { ok: true, counts: await countIssues() });
    });
    register(MCP_SERVERS_PATH, async (req, res) => {
      if (!requireGet(req, res)) return;
      const result = listMcpServers(ctx);
      const document = deps.groups.current();
      const servers = result.servers.map((server) => {
        const description = mcpDescriptionOf(document, server.name);
        return description === void 0 ? server : { ...server, description };
      });
      const issues = mcpIssues(
        policy.current(),
        result.servers.map((server) => server.name),
        result.complete
      );
      sendJson2(res, 200, { ok: true, ...result, servers, issues });
    });
    register(MCP_DESCRIPTION_PATH, async (req, res) => {
      if (!requirePost(req, res)) return;
      const body = await readJson(req);
      const name = stringOf(body, "name");
      const description = stringOf(body, "description");
      if (name === void 0 || description === void 0) {
        sendJson2(res, 400, { ok: false, error: "\u7F3A\u5C11 name / description" });
        return;
      }
      const saved = await deps.groups.saveMcpDescription(name, description);
      sendJson2(res, 200, { ok: true, ...saved === void 0 ? {} : { description: saved } });
    });
    register(MCP_DIAGNOSE_PATH, async (req, res) => {
      if (!requirePost(req, res)) return;
      const body = await readJson(req);
      const name = stringOf(body, "name");
      if (name === void 0) {
        sendJson2(res, 400, { ok: false, error: "\u7F3A\u5C11 name" });
        return;
      }
      const windowMs = numberOf2(body, "windowMs");
      if (windowMs !== void 0 && (windowMs < 0 || windowMs > MAX_DIAGNOSE_WINDOW_MS * 4)) {
        sendJson2(res, 400, { ok: false, error: "windowMs \u8D85\u51FA\u8303\u56F4" });
        return;
      }
      sendJson2(res, 200, { ok: true, result: await diagnoseMcpServer(ctx, name, { windowMs }) });
    });
    register(MCP_STATUS_LOG_PATH, async (req, res) => {
      if (!requireGet(req, res)) return;
      sendJson2(res, 200, { ok: true, servers: deps.statusLog?.read() ?? {} });
    });
    register(DEV_TARGETS_PATH, async (req, res) => {
      if (!requireGet(req, res)) return;
      sendJson2(res, 200, { ok: true, ...devStore.list() });
    });
    register(DEV_TARGET_SET_PATH, async (req, res) => {
      if (!requirePost(req, res)) return;
      const body = await readJson(req);
      const kind = stringOf(body, "kind");
      const name = stringOf(body, "name");
      const enabled = typeof body === "object" && body !== null ? Reflect.get(body, "enabled") : void 0;
      if (kind === void 0 || name === void 0 || typeof enabled !== "boolean") {
        sendJson2(res, 400, { ok: false, error: "\u7F3A\u5C11 kind / name / enabled" });
        return;
      }
      const protection = deps.protection();
      if (protection.status.error !== void 0) throw new Error(`\u4FDD\u62A4\u914D\u7F6E\u4E0D\u53EF\u7528\uFF1A${protection.status.error}`);
      if (kind === "tool-group") {
        if (!hasToolGroup(deps.groups.current(), name)) throw new Error("\u5206\u7EC4\u4E0D\u5B58\u5728");
        const locked = name === "default" || protection.config?.groups[name]?.locked.includes("groupTest") === true;
        if (locked) throw new Error("\u8BE5\u5206\u7EC4\u53D7\u4FDD\u62A4\uFF0C\u4E0D\u80FD\u5F00\u542F\u7EC4\u7EA7\u6D4B\u8BD5\u6A21\u5F0F");
      }
      if (kind === "tool") {
        const locked = protection.config?.tools[name]?.locked ?? [];
        if (name === "run_code" || locked.includes("toolTest")) {
          throw new Error("\u8BE5\u5DE5\u5177\u53D7\u4FDD\u62A4\uFF0C\u4E0D\u80FD\u5F00\u542F\u6D4B\u8BD5\u6A21\u5F0F");
        }
      }
      const result = await devStore.set(kind, name, enabled);
      sendJson2(res, 200, { ok: true, ...result });
    });
    register(ISSUE_SETTINGS_PATH, async (req, res) => {
      if (req.method === "GET") {
        const read = await readIssueSettings();
        sendJson2(res, 200, {
          ok: true,
          promptTemplate: read.settings.promptTemplate,
          defaultTemplate: DEFAULT_ISSUE_PROMPT_TEMPLATE,
          allowMcpDelete: read.settings.allowMcpDelete,
          warnings: read.warnings,
          ...read.writeBlocked ? { writeBlocked: true } : {}
        });
        return;
      }
      if (!requirePost(req, res)) return;
      const body = await readJson(req);
      const promptTemplate = stringOf(body, "promptTemplate");
      const allowMcpDelete = booleanOf(body, "allowMcpDelete");
      if (hasField(body, "promptTemplate") && promptTemplate === void 0) {
        sendJson2(res, 400, { ok: false, error: "promptTemplate \u5FC5\u987B\u662F\u5B57\u7B26\u4E32" });
        return;
      }
      if (hasField(body, "allowMcpDelete") && allowMcpDelete === void 0) {
        sendJson2(res, 400, { ok: false, error: "allowMcpDelete \u5FC5\u987B\u662F\u5E03\u5C14\u503C" });
        return;
      }
      if (promptTemplate === void 0 && allowMcpDelete === void 0) {
        sendJson2(res, 400, { ok: false, error: "\u7F3A\u5C11 promptTemplate \u6216 allowMcpDelete" });
        return;
      }
      const settings = await updateIssueSettings({
        ...promptTemplate === void 0 ? {} : { promptTemplate },
        ...allowMcpDelete === void 0 ? {} : { allowMcpDelete }
      });
      sendJson2(res, 200, {
        ok: true,
        promptTemplate: settings.promptTemplate,
        allowMcpDelete: settings.allowMcpDelete
      });
    });
    register(DESCRIPTION_SETTINGS_PATH, async (req, res) => {
      if (req.method === "GET") {
        const read = await readDescriptionSettings();
        sendJson2(res, 200, {
          ok: true,
          promptTemplate: read.settings.promptTemplate,
          defaultTemplate: DEFAULT_DESCRIPTION_PROMPT_TEMPLATE,
          warnings: read.warnings,
          ...read.writeBlocked ? { writeBlocked: true } : {}
        });
        return;
      }
      if (!requirePost(req, res)) return;
      const body = await readJson(req);
      const promptTemplate = stringOf(body, "promptTemplate");
      if (promptTemplate === void 0) {
        sendJson2(res, 400, { ok: false, error: "\u7F3A\u5C11 promptTemplate" });
        return;
      }
      const settings = await saveDescriptionSettings(promptTemplate);
      sendJson2(res, 200, { ok: true, promptTemplate: settings.promptTemplate });
    });
    register(DESCRIPTION_GENERATE_PATH, async (req, res) => {
      if (!requirePost(req, res)) return;
      const body = await readJson(req);
      const kind = stringOf(body, "kind");
      const id = stringOf(body, "id")?.trim();
      if (kind !== "tool-group" && kind !== "mcp" || id === void 0 || id === "") {
        sendJson2(res, 400, { ok: false, error: "\u7F3A\u5C11 kind / id" });
        return;
      }
      let targetName;
      let toolLines;
      if (kind === "mcp") {
        if (!MCP_SERVER_NAME.test(id)) throw new Error("MCP \u670D\u52A1\u540D\u65E0\u6548");
        targetName = id;
        toolLines = mcpServerTools(ctx, id).map((tool) => ({ name: tool.name, description: tool.description }));
      } else {
        if (!hasToolGroup(deps.groups.current(), id)) throw new Error("\u5206\u7EC4\u4E0D\u5B58\u5728");
        targetName = id === "default" ? "\u9ED8\u8BA4\u5206\u7EC4" : groupNameOf(deps.groups.current(), id) ?? "\u9ED8\u8BA4\u5206\u7EC4";
        toolLines = otherToolsPayload(ctx, policy, deps).tools.filter((tool) => tool.group === id).map((tool) => ({ name: tool.name, description: tool.description }));
      }
      if (toolLines.length === 0) throw new Error("\u8BE5\u76EE\u6807\u4E0B\u6CA1\u6709\u53EF\u7528\u5DE5\u5177\uFF0C\u65E0\u6CD5\u751F\u6210\u63CF\u8FF0");
      const settings = await readDescriptionSettings();
      const prompt = renderDescriptionPrompt(settings.settings.promptTemplate, { name: targetName, tools: toolLines });
      const controller = new AbortController();
      res.on("close", () => {
        if (!res.writableEnded) controller.abort();
      });
      const result = await generateDescription(ctx, prompt, { signal: controller.signal });
      sendJson2(res, 200, { ok: true, text: result.text, truncated: result.truncated });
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
        const applyError = policy.applyError();
        const protection = deps.protection().status;
        sendJson2(res, 200, {
          ok: true,
          policy: policy.current(),
          ...Object.keys(status).length === 0 ? {} : { status },
          ...applyError === void 0 ? {} : { applyError },
          ...protection.error === void 0 ? {} : { protection }
        });
        return;
      }
      if (req.method !== "PUT") {
        res.statusCode = 405;
        res.setHeader("allow", "GET, PUT");
        res.end();
        return;
      }
      assertProtectionWritable(deps);
      const body = await readJson(req);
      if (typeof body !== "object" || body === null) {
        sendJson2(res, 400, { ok: false, error: "\u8BF7\u6C42\u4F53\u65E0\u6548" });
        return;
      }
      sendJson2(res, 200, { ok: true, policy: await policy.save(Reflect.get(body, "policy")) });
    });
    register(MCP_TOOLS_PATH, async (req, res) => {
      if (!requireGet(req, res)) return;
      sendJson2(res, 200, { ok: true, ...groupMcpTools(toolDefinitions(ctx.get("tools"))) });
    });
    register(OTHER_TOOLS_PATH, async (req, res) => {
      if (!requireGet(req, res)) return;
      sendJson2(res, 200, { ok: true, ...otherToolsPayload(ctx, policy, deps) });
    });
    register(TOOL_GROUPS_PATH, async (req, res) => {
      if (!requireGet(req, res)) return;
      const payload = otherToolsPayload(ctx, policy, deps);
      sendJson2(res, 200, {
        ok: true,
        groups: payload.groups,
        assignments: payload.assignments,
        ...payload.protection === void 0 ? {} : { protection: payload.protection },
        issues: payload.issues,
        warnings: payload.warnings,
        denyMode: payload.denyMode
      });
    });
    register(TOOL_GROUP_SAVE_PATH, async (req, res) => {
      if (!requirePost(req, res)) return;
      assertProtectionWritable(deps);
      const body = await readJson(req);
      const name = stringOf(body, "name");
      const id = stringOf(body, "id");
      const description = stringOf(body, "description");
      if (id === void 0) {
        if (name === void 0) {
          sendJson2(res, 400, { ok: false, error: "\u7F3A\u5C11 name" });
          return;
        }
        await deps.groups.createGroup(name, description);
      } else {
        if (name === void 0 && description === void 0) {
          sendJson2(res, 400, { ok: false, error: "\u7F3A\u5C11 name \u6216 description" });
          return;
        }
        await deps.groups.saveGroup(id, {
          ...name === void 0 ? {} : { name },
          ...description === void 0 ? {} : { description }
        });
      }
      policy.reapply();
      sendJson2(res, 200, { ok: true, ...otherToolsPayload(ctx, policy, deps) });
    });
    register(TOOL_GROUP_DELETE_PATH, async (req, res) => {
      if (!requirePost(req, res)) return;
      assertProtectionWritable(deps);
      const body = await readJson(req);
      const id = stringOf(body, "id");
      if (id === void 0) {
        sendJson2(res, 400, { ok: false, error: "\u7F3A\u5C11 id" });
        return;
      }
      await deps.groups.deleteGroup(id);
      const next = { ...policy.current(), toolGroups: { ...policy.current().toolGroups } };
      if (Object.hasOwn(next.toolGroups, id)) {
        delete next.toolGroups[id];
        await policy.save(next);
      } else {
        policy.reapply();
      }
      if (devStore.list().targets.some((target) => target.kind === "tool-group" && target.name === id)) {
        try {
          await devStore.set("tool-group", id, false);
        } catch {
        }
      }
      sendJson2(res, 200, { ok: true, ...otherToolsPayload(ctx, policy, deps) });
    });
    register(TOOL_GROUP_ASSIGN_PATH, async (req, res) => {
      if (!requirePost(req, res)) return;
      assertProtectionWritable(deps);
      const body = await readJson(req);
      const tool = stringOf(body, "tool");
      const rawTools = typeof body === "object" && body !== null ? Reflect.get(body, "tools") : void 0;
      const tools = Array.isArray(rawTools) ? rawTools.filter((entry) => typeof entry === "string") : tool === void 0 ? [] : [tool];
      const group = stringOf(body, "group");
      if (tools.length === 0 || group === void 0) {
        sendJson2(res, 400, { ok: false, error: "\u7F3A\u5C11 tool(s) / group" });
        return;
      }
      const known = new Set(collectOtherTools(ctx).tools.map((entry) => entry.name));
      await deps.groups.assignTools(tools.slice(0, 200), group, known);
      policy.reapply();
      sendJson2(res, 200, { ok: true, ...otherToolsPayload(ctx, policy, deps) });
    });
    register(CONFIG_ISSUE_DELETE_PATH, async (req, res) => {
      if (!requirePost(req, res)) return;
      assertProtectionWritable(deps);
      const body = await readJson(req);
      const source = stringOf(body, "source");
      const rawItems = typeof body === "object" && body !== null ? Reflect.get(body, "items") : void 0;
      if (source !== "mcp" && source !== "skill" && source !== "tool-group" || !Array.isArray(rawItems)) {
        sendJson2(res, 400, { ok: false, error: "\u7F3A\u5C11 source / items" });
        return;
      }
      const items = rawItems.filter((item) => typeof item === "object" && item !== null).slice(0, 200);
      const payload = otherToolsPayload(ctx, policy, deps);
      const next = {
        ...policy.current(),
        mcp: { ...policy.current().mcp },
        skillInjection: { ...policy.current().skillInjection },
        toolGroups: { ...policy.current().toolGroups }
      };
      let deleted = 0;
      let skipped = 0;
      let policyChanged = false;
      for (const item of items) {
        const owner = typeof item["owner"] === "string" ? item["owner"] : void 0;
        const name = typeof item["name"] === "string" ? item["name"] : void 0;
        if (owner === void 0 || name === void 0) {
          skipped++;
          continue;
        }
        const issue = payload.issues.find(
          (candidate) => candidate.source === source && candidate.owner === owner && candidate.name === name
        );
        if (issue === void 0) {
          skipped++;
          continue;
        }
        if (source === "tool-group") {
          if (issue.owner === issue.name) {
            if (issue.kind !== "invalid") {
              skipped++;
              continue;
            }
            delete next.toolGroups[issue.owner];
            policyChanged = true;
            deleted++;
          } else {
            await deps.groups.clearAssignment(issue.name);
            deleted++;
          }
          continue;
        }
        if (issue.kind !== "invalid") {
          skipped++;
          continue;
        }
        if (source === "mcp") {
          delete next.mcp[issue.owner];
          policyChanged = true;
          deleted++;
        } else {
          delete next.skillInjection[issue.owner];
          policyChanged = true;
          deleted++;
        }
      }
      if (policyChanged) await policy.save(next);
      else policy.reapply();
      sendJson2(res, 200, { ok: true, deleted, skipped });
    });
  });
}

// src/host/session-call-context.ts
var SessionCallContext = class {
  active;
  queue = Promise.resolve();
  /** The session id recorded for the in-flight management call, if any. */
  current() {
    return this.active;
  }
  /** Serialize one call and hold its session while the nested call runs. */
  async run(sessionId, task) {
    let release;
    const turn = new Promise((resolve) => {
      release = resolve;
    });
    const previous = this.queue;
    this.queue = turn;
    await previous;
    const prior = this.active;
    this.active = sessionId;
    try {
      return await task();
    } finally {
      this.active = prior;
      release();
    }
  }
};
function attachSessionCallContext(ctx, context, toolName) {
  const listener = async (execRaw, nextRaw) => {
    const next = nextRaw;
    const exec = execRaw;
    const expected = toolName();
    if (typeof exec?.name !== "string" || expected === void 0 || exec.name !== expected) {
      return await next();
    }
    const sessionId = typeof exec.agent?.id === "string" ? exec.agent.id : void 0;
    if (sessionId === void 0) return await next();
    return await context.run(sessionId, async () => await next());
  };
  ctx.effect(
    () => ctx.on("tools/execute", listener),
    "dsh-tool-manage: session call context"
  );
}

// src/host/session-store.ts
import { readdirSync, readFileSync as readFileSync3, renameSync as renameSync3 } from "fs";
import { mkdir as mkdir9, rename as rename7, unlink as unlink2, writeFile as writeFile9 } from "fs/promises";
import { homedir as homedir12 } from "os";
import { dirname as dirname10, join as join4 } from "path";
var SUFFIX = ".json";
function sessionsDir(environment = process.env, home = homedir12()) {
  return join4(stateDir(environment, home), "sessions");
}
function sessionStatePath(sessionId, environment = process.env, home = homedir12()) {
  return join4(sessionsDir(environment, home), `${encodeURIComponent(sessionId)}${SUFFIX}`);
}
function isNotFound3(error) {
  return typeof error === "object" && error !== null && Reflect.get(error, "code") === "ENOENT";
}
function messageOf7(error) {
  return error instanceof Error ? error.message : String(error);
}
function cloneState(state) {
  return {
    version: 1,
    unlockedGroups: [...state.unlockedGroups],
    unlockedTools: [...state.unlockedTools]
  };
}
var SessionVisibilityStore = class {
  constructor(dir = sessionsDir(), logger) {
    this.dir = dir;
    this.logger = logger;
  }
  dir;
  logger;
  states = /* @__PURE__ */ new Map();
  blocked = /* @__PURE__ */ new Set();
  queue = Promise.resolve();
  filePath(sessionId) {
    return join4(this.dir, `${encodeURIComponent(sessionId)}${SUFFIX}`);
  }
  /** Load the startup snapshot synchronously. */
  loadSync() {
    let entries;
    try {
      entries = readdirSync(this.dir);
    } catch (error) {
      if (!isNotFound3(error))
        this.logger?.warn(`dsh-tool-manage: could not read session state directory: ${messageOf7(error)}`);
      return;
    }
    for (const entry of entries) {
      if (!entry.endsWith(SUFFIX)) continue;
      const encoded = entry.slice(0, -SUFFIX.length);
      let sessionId;
      try {
        sessionId = decodeURIComponent(encoded);
      } catch {
        this.logger?.warn(`dsh-tool-manage: ignored session file with invalid name: ${entry}`);
        continue;
      }
      if (sessionId === "") continue;
      const path = join4(this.dir, entry);
      let text;
      try {
        text = readFileSync3(path, "utf8");
      } catch (error) {
        if (!isNotFound3(error)) {
          this.blocked.add(sessionId);
          this.logger?.warn(`dsh-tool-manage: could not read session state ${path}: ${messageOf7(error)}`);
        }
        continue;
      }
      try {
        const state = normalizeSessionVisibilityState(JSON.parse(text));
        this.states.set(sessionId, state);
      } catch (error) {
        this.quarantineSync(sessionId, path, error);
      }
    }
  }
  quarantineSync(sessionId, path, error) {
    this.states.delete(sessionId);
    const reason = messageOf7(error);
    const backup = `${path}.corrupt-${String(Date.now())}`;
    try {
      renameSync3(path, backup);
      this.logger?.warn(`dsh-tool-manage: session state ${path} was unreadable (${reason}); moved to ${backup}`);
    } catch (renameError) {
      if (isNotFound3(renameError)) return;
      this.blocked.add(sessionId);
      this.logger?.warn(
        `dsh-tool-manage: session state ${path} was unreadable (${reason}); could not move it aside (${messageOf7(renameError)}), writes disabled`
      );
    }
  }
  /** The in-memory state for one session; never returned by reference. */
  state(sessionId) {
    const state = this.states.get(sessionId);
    return state === void 0 ? emptySessionVisibilityState() : cloneState(state);
  }
  /** Replace one session's state after a successful write. */
  async set(sessionId, state) {
    if (this.blocked.has(sessionId)) throw new Error(`\u4F1A\u8BDD\u72B6\u6001\u6587\u4EF6\u635F\u574F\u4E14\u65E0\u6CD5\u9694\u79BB\uFF1A${sessionId}`);
    const next = cloneState(state);
    const run = this.queue.then(async () => {
      const path = this.filePath(sessionId);
      await mkdir9(dirname10(path), { recursive: true, mode: 448 });
      const temporary = `${path}.${String(process.pid)}.${Math.random().toString(36).slice(2)}.tmp`;
      await writeFile9(temporary, `${JSON.stringify(next, null, 2)}
`, { encoding: "utf8", mode: 384 });
      await rename7(temporary, path);
      this.states.set(sessionId, next);
    });
    this.queue = run.catch(() => void 0);
    await run;
  }
  /** Remove sidecars whose session no longer exists; returns removed session ids. */
  async reconcile(existing) {
    let entries;
    try {
      entries = readdirSync(this.dir);
    } catch (error) {
      if (isNotFound3(error)) return [];
      throw error;
    }
    const removed = [];
    for (const entry of entries) {
      if (!entry.endsWith(SUFFIX)) continue;
      const encoded = entry.slice(0, -SUFFIX.length);
      let sessionId;
      try {
        sessionId = decodeURIComponent(encoded);
      } catch {
        continue;
      }
      if (sessionId === "" || existing.has(sessionId)) continue;
      const path = join4(this.dir, entry);
      try {
        await unlink2(path);
      } catch (error) {
        if (!isNotFound3(error)) {
          this.logger?.warn(`dsh-tool-manage: could not remove orphan session state ${path}: ${messageOf7(error)}`);
          continue;
        }
      }
      this.states.delete(sessionId);
      this.blocked.delete(sessionId);
      removed.push(sessionId);
    }
    return removed;
  }
};

// src/host/session-visibility.ts
var MAX_PROMPT_GROUP_TOOLS = 12;
var MAX_PROMPT_TEXT = 4e3;
var MAX_COMPACT_DESCRIPTION = 200;
var MAX_TOOL_LOOKUP = 20;
function truncateDescription(text, max = MAX_COMPACT_DESCRIPTION) {
  const chars = Array.from(text);
  if (chars.length <= max) return { text, truncated: false };
  return { text: `${chars.slice(0, Math.max(0, max - 1)).join("")}\u2026`, truncated: true };
}
function codePointLength(text) {
  return Array.from(text).length;
}
var SessionVisibilityService = class {
  constructor(host, policy, groups, store, options) {
    this.host = host;
    this.policy = policy;
    this.groups = groups;
    this.store = store;
    this.options = options;
  }
  host;
  policy;
  groups;
  store;
  options;
  /** The state read by the deny compiler and tool actions. */
  stateOf(sessionId) {
    return this.store.state(sessionId);
  }
  /** One Agent's preset with the same projection-first fallback as the policy controller. */
  presetFor(agent) {
    if (agent !== void 0) {
      try {
        const presets = this.host.get("agentPresets");
        const selected = presets?.presetForSession?.(agent.session);
        if (typeof selected === "string" && selected !== "") return selected;
      } catch {
      }
      const header = agent.session?.header?.agentPreset;
      if (typeof header === "string" && header !== "") return header;
    }
    try {
      const presets = this.host.get("agentPresets");
      return presets?.defaultId;
    } catch {
      return void 0;
    }
  }
  /** The live Agent for a session, when one is still registered. */
  liveAgent(sessionId) {
    try {
      const agents = this.host.get("agents");
      const direct = agents?.get?.(sessionId);
      if (direct !== void 0) return direct;
      return agents?.list?.().find((candidate) => candidate?.id === sessionId);
    } catch {
      return void 0;
    }
  }
  /** Server names this Host currently knows about, used to resolve MCP public names. */
  knownMcpServers() {
    const names = new Set(Object.keys(this.policy.current().mcp));
    try {
      for (const name of configuredMcpServerNames(this.host)) names.add(name);
    } catch {
    }
    return [...names];
  }
  /**
   * All tools with their effective group. Non-MCP tools come from the
   * collector; MCP tools come from the global registry plus the observed
   * catalog, which retains metadata after an Agent's mask hides them.
   */
  inventory() {
    const knownServers = this.knownMcpServers();
    const map = /* @__PURE__ */ new Map();
    const add = (name, description, parameters, mcp) => {
      if (name === "run_code" || map.has(name)) return;
      if (mcp) {
        if (!name.startsWith(MCP_TOOL_PREFIX)) return;
        const server = resolveMcpServer(name, knownServers);
        if (server === void 0) return;
        map.set(name, { name, description, parameters, group: mcpGroupId(server) });
        return;
      }
      map.set(name, {
        name,
        description,
        parameters,
        group: this.options.groupOf(name) ?? DEFAULT_GROUP_ID
      });
    };
    const collected = collectOtherTools(this.host);
    for (const tool of collected.tools) add(tool.name, tool.description, tool.parameters, false);
    try {
      for (const tool of toolDefinitions(this.host.get("tools"))) {
        add(tool.name, tool.description, tool.parameters, tool.name.startsWith(MCP_TOOL_PREFIX));
      }
    } catch {
    }
    try {
      for (const tool of this.options.observedTools?.() ?? []) {
        add(tool.name, tool.description, tool.parameters, tool.name.startsWith(MCP_TOOL_PREFIX));
      }
    } catch {
    }
    return [...map.values()];
  }
  /**
   * Names the Agent can actually see or hide. When the registry does not expose
   * per-Agent restrictable names, treat every collected inventory name as
   * available (the same global fallback the deny compiler uses).
   */
  availableFor(agent) {
    const tools = agent?.ctx?.tools;
    if (tools === void 0) return void 0;
    try {
      const restrictable = restrictableToolNames(tools, agent);
      if (restrictable === void 0) return void 0;
      const names = new Set(restrictable);
      for (const definition of toolDefinitions(tools, agent)) names.add(definition.name);
      return names;
    } catch {
      return void 0;
    }
  }
  deniedFor(sessionId, agent, names) {
    const knownServers = this.knownMcpServers();
    const denied = compileToolDeny(this.policy.current(), this.presetFor(agent), names, {
      groupOf: this.options.groupOf,
      protection: this.options.protection(),
      session: this.store.state(sessionId),
      mcpServerOf: (name) => resolveMcpServer(name, knownServers)
    });
    return new Set(denied);
  }
  groupRows(sessionId, agent, inventory) {
    const document = this.groups.current();
    const available = this.availableFor(agent);
    const state = this.store.state(sessionId);
    const membersOf = (id) => inventory.filter((tool) => tool.group === id && (available === void 0 || available.has(tool.name))).map((tool) => tool.name).sort((left, right) => left.localeCompare(right));
    const rows = [];
    const defaultDescription = groupDescriptionOf(document, DEFAULT_GROUP_ID);
    rows.push({
      id: DEFAULT_GROUP_ID,
      name: DEFAULT_GROUP_ID,
      ...defaultDescription === void 0 ? {} : { description: defaultDescription },
      builtin: true,
      members: membersOf(DEFAULT_GROUP_ID),
      unlocked: state.unlockedGroups.includes(DEFAULT_GROUP_ID)
    });
    const custom = Object.entries(document.groups).sort((left, right) => left[1].name.localeCompare(right[1].name));
    for (const [id, record] of custom) {
      rows.push({
        id,
        name: record.name,
        ...record.description === void 0 ? {} : { description: record.description },
        builtin: false,
        members: membersOf(id),
        unlocked: state.unlockedGroups.includes(id)
      });
    }
    const mcpMembers = /* @__PURE__ */ new Map();
    for (const tool of inventory) {
      if (!isMcpGroupId(tool.group)) continue;
      const members = mcpMembers.get(tool.group) ?? [];
      if (available === void 0 || available.has(tool.name)) members.push(tool.name);
      mcpMembers.set(tool.group, members);
    }
    for (const [id, members] of [...mcpMembers.entries()].sort((left, right) => left[0].localeCompare(right[0]))) {
      const server = id.slice(MCP_GROUP_PREFIX.length);
      const description = mcpDescriptionOf(document, server);
      rows.push({
        id,
        name: server,
        ...description === void 0 ? {} : { description },
        builtin: false,
        members: members.sort((left, right) => left.localeCompare(right)),
        unlocked: state.unlockedGroups.includes(id)
      });
    }
    return rows;
  }
  isNeverProtected(tool, group) {
    const protection = this.options.protection();
    if (protection?.tools[tool]?.injection === "never") return true;
    return protection?.groups[group]?.injection === "never";
  }
  cleanState(sessionId, state) {
    const document = this.groups.current();
    const inventory = this.inventory();
    const validGroups = /* @__PURE__ */ new Set([DEFAULT_GROUP_ID, ...Object.keys(document.groups)]);
    for (const tool of inventory) {
      if (isMcpGroupId(tool.group)) validGroups.add(tool.group);
    }
    const validTools = new Set(inventory.map((tool) => tool.name));
    const unlockedGroups = [...new Set(state.unlockedGroups)].filter((id) => validGroups.has(id)).sort();
    const unlockedTools = [...new Set(state.unlockedTools)].filter((name) => validTools.has(name)).sort();
    if (unlockedGroups.length > MAX_SESSION_TOOL_ENTRIES || unlockedTools.length > MAX_SESSION_TOOL_ENTRIES) {
      throw new ToolError("limit", `\u6BCF\u4E2A\u4F1A\u8BDD\u6700\u591A\u89E3\u9501 ${String(MAX_SESSION_TOOL_ENTRIES)} \u4E2A\u7EC4\u548C\u5DE5\u5177`);
    }
    return { version: 1, unlockedGroups, unlockedTools };
  }
  async persist(sessionId, state) {
    try {
      await this.store.set(sessionId, state);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new ToolError("read_only", message);
    }
    this.policy.reapply();
  }
  /** List all tool groups with their current session unlock flag. */
  list(sessionId, agent) {
    const resolvedAgent = agent ?? this.liveAgent(sessionId);
    const inventory = this.inventory();
    const state = this.store.state(sessionId);
    return this.groupRows(sessionId, resolvedAgent, inventory).map((row) => ({
      id: row.id,
      name: row.name,
      ...row.description === void 0 ? {} : { description: row.description },
      toolCount: row.members.length,
      unlocked: state.unlockedGroups.includes(row.id)
    }));
  }
  /** Query one group: visible tools are names only, hidden tools carry compact descriptions. */
  groupTools(sessionId, groupId, agent) {
    const resolvedAgent = agent ?? this.liveAgent(sessionId);
    const inventory = this.inventory();
    const row = this.groupRows(sessionId, resolvedAgent, inventory).find((candidate) => candidate.id === groupId);
    if (row === void 0) throw new ToolError("not_found", `unknown tool group "${groupId}"`);
    const byName = new Map(inventory.map((tool) => [tool.name, tool]));
    const denied = this.deniedFor(
      sessionId,
      resolvedAgent,
      inventory.map((tool) => tool.name)
    );
    const visible = row.members.filter((name) => !denied.has(name)).map((name) => ({ name }));
    const hidden = row.members.filter((name) => denied.has(name)).map((name) => {
      const description = byName.get(name)?.description ?? "";
      const truncated = truncateDescription(description);
      return {
        name,
        description: truncated.text,
        ...truncated.truncated ? { descriptionTruncated: true } : {}
      };
    });
    return {
      groupId: row.id,
      name: row.name,
      ...row.description === void 0 ? {} : { description: row.description },
      unlocked: row.unlocked,
      visible,
      hidden
    };
  }
  /** Query full metadata for a batch of tools; unknown names go to `missing`. */
  tools(sessionId, names, agent) {
    if (names.length > MAX_TOOL_LOOKUP) {
      throw new ToolError("invalid_argument", `names may contain at most ${String(MAX_TOOL_LOOKUP)} tools`);
    }
    const resolvedAgent = agent ?? this.liveAgent(sessionId);
    const inventory = this.inventory();
    const byName = new Map(inventory.map((tool) => [tool.name, tool]));
    const available = this.availableFor(resolvedAgent);
    const denied = this.deniedFor(
      sessionId,
      resolvedAgent,
      inventory.map((tool) => tool.name)
    );
    const seen = /* @__PURE__ */ new Set();
    const tools = [];
    const missing = [];
    for (const rawName of names) {
      const name = rawName.trim();
      if (name === "" || seen.has(name)) continue;
      seen.add(name);
      const record = byName.get(name);
      if (record === void 0) {
        missing.push(name);
        continue;
      }
      const visible = (available === void 0 || available.has(name)) && !denied.has(name);
      tools.push({
        name: record.name,
        description: record.description,
        parameters: record.parameters,
        group: record.group,
        visible
      });
    }
    return { tools, missing };
  }
  /** Unlock one tool group or MCP server group for this session. */
  async unlockGroup(sessionId, groupIdInput, agent) {
    const groupId = groupIdInput.trim();
    if (this.options.protection() === void 0) {
      throw new ToolError("read_only", "\u4FDD\u62A4\u914D\u7F6E\u4E0D\u53EF\u7528\uFF0C\u4E0D\u80FD\u5199\u5165\u4F1A\u8BDD\u89E3\u9501");
    }
    const inventory = this.inventory();
    const row = this.groupRows(sessionId, agent ?? this.liveAgent(sessionId), inventory).find(
      (candidate) => candidate.id === groupId
    );
    if (row === void 0) throw new ToolError("not_found", `unknown tool group "${groupId}"`);
    if (this.options.protection()?.groups[groupId]?.injection === "never") {
      throw new ToolError("protected", `\u5DE5\u5177\u7EC4 "${groupId}" \u53D7\u4FDD\u62A4\uFF0C\u4E0D\u80FD\u89E3\u9501`);
    }
    const current = this.store.state(sessionId);
    const next = this.cleanState(sessionId, {
      version: 1,
      unlockedGroups: [...current.unlockedGroups, groupId],
      unlockedTools: current.unlockedTools
    });
    await this.persist(sessionId, next);
    return { groupId, unlockedGroups: next.unlockedGroups };
  }
  /** Unlock one tool (including a single MCP tool) for this session. */
  async unlockTool(sessionId, toolInput) {
    const tool = toolInput.trim();
    if (this.options.protection() === void 0) {
      throw new ToolError("read_only", "\u4FDD\u62A4\u914D\u7F6E\u4E0D\u53EF\u7528\uFF0C\u4E0D\u80FD\u5199\u5165\u4F1A\u8BDD\u89E3\u9501");
    }
    const record = this.inventory().find((candidate) => candidate.name === tool);
    if (record === void 0) throw new ToolError("not_found", `unknown tool "${tool}"`);
    if (this.isNeverProtected(tool, record.group)) {
      throw new ToolError("protected", `\u5DE5\u5177 "${tool}" \u53D7\u4FDD\u62A4\uFF0C\u4E0D\u80FD\u89E3\u9501`);
    }
    const current = this.store.state(sessionId);
    const next = this.cleanState(sessionId, {
      version: 1,
      unlockedGroups: current.unlockedGroups,
      unlockedTools: [...current.unlockedTools, tool]
    });
    await this.persist(sessionId, next);
    return { tool, unlockedTools: next.unlockedTools };
  }
  /** Build the dynamic system-prompt context: only hidden, unlockable groups. */
  promptText(agent) {
    const sessionId = agent?.id;
    if (sessionId === void 0) return "";
    if (this.options.protection() === void 0) return "";
    const toolName = sessionVisibilityPublicName();
    if (toolName === void 0) return "";
    const inventory = this.inventory();
    const byName = new Map(inventory.map((tool) => [tool.name, tool]));
    const rows = this.groupRows(sessionId, agent, inventory);
    const denied = this.deniedFor(
      sessionId,
      agent,
      inventory.map((tool) => tool.name)
    );
    const hiddenGroups = rows.map((row) => ({
      row,
      tools: row.members.filter((name) => denied.has(name) && !this.isNeverProtected(name, row.id)).map((name) => ({ name, description: byName.get(name)?.description ?? "" }))
    })).filter((entry) => entry.tools.length > 0);
    if (hiddenGroups.length === 0) return "";
    const header = `## \u5F53\u524D\u4F1A\u8BDD\u9690\u85CF\u7684\u5DE5\u5177\u7EC4
\u5F53\u524D\u6709 ${String(hiddenGroups.length)} \u4E2A\u9690\u85CF\u5DE5\u5177\u7EC4\u53EF\u901A\u8FC7 ${toolName} \u4E34\u65F6\u89E3\u9501\uFF08\u4EC5\u5BF9\u672C\u4F1A\u8BDD\u6709\u6548\uFF09\u3002\u4F7F\u7528 ${toolName} \u7684 group_tools \u67E5\u8BE2\u7EC4\u5185\u5DE5\u5177\uFF0Cunlock_group \u6216 unlock_tool \u89E3\u9501\uFF1B\u5DF2\u53EF\u89C1\u7684\u7EC4\u4E0D\u4F1A\u5217\u5728\u8FD9\u91CC\u3002`;
    const blocks = [header];
    let shownGroups = 0;
    for (const entry of hiddenGroups) {
      const { row, tools } = entry;
      const description = row.description === void 0 ? "" : truncateDescription(row.description).text;
      const lines = [
        `- ${row.name}${row.name === row.id ? "" : `\uFF08${row.id}\uFF09`}${description === "" ? "" : `\uFF1A${description}`}`,
        "  \u9690\u85CF\u5DE5\u5177\uFF1A"
      ];
      for (const tool of tools.slice(0, MAX_PROMPT_GROUP_TOOLS)) {
        const toolDescription = truncateDescription(tool.description).text;
        lines.push(`  - ${tool.name}${toolDescription === "" ? "" : `\uFF1A${toolDescription}`}`);
      }
      if (tools.length > MAX_PROMPT_GROUP_TOOLS) {
        lines.push(
          `  \u53E6\u6709 ${String(tools.length - MAX_PROMPT_GROUP_TOOLS)} \u4E2A\u9690\u85CF\u5DE5\u5177\u672A\u5217\u51FA\uFF0C\u53EF\u4F7F\u7528 ${toolName} \u7684 group_tools \u67E5\u8BE2\u3002`
        );
      }
      const block = lines.join("\n");
      const candidate = [...blocks, block].join("\n");
      if (codePointLength(candidate) > MAX_PROMPT_TEXT) break;
      blocks.push(block);
      shownGroups++;
    }
    const omitted = hiddenGroups.length - shownGroups;
    let text = blocks.join("\n");
    if (omitted > 0) {
      const note = `
\uFF08\u53D7\u603B\u957F\u5EA6\u9650\u5236\uFF0C\u53E6\u6709 ${String(omitted)} \u4E2A\u9690\u85CF\u7EC4\u672A\u5217\u51FA\uFF0C\u53EF\u4F7F\u7528 ${toolName} \u67E5\u8BE2\u3002\uFF09`;
      while (blocks.length > 1 && codePointLength(text + note) > MAX_PROMPT_TEXT) {
        blocks.pop();
        text = blocks.join("\n");
      }
      if (codePointLength(text + note) <= MAX_PROMPT_TEXT) text += note;
    }
    const chars = Array.from(text);
    return chars.length <= MAX_PROMPT_TEXT ? text : `${chars.slice(0, MAX_PROMPT_TEXT - 1).join("")}\u2026`;
  }
  /** Reconcile sidecars with all known sessions when the Host exposes the query service. */
  async reconcileSessions() {
    const query = this.host.get("sessionQuery");
    if (query?.listSessions === void 0) return;
    const records = await query.listSessions();
    const existing = /* @__PURE__ */ new Set();
    for (const record of records) {
      if (typeof record.header?.id === "string" && record.header.id !== "") existing.add(record.header.id);
    }
    const sessions = this.host.get("sessions");
    for (const session of sessions?.list?.() ?? []) {
      if (typeof session.id === "string") existing.add(session.id);
    }
    const agents = this.host.get("agents");
    for (const agent of agents?.list?.() ?? []) {
      if (typeof agent.id === "string") existing.add(agent.id);
    }
    await this.store.reconcile(existing);
  }
};
function attachSessionVisibilityPrompt(ctx, service) {
  ctx.inject(["systemPrompt"], (child) => {
    const prompt = child.systemPrompt;
    if (prompt === void 0) return;
    child.effect(
      () => prompt.context({
        name: "dsh-tool-manage:hidden-tool-groups",
        order: 300,
        interpolate: false,
        required: true,
        text: (context) => {
          const agent = context.agent;
          const sessionId = agent?.id ?? context.session?.id;
          if (sessionId === void 0) return "";
          const target = agent === void 0 ? { id: sessionId } : agent;
          return service.promptText(target);
        }
      }),
      "dsh-tool-manage: hidden tool groups prompt"
    );
  });
}

// src/host/index.ts
function apply(ctx) {
  const protection = loadProtectionSync(protectionPath());
  const groups = new ToolGroupStore(void 0, () => protection.config);
  groups.loadSync();
  const groupOf = (tool) => tool.startsWith("mcp__") || tool === "skill" ? void 0 : groups.groupOf(tool);
  const policy = new McpPolicyController(ctx, policyPath());
  const runtimeProtection = () => resolveServerProtection(protection.config, registeredMcpServerName());
  policy.setToolContext({
    protection: runtimeProtection(),
    protectionStatus: protection.status,
    groupOf,
    denyMode: "restrictable"
  });
  const sessionStore = new SessionVisibilityStore(void 0, ctx.logger);
  sessionStore.loadSync();
  const sessionVisibility = new SessionVisibilityService(ctx, policy, groups, sessionStore, {
    groupOf,
    protection: runtimeProtection,
    observedTools: () => policy.observedToolDefinitions(),
    ...ctx.logger === void 0 ? {} : { logger: ctx.logger }
  });
  policy.setSessionStateProvider((sessionId) => sessionVisibility.stateOf(sessionId));
  const sessionCallContext = new SessionCallContext();
  attachSessionCallContext(ctx, sessionCallContext, sessionVisibilityPublicName);
  attachSessionVisibilityPrompt(ctx, sessionVisibility);
  ctx.inject(["sessionQuery"], () => {
    void sessionVisibility.reconcileSessions().catch((error) => {
      ctx.logger?.warn(`dsh-tool-manage: session state reconciliation failed: ${String(error)}`);
    });
  });
  ctx.effect(() => () => policy.dispose(), "dsh-tool-manage: policy controller");
  void policy.start().catch((error) => {
    ctx.logger?.warn(`dsh-tool-manage: policy controller failed to start: ${String(error)}`);
  });
  const statusLog = new McpStatusLog();
  ctx.effect(
    () => ctx.on("mcp-manager/status", (...args) => {
      const [name, status] = args;
      if (typeof name === "string") statusLog.record(name, status);
    }),
    "dsh-tool-manage: mcp status timeline"
  );
  const devStore = new DevTargetStore();
  devStore.setGroupResolver(groupOf);
  void devStore.load().catch((error) => {
    ctx.logger?.warn(`dsh-tool-manage: DEV marks failed to load: ${String(error)}`);
  });
  attachDevMode(ctx, devStore);
  attachToolManagerRoutes(ctx, policy, devStore, { protection: () => protection, groups, statusLog });
  attachMcpServer(ctx, policy, {
    toolDeps: { sessionVisibility, sessionCallContext },
    onRegistrationChange: () => {
      policy.setToolContext({
        protection: runtimeProtection(),
        protectionStatus: protection.status,
        groupOf,
        denyMode: "restrictable"
      });
    }
  });
}
export {
  DEFAULT_DESCRIPTION_PROMPT_TEMPLATE,
  DEFAULT_ISSUE_PROMPT_TEMPLATE,
  DESCRIPTION_GENERATION_TIMEOUT_MS,
  DevTargetStore,
  MAX_COMPACT_DESCRIPTION,
  MAX_DESCRIPTION_PROMPT_TEMPLATE,
  MAX_DESCRIPTION_TOOLS,
  MAX_DESCRIPTION_TOOL_CHARS,
  MAX_ISSUE_DETAIL,
  MAX_ISSUE_EVIDENCE,
  MAX_ISSUE_PROMPT_TEMPLATE,
  MAX_ISSUE_RESOLUTION,
  MAX_ISSUE_TITLE,
  MAX_PROMPT_GROUP_TOOLS,
  MAX_PROMPT_TEXT,
  MAX_SESSION_TOOL_ENTRIES,
  MAX_TOOL_LOOKUP,
  MCP_GROUP_PREFIX,
  McpPolicyController,
  McpStatusLog,
  POLICY_VERSION,
  SESSION_VISIBILITY_VERSION,
  SessionCallContext,
  SessionVisibilityService,
  SessionVisibilityStore,
  ToolError,
  ToolGroupStore,
  ToolManagerMcpServer,
  apply,
  applySkillFields,
  assignedGroupOf,
  attachDevMode,
  attachMcpServer,
  attachSessionCallContext,
  attachSessionVisibilityPrompt,
  attachToolManagerRoutes,
  buildToolGroups,
  clampDescription,
  coerceMcpEntry,
  collectDescriptionText,
  collectOtherTools,
  compileSkillHides,
  compileToolDeny,
  countIssues,
  createSkillContent,
  createSkillDocument,
  createToolManagerTools,
  defaultDescriptionSettings,
  defaultIssueSettings,
  defaultMcpEntry,
  defaultPermissions,
  defaultSkillRoots,
  deleteIssue,
  deleteSkillDocument,
  deleteVariable,
  descriptionSettingsPath,
  devNoticeText,
  devTargetsPath,
  diagnoseMcpServer,
  dshHome,
  effectiveGroupOf,
  emptyPolicy,
  emptySessionVisibilityState,
  enrichTool,
  entryToNative,
  entryToSugar,
  findMcpEntry,
  generateDescription,
  getIssue,
  getVariable,
  groupDescriptionOf,
  groupMcpTools,
  groupNameOf,
  hasToolGroup,
  hasVisibleTool,
  isInside,
  isMcpGroupId,
  isSessionGroupId,
  isVariableName,
  issueManagePublicName,
  issueSettingsPath,
  issuesPath,
  listIssues,
  listLocalSkills,
  listMcpServers,
  listSkills,
  listVariables,
  loadProtection,
  loadProtectionSync,
  matchDevTarget,
  mcpDescriptionOf,
  mcpGroupId,
  mcpIssues,
  mcpToolName,
  mergeMcpEntry,
  normalizeDevTarget,
  normalizeGroupDescription,
  normalizeGroupName,
  normalizeMcpEntry,
  normalizePolicy,
  normalizeProtection,
  normalizeSessionVisibilityState,
  normalizeToolGroupDocument,
  issueManagePublicName as ownIssueManagePublicName,
  sessionVisibilityPublicName as ownSessionVisibilityPublicName,
  parseSkillDocument,
  parseYamlScalars,
  policyPath,
  probeMcpServer,
  protectionOf,
  protectionPath,
  readDescriptionSettings,
  readDevTargets,
  readIssueDocument,
  readIssueSettings,
  readMcpConfig,
  readRuntimeSkillDocument,
  readSkillDocument,
  readToolGroups,
  readToolGroupsSync,
  redactDiagnostic,
  registeredMcpServerName,
  removeMcpServer,
  renderDescriptionPrompt,
  renderDescriptionTools,
  renderIssuePrompt,
  reportIssue,
  resolveIssueTarget,
  resolveMcpServer,
  resolveServerProtection,
  restartMcpServer,
  restrictableToolNames,
  runCodeTool,
  saveDescriptionSettings,
  saveIssueSettings,
  saveSkillDocument,
  saveVariable,
  sessionStatePath,
  sessionVisibilityPublicName,
  sessionsDir,
  setIssueKind,
  setIssueSeverity,
  setIssueStatus,
  setIssueStatuses,
  setRegisteredMcpServerName,
  skillIssues,
  sortIssues,
  splitDocument,
  splitMcpToolName,
  stateDir,
  statePath,
  statusEventOf,
  summarizeSkillFile,
  toNativeToken,
  toSugarToken,
  toolDefinitions,
  toolGroupIssues,
  toolGroupLabel,
  toolGroupsPath,
  truncateDescription,
  updateIssue,
  updateIssueSettings,
  upsertMcpServer,
  variableNames,
  variablesPath,
  writeToolGroups
};
