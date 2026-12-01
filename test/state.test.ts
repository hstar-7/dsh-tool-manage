/**
 * The state directory was renamed with the package. An upgrade must move the
 * old directory once, keep its files, and never merge a stale old directory
 * into an already migrated one.
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { policyPath, stateDir } from '../lib/index.js'

test('the pre-rename state directory moves once and keeps its files', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-tool-manage-state-'))
  const root = join(home, '.dsh')
  const legacy = join(root, 'tool-manager')
  await mkdir(legacy, { recursive: true })
  await writeFile(join(legacy, 'policy.json'), '{"version":5}')

  assert.equal(stateDir({ DSH_HOME: root }, home), join(root, 'dsh-tool-manage'))
  assert.equal(policyPath({ DSH_HOME: root }, home), join(root, 'dsh-tool-manage', 'policy.json'))
  assert.equal(existsSync(legacy), false)
  assert.equal(existsSync(join(root, 'dsh-tool-manage', 'policy.json')), true)

  assert.equal(stateDir({ DSH_HOME: root }, home), join(root, 'dsh-tool-manage'))
})

test('an already migrated directory is not merged from the old one', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-tool-manage-state-'))
  const root = join(home, '.dsh')
  await mkdir(join(root, 'dsh-tool-manage'), { recursive: true })
  await mkdir(join(root, 'tool-manager'), { recursive: true })

  assert.equal(stateDir({ DSH_HOME: root }, home), join(root, 'dsh-tool-manage'))
  assert.equal(existsSync(join(root, 'tool-manager')), true)
})
