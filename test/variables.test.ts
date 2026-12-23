/**
 * Variables: the `{{name}}` token rewriting and the permission split between
 * the human panel and the model.
 *
 * These run against the built artifact; the metadata document goes into a
 * temporary `$DSH_HOME`, and the credential store is an in-memory fake so no
 * real secret is written.
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'

import {
  deleteVariable,
  entryToNative,
  entryToSugar,
  getVariable,
  isVariableName,
  listVariables,
  saveVariable,
  toNativeToken,
  toSugarToken,
  variablesPath,
} from '../lib/index.js'

/** The in-memory credential provider used by every case here. */
function fakeHost(): { host: { get(name: string): unknown }; values: Map<string, string> } {
  const values = new Map<string, string>()
  const credentials = {
    async resolve(ref: string): Promise<{ value: string; source: string } | undefined> {
      const value = values.get(ref)
      return value === undefined ? undefined : { value, source: 'test' }
    },
    async describe(ref: string): Promise<{ configured: boolean; writable: boolean; masked?: string }> {
      const value = values.get(ref)
      return value === undefined
        ? { configured: false, writable: true }
        : { configured: true, writable: true, masked: `${value.slice(0, 2)}••${value.slice(-2)}` }
    },
    async set(ref: string, value: string): Promise<void> {
      values.set(ref, value)
    },
    async unset(ref: string): Promise<void> {
      values.delete(ref)
    },
  }
  return {
    host: { get: (name: string) => (name === 'credentials' ? credentials : undefined) },
    values,
  }
}

const home = await mkdtemp(join(tmpdir(), 'dsh-tool-manage-vars-'))
const previousHome = process.env.DSH_HOME
before(() => {
  process.env.DSH_HOME = home
})
after(async () => {
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  await rm(home, { recursive: true, force: true })
})

test('a token is rewritten only when the variable exists, and only in place', () => {
  const known = (name: string): boolean => name === 'token'
  assert.equal(isVariableName('GITHUB_TOKEN'), true)
  assert.equal(isVariableName('2fa'), false)
  assert.equal(isVariableName('中文'), false)
  assert.equal(toNativeToken('Bearer {{token}}', known), 'Bearer ${credential:token}')
  assert.equal(toNativeToken('Bearer {{missing}}', known), 'Bearer {{missing}}')
  assert.equal(toNativeToken('x{{ token }}y', known), 'x${credential:token}y')
  assert.equal(toNativeToken('{{2fa}}', known), '{{2fa}}')
  assert.equal(toSugarToken('Bearer ${credential:token}', known), 'Bearer {{token}}')
  assert.equal(toSugarToken('Bearer ${credential:other}', known), 'Bearer ${credential:other}')
})

test('entries are converted field by field, including nested maps and lists', async () => {
  const { host } = fakeHost()
  await saveVariable(host, { name: 'token', value: 'abc' }, 'human')
  const entry = await entryToNative({
    transport: 'streamable-http',
    url: 'https://x/{{token}}',
    headers: { Authorization: 'Bearer {{token}}', Plain: 'Bearer {{nope}}' },
    args: ['--key', '{{token}}'],
  })
  assert.equal(entry.url, 'https://x/${credential:token}')
  assert.equal(entry.headers?.['Authorization'], 'Bearer ${credential:token}')
  assert.equal(entry.headers?.['Plain'], 'Bearer {{nope}}')
  assert.deepEqual(entry.args, ['--key', '${credential:token}'])
  const sugar = await entryToSugar(entry)
  assert.equal(sugar.headers?.['Authorization'], 'Bearer {{token}}')
})

test('the model writes by default but reads only a mask', async () => {
  const { host, values } = fakeHost()
  const saved = await saveVariable(host, { name: 'API_KEY', label: 'Key', value: 'super-secret' }, 'ai')
  assert.equal(saved.source, 'ai')
  assert.equal(values.get('API_KEY'), 'super-secret')

  const masked = await getVariable(host, 'API_KEY', 'ai')
  assert.equal(masked.value, undefined)
  assert.equal(masked.can.read, false)
  assert.equal(masked.configured, true)
  assert.match(masked.masked ?? '', /su••et/)

  const human = await getVariable(host, 'API_KEY', 'human')
  assert.equal(human.value, 'super-secret')
  assert.equal(human.can.read, true)
})

