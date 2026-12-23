/**
 * Issue and issue-settings routes.
 */
import type { IssueSeverity, IssueStatus, IssueTargetKind } from '../../shared/issues.ts'
import { DEFAULT_ISSUE_PROMPT_TEMPLATE } from '../../shared/issue-prompt.ts'
import { readIssueSettings, updateIssueSettings } from '../issue-settings.ts'
import {
  countIssues,
  listIssues,
  setIssueKind,
  setIssueSeverity,
  setIssueStatus,
  setIssueStatuses,
} from '../issues/index.ts'
import {
  booleanOf,
  hasField,
  readJson,
  requireGet,
  requirePost,
  sendJson,
  stringOf,
  type RouteRegister,
} from './http.ts'
import {
  ISSUES_PATH,
  ISSUE_COUNTS_PATH,
  ISSUE_KIND_PATH,
  ISSUE_SETTINGS_PATH,
  ISSUE_SEVERITY_PATH,
  ISSUE_STATUS_BATCH_PATH,
  ISSUE_STATUS_PATH,
} from './paths.ts'

/** Register every issue route. */
export function registerIssueRoutes(register: RouteRegister): void {
  register(ISSUES_PATH, async (req, res) => {
    if (!requireGet(req, res)) return
    sendJson(res, 200, { ok: true, ...(await listIssues()) })
  })

  register(ISSUE_STATUS_PATH, async (req, res) => {
    if (!requirePost(req, res)) return
    const body = await readJson(req)
    const id = stringOf(body, 'id')
    const status = stringOf(body, 'status')
    if (id === undefined || status === undefined) {
      sendJson(res, 400, { ok: false, error: '缺少 id / status' })
      return
    }
    const issue = await setIssueStatus(id, status as IssueStatus)
    sendJson(res, 200, { ok: true, issue })
  })

  register(ISSUE_STATUS_BATCH_PATH, async (req, res) => {
    if (!requirePost(req, res)) return
    const body = await readJson(req)
    const ids = typeof body === 'object' && body !== null ? Reflect.get(body, 'ids') : undefined
    const status = stringOf(body, 'status')
    if (!Array.isArray(ids) || status === undefined) {
      sendJson(res, 400, { ok: false, error: '缺少 ids / status' })
      return
    }
    const result = await setIssueStatuses(ids as string[], status as IssueStatus)
    sendJson(res, 200, { ok: true, issues: result.issues, missing: result.missing })
  })

  register(ISSUE_SEVERITY_PATH, async (req, res) => {
    if (!requirePost(req, res)) return
    const body = await readJson(req)
    const id = stringOf(body, 'id')
    const severity = stringOf(body, 'severity')
    if (id === undefined || severity === undefined) {
      sendJson(res, 400, { ok: false, error: '缺少 id / severity' })
      return
    }
    const issue = await setIssueSeverity(id, severity as IssueSeverity)
    sendJson(res, 200, { ok: true, issue })
  })

  register(ISSUE_KIND_PATH, async (req, res) => {
    if (!requirePost(req, res)) return
    const body = await readJson(req)
    const id = stringOf(body, 'id')
    const kind = stringOf(body, 'kind')
    if (id === undefined || kind === undefined) {
      sendJson(res, 400, { ok: false, error: '缺少 id / kind' })
      return
    }
    const issue = await setIssueKind(id, kind as IssueTargetKind)
    sendJson(res, 200, { ok: true, issue })
  })

  register(ISSUE_COUNTS_PATH, async (req, res) => {
    if (!requireGet(req, res)) return
    sendJson(res, 200, { ok: true, counts: await countIssues() })
  })

  register(ISSUE_SETTINGS_PATH, async (req, res) => {
    if (req.method === 'GET') {
      const read = await readIssueSettings()
      sendJson(res, 200, {
        ok: true,
        promptTemplate: read.settings.promptTemplate,
        defaultTemplate: DEFAULT_ISSUE_PROMPT_TEMPLATE,
        allowMcpDelete: read.settings.allowMcpDelete,
        warnings: read.warnings,
        ...(read.writeBlocked ? { writeBlocked: true } : {}),
      })
      return
    }
    if (!requirePost(req, res)) return
    const body = await readJson(req)
    const promptTemplate = stringOf(body, 'promptTemplate')
    const allowMcpDelete = booleanOf(body, 'allowMcpDelete')
    if (hasField(body, 'promptTemplate') && promptTemplate === undefined) {
      sendJson(res, 400, { ok: false, error: 'promptTemplate 必须是字符串' })
      return
    }
    if (hasField(body, 'allowMcpDelete') && allowMcpDelete === undefined) {
      sendJson(res, 400, { ok: false, error: 'allowMcpDelete 必须是布尔值' })
      return
    }
    if (promptTemplate === undefined && allowMcpDelete === undefined) {
      sendJson(res, 400, { ok: false, error: '缺少 promptTemplate 或 allowMcpDelete' })
      return
    }
    const settings = await updateIssueSettings({
      ...(promptTemplate === undefined ? {} : { promptTemplate }),
      ...(allowMcpDelete === undefined ? {} : { allowMcpDelete }),
    })
    sendJson(res, 200, {
      ok: true,
      promptTemplate: settings.promptTemplate,
      allowMcpDelete: settings.allowMcpDelete,
    })
  })
}
