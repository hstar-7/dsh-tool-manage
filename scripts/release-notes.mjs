#!/usr/bin/env node
/**
 * Print one version's section from CHANGELOG.md for a GitHub Release body.
 *
 * Usage: node scripts/release-notes.mjs v0.1.0 > release-notes.md
 *
 * The tag and the CHANGELOG heading are the only sources; a tag without a
 * matching `## [x.y.z]` section fails the release instead of shipping an
 * empty release page.
 */
import { readFileSync } from 'node:fs'

const raw = process.argv[2]
const version = raw?.replace(/^v/, '')

if (version === undefined || version === '') {
  console.error('usage: release-notes.mjs <version-or-tag>')
  process.exit(2)
}

const changelog = readFileSync('CHANGELOG.md', 'utf8')
const heading = `## [${version}]`
const start = changelog.indexOf(heading)

if (start === -1) {
  console.error(`release-notes: CHANGELOG.md has no "${heading}" section`)
  process.exit(1)
}

const rest = changelog.slice(start)
const next = rest.slice(heading.length).search(/^## \[/m)
const section = next === -1 ? rest : rest.slice(0, heading.length + next)

// Drop the heading itself: the GitHub Release title already carries the tag.
const body = section.split('\n').slice(1).join('\n').trim()

if (body === '') {
  console.error(`release-notes: "${heading}" section is empty`)
  process.exit(1)
}

process.stdout.write(`${body}\n`)
