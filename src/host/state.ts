/**
 * This plugin's on-disk state directory.
 *
 * Policy, variable metadata and custom skill roots all live under one
 * `$DSH_HOME/<plugin>` directory. The directory was renamed with the package;
 * the first access moves the old `tool-manager` directory so an upgrade keeps
 * the user's injection policy, variables and scan roots instead of silently
 * starting from empty state.
 */
import { existsSync, mkdirSync, renameSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Resolve `$DSH_HOME` the same way every state file does. */
export function dshHome(environment: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  return environment.DSH_HOME?.trim() || join(home, '.dsh')
}

/** Resolve the state directory, migrating the pre-rename name once. */
export function stateDir(environment: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  const root = dshHome(environment, home)
  const next = join(root, 'dsh-tool-manage')
  const previous = join(root, 'tool-manager')
  if (existsSync(next) || !existsSync(previous)) return next
  try {
    mkdirSync(root, { recursive: true })
    renameSync(previous, next)
    return next
  } catch {
    // A concurrent process may have moved it first; otherwise keep using the
    // old directory rather than dropping the user's state on the floor.
    return existsSync(next) ? next : previous
  }
}

/** Resolve one file inside the state directory. */
export function statePath(name: string, environment: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  return join(stateDir(environment, home), name)
}
