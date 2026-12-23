/**
 * Shared payload builders used by several route domains.
 */
import type { OtherToolsResult } from '../../shared/contracts.ts'
import { toolGroupIssues } from '../config-health.ts'
import type { HostContext } from '../context.ts'
import { collectOtherTools } from '../other-tools.ts'
import type { McpPolicyController } from '../policy/index.ts'
import { buildToolGroups, enrichTool, runCodeTool } from '../groups/index.ts'
import type { ToolManagerRouteDeps } from './http.ts'

/** Build the complete Other tools answer from the current services. */
export function otherToolsPayload(
  ctx: HostContext,
  policy: McpPolicyController,
  deps: ToolManagerRouteDeps,
): OtherToolsResult {
  const collected = collectOtherTools(ctx)
  const protection = deps.protection()
  const document = deps.groups.current()
  const status = deps.groups.status()
  const tools = collected.tools.map((tool) =>
    enrichTool(tool, document, protection.config, policy.denyMode() === 'restrictable'),
  )
  if (!tools.some((tool) => tool.name === 'run_code')) tools.push(runCodeTool(protection.config))
  const groups = buildToolGroups(
    document,
    policy.current(),
    protection.config,
    tools.map((tool) => tool.name),
  )
  const issues = toolGroupIssues(
    document,
    policy.current(),
    tools.map((tool) => tool.name),
    { groupsReadable: status.readable, toolsComplete: collected.complete },
  )
  const applyError = policy.applyError()
  return {
    tools,
    warnings: [...collected.warnings, ...status.warnings],
    complete: collected.complete,
    groups,
    assignments: { ...document.assignments },
    ...(protection.status.error === undefined ? {} : { protection: protection.status }),
    issues,
    denyMode: policy.denyMode(),
    ...(applyError === undefined ? {} : { applyError }),
  }
}

/** Refuse group/test/injection writes while the protection document is unusable. */
export function assertProtectionWritable(deps: ToolManagerRouteDeps): void {
  const status = deps.protection().status
  if (status.error !== undefined) throw new Error(`保护配置不可用：${status.error}`)
}
