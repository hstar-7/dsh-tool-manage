/**
 * Session-level visibility domain: formats, service, and prompt wiring.
 */
export { MAX_COMPACT_DESCRIPTION, truncateDescription, type VisibilityAgent } from './format.ts'
export { SessionVisibilityService, type SessionVisibilityOptions } from './service.ts'
export { attachSessionVisibilityPrompt, type PromptAssembleContextLike } from './prompt.ts'
