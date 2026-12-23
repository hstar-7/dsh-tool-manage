/**
 * Tool-group, Other-tools, and config-issue delete routes.
 */
import type { HostContext } from '../context.ts'
import type { DevTargetStore } from '../dev-targets.ts'
import { collectOtherTools } from '../other-tools.ts'
import type { McpPolicyController } from '../policy/index.ts'
import {
  readJson,
  requireGet,
  requirePost,
  sendJson,
  stringOf,
  type RouteRegister,
  type ToolManagerRouteDeps,
} from './http.ts'
import { assertProtectionWritable, otherToolsPayload } from './payload.ts'
import {
  CONFIG_ISSUE_DELETE_PATH,
  OTHER_TOOLS_PATH,
  TOOL_GROUPS_PATH,
  TOOL_GROUP_ASSIGN_PATH,
  TOOL_GROUP_DELETE_PATH,
  TOOL_GROUP_SAVE_PATH,
} from './paths.ts'

/** Register every tool-group and Other-tools route. */
export function registerGroupRoutes(
  register: RouteRegister,
  ctx: HostContext,
  policy: McpPolicyController,
  deps: ToolManagerRouteDeps,
  devStore: DevTargetStore,
): void {
  register(OTHER_TOOLS_PATH, async (req, res) => {
    if (!requireGet(req, res)) return
    sendJson(res, 200, { ok: true, ...otherToolsPayload(ctx, policy, deps) })
  })

  register(TOOL_GROUPS_PATH, async (req, res) => {
    if (!requireGet(req, res)) return
    const payload = otherToolsPayload(ctx, policy, deps)
    sendJson(res, 200, {
      ok: true,
      groups: payload.groups,
      assignments: payload.assignments,
      ...(payload.protection === undefined ? {} : { protection: payload.protection }),
      issues: payload.issues,
      warnings: payload.warnings,
      denyMode: payload.denyMode,
    })
  })

  register(TOOL_GROUP_SAVE_PATH, async (req, res) => {
    if (!requirePost(req, res)) return
    assertProtectionWritable(deps)
    const body = await readJson(req)
    const name = stringOf(body, 'name')
    const id = stringOf(body, 'id')
    const description = stringOf(body, 'description')
    if (id === undefined) {
      if (name === undefined) {
        sendJson(res, 400, { ok: false, error: '缺少 name' })
        return
      }
      await deps.groups.createGroup(name, description)
    } else {
      if (name === undefined && description === undefined) {
        sendJson(res, 400, { ok: false, error: '缺少 name 或 description' })
        return
      }
      await deps.groups.saveGroup(id, {
        ...(name === undefined ? {} : { name }),
        ...(description === undefined ? {} : { description }),
      })
    }
    policy.reapply()
    sendJson(res, 200, { ok: true, ...otherToolsPayload(ctx, policy, deps) })
  })

  register(TOOL_GROUP_DELETE_PATH, async (req, res) => {
    if (!requirePost(req, res)) return
    assertProtectionWritable(deps)
    const body = await readJson(req)
    const id = stringOf(body, 'id')
    if (id === undefined) {
      sendJson(res, 400, { ok: false, error: '缺少 id' })
      return
    }
    await deps.groups.deleteGroup(id)
    const next = { ...policy.current(), toolGroups: { ...policy.current().toolGroups } }
    if (Object.hasOwn(next.toolGroups, id)) {
      delete next.toolGroups[id]
      await policy.save(next)
    } else {
      policy.reapply()
    }
    if (devStore.list().targets.some((target) => target.kind === 'tool-group' && target.name === id)) {
      try {
        await devStore.set('tool-group', id, false)
      } catch {
        // The group is already gone; a failed mark cleanup must not undo it.
      }
    }
    sendJson(res, 200, { ok: true, ...otherToolsPayload(ctx, policy, deps) })
  })

  register(TOOL_GROUP_ASSIGN_PATH, async (req, res) => {
    if (!requirePost(req, res)) return
    assertProtectionWritable(deps)
    const body = await readJson(req)
    const tool = stringOf(body, 'tool')
    const rawTools = typeof body === 'object' && body !== null ? Reflect.get(body, 'tools') : undefined
    const tools = Array.isArray(rawTools)
      ? rawTools.filter((entry): entry is string => typeof entry === 'string')
      : tool === undefined
        ? []
        : [tool]
    const group = stringOf(body, 'group')
    if (tools.length === 0 || group === undefined) {
      sendJson(res, 400, { ok: false, error: '缺少 tool(s) / group' })
      return
    }
    const known = new Set(collectOtherTools(ctx).tools.map((entry) => entry.name))
    await deps.groups.assignTools(tools.slice(0, 200), group, known)
    policy.reapply()
    sendJson(res, 200, { ok: true, ...otherToolsPayload(ctx, policy, deps) })
  })

  register(CONFIG_ISSUE_DELETE_PATH, async (req, res) => {
    if (!requirePost(req, res)) return
    assertProtectionWritable(deps)
    const body = await readJson(req)
    const source = stringOf(body, 'source')
    const rawItems = typeof body === 'object' && body !== null ? Reflect.get(body, 'items') : undefined
    if ((source !== 'mcp' && source !== 'skill' && source !== 'tool-group') || !Array.isArray(rawItems)) {
      sendJson(res, 400, { ok: false, error: '缺少 source / items' })
      return
    }
    const items = rawItems
      .filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
      .slice(0, 200)
    const payload = otherToolsPayload(ctx, policy, deps)
    const next = {
      ...policy.current(),
      mcp: { ...policy.current().mcp },
      skillInjection: { ...policy.current().skillInjection },
      toolGroups: { ...policy.current().toolGroups },
    }
    let deleted = 0
    let skipped = 0
    let policyChanged = false
    for (const item of items) {
      const owner = typeof item['owner'] === 'string' ? item['owner'] : undefined
      const name = typeof item['name'] === 'string' ? item['name'] : undefined
      if (owner === undefined || name === undefined) {
        skipped++
        continue
      }
      const issue = payload.issues.find(
        (candidate) => candidate.source === source && candidate.owner === owner && candidate.name === name,
      )
      if (issue === undefined) {
        skipped++
        continue
      }
      if (source === 'tool-group') {
        if (issue.owner === issue.name) {
          if (issue.kind !== 'invalid') {
            skipped++
            continue
          }
          delete next.toolGroups[issue.owner]
          policyChanged = true
          deleted++
        } else {
          await deps.groups.clearAssignment(issue.name)
          deleted++
        }
        continue
      }
      if (issue.kind !== 'invalid') {
        skipped++
        continue
      }
      if (source === 'mcp') {
        delete next.mcp[issue.owner]
        policyChanged = true
        deleted++
      } else {
        delete next.skillInjection[issue.owner]
        policyChanged = true
        deleted++
      }
    }
    if (policyChanged) await policy.save(next)
    else policy.reapply()
    sendJson(res, 200, { ok: true, deleted, skipped })
  })
}
