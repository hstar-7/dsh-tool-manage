/**
 * Issue report storage: dedupe, reopen, validation, and a damaged document.
 * Each test points DSH_HOME at a fresh temporary directory, so no real profile
 * state is read or written.
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import {
  countIssues,
  DEFAULT_ISSUE_PROMPT_TEMPLATE,
  deleteIssue,
  getIssue,
  issueSettingsPath,
  issuesPath,
  listIssues,
  readIssueDocument,
  readIssueSettings,
  renderIssuePrompt,
  reportIssue,
  resolveIssueTarget,
  saveIssueSettings,
  setIssueSeverity,
  setIssueKind,
  setIssueStatus,
  setIssueStatuses,
  ToolError,
  updateIssueSettings,
  updateIssue,
  attachToolManagerRoutes,
} from '../lib/index.js'

/** A Host stand-in: unbound and skill targets do not consult it. */
const ctx = { get: () => undefined } as never

const previousHome = process.env.DSH_HOME

after(() => {
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
})

/** Point DSH_HOME at a fresh directory. */
async function tempHome(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-issues-'))
  process.env.DSH_HOME = dir
  return dir
}

/** Write one local Skill bundle. */
async function writeSkill(home: string, name: string): Promise<string> {
  const directory = join(home, 'skills', name)
  await mkdir(directory, { recursive: true })
  const path = join(directory, 'SKILL.md')
  await writeFile(path, `---\nname: ${name}\ndescription: Demo skill.\n---\n\nBody\n`, 'utf8')
  return path
}

test('deduplicates the same target and normalized title and fills evidence', async () => {
  await tempHome()
  const first = await reportIssue(ctx, {
    target: { kind: 'unbound', name: 'fmt tool' },
    title: 'fails on  empty input',
    detail: 'It exits 1.',
  })
  assert.equal(first.created, true)
  assert.equal(first.issue.count, 1)

  const second = await reportIssue(ctx, {
    target: { kind: 'unbound', name: 'fmt tool' },
    title: 'Fails on empty input',
    detail: 'A different detail is ignored.',
    evidence: 'exit 1',
  })
  assert.equal(second.created, false)
  assert.equal(second.issue.count, 2)
  assert.equal(second.issue.detail, 'It exits 1.')
  assert.equal(second.issue.evidence, 'exit 1')

  const listed = await listIssues()
  assert.equal(listed.issues.length, 1)
  assert.equal(listed.counts.open, 1)

  const emptyEvidence = await reportIssue(ctx, {
    target: { kind: 'unbound', name: 'fmt tool' },
    title: 'empty evidence is optional',
    detail: 'd',
    evidence: '   ',
  })
  assert.equal(emptyEvidence.issue.evidence, undefined)
})

test('reports a resolved issue again as a reopen', async () => {
  await tempHome()
  const first = await reportIssue(ctx, {
    target: { kind: 'unbound', name: 'tool' },
    title: 'broken',
    detail: 'x',
  })
  await updateIssue(first.issue.id, { status: 'resolved', resolution: 'patched the parser' }, 'agent')

  const again = await reportIssue(ctx, {
    target: { kind: 'unbound', name: 'tool' },
    title: 'broken',
    detail: 'x',
  })
  assert.equal(again.created, false)
  assert.equal(again.reopened, true)
  assert.equal(again.issue.status, 'open')
  assert.ok(again.issue.reopenedAt !== undefined)
  assert.equal(again.issue.resolution, undefined, 'a reopened issue clears its old resolution note')
  assert.equal(again.issue.resolvedAt, undefined)
  assert.equal(again.issue.resolvedBy, undefined)
})

