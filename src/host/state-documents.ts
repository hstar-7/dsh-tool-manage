/**
 * Inspect, export, and reset every user state document (D-018 §4).
 *
 * The probe uses each document's versioned codec so the panel can show whether
 * a file is readable, carries an unsupported schema version, or is corrupt.
 * Reset is destructive: it backs the original file up first and then writes an
 * empty document stamped with the current schema version.
 */
import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import type { StateDocumentInfo, StateDocumentsResult } from '../shared/contracts.ts'
import { DEFAULT_DESCRIPTION_PROMPT_TEMPLATE } from '../shared/description-prompt.ts'
import { DEFAULT_ISSUE_PROMPT_TEMPLATE } from '../shared/issue-prompt.ts'
import { emptyToolGroupDocument } from '../shared/tool-groups.ts'
import type { DevTargetStore } from './dev-targets.ts'
import { DEV_TARGETS_CODEC } from './dev-targets.ts'
import type { ToolGroupStore } from './groups/store.ts'
import { TOOL_GROUP_CODEC, writeToolGroups } from './groups/store.ts'
import { ISSUE_CODEC, writeIssueDocument } from './issues/store.ts'
import type { McpPolicyController } from './policy/controller.ts'
import { POLICY_CODEC } from './policy/document.ts'
import { PROMPT_SETTINGS_CODEC } from './prompt-settings.ts'
import { randomBytes } from 'node:crypto'
import { SKILL_ROOTS_CODEC } from './skill-roots.ts'
import { stateDir } from './state.ts'
import { decodeVersionedText, errorMessage, isNotFound, unsupportedMessage } from './state-schema.ts'
import type { VersionedCodec } from './state-schema.ts'
import { VARIABLES_CODEC } from './variables.ts'

/** One registered user state document. */
interface StateDocumentDef {
  /** Stable id, equal to the file name. */
  id: string
  /** File name inside the plugin state directory. */
  file: string
  codec: VersionedCodec<unknown>
  /** Empty current-version document content. */
  empty(): Record<string, unknown>
}

const DOCUMENTS: readonly StateDocumentDef[] = [
  {
    id: 'policy.json',
    file: 'policy.json',
    codec: POLICY_CODEC,
    empty: () => ({ version: POLICY_CODEC.currentVersion, mcp: {}, skillInjection: {}, toolGroups: {}, icons: {} }),
  },
  {
    id: 'tool-groups.json',
    file: 'tool-groups.json',
    codec: TOOL_GROUP_CODEC,
    empty: () => ({ ...emptyToolGroupDocument() }),
  },
  {
    id: 'issues.json',
    file: 'issues.json',
    codec: ISSUE_CODEC,
    empty: () => ({ version: ISSUE_CODEC.currentVersion, issues: [] }),
  },
  {
    id: 'issue-settings.json',
    file: 'issue-settings.json',
    codec: PROMPT_SETTINGS_CODEC,
    empty: () => ({
      version: PROMPT_SETTINGS_CODEC.currentVersion,
      promptTemplate: DEFAULT_ISSUE_PROMPT_TEMPLATE,
      allowMcpDelete: false,
    }),
  },
  {
    id: 'description-settings.json',
    file: 'description-settings.json',
    codec: PROMPT_SETTINGS_CODEC,
    empty: () => ({
      version: PROMPT_SETTINGS_CODEC.currentVersion,
      promptTemplate: DEFAULT_DESCRIPTION_PROMPT_TEMPLATE,
    }),
  },
  {
    id: 'dev-targets.json',
    file: 'dev-targets.json',
    codec: DEV_TARGETS_CODEC,
    empty: () => ({ version: DEV_TARGETS_CODEC.currentVersion, targets: [] }),
  },
  {
    id: 'variables.json',
    file: 'variables.json',
    codec: VARIABLES_CODEC,
    empty: () => ({ version: VARIABLES_CODEC.currentVersion, variables: {} }),
  },
  {
    id: 'skill-roots.json',
    file: 'skill-roots.json',
    codec: SKILL_ROOTS_CODEC,
    empty: () => ({ version: SKILL_ROOTS_CODEC.currentVersion, directories: [] }),
  },
]

