#!/usr/bin/env node
/**
 * Validates a built browser-half artifact without a browser.
 *
 * Checks the Harness lazy-factory shell contract: the module id equals the
 * package name, the factory exposes `apply`, every `require()` request is a
 * platform module (or a declared external), and injected styles are owned by
 * `style[data-plugin-css]` tags prefixed with the module id.
 *
 * Usage: node scripts/check-client-bundle.mjs <package-dir-or-bundle.js>
 */
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import vm from 'node:vm'

const PLATFORM_MODULES = new Set([
  'react',
  'react/jsx-runtime',
  'react/jsx-dev-runtime',
  'react-dom',
  'react-dom/client',
  'react-dom/server',
  '@deepseek-ai/cordis',
  'zod',
  '@tanstack/react-virtual',
  '@deepseek-ai/dsh-client-store',
  '@deepseek-ai/dsh-client-ui-slots',
  '@deepseek-ai/dsh-client-ui-dockkit',
])

const input = process.argv[2]
if (!input) {
  console.error('usage: check-client-bundle.mjs <package-dir-or-bundle.js>')
  process.exit(2)
}

const bundlePath = input.endsWith('.js') ? resolve(input) : resolve(input, 'lib/client.js')
const pkgDir = dirname(dirname(bundlePath))
const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'))
const declared = new Set(pkg.dsh?.client?.external ?? [])
const source = readFileSync(bundlePath, 'utf8')

const styles = []
const requests = new Set()
let registered = null

/** Minimal React face: enough to evaluate a module body that declares components. */
const reactStub = (() => {
  class Component {
    constructor(props) {
      this.props = props ?? {}
      this.state = {}
    }
    setState(patch) {
      this.state = { ...this.state, ...(typeof patch === 'function' ? patch(this.state) : patch) }
    }
    forceUpdate() {}
  }
  const benignHook = (...args) => args[0]
  return {
    Component,
    PureComponent: Component,
    Fragment: 'Fragment',
    createElement: (type, props, ...children) => ({ type, props, children }),
    createContext: (value) => ({ Provider: null, Consumer: null, _value: value }),
    memo: (component) => component,
    forwardRef: (render) => render,
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useReducer: (reducer, initial) => [initial, () => {}],
    useEffect: () => {},
    useLayoutEffect: () => {},
    useMemo: (factory) => factory(),
    useCallback: (callback) => callback,
    useRef: (value) => ({ current: value }),
    useSyncExternalStore: (_subscribe, snapshot) => snapshot(),
    useId: () => 'stub-id',
    useTransition: () => [false, benignHook],
  }
})()

const jsxStub = (type, props) => ({ type, props })

const context = {
  console,
  document: {
    head: { appendChild: (tag) => styles.push(tag) },
    querySelector: () => null,
    createElement: () => ({
      attrs: {},
      setAttribute(k, v) {
        this.attrs[k] = v
      },
      remove() {},
    }),
  },
  window: {
    __ModuleLoader__: {
      load({ id, factory }) {
        registered = {
          id,
          exports: factory((name) => {
            requests.add(name)
            if (name === 'react') return { __esModule: true, default: reactStub, ...reactStub }
            if (name === 'react/jsx-runtime' || name === 'react/jsx-dev-runtime') {
              return { jsx: jsxStub, jsxs: jsxStub, Fragment: 'Fragment', jsxDEV: jsxStub }
            }
            return new Proxy({}, { get: () => function () {} })
          }),
        }
      },
    },
  },
}
vm.createContext(context)
vm.runInContext(source, context, { filename: bundlePath })

const problems = []
if (!registered) problems.push('bundle never called window.__ModuleLoader__.load')
else {
  if (registered.id !== pkg.name)
    problems.push(`module id ${JSON.stringify(registered.id)} != package name ${JSON.stringify(pkg.name)}`)
  if (typeof registered.exports?.apply !== 'function') problems.push('factory exports have no apply()')
}
for (const name of requests) {
  if (!PLATFORM_MODULES.has(name) && !declared.has(name)) problems.push(`undeclared module request: ${name}`)
}
for (const tag of styles) {
  const id = tag.attrs['data-plugin-css']
  if (!id) problems.push('style tag without data-plugin-css')
  else if (!id.startsWith(`${pkg.name}/`))
    problems.push(`style tag id ${JSON.stringify(id)} not prefixed with the package name`)
}

if (problems.length > 0) {
  console.error(`FAIL ${pkg.name}`)
  for (const problem of problems) console.error(`  - ${problem}`)
  process.exit(1)
}
console.log(`OK ${pkg.name}: id, exports.apply, ${requests.size} module request(s), ${styles.length} style tag(s)`)