test('reports an archived issue again as a reopen', async () => {
  await tempHome()
  const first = await reportIssue(ctx, {
    target: { kind: 'unbound', name: 'tool' },
    title: 'broken',
    detail: 'x',
  })
  await updateIssue(first.issue.id, { status: 'resolved', resolution: 'fix' }, 'agent')
  const archived = await setIssueStatus(first.issue.id, 'archived')
  assert.equal(archived.status, 'archived')
  assert.ok(archived.archivedAt !== undefined)

  const again = await reportIssue(ctx, {
    target: { kind: 'unbound', name: 'tool' },
    title: 'broken',
    detail: 'x',
  })
  assert.equal(again.reopened, true)
  assert.equal(again.issue.status, 'open')
  assert.equal(again.issue.archivedAt, undefined)
})

test('keeps a dismissed issue dismissed when it is reported again', async () => {
  await tempHome()
  const first = await reportIssue(ctx, {
    target: { kind: 'unbound', name: 'tool' },
    title: 'noise',
    detail: 'x',
  })
  await setIssueStatus(first.issue.id, 'dismissed')

  const again = await reportIssue(ctx, {
    target: { kind: 'unbound', name: 'tool' },
    title: 'noise',
    detail: 'x',
  })
  assert.equal(again.reopened, false)
  assert.equal(again.issue.status, 'dismissed')
  assert.equal(again.issue.count, 2)
})

test('rejects unknown targets and oversized fields', async () => {
  const home = await tempHome()
  await writeSkill(home, 'demo')

  await assert.rejects(
    () =>
      reportIssue(ctx, {
        target: { kind: 'tool', name: 'definitely-not-a-tool' },
        title: 't',
        detail: 'd',
      }),
    (error: unknown) => error instanceof ToolError && error.code === 'not_found',
  )

  await assert.rejects(
    () =>
      reportIssue(ctx, {
        target: { kind: 'skill', name: 'missing' },
        title: 't',
        detail: 'd',
      }),
    (error: unknown) => error instanceof ToolError && error.code === 'not_found',
  )

  await assert.rejects(
    () =>
      reportIssue(ctx, {
        target: { kind: 'mcp', name: 'not-a-public-name' },
        title: 't',
        detail: 'd',
      }),
    (error: unknown) => error instanceof ToolError && error.code === 'invalid_argument',
  )

  await assert.rejects(
    () =>
      reportIssue(ctx, {
        target: { kind: 'unbound', name: 'x' },
        title: 't'.repeat(201),
        detail: 'd',
      }),
    (error: unknown) => error instanceof ToolError && error.code === 'invalid_argument',
  )

  await assert.rejects(
    () => resolveIssueTarget(ctx, { kind: 'unbound', name: 'x'.repeat(201) }),
    (error: unknown) => error instanceof ToolError && error.code === 'invalid_argument',
  )
})

test('resolves a writable local Skill and records its path', async () => {
  const home = await tempHome()
  const path = await writeSkill(home, 'demo')

  const target = await resolveIssueTarget(ctx, { kind: 'skill', name: 'demo' })
  assert.equal(target.kind, 'skill')
  assert.equal(target.path, path)
  assert.equal(target.writable, true)
  assert.equal(target.source, 'user-dsh')

  const reported = await reportIssue(ctx, {
    target,
    title: 'stale command',
    detail: 'The documented command does not exist.',
  })
  assert.equal(reported.created, true)
  assert.equal(reported.issue.target.path, path)
})

test('quarantines a damaged document and keeps writing', async () => {
  const home = await tempHome()
  await mkdir(join(home, 'dsh-tool-manage'), { recursive: true })
  await writeFile(issuesPath(), 'not json', 'utf8')

  const read = await readIssueDocument()
  assert.equal(read.document.issues.length, 0)
  assert.equal(read.writeBlocked, false)
  assert.equal(read.warnings.length, 1)

  const names = await readdir(join(home, 'dsh-tool-manage'))
  assert.ok(names.some((name) => name.startsWith('issues.json.corrupt-')))

  const reported = await reportIssue(ctx, {
    target: { kind: 'unbound', name: 'x' },
    title: 'after quarantine',
    detail: 'd',
  })
  assert.equal(reported.created, true)
})

