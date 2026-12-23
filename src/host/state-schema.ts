/**
 * Shared versioned-document channel for every user state file.
 *
 * Each document declares its own integer schema version, the oldest version
 * this build can migrate, an ordered migration chain, and a normalizer. Reading
 * validates the version, migrates step by step, then normalizes; writing always
 * stamps the current version. Unsupported versions are never moved or
 * overwritten: callers keep the file on disk and refuse writes until the user
 * explicitly resets it.
 */
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'

/** One step migrates a document from `from` to `from + 1`. */
export type SchemaMigration = (document: Record<string, unknown>) => Record<string, unknown>

/** Migration chain plus validation for one state document type. */
export interface VersionedCodec<T> {
  /** Oldest readable schema version. */
  minVersion: number
  /** Version this build writes. */
  currentVersion: number
  /** Read the version field; absent fields may default per document. */
  versionOf(document: Record<string, unknown>): unknown
  /** Ordered migration steps keyed by the source version. */
  steps: Record<number, SchemaMigration>
  /** Validate and normalize a document already at `currentVersion`. */
  normalize(document: Record<string, unknown>): T
}

/** Result of decoding one parsed state document. */
export type DecodeResult<T> =
  | { ok: true; value: T; fromVersion: number; migrated: boolean }
  | {
      ok: false
      kind: 'unsupported'
      foundVersion: unknown
      minVersion: number
      currentVersion: number
      message: string
    }
  | { ok: false; kind: 'corrupt'; message: string }

/** Result of reading one state file from disk. */
export type FileReadResult<T> =
  | { ok: true; value: T; fromVersion: number; migrated: boolean; missing: boolean }
  | Extract<DecodeResult<T>, { ok: false }>

/** Whether an error is a missing file. */
export function isNotFound(error: unknown): boolean {
  return typeof error === 'object' && error !== null && Reflect.get(error, 'code') === 'ENOENT'
}

/** One message without a stack. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Format the user-facing unsupported-version explanation. */
export function unsupportedMessage(
  fileName: string,
  found: unknown,
  minVersion: number,
  currentVersion: number,
): string {
  return `${fileName} 的数据版本 ${String(found)} 不受支持（支持 ${String(minVersion)}~${String(currentVersion)}）；已保留原文件并禁止写入。`
}

/** Decode one already-parsed document through the codec's chain. */
export function decodeVersionedDocument<T>(input: unknown, codec: VersionedCodec<T>): DecodeResult<T> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { ok: false, kind: 'corrupt', message: 'expected an object' }
  }
  let document = { ...(input as Record<string, unknown>) }
  const found = codec.versionOf(document)
  if (
    typeof found !== 'number' ||
    !Number.isInteger(found) ||
    found < codec.minVersion ||
    found > codec.currentVersion
  ) {
    return {
      ok: false,
      kind: 'unsupported',
      foundVersion: found,
      minVersion: codec.minVersion,
      currentVersion: codec.currentVersion,
      message: `unsupported version ${String(found)} (supported ${String(codec.minVersion)}~${String(codec.currentVersion)})`,
    }
  }
  const fromVersion = found
  const migrated = fromVersion !== codec.currentVersion
  try {
    for (let version = fromVersion; version < codec.currentVersion; version++) {
      const step = codec.steps[version]
      if (step === undefined) {
        return { ok: false, kind: 'corrupt', message: `missing migration step from version ${String(version)}` }
      }
      document = { ...step(document), version: version + 1 }
    }
    document['version'] = codec.currentVersion
    return { ok: true, value: codec.normalize(document), fromVersion, migrated }
  } catch (error) {
    return { ok: false, kind: 'corrupt', message: errorMessage(error) }
  }
}

/** Parse JSON text and decode it. JSON syntax errors are `corrupt`. */
export function decodeVersionedText<T>(text: string, codec: VersionedCodec<T>): DecodeResult<T> {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, kind: 'corrupt', message: 'not valid JSON' }
  }
  return decodeVersionedDocument(parsed, codec)
}

/** Read one versioned file asynchronously; a missing file yields `missing`. */
export async function readVersionedFile<T>(
  path: string,
  codec: VersionedCodec<T>,
  empty: () => T,
): Promise<FileReadResult<T>> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    if (isNotFound(error)) {
      return { ok: true, value: empty(), fromVersion: codec.currentVersion, migrated: false, missing: true }
    }
    throw error
  }
  const decoded = decodeVersionedText(text, codec)
  if (!decoded.ok) return decoded
  return { ...decoded, missing: false }
}

/** Read one versioned file synchronously; a missing file yields `missing`. */
export function readVersionedFileSync<T>(path: string, codec: VersionedCodec<T>, empty: () => T): FileReadResult<T> {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    if (isNotFound(error)) {
      return { ok: true, value: empty(), fromVersion: codec.currentVersion, migrated: false, missing: true }
    }
    throw error
  }
  const decoded = decodeVersionedText(text, codec)
  if (!decoded.ok) return decoded
  return { ...decoded, missing: false }
}

/** A shared empty codec for documents with no historical versions yet. */
export function identitySteps(currentVersion: number): Record<number, SchemaMigration> {
  const steps: Record<number, SchemaMigration> = {}
  for (let version = 1; version < currentVersion; version++) {
    steps[version] = (document) => document
  }
  return steps
}
