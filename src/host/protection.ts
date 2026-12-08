/**
 * Load the package's internal protection document.
 *
 * It is shipped beside `package.json`, not stored under `$DSH_HOME`: the file
 * fixes plugin invariants, so a user cannot edit it from the panel. A missing
 * or malformed document is surfaced as an error and every group/test/injection
 * write is refused; there is deliberately no built-in fallback document.
 */
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { ProtectionConfig, ProtectionStatusInfo } from '../shared/protection.js'
import { normalizeProtection } from '../shared/protection.js'

/** Resolve the package root from either the built `lib/index.js` or `src/host`. */
function packageRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url))
  for (let depth = 0; depth < 12; depth++) {
    if (existsSync(join(dir, 'package.json'))) return dir
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return process.cwd()
}

/** The shipped protection document path. */
export function protectionPath(): string {
  return join(packageRoot(), 'protection.json')
}

/** Enforce the two invariants that must hold for any usable document. */
function assertUsable(config: ProtectionConfig, path: string): ProtectionConfig {
  const runCode = config.tools['run_code']
  if (runCode === undefined) {
    throw new Error('protection: tools.run_code must be declared; refusing to guess its group or injection')
  }
  if (runCode.injection !== 'always') {
    throw new Error('protection: tools.run_code.injection must be "always"')
  }
  if (runCode.group !== undefined && runCode.group !== 'default') {
    throw new Error('protection: tools.run_code.group must be "default"')
  }
  if (config.groups['default'] === undefined) {
    throw new Error('protection: groups.default must be declared')
  }
  void path
  return config
}

/** Read and validate the document synchronously (plugin startup). */
export function loadProtectionSync(path = protectionPath()): {
  config?: ProtectionConfig
  status: ProtectionStatusInfo
} {
  try {
    const config = normalizeProtection(JSON.parse(readFileSync(path, 'utf8')))
    return { config: assertUsable(config, path), status: { path } }
  } catch (error) {
    return {
      config: undefined,
      status: { error: error instanceof Error ? error.message : String(error), path },
    }
  }
}

/** Read and validate the document asynchronously (routes and tests). */
export async function loadProtection(path = protectionPath()): Promise<{
  config?: ProtectionConfig
  status: ProtectionStatusInfo
}> {
  try {
    const config = normalizeProtection(JSON.parse(await readFile(path, 'utf8')))
    return { config: assertUsable(config, path), status: { path } }
  } catch (error) {
    return {
      config: undefined,
      status: { error: error instanceof Error ? error.message : String(error), path },
    }
  }
}