test('refuses to overwrite an unsupported document version', async () => {
  const home = await tempHome()
  await mkdir(join(home, 'dsh-tool-manage'), { recursive: true })
  await writeFile(issuesPath(), JSON.stringify({ version: 2, issues: [] }), 'utf8')

  const read = await readIssueDocument()
  assert.equal(read.writeBlocked, true)

  await assert.rejects(
    () =>
      reportIssue(ctx, {
        target: { kind: 'unbound', name: 'x' },
        title: 't',
        detail: 'd',
      }),
    (error: unknown) => error instanceof ToolError && error.code === 'read_only',
  )
})

test('drops one damaged record but keeps the rest', async () => {
  const home = await tempHome()
  await mkdir(join(home, 'dsh-tool-manage'), { recursive: true })
  const now = new Date().toISOString()
  const good = {
    id: 'iss_good',
    target: { kind: 'unbound', name: 'x' },
    title: 'ok',
    detail: 'd',
    status: 'open',
    count: 1,
    firstSeen: now,
    lastSeen: now,
  }
  const bad = { ...good, id: 'iss_bad', title: '' }
  await writeFile(issuesPath(), JSON.stringify({ version: 1, issues: [good, bad] }), 'utf8')

  const read = await readIssueDocument()
  assert.equal(read.document.issues.length, 1)
  assert.equal(read.document.issues[0]?.id, 'iss_good')
  assert.equal(read.warnings.length > 0, true)
})

test('rejects an unknown issue id when changing status', async () => {
  await tempHome()
  await assert.rejects(
    () => setIssueStatus('iss_missing', 'resolved'),
    (error: unknown) => error instanceof ToolError && error.code === 'not_found',
  )
})

test('copies the stored document for a later read', async () => {
  const home = await tempHome()
  await reportIssue(ctx, {
    target: { kind: 'unbound', name: 'x' },
    title: 't',
    detail: 'd',
  })
  const raw = await readFile(issuesPath(), 'utf8')
  assert.match(raw, /"version": 1/)
  assert.match(raw, /iss_/)
  assert.equal((await readdir(join(home, 'dsh-tool-manage'))).length, 1)
  await rm(home, { recursive: true, force: true })
})

test('severity defaults to normal, escalates on repeat, and can be lowered by a human', async () => {
  await tempHome()
  const first = await reportIssue(ctx, {
    target: { kind: 'unbound', name: 'x' },
    title: 'slow',
    detail: 'takes 30s',
  })
  assert.equal(first.issue.severity, 'normal')

  const severe = await reportIssue(ctx, {
    target: { kind: 'unbound', name: 'x' },
    title: 'slow',
    detail: 'takes 30s',
    severity: 'severe',
  })
  assert.equal(severe.issue.severity, 'severe')

  const suggestion = await reportIssue(ctx, {
    target: { kind: 'unbound', name: 'x' },
    title: 'slow',
    detail: 'takes 30s',
    severity: 'suggestion',
  })
  assert.equal(suggestion.issue.severity, 'severe', 'a repeat report must not lower severity')

  const lowered = await setIssueSeverity(suggestion.issue.id, 'suggestion')
  assert.equal(lowered.severity, 'suggestion')
  assert.equal(lowered.severitySource, 'manual')

  const afterHuman = await reportIssue(ctx, {
    target: { kind: 'unbound', name: 'x' },
    title: 'slow',
    detail: 'takes 30s',
    severity: 'blocking',
  })
  assert.equal(afterHuman.issue.severity, 'suggestion', 'an explicit decision must survive a later report')
  assert.equal((await listIssues({ severity: 'suggestion' })).issues.length, 1)
  await assert.rejects(
    () => setIssueSeverity(suggestion.issue.id, 'urgent' as never),
    (error: unknown) => error instanceof ToolError && error.code === 'invalid_argument',
  )
})

