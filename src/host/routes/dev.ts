/**
 * DEV target routes.
 */
import type { DevTargetKind } from '../../shared/dev.ts'
import type { DevTargetStore } from '../dev-targets.ts'
import { hasToolGroup } from '../groups/index.ts'
import {
  readJson,
  requireGet,
  requirePost,
  sendJson,
  stringOf,
  type RouteRegister,
  type ToolManagerRouteDeps,
} from './http.ts'
import { DEV_TARGETS_PATH, DEV_TARGET_SET_PATH } from './paths.ts'

/** Register every DEV target route. */
export function registerDevRoutes(register: RouteRegister, deps: ToolManagerRouteDeps, devStore: DevTargetStore): void {
  register(DEV_TARGETS_PATH, async (req, res) => {
    if (!requireGet(req, res)) return
    sendJson(res, 200, { ok: true, ...devStore.list() })
  })

  register(DEV_TARGET_SET_PATH, async (req, res) => {
    if (!requirePost(req, res)) return
    const body = await readJson(req)
    const kind = stringOf(body, 'kind')
    const name = stringOf(body, 'name')
    const enabled = typeof body === 'object' && body !== null ? Reflect.get(body, 'enabled') : undefined
    if (kind === undefined || name === undefined || typeof enabled !== 'boolean') {
      sendJson(res, 400, { ok: false, error: '缺少 kind / name / enabled' })
      return
    }
    const protection = deps.protection()
    if (protection.status.error !== undefined) throw new Error(`保护配置不可用：${protection.status.error}`)
    if (kind === 'tool-group') {
      if (!hasToolGroup(deps.groups.current(), name)) throw new Error('分组不存在')
      const locked = name === 'default' || protection.config?.groups[name]?.locked.includes('groupTest') === true
      if (locked) throw new Error('该分组受保护，不能开启组级测试模式')
    }
    if (kind === 'tool') {
      const locked = protection.config?.tools[name]?.locked ?? []
      if (name === 'run_code' || locked.includes('toolTest')) {
        throw new Error('该工具受保护，不能开启测试模式')
      }
    }
    const result = await devStore.set(kind as DevTargetKind, name, enabled)
    sendJson(res, 200, { ok: true, ...result })
  })
}