test('the model may rotate a value but not delete the variable', async () => {
  const { host, values } = fakeHost()
  await saveVariable(host, { name: 'ROTATE', value: 'v1' }, 'ai')
  await saveVariable(host, { name: 'ROTATE', value: 'v2' }, 'ai')
  assert.equal(values.get('ROTATE'), 'v2')
  await assert.rejects(deleteVariable(host, 'ROTATE', 'ai'), /没有删除/)
  await deleteVariable(host, 'ROTATE', 'human')
  assert.equal(values.has('ROTATE'), false)
  const remaining = (await listVariables(host, 'human')).variables
  assert.equal(
    remaining.some((row) => row.name === 'ROTATE'),
    false,
  )
})

test('metadata is written before the value, so a failing store leaves no orphan secret', async () => {
  const { host, values } = fakeHost()
  const credentials = host.get('credentials') as { set(ref: string, value: string): Promise<void> }
  const set = credentials.set.bind(credentials)
  let fail = true
  credentials.set = async (ref: string, value: string): Promise<void> => {
    if (fail) {
      fail = false
      throw new Error('store down')
    }
    await set(ref, value)
  }

  await assert.rejects(saveVariable(host, { name: 'HALF', value: 'x' }, 'human'), /store down/)
  const row = (await listVariables(host, 'human')).variables.find((candidate) => candidate.name === 'HALF')
  assert.equal(row?.configured, false)
  assert.equal(row?.credential, 'missing')
  assert.equal(values.has('HALF'), false)

  // The metadata row is retryable; the value lands on the second attempt.
  await saveVariable(host, { name: 'HALF', value: 'x' }, 'human')
  assert.equal(values.get('HALF'), 'x')
})

test('a failing credential read is reported as unavailable, not as a missing value', async () => {
  const { host } = fakeHost()
  await saveVariable(host, { name: 'UNREADABLE', value: 'x' }, 'human')
  const credentials = host.get('credentials') as { describe(ref: string): Promise<unknown> }
  credentials.describe = async (): Promise<unknown> => {
    throw new Error('store down')
  }
  const row = await getVariable(host, 'UNREADABLE', 'human')
  assert.equal(row.configured, false)
  assert.equal(row.credential, 'unavailable')
})

test('only the model permissions are stored, merged per flag, and the human always has all three', async () => {
  const { host } = fakeHost()
  await saveVariable(host, { name: 'MIX', permissions: { read: true } }, 'human')
  const row = await getVariable(host, 'MIX', 'human')
  assert.deepEqual(row.permissions, { read: true, write: true, delete: false })
  assert.deepEqual(row.can, { read: true, write: true, delete: true })
  const asModel = await getVariable(host, 'MIX', 'ai')
  assert.equal(asModel.can.read, true)
})

test('the model cannot change its own permissions', async () => {
  const { host } = fakeHost()
  await saveVariable(host, { name: 'LOCKED', value: 'v' }, 'human')
  await assert.rejects(saveVariable(host, { name: 'LOCKED', permissions: { read: true } }, 'ai'), /只有人/)
  const row = await getVariable(host, 'LOCKED', 'human')
  assert.deepEqual(row.permissions, { read: false, write: true, delete: false })
  assert.equal(row.value, 'v')
})

test('older { human, ai } metadata keeps the ai half and drops the human half', async () => {
  const { host } = fakeHost()
  await mkdir(dirname(variablesPath()), { recursive: true })
  await writeFile(
    variablesPath(),
    JSON.stringify({
      version: 1,
      variables: {
        LEGACY: {
          label: '',
          description: '',
          source: 'manual',
          permissions: {
            human: { read: false, write: false, delete: false },
            ai: { read: true, write: false, delete: true },
          },
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      },
    }),
  )
  const row = await getVariable(host, 'LEGACY', 'human')
  assert.deepEqual(row.permissions, { read: true, write: false, delete: true })
  assert.deepEqual(row.can, { read: true, write: true, delete: true })
  await saveVariable(host, { name: 'LEGACY', description: 'updated' }, 'human')
  const raw = JSON.parse(await readFile(variablesPath(), 'utf8')) as {
    variables: Record<string, { permissions: unknown }>
  }
  assert.deepEqual(raw.variables['LEGACY']?.permissions, { read: true, write: false, delete: true })
})

test('names are POSIX identifiers, references are not stolen, and the document lands under DSH_HOME', async () => {
  const { host, values } = fakeHost()
  await assert.rejects(saveVariable(host, { name: '中文', value: 'x' }, 'human'), /POSIX/)
  values.set('TAKEN', 'external')
  await assert.rejects(saveVariable(host, { name: 'TAKEN', value: 'x' }, 'human'), /已被其他来源使用/)
  assert.equal(values.get('TAKEN'), 'external')
  assert.equal(variablesPath(), join(home, 'dsh-tool-manage', 'variables.json'))
})