test('an environment issue may leave the target name empty', async () => {
  await tempHome()
  const result = await reportIssue(ctx, {
    target: { kind: 'unbound', name: '' },
    title: 'slow startup',
    detail: 'The first turn takes 20s.',
  })
  assert.equal(result.issue.target.kind, 'unbound')
  assert.equal(result.issue.target.name, '')
  assert.equal((await countIssues()).open, 1)
})

test('old records without severity read as normal', async () => {
  const home = await tempHome()
  await mkdir(join(home, 'dsh-tool-manage'), { recursive: true })
  const now = new Date().toISOString()
  await writeFile(
    issuesPath(),
    JSON.stringify({
      version: 1,
      issues: [
        {
          id: 'iss_old',
          target: { kind: 'unbound', name: 'x' },
          title: 't',
          detail: 'd',
          status: 'open',
          count: 1,
          firstSeen: now,
          lastSeen: now,
        },
      ],
    }),
    'utf8',
  )
  const read = await readIssueDocument()
  assert.equal(read.document.issues[0]?.severity, 'normal')
})

test('prompt template settings default, save, and quarantine a damaged file', async () => {
  await tempHome()
  const initial = await readIssueSettings()
  assert.equal(initial.settings.promptTemplate, DEFAULT_ISSUE_PROMPT_TEMPLATE)
  assert.equal(initial.writeBlocked, false)

  await saveIssueSettings('custom {{issues}}')
  const saved = await readIssueSettings()
  assert.equal(saved.settings.promptTemplate, 'custom {{issues}}')

  await assert.rejects(
    () => saveIssueSettings('   '),
    (error: unknown) => error instanceof ToolError && error.code === 'invalid_argument',
  )

  await writeFile(issueSettingsPath(), '{ not json', 'utf8')
  const damaged = await readIssueSettings()
  assert.equal(damaged.settings.promptTemplate, DEFAULT_ISSUE_PROMPT_TEMPLATE)
  assert.equal(damaged.warnings.length > 0, true)
  assert.match(damaged.warnings[0] ?? '', /issue-settings\.json/)
})

test('issue settings keep the MCP delete permission with a default-off and backward-compatible field', async () => {
  await tempHome()
  const initial = await readIssueSettings()
  assert.equal(initial.settings.allowMcpDelete, false)

  await saveIssueSettings('custom {{issues}}')
  const templateOnly = await readIssueSettings()
  assert.equal(templateOnly.settings.allowMcpDelete, false)
  assert.equal(templateOnly.settings.promptTemplate, 'custom {{issues}}')

  await updateIssueSettings({ allowMcpDelete: true })
  const enabled = await readIssueSettings()
  assert.equal(enabled.settings.allowMcpDelete, true)
  assert.equal(enabled.settings.promptTemplate, 'custom {{issues}}')

  await saveIssueSettings('custom2 {{issues}}')
  const templateAgain = await readIssueSettings()
  assert.equal(templateAgain.settings.allowMcpDelete, true)
  assert.equal(templateAgain.settings.promptTemplate, 'custom2 {{issues}}')

  await assert.rejects(
    () => updateIssueSettings({}),
    (error: unknown) => error instanceof ToolError && error.code === 'invalid_argument',
  )
  await assert.rejects(
    () => updateIssueSettings({ allowMcpDelete: 'yes' as never }),
    (error: unknown) => error instanceof ToolError && error.code === 'invalid_argument',
  )

  await writeFile(
    issueSettingsPath(),
    JSON.stringify({ version: 1, promptTemplate: 'x {{issues}}', allowMcpDelete: 'invalid' }),
    'utf8',
  )
  const invalid = await readIssueSettings()
  assert.equal(invalid.settings.allowMcpDelete, false)
  assert.match(invalid.warnings.join(' '), /allowMcpDelete/)
})

