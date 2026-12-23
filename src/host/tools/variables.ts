/**
 * `variable_manage` actions.
 */
import type { VariableSaveRequest } from '../../shared/contracts.ts'
import type { HostContext } from '../context.ts'
import { readString, requireEnum, requireString } from '../tool-kit.ts'
import { deleteVariable, getVariable, listVariables, saveVariable } from '../variables.ts'

const VARIABLE_ACTIONS = ['list', 'get', 'create', 'update', 'delete'] as const

/** Run one `variable_manage` action as the model. */
export async function runVariableAction(ctx: HostContext, args: Record<string, unknown>): Promise<unknown> {
  const action = requireEnum(args, 'action', VARIABLE_ACTIONS)
  if (action === 'list') return await listVariables(ctx, 'ai')
  const name = requireString(args, 'name')
  if (action === 'get') return { variable: await getVariable(ctx, name, 'ai') }
  if (action === 'delete') {
    await deleteVariable(ctx, name, 'ai')
    return { deleted: name }
  }
  const input: VariableSaveRequest = { name }
  const label = readString(args, 'label')
  const description = readString(args, 'description')
  const value = readString(args, 'value')
  if (label !== undefined) input.label = label
  if (description !== undefined) input.description = description
  if (value !== undefined) input.value = value
  return { variable: await saveVariable(ctx, input, 'ai') }
}
