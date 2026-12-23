/**
 * `skill_manage` actions.
 */
import type { SkillDocumentInfo, SkillSummaryInfo } from '../../shared/contracts.ts'
import type { HostContext } from '../context.ts'
import { allSkillRoots, saveCustomSkillDirectories } from '../skill-roots.ts'
import {
  createSkillDocument,
  deleteSkillDocument,
  listLocalSkills,
  listSkills,
  readSkillDocument,
  readSkillResource,
  readRuntimeSkillDocument,
  saveSkillDocument,
  skillRegistryOf,
} from '../skills/index.ts'
import {
  readBoolean,
  readString,
  readStringArray,
  requireConfirm,
  requireEnum,
  requireString,
  ToolError,
} from '../tool-kit.ts'

const SKILL_ACTIONS = ['list', 'get', 'create', 'update', 'delete', 'read_resource', 'list_roots', 'set_roots'] as const

/** One resolved writable-or-readonly skill file. */
interface ResolvedSkill {
  name: string
  path?: string
  writable: boolean
}

/** Find one skill file by path or by frontmatter name; local files win over runtime ones. */
async function resolveSkill(
  ctx: HostContext,
  options: { name?: string; path?: string; writable: boolean },
  roots: Awaited<ReturnType<typeof allSkillRoots>>,
): Promise<ResolvedSkill> {
  const registry = skillRegistryOf(ctx)
  if (options.path !== undefined) {
    const document = await readSkillDocument(registry, options.path, roots)
    if (options.writable && !document.writable) throw new Error('this skill file is not writable')
    return { name: document.name, path: document.path ?? options.path, writable: document.writable }
  }
  const name = options.name
  if (name === undefined || name.trim() === '') throw new Error('provide "name" or "path"')
  const local = await listLocalSkills(roots)
  const candidates = local.skills.filter((skill) => skill.name === name && skill.path !== undefined)
  const localMatch = candidates.find((skill) => skill.writable) ?? candidates[0]
  if (localMatch?.path !== undefined) {
    if (options.writable && !localMatch.writable) throw new Error(`skill "${name}" is read-only`)
    return { name: localMatch.name, path: localMatch.path, writable: localMatch.writable }
  }
  const all = await listSkills(registry, roots)
  const runtimeMatch = all.skills.find((skill) => skill.name === name)
  if (runtimeMatch === undefined) throw new Error(`unknown skill "${name}"`)
  if (options.writable) throw new Error(`skill "${name}" is provided at runtime and is read-only`)
  return {
    name: runtimeMatch.name,
    ...(runtimeMatch.path === undefined ? {} : { path: runtimeMatch.path }),
    writable: false,
  }
}

/** Keep the list payload compact: resource names, not per-file sizes. */
function summarizeSkill(skill: SkillSummaryInfo): Record<string, unknown> {
  const truncated = skill.description.length > 240
  return {
    name: skill.name,
    description: truncated ? `${skill.description.slice(0, 237)}…` : skill.description,
    ...(truncated ? { descriptionTruncated: true } : {}),
    ...(skill.path === undefined ? {} : { path: skill.path }),
    ...(skill.dir === undefined ? {} : { dir: skill.dir }),
    source: skill.source,
    sourceLabel: skill.sourceLabel,
    ...(skill.rootKey === undefined ? {} : { rootKey: skill.rootKey }),
    writable: skill.writable,
    valid: skill.valid,
    ...(skill.issue === undefined ? {} : { issue: skill.issue }),
    modelInvocable: skill.modelInvocable,
    userInvocable: skill.userInvocable,
    bytes: skill.bytes,
    resources: skill.resources.map((resource) => resource.name),
  }
}