test('deletes one issue and rejects an unknown id', async () => {
  await tempHome()
  const reported = await reportIssue(ctx, {
    target: { kind: 'unbound', name: 'cleanup' },
    title: 'temporary issue',
    detail: 'remove me',
  })
  assert.equal(await deleteIssue(reported.issue.id), reported.issue.id)
  assert.equal((await listIssues()).issues.length, 0)
  await assert.rejects(
    () => deleteIssue('iss_missing'),
    (error: unknown) => error instanceof ToolError && error.code === 'not_found',
  )
})

test('issue settings route persists prompt and delete permission together', async () => {
  await tempHome()
  const routes = new Map<string, (req: unknown, res: unknown) => Promise<void>>()
  const ctx = {
    inject(_names: unknown, callback: (child: unknown) => void): void {
      callback({
        effect(run: () => unknown): void {
          run()
        },
        webServer: {
          register(route: { path: string; handler: (req: unknown, res: unknown) => Promise<void> }): () => void {
            routes.set(route.path, route.handler)
            return () => {}
          },
        },
      })
    },
    get(): undefined {
      return undefined
    },
    on(): () => void {
      return () => {}
    },
  }
  attachToolManagerRoutes(ctx as never, {} as never, {} as never, {} as never)
  const invoke = async (
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ status: number; body: Record<string, unknown> }> => {
    const handler = routes.get(path)
    assert.ok(handler, path)
    const req = {
      method,
      async *[Symbol.asyncIterator]() {
        if (body !== undefined) yield Buffer.from(JSON.stringify(body))
      },
    }
    const res = {
      statusCode: 200,
      writableEnded: false,
      body: '',
      setHeader(): void {},
      on(): void {},
      end(text = ''): void {
        this.body = text
        this.writableEnded = true
      },
    }
    await handler(req, res)
    return { status: res.statusCode, body: JSON.parse(res.body) as Record<string, unknown> }
  }

  const initial = await invoke('GET', '/dsh-tool-manage/issue/settings')
  assert.equal(initial.status, 200)
  assert.equal(initial.body.allowMcpDelete, false)
  assert.equal(initial.body.promptTemplate, DEFAULT_ISSUE_PROMPT_TEMPLATE)

  const enabled = await invoke('POST', '/dsh-tool-manage/issue/settings', { allowMcpDelete: true })
  assert.equal(enabled.status, 200)
  assert.equal(enabled.body.allowMcpDelete, true)
  assert.equal(enabled.body.promptTemplate, DEFAULT_ISSUE_PROMPT_TEMPLATE)

  const template = await invoke('POST', '/dsh-tool-manage/issue/settings', { promptTemplate: 'custom {{issues}}' })
  assert.equal(template.status, 200)
  assert.equal(template.body.allowMcpDelete, true)
  assert.equal(template.body.promptTemplate, 'custom {{issues}}')

  const invalid = await invoke('POST', '/dsh-tool-manage/issue/settings', { allowMcpDelete: 'yes' })
  assert.equal(invalid.status, 400)
  assert.match(String(invalid.body.error), /allowMcpDelete/)
})

