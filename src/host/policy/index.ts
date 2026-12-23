/**
 * Injection policy for MCP servers and skills.
 *
 * DSH keeps one registry per scope chain (global -> preset -> agent). A third
 * party cannot move another plugin's registration, but it can narrow what one
 * live Agent inherits: `agent.ctx.tools.restrict({ deny })` masks global tools,
 * and a same-name `agent.ctx.skills.register(...)` shadow with both invocation
 * flags off removes a skill from that Agent's model catalog. This module owns
 * the document and the per-Agent application.
 *
 * Version 5 carries only the injection rules: each MCP server and each skill
 * declares a default plus per-preset overrides, edited beside that resource.
 * The older preset-wide tool/skill mask lists are gone with the preset page.
 */
export * from './document.ts'
export * from './deny.ts'
export * from './controller.ts'
