/**
 * Variable routes.
 */
import type { HostContext } from '../context.ts'
import { deleteVariable, listVariables, saveVariable } from '../variables.ts'
import { readJson, requireGet, requirePost, sendJson, stringOf, type RouteRegister } from './http.ts'
import { VARIABLES_PATH, VARIABLE_DELETE_PATH, VARIABLE_SAVE_PATH } from './paths.ts'

/** Register every variable route. */
export function registerVariableRoutes(register: RouteRegister, ctx: HostContext): void {
  register(VARIABLES_PATH, async (req, res) => {
    if (!requireGet(req, res)) return
    sendJson(res, 200, { ok: true, ...(await listVariables(ctx, 'human')) })
  })

  register(VARIABLE_SAVE_PATH, async (req, res) => {
    if (!requirePost(req, res)) return
    const body = await readJson(req)
    const name = stringOf(body, 'name')
    if (name === undefined) {
      sendJson(res, 400, { ok: false, error: '缺少 name' })
      return
    }
    const record = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}
    const variable = await saveVariable(
      ctx,
      {
        name,
        ...(stringOf(body, 'label') === undefined ? {} : { label: stringOf(body, 'label') }),
        ...(stringOf(body, 'description') === undefined ? {} : { description: stringOf(body, 'description') }),
        ...(stringOf(body, 'value') === undefined ? {} : { value: stringOf(body, 'value') }),
        ...(record['permissions'] === undefined
          ? {}
          : { permissions: record['permissions'] as Parameters<typeof saveVariable>[1]['permissions'] }),
      },
      'human',
    )
    sendJson(res, 200, { ok: true, variable })
  })

  register(VARIABLE_DELETE_PATH, async (req, res) => {
    if (!requirePost(req, res)) return
    const body = await readJson(req)
    const name = stringOf(body, 'name')
    if (name === undefined) {
      sendJson(res, 400, { ok: false, error: '缺少 name' })
      return
    }
    await deleteVariable(ctx, name, 'human')
    sendJson(res, 200, { ok: true })
  })
}
