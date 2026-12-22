import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

import { defineConfig, type Options } from 'tsup'

/**
 * `DSH_BUILD_MODE=dev` keeps the client artifact unminified with an inline
 * sourcemap so a lab profile can be debugged in the browser; unset means the
 * shipped, minified artifact.
 */
const DEV_BUILD = process.env.DSH_BUILD_MODE === 'dev'

/** Output directory relative to the package; `build:dev` points it at the staged `temp-dev/lib`. */
const OUT_DIR = process.env.DSH_OUT_DIR ?? 'lib'

/**
 * Requests the Harness shell answers from its frozen module table
 * (see the platform module table in @deepseek-ai/dsh-web-frontend).
 */
export const PLATFORM_EXTERNALS: (string | RegExp)[] = [
  /^react$/,
  /^react\//,
  /^react-dom$/,
  /^react-dom\//,
  /^@deepseek-ai\/cordis$/,
]

export interface ClientBuildOptions {
  /** Registered module id; defaults to the package name and must match it. */
  id?: string
  entry?: Record<string, string>
  /** Extra runtime requests answered by another client row (`dsh.client.external`). */
  external?: (string | RegExp)[]
  extra?: Options
}

/**
 * Browser half: one CJS artifact wrapped in the Harness lazy-factory shell.
 *
 * The artifact is a classic script that calls `window.__ModuleLoader__.load`,
 * so the factory body must not rely on module-scope `module`/`exports`; the
 * banner defines them and the footer returns them as the row's exports.
 * Stylesheets are injected as `style[data-plugin-css]` tags, which the client
 * module registry owns and removes when the row is evicted.
 */
export function clientConfig(options: ClientBuildOptions = {}) {
  const root = process.cwd()
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
    name: string
    version?: string
  }
  const id = options.id ?? pkg.name

  return defineConfig({
    entry: options.entry ?? { client: 'src/client/index.tsx' },
    outDir: OUT_DIR,
    format: ['cjs'],
    platform: 'browser',
    target: 'es2022',
    outExtension: () => ({ js: '.js' }),
    external: [...PLATFORM_EXTERNALS, ...(options.external ?? [])],
    injectStyle: (css, fileId) => {
      const rel = relative(root, fileId).split('\\').join('/')
      const styleId = `${id}/${rel}`
      // tsup hands over the already-serialized CSS text (`JSON.stringify(css)`),
      // so it is a ready JavaScript string literal here — serializing it again
      // would leave a quoted, unparsable stylesheet in the tag.
      return [
        'if (typeof document !== "undefined") {',
        `const styleId = ${JSON.stringify(styleId)};`,
        'if (document.querySelector(`style[data-plugin-css="${styleId}"]`) === null) {',
        'const tag = document.createElement("style");',
        'tag.setAttribute("data-plugin-css", styleId);',
        `tag.textContent = ${css};`,
        'document.head.appendChild(tag)',
        '}',
        '}',
      ].join('')
    },
    banner: {
      js: `window.__ModuleLoader__.load({ id: ${JSON.stringify(id)}, factory: (require) => { var module = { exports: {} }; var exports = module.exports;`,
    },
    footer: { js: 'return module.exports } })' },
    splitting: false,
    minify: !DEV_BUILD,
    sourcemap: DEV_BUILD ? 'inline' : false,
    clean: DEV_BUILD,
    dts: false,
    ...options.extra,
    define: {
      ...options.extra?.define,
      __DSH_TOOL_MANAGE_VERSION__: JSON.stringify(pkg.version ?? '0.0.0'),
    },
  })
}