test('renders issue blocks, extra instructions, and falls back when the template has no placeholder', () => {
  const issue = {
    id: 'iss_demo',
    target: { kind: 'skill' as const, name: 'demo', path: '/tmp/SKILL.md', writable: true },
    title: 'empty input crashes',
    detail: 'Calling without args exits 1.',
    status: 'open' as const,
    severity: 'severe' as const,
    count: 2,
    firstSeen: new Date().toISOString(),
    lastSeen: new Date().toISOString(),
  }
  const labels = {
    severity: () => '严重',
    target: () => 'skill:demo',
    handling: () => 'fix it',
  }
  const prompt = renderIssuePrompt('Fix {{count}}:\n{{issues}}\nExtra: {{extra}}', [issue], 'careful', labels)
  assert.match(prompt, /Fix 1:/)
  assert.match(prompt, /\[严重\] empty input crashes/)
  assert.match(prompt, /skill:demo/)
  assert.match(prompt, /careful/)

  const fallback = renderIssuePrompt('No placeholders', [issue], 'more', labels)
  assert.match(fallback, /No placeholders/)
  assert.match(fallback, /skill:demo/)
  assert.match(fallback, /more/)

  const literal = { ...issue, title: 'mentions {{count}} and {{extra}}', detail: '模板里的 {{extra}} 没生效' }
  const untouched = renderIssuePrompt('Fix {{issues}}', [literal], 'only-this', labels)
  assert.match(untouched, /mentions \{\{count\}\} and \{\{extra\}\}/)
  assert.match(untouched, /模板里的 \{\{extra\}\} 没生效/)
})

test('batch status changes write once and report missing ids', async () => {
  await tempHome()
  const first = await reportIssue(ctx, {
    target: { kind: 'unbound', name: 'a' },
    title: 'a',
    detail: 'a',
  })
  const second = await reportIssue(ctx, {
    target: { kind: 'unbound', name: 'b' },
    title: 'b',
    detail: 'b',
  })
  const result = await setIssueStatuses([first.issue.id, second.issue.id, 'iss_missing'], 'resolved')
  assert.equal(result.issues.length, 2)
  assert.deepEqual(result.missing, ['iss_missing'])
  const listed = await listIssues({ status: 'resolved' })
  assert.equal(listed.issues.length, 2)
})

test('changes an issue target kind and persists it', async () => {
  await tempHome()
  const reported = await reportIssue(ctx, {
    target: { kind: 'unbound', name: 'lookup' },
    title: 'returns empty result',
    detail: 'It timed out.',
  })
  assert.equal(reported.issue.target.kind, 'unbound')

  const changed = await setIssueKind(reported.issue.id, 'mcp')
  assert.equal(changed.target.kind, 'mcp')
  assert.equal(changed.target.name, 'lookup')
  assert.equal((await listIssues({ kind: 'mcp' })).issues.length, 1)
  assert.equal((await listIssues({ kind: 'unbound' })).issues.length, 0)

  await assert.rejects(
    () => setIssueKind(reported.issue.id, 'unknown' as never),
    (error: unknown) => error instanceof ToolError && error.code === 'invalid_argument',
  )
  await assert.rejects(
    () => setIssueKind('iss_missing', 'tool'),
    (error: unknown) => error instanceof ToolError && error.code === 'not_found',
  )
})

test('Agent resolve records a fix note, and explicit updates are sticky', async () => {
  await tempHome()
  const reported = await reportIssue(ctx, {
    target: { kind: 'unbound', name: 'tool' },
    title: 'broken',
    detail: 'x',
  })
  await assert.rejects(
    () => updateIssue(reported.issue.id, { status: 'resolved' }, 'agent'),
    (error: unknown) => error instanceof ToolError && error.code === 'invalid_argument',
  )
  const resolved = await updateIssue(reported.issue.id, { status: 'resolved', resolution: 'fixed the parser' }, 'agent')
  assert.equal(resolved.status, 'resolved')
  assert.equal(resolved.resolution, 'fixed the parser')
  assert.equal(resolved.resolvedBy, 'agent')
  assert.ok(resolved.resolvedAt !== undefined)

  const updated = await updateIssue(reported.issue.id, { status: 'open', severity: 'severe' }, 'agent')
  assert.equal(updated.status, 'open')
  assert.equal(updated.severity, 'severe')
  assert.equal(updated.severitySource, 'manual')
  assert.equal(updated.resolution, undefined)

  const repeat = await reportIssue(ctx, {
    target: { kind: 'unbound', name: 'tool' },
    title: 'broken',
    detail: 'x',
    severity: 'blocking',
  })
  assert.equal(repeat.issue.severity, 'severe', 'an explicit Agent update is not raised by repeat reports')

  const changedKind = await updateIssue(reported.issue.id, { kind: 'mcp' }, 'agent')
  assert.equal(changedKind.target.kind, 'mcp')

  const full = await getIssue(reported.issue.id)
  assert.equal(full.id, reported.issue.id)
  await assert.rejects(
    () => getIssue('iss_missing'),
    (error: unknown) => error instanceof ToolError && error.code === 'not_found',
  )
})

