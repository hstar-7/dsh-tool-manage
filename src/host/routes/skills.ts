/**
 * Skill and skill-root routes.
 */
import { skillIssues } from '../config-health.ts'
import type { HostContext } from '../context.ts'
import type { McpPolicyController } from '../policy/index.ts'
import { allSkillRoots, saveCustomSkillDirectories } from '../skill-roots.ts'
import {
  createSkillDocument,
  deleteSkillDocument,
  listSkills,
  readSkillDocument,
  readSkillResource,
  readRuntimeSkillDocument,
  saveSkillDocument,
  skillRegistryOf,
} from '../skills/index.ts'
import { readJson, requireGet, requirePost, sendJson, stringOf, type RouteRegister } from './http.ts'
import {
  SKILLS_PATH,
  SKILL_CREATE_PATH,
  SKILL_DELETE_PATH,
  SKILL_READ_PATH,
  SKILL_RESOURCE_PATH,
  SKILL_ROOTS_PATH,
  SKILL_SAVE_PATH,
} from './paths.ts'

/** Register every skill route. */
export function registerSkillRoutes(register: RouteRegister, ctx: HostContext, policy: McpPolicyController): void {
  register(SKILLS_PATH, async (req, res) => {
    if (!requireGet(req, res)) return
    const roots = await allSkillRoots()
    const result = await listSkills(skillRegistryOf(ctx), roots)
    const complete = result.complete
    const issues = skillIssues(
      policy.current(),
      result.skills.map((skill) => skill.name),
      complete,
    )
    sendJson(res, 200, { ok: true, ...result, complete, issues })
  })

  register(SKILL_ROOTS_PATH, async (req, res) => {
    if (req.method === 'GET') {
      const roots = await allSkillRoots()
      sendJson(res, 200, {
        ok: true,
        roots,
        directories: roots.filter((root) => root.custom === true).map((root) => root.path),
      })
      return
    }
    if (req.method !== 'POST') {
      res.statusCode = 405
      res.setHeader('allow', 'GET, POST')
      res.end()
      return
    }
    const body = await readJson(req)
    const directories = typeof body === 'object' && body !== null ? Reflect.get(body, 'directories') : undefined
    await saveCustomSkillDirectories(directories)
    sendJson(res, 200, { ok: true, roots: await allSkillRoots() })
  })

  register(SKILL_RESOURCE_PATH, async (req, res) => {
    if (!requirePost(req, res)) return
    const body = await readJson(req)
    const path = stringOf(body, 'path')
    const resource = stringOf(body, 'resource')
    if (path === undefined || resource === undefined) {
      sendJson(res, 400, { ok: false, error: '缺少 path / resource' })
      return
    }
    sendJson(res, 200, {
      ok: true,
      resource: await readSkillResource(skillRegistryOf(ctx), path, resource, await allSkillRoots()),
    })
  })

  register(SKILL_READ_PATH, async (req, res) => {
    if (!requirePost(req, res)) return
    const body = await readJson(req)
    const path = stringOf(body, 'path')
    const name = stringOf(body, 'name')
    if (path === undefined && name === undefined) {
      sendJson(res, 400, { ok: false, error: '缺少 path / name' })
      return
    }
    sendJson(res, 200, {
      ok: true,
      skill:
        path === undefined
          ? await readRuntimeSkillDocument(skillRegistryOf(ctx), name ?? '')
          : await readSkillDocument(skillRegistryOf(ctx), path, await allSkillRoots()),
    })
  })

  register(SKILL_SAVE_PATH, async (req, res) => {
    if (!requirePost(req, res)) return
    const body = await readJson(req)
    if (typeof body !== 'object' || body === null) {
      sendJson(res, 400, { ok: false, error: '请求体无效' })
      return
    }
    const path = stringOf(body, 'path')
    if (path === undefined) {
      sendJson(res, 400, { ok: false, error: '缺少 path' })
      return
    }
    const content = stringOf(body, 'content')
    const fields = Reflect.get(body, 'fields')
    const bodyText = stringOf(body, 'body')
    const skill = await saveSkillDocument(
      skillRegistryOf(ctx),
      fields === undefined
        ? { path, ...(content === undefined ? {} : { content }) }
        : {
            path,
            fields: fields as {
              name: string
              description: string
              whenToUse: string
              disableModelInvocation: boolean
              userInvocable: boolean
            },
            body: bodyText ?? '',
          },
      await allSkillRoots(),
    )
    sendJson(res, 200, { ok: true, skill })
  })

  register(SKILL_CREATE_PATH, async (req, res) => {
    if (!requirePost(req, res)) return
    const body = await readJson(req)
    if (typeof body !== 'object' || body === null) {
      sendJson(res, 400, { ok: false, error: '请求体无效' })
      return
    }
    const rootKey = stringOf(body, 'rootKey')
    const name = stringOf(body, 'name')
    const description = stringOf(body, 'description')
    if (rootKey === undefined || name === undefined || description === undefined) {
      sendJson(res, 400, { ok: false, error: '缺少 rootKey / name / description' })
      return
    }
    const whenToUse = stringOf(body, 'whenToUse')
    const bodyText = stringOf(body, 'body')
    const skill = await createSkillDocument(
      skillRegistryOf(ctx),
      {
        rootKey,
        name,
        description,
        ...(whenToUse === undefined ? {} : { whenToUse }),
        ...(bodyText === undefined ? {} : { body: bodyText }),
        disableModelInvocation: Reflect.get(body, 'disableModelInvocation') === true,
        userInvocable: Reflect.get(body, 'userInvocable') !== false,
      },
      await allSkillRoots(),
    )
    sendJson(res, 200, { ok: true, skill })
  })

  register(SKILL_DELETE_PATH, async (req, res) => {
    if (!requirePost(req, res)) return
    const body = await readJson(req)
    const path = stringOf(body, 'path')
    if (path === undefined) {
      sendJson(res, 400, { ok: false, error: '缺少 path' })
      return
    }
    await deleteSkillDocument(path, await allSkillRoots())
    sendJson(res, 200, { ok: true })
  })
}
