import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'

/**
 * Node builtins the browser and shared halves must never reach for.
 *
 * `src/host` is the only half that may touch the filesystem, sockets, or
 * process state; the client bundle runs in the page and `src/shared` is
 * imported by both sides, so both stay runtime-agnostic.
 */
const NODE_BUILTINS = [
  'assert',
  'buffer',
  'child_process',
  'crypto',
  'events',
  'fs',
  'fs/promises',
  'http',
  'https',
  'net',
  'os',
  'path',
  'process',
  'stream',
  'tls',
  'url',
  'util',
  'worker_threads',
  'zlib',
  'node:*',
]

/** Forbid a set of import sources with one shared explanation. */
function forbid(group, message) {
  return ['error', { patterns: [{ group, message }] }]
}

export default tseslint.config(
  { ignores: ['**/lib/**', '**/node_modules/**'] },
  js.configs.recommended,
  { languageOptions: { globals: { ...globals.node, ...globals.browser } } },
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      // TypeScript already reports unknown identifiers; no-undef cannot see type-only globals.
      'no-undef': 'off',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'separate-type-imports' },
      ],
      eqeqeq: ['error', 'smart'],
      'no-var': 'error',
      'prefer-const': 'error',
    },
  },
  {
    // Shared code is bundled into both runtimes: no Node APIs and no React.
    files: ['src/shared/**/*.ts'],
    rules: {
      'no-restricted-imports': forbid(
        [
          ...NODE_BUILTINS,
          'react',
          'react-dom',
          '../host/*',
          '../host/**',
          '**/host/**',
          '../client/*',
          '**/client/**',
        ],
        'src/shared must stay runtime-agnostic; keep contracts and pure rules here.',
      ),
    },
  },
  {
    // The browser bundle must not pull in Host modules or Node APIs.
    files: ['src/client/**/*.ts', 'src/client/**/*.tsx'],
    rules: {
      'no-restricted-imports': forbid(
        [...NODE_BUILTINS, '../host/*', '../host/**', '../../host/*', '**/host/**'],
        'src/client runs in the browser and must not import the Host half or Node APIs.',
      ),
    },
  },
  {
    // The Host half must not pull in browser components or React.
    files: ['src/host/**/*.ts'],
    rules: {
      'no-restricted-imports': forbid(
        ['react', 'react-dom', 'react-dom/client', '../client/*', '../client/**', '../../client/*', '**/client/**'],
        'src/host is the Node side and must not import browser components or React.',
      ),
    },
  },
)