/** Run one `skill_manage` action. */
export async function runSkillAction(ctx: HostContext, args: Record<string, unknown>): Promise<unknown> {
  const action = requireEnum(args, 'action', SKILL_ACTIONS)
  if (action === 'list_roots' || action === 'set_roots') return await runSkillRootsAction(action, args)
  const registry = skillRegistryOf(ctx)
  const roots = await allSkillRoots()
  if (action === 'list') {
    const result = await listSkills(registry, roots)
    return {
      roots: result.roots,
      skills: result.skills.map(summarizeSkill),
      warnings: result.warnings,
    }
  }
  if (action === 'get') {
    const resolved = await resolveSkill(
      ctx,
      {
        ...(readString(args, 'name') === undefined ? {} : { name: readString(args, 'name') }),
        ...(readString(args, 'path') === undefined ? {} : { path: readString(args, 'path') }),
        writable: false,
      },
      roots,
    )
    const document: SkillDocumentInfo =
      resolved.path === undefined
        ? await readRuntimeSkillDocument(registry, resolved.name)
        : await readSkillDocument(registry, resolved.path, roots)
    return { skill: document }
  }
  if (action === 'read_resource') {
    const resolved = await resolveSkill(
      ctx,
      {
        ...(readString(args, 'name') === undefined ? {} : { name: readString(args, 'name') }),
        ...(readString(args, 'path') === undefined ? {} : { path: readString(args, 'path') }),
        writable: false,
      },
      roots,
    )
    if (resolved.path === undefined) throw new Error('this skill has no resource directory')
    return { resource: await readSkillResource(registry, resolved.path, requireString(args, 'resource'), roots) }
  }
  if (action === 'create') {
    const rootKey = requireString(args, 'rootKey')
    const name = requireString(args, 'name')
    const description = requireString(args, 'description')
    const document = await createSkillDocument(
      registry,
      {
        rootKey,
        name,
        description,
        ...(readString(args, 'whenToUse') === undefined ? {} : { whenToUse: readString(args, 'whenToUse') }),
        ...(readString(args, 'body') === undefined ? {} : { body: readString(args, 'body') }),
        disableModelInvocation: readBoolean(args, 'disableModelInvocation') === true,
        userInvocable: readBoolean(args, 'userInvocable') !== false,
      },
      roots,
    )
    return { skill: document }
  }
  if (action === 'update') {
    const resolved = await resolveSkill(
      ctx,
      {
        ...(readString(args, 'name') === undefined ? {} : { name: readString(args, 'name') }),
        ...(readString(args, 'path') === undefined ? {} : { path: readString(args, 'path') }),
        writable: true,
      },
      roots,
    )
    if (resolved.path === undefined) throw new Error('this skill is provided at runtime and is read-only')
    const content = readString(args, 'content')
    const fields = {
      description: readString(args, 'description'),
      whenToUse: readString(args, 'whenToUse'),
      body: readString(args, 'body'),
      disableModelInvocation: readBoolean(args, 'disableModelInvocation'),
      userInvocable: readBoolean(args, 'userInvocable'),
    }
    const provided = Object.values(fields).some((value) => value !== undefined)
    if (content !== undefined && provided) throw new Error('provide "content" or form fields, not both')
    if (content === undefined && !provided) throw new Error('update requires "content" or at least one form field')
    if (content !== undefined) {
      return { skill: await saveSkillDocument(registry, { path: resolved.path, content }, roots) }
    }
    const current = await readSkillDocument(registry, resolved.path, roots)
    return {
      skill: await saveSkillDocument(
        registry,
        {
          path: resolved.path,
          fields: {
            name: current.valid ? current.name : (readString(args, 'name') ?? current.name),
            description: fields.description ?? current.description,
            whenToUse: fields.whenToUse ?? current.whenToUse ?? '',
            disableModelInvocation: fields.disableModelInvocation ?? !current.modelInvocable,
            userInvocable: fields.userInvocable ?? current.userInvocable,
          },
          body: fields.body ?? current.body,
        },
        roots,
      ),
    }
  }
  requireConfirm(args, 'delete')
  const resolved = await resolveSkill(
    ctx,
    {
      ...(readString(args, 'name') === undefined ? {} : { name: readString(args, 'name') }),
      ...(readString(args, 'path') === undefined ? {} : { path: readString(args, 'path') }),
      writable: true,
    },
    roots,
  )
  if (resolved.path === undefined) throw new Error('this skill is provided at runtime and is read-only')
  await deleteSkillDocument(resolved.path, roots)
  return { deleted: resolved.path }
}

/** Run one skill-root action from `skill_manage`. */
async function runSkillRootsAction(
  action: 'list_roots' | 'set_roots',
  args: Record<string, unknown>,
): Promise<unknown> {
  if (action === 'set_roots') {
    const directories = readStringArray(args, 'directories')
    if (directories === undefined) throw new ToolError('invalid_argument', 'set_roots requires "directories"')
    await saveCustomSkillDirectories(directories)
  }
  return { roots: await allSkillRoots() }
}
