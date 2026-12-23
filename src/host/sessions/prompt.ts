/**
 * Dynamic hidden-group prompt context registration.
 */
import type { HostContext } from '../context.ts'
import type { VisibilityAgent } from './format.ts'
import type { SessionVisibilityService } from './service.ts'

/** One assembled prompt's context shape (the Agent is added by dsh-agent). */
export interface PromptAssembleContextLike {
  agent?: unknown
  session?: { id?: string }
}

/** Register the dynamic hidden-group prompt context. */
export function attachSessionVisibilityPrompt(ctx: HostContext, service: SessionVisibilityService): void {
  ctx.inject(['systemPrompt'], (child) => {
    const prompt = child.systemPrompt
    if (prompt === undefined) return
    child.effect(
      () =>
        prompt.context({
          name: 'dsh-tool-manage:hidden-tool-groups',
          order: 300,
          interpolate: false,
          required: true,
          text: (context) => {
            const agent = context.agent as VisibilityAgent | undefined
            const sessionId = agent?.id ?? context.session?.id
            if (sessionId === undefined) return ''
            // Keep the original Agent object: DSH keys scoped tool layers by
            // object identity, so a copy would read the wrong (empty) scope.
            const target: VisibilityAgent = agent === undefined ? { id: sessionId } : agent
            return service.promptText(target)
          },
        }),
      'dsh-tool-manage: hidden tool groups prompt',
    )
  })
}