test('archiving is human-only and only allowed from resolved', async () => {
  await tempHome()
  const reported = await reportIssue(ctx, {
    target: { kind: 'unbound', name: 'tool' },
    title: 'broken',
    detail: 'x',
  })
  await assert.rejects(
    () => updateIssue(reported.issue.id, { status: 'archived' }, 'agent'),
    (error: unknown) => error instanceof ToolError && error.code === 'invalid_argument',
  )
  await assert.rejects(
    () => setIssueStatus(reported.issue.id, 'archived'),
    (error: unknown) => error instanceof ToolError && error.code === 'invalid_argument',
  )
  await updateIssue(reported.issue.id, { status: 'resolved', resolution: 'fixed' }, 'agent')
  const archived = await setIssueStatus(reported.issue.id, 'archived')
  assert.equal(archived.status, 'archived')
  assert.equal(archived.resolution, 'fixed')
  assert.ok(archived.archivedAt !== undefined)

  const listed = await listIssues({ status: 'archived' })
  assert.equal(listed.issues.length, 1)
  const counts = await countIssues()
  assert.equal(counts.archived, 1)
  assert.equal(counts.resolved, 0)
  assert.equal(counts.open, 0)
})

test('batch archive rejects unresolved ids without partial writes', async () => {
  await tempHome()
  const first = await reportIssue(ctx, {
    target: { kind: 'unbound', name: 'a' },
    title: 'a',
    detail: 'a',
  })
  const second = await reportIssue(ctx, {
    target: { kind: 'unbound', name: 'b' },
    title: 'b',
    detail: 'b',
  })
  await setIssueStatus(first.issue.id, 'resolved')
  await assert.rejects(
    () => setIssueStatuses([first.issue.id, second.issue.id], 'archived'),
    (error: unknown) => error instanceof ToolError && error.code === 'invalid_argument',
  )
  assert.equal((await listIssues({ status: 'resolved' })).issues.length, 1)
  const result = await setIssueStatuses([first.issue.id], 'archived')
  assert.equal(result.issues.length, 1)
  assert.equal(result.issues[0]?.status, 'archived')
})

test('old severitySource values normalize to report/manual', async () => {
  const home = await tempHome()
  const now = new Date().toISOString()
  const base = {
    target: { kind: 'unbound', name: 'x' },
    title: 't',
    detail: 'd',
    status: 'open',
    severity: 'normal',
    count: 1,
    firstSeen: now,
    lastSeen: now,
  }
  await mkdir(join(home, 'dsh-tool-manage'), { recursive: true })
  await writeFile(
    issuesPath(),
    JSON.stringify({
      version: 1,
      issues: [
        { ...base, id: 'iss_a', severitySource: 'human' },
        { ...base, id: 'iss_b', severitySource: 'agent' },
        { ...base, id: 'iss_c', status: 'archived', archivedAt: now, resolvedBy: 'human' },
      ],
    }),
    'utf8',
  )
  const read = await readIssueDocument()
  assert.equal(read.document.issues.find((issue) => issue.id === 'iss_a')?.severitySource, 'manual')
  assert.equal(read.document.issues.find((issue) => issue.id === 'iss_b')?.severitySource, 'report')
  const archived = read.document.issues.find((issue) => issue.id === 'iss_c')
  assert.equal(archived?.status, 'archived')
  assert.equal(archived?.resolvedBy, 'human')
})
