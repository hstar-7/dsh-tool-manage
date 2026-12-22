/**
 * Built browser bundle checks: the panel header shows the published package
 * version, and the sidebar row registers the open-issue trailing badge.
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'

test('client bundle carries the package version and sidebar issue badge', async () => {
  const pkg = JSON.parse(await readFile(join(process.cwd(), 'package.json'), 'utf8')) as { version: string }
  const bundle = await readFile(join(process.cwd(), 'lib/client.js'), 'utf8')
  assert.ok(bundle.includes(JSON.stringify(pkg.version)), 'client bundle must embed the package version')
  assert.ok(bundle.includes('tm-version'), 'panel header must render the version chip')
  assert.ok(bundle.includes('sidebar.panellist.trailing'), 'sidebar row must register its trailing badge')
  assert.ok(bundle.includes('tm-sidebarBadge'), 'the sidebar badge must render its own count element')
})
