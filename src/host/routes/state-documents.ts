/**
 * State document inspection, export, and reset routes (D-018 §4).
 */
import type { DevTargetStore } from '../dev-targets.ts'
import type { McpPolicyController } from '../policy/controller.ts'
import { exportStateDocument, listStateDocuments, resetStateDocument } from '../state-documents.ts'
import {
  readJson,
  requireGet,
  requirePost,
  sendJson,
  stringOf,
  type RouteRegister,
  type ToolManagerRouteDeps,
} from './http.ts'
import { STATE_DOCUMENTS_PATH, STATE_DOCUMENT_EXPORT_PATH, STATE_DOCUMENT_RESET_PATH } from './paths.ts'

/** Register every state-document route. */
export function registerStateDocumentRoutes(
  register: RouteRegister,
  policy: McpPolicyController,
  devStore: DevTargetStore,
  deps: ToolManagerRouteDeps,
): void {
  register(STATE_DOCUMENTS_PATH, async (req, res) => {
    if (!requireGet(req, res)) return
    sendJson(res, 200, { ok: true, ...(await listStateDocuments()) })
  })

  register(STATE_DOCUMENT_EXPORT_PATH, async (req, res) => {
    if (!requirePost(req, res)) return
    const body = await readJson(req)
    const file = stringOf(body, 'file')
    if (file === undefined || file === '') {
      sendJson(res, 400, { ok: false, error: '缺少 file' })
      return
    }
    sendJson(res, 200, { ok: true, document: await exportStateDocument(file) })
  })

  register(STATE_DOCUMENT_RESET_PATH, async (req, res) => {
    if (!requirePost(req, res)) return
    const body = await readJson(req)
    const file = stringOf(body, 'file')
    if (file === undefined || file === '') {
      sendJson(res, 400, { ok: false, error: '缺少 file' })
      return
    }
    const confirm = typeof body === 'object' && body !== null ? Reflect.get(body, 'confirm') : undefined
    if (confirm !== true) {
      sendJson(res, 400, { ok: false, error: '重置需要 confirm: true' })
      return
    }
    const document = await resetStateDocument(file, { policy, groups: deps.groups, devStore })
    sendJson(res, 200, { ok: true, document })
  })
}
