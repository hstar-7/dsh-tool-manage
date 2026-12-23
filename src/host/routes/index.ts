/**
 * Host routes for the tool manager.
 *
 * Skills live on the Host's filesystem, so the browser asks the Host; MCP tool
 * metadata lives in the Host's tool registry, so it too does. Every route is
 * admitted by the web server's `required` policy (browser token plus Host/Origin
 * trust) and speaks bounded JSON.
 */
import type { HostContext } from '../context.ts'
import type { DevTargetStore } from '../dev-targets.ts'
import type { McpPolicyController } from '../policy/index.ts'
import { registerDescriptionRoutes } from './description.ts'
import { registerDevRoutes } from './dev.ts'
import { registerGroupRoutes } from './groups.ts'
import { createRouteRegister, type ToolManagerRouteDeps } from './http.ts'
import { registerIssueRoutes } from './issues.ts'
import { registerMcpRoutes } from './mcp.ts'
import { registerSkillRoutes } from './skills.ts'
import { registerStateDocumentRoutes } from './state-documents.ts'
import { registerVariableRoutes } from './variables.ts'

export * from './paths.ts'
export type { ToolManagerRouteDeps } from './http.ts'

/** Register every dsh-tool-manage route on the Host web server. */
export function attachToolManagerRoutes(
  ctx: HostContext,
  policy: McpPolicyController,
  devStore: DevTargetStore,
  deps: ToolManagerRouteDeps,
): void {
  ctx.inject(['webServer'], (child) => {
    const register = createRouteRegister(child)
    registerSkillRoutes(register, ctx, policy)
    registerVariableRoutes(register, ctx)
    registerIssueRoutes(register)
    registerMcpRoutes(register, ctx, policy, deps)
    registerDevRoutes(register, deps, devStore)
    registerDescriptionRoutes(register, ctx, policy, deps)
    registerGroupRoutes(register, ctx, policy, deps, devStore)
    registerStateDocumentRoutes(register, policy, devStore, deps)
  })
}