function findDocument(file: string): StateDocumentDef | undefined {
  return DOCUMENTS.find((candidate) => candidate.id === file || candidate.file === file)
}

/** Probe one state document; missing files are healthy (`ok`). */
export async function probeStateDocument(
  file: string,
  dir: string = stateDir(),
): Promise<StateDocumentInfo | undefined> {
  const def = findDocument(file)
  if (def === undefined) return undefined
  const base = {
    id: def.id,
    file: def.file,
    currentVersion: def.codec.currentVersion,
    minVersion: def.codec.minVersion,
  }
  const path = join(dir, def.file)
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    if (isNotFound(error)) return { ...base, status: 'ok' }
    return { ...base, status: 'corrupt', reason: `无法读取：${errorMessage(error)}` }
  }
  const decoded = decodeVersionedText(text, def.codec)
  if (decoded.ok) {
    return { ...base, status: 'ok', foundVersion: decoded.fromVersion, raw: text }
  }
  if (decoded.kind === 'unsupported') {
    return {
      ...base,
      status: 'unsupported',
      foundVersion: decoded.foundVersion,
      reason: unsupportedMessage(def.file, decoded.foundVersion, decoded.minVersion, decoded.currentVersion),
      raw: text,
    }
  }
  return { ...base, status: 'corrupt', reason: decoded.message, raw: text }
}

/** List every registered state document with its probe result. */
export async function listStateDocuments(dir: string = stateDir()): Promise<StateDocumentsResult> {
  const documents: StateDocumentInfo[] = []
  for (const def of DOCUMENTS) {
    const info = await probeStateDocument(def.id, dir)
    if (info !== undefined) documents.push(info)
  }
  return { documents }
}

/** Export one state document; throws for an unknown id. */
export async function exportStateDocument(file: string, dir: string = stateDir()): Promise<StateDocumentInfo> {
  const info = await probeStateDocument(file, dir)
  if (info === undefined) throw new Error(`未知状态文档：${file}`)
  return info
}

/** Dependencies needed to reset a state document. */
export interface StateDocumentResetDeps {
  policy: McpPolicyController
  groups: ToolGroupStore
  devStore: DevTargetStore
  /** State directory override for tests; defaults to the resolved `$DSH_HOME` directory. */
  dir?: string
}

async function backupStateFile(path: string): Promise<void> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  try {
    await copyFile(path, `${path}.bak-${stamp}`)
  } catch (error) {
    if (!isNotFound(error)) throw error
  }
}

async function writeJsonAtomic(path: string, document: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${String(process.pid)}.${randomBytes(3).toString('hex')}.tmp`
  await writeFile(temporary, `${JSON.stringify(document, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  await rename(temporary, path)
}

/**
 * Back up one document and write an empty current-version document. The
 * policy controller and the in-memory stores are reloaded afterwards.
 */
export async function resetStateDocument(file: string, deps: StateDocumentResetDeps): Promise<StateDocumentInfo> {
  const def = findDocument(file)
  if (def === undefined) throw new Error(`未知状态文档：${file}`)
  const dir = deps.dir ?? stateDir()
  const path = join(dir, def.file)
  if (def.file === 'policy.json') {
    // The controller backs up the original itself before writing an empty policy.
    await deps.policy.reset()
  } else if (def.file === 'tool-groups.json') {
    await backupStateFile(path)
    await writeToolGroups(path, emptyToolGroupDocument())
    await deps.groups.load()
  } else {
    await backupStateFile(path)
    if (def.file === 'dev-targets.json') {
      await writeJsonAtomic(path, def.empty())
      await deps.devStore.load()
    } else if (def.file === 'issues.json') {
      await writeIssueDocument({ version: 1, issues: [] }, path)
    } else {
      await writeJsonAtomic(path, def.empty())
    }
  }
  const info = await probeStateDocument(def.id, dir)
  if (info === undefined) throw new Error(`未知状态文档：${file}`)
  return info
}
