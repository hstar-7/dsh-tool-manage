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
  await setIssueStatus(first.issue.id, 'resolved')

  const again = await reportIssue(ctx, {
    target: { kind: 'unbound', name: 'tool' },
    title: 'broken',
    detail: 'x',
  })
  assert.equal(again.created, false)
  assert.equal(again.reopened, true)
  assert.equal(again.issue.status, 'open')
  assert.ok(again.issue.reopenedAt !== undefined)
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
  assert.equal(lowered.severitySource, 'human')

  const afterHuman = await reportIssue(ctx, {
    target: { kind: 'unbound', name: 'x' },
    title: 'slow',
    detail: 'takes 30s',
    severity: 'blocking',
  })
  assert.equal(afterHuman.issue.severity, 'suggestion', 'a human decision must survive a later report')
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
