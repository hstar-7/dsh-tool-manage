import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { defineConfig, type Options } from 'tsup'

/** `DSH_BUILD_MODE=dev` inlines the Host sourcemap for a lab profile; production ships no map. */
const DEV_BUILD = process.env.DSH_BUILD_MODE === 'dev'

/** Output directory relative to the package; `build:dev` points it at the staged `temp-dev/lib`. */
const OUT_DIR = process.env.DSH_OUT_DIR ?? 'lib'

export interface HostBuildOptions {
  entry?: Record<string, string>
  /** Runtime packages resolved from the Harness installation. */
  external?: (string | RegExp)[]
  extra?: Options
}

/**
 * Node half: an ESM Cordis plugin. `@deepseek-ai/*` stays external because the
 * Harness installation resolves those peers, exactly as the loader does today.
 */
export function hostConfig(options: HostBuildOptions = {}) {
  const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as { version?: string }
  return defineConfig({
    entry: options.entry ?? { index: 'src/host/index.ts' },
    outDir: OUT_DIR,
    format: ['esm'],
    platform: 'node',
    target: 'node22',
    external: [/^@deepseek-ai\//, 'undici', ...(options.external ?? [])],
    dts: true,
    splitting: false,
    sourcemap: DEV_BUILD ? 'inline' : false,
    clean: DEV_BUILD,
    ...options.extra,
    define: {
      ...options.extra?.define,
      __DSH_TOOL_MANAGE_VERSION__: JSON.stringify(pkg.version ?? '0.0.0'),
    },
  })
}
