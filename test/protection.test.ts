/**
 * The protection document fixes plugin invariants. These checks pin the
 * no-fallback rule: a missing/malformed file is an error, and `run_code` must
 * stay in default with forced-visible injection.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import { loadProtection, loadProtectionSync, normalizeProtection, protectionPath } from '../lib/index.js'

const roots: string[] = []
async function scratch(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-protection-'))
  roots.push(dir)
  return dir
}
after(async () => {
  await Promise.all(roots.map((dir) => rm(dir, { recursive: true, force: true })))
})

test('the shipped document declares default and the run_code invariant', () => {
  const loaded = loadProtectionSync()
  assert.equal(loaded.status.error, undefined)
  assert.ok(loaded.config !== undefined)
  assert.deepEqual(loaded.config.tools['run_code']?.locked, ['group', 'toolTest', 'config'])
  assert.equal(loaded.config.tools['run_code']?.injection, 'always')
  assert.equal(loaded.config.groups['default']?.injection, 'configurable')
  assert.match(protectionPath(), /protection\.json$/)
})

test('the package manifest ships protection.json', () => {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    files?: string[]
  }
  assert.ok(manifest.files?.includes('protection.json'), 'protection.json must be packed')
})

test('a missing file is an error, never a fallback document', async () => {
  const path = join(await scratch(), 'missing.json')
  const loaded = await loadProtection(path)
  assert.equal(loaded.config, undefined)
  assert.match(loaded.status.error ?? '', /ENOENT|no such file/i)
  assert.equal(loaded.status.path, path)
})

test('run_code missing or not always-visible is refused', async () => {
  const dir = await scratch()
  const missing = join(dir, 'missing-run-code.json')
  await writeFile(
    missing,
    JSON.stringify({ version: 1, groups: { default: { locked: [], injection: 'configurable' } }, tools: {} }),
    'utf8',
  )
  const first = await loadProtection(missing)
  assert.equal(first.config, undefined)
  assert.match(first.status.error ?? '', /run_code/)

  const wrong = join(dir, 'wrong-run-code.json')
  await writeFile(
    wrong,
    JSON.stringify({
      version: 1,
      groups: { default: { locked: [], injection: 'configurable' } },
      tools: { run_code: { group: 'default', locked: [], injection: 'never' } },
    }),
    'utf8',
  )
  const second = await loadProtection(wrong)
  assert.equal(second.config, undefined)
  assert.match(second.status.error ?? '', /always/)
})

test('normalization ignores unknown locks and rejects structural damage', () => {
  const config = normalizeProtection({
    version: 1,
    groups: { default: { locked: ['rename', 'future-lock'], injection: 'configurable' } },
    tools: { run_code: { group: 'default', locked: ['group'], injection: 'always' } },
  })
  assert.deepEqual(config.groups['default']?.locked, ['rename'])
  assert.throws(() => normalizeProtection({ version: 2 }), /unsupported version/)
  assert.throws(() => normalizeProtection({ version: 1, groups: { 'Bad ID': {} }, tools: {} }), /invalid group id/)
})
