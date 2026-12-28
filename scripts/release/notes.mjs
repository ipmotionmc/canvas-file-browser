// Release notes live in docs/releases/<version>.md: a few short lines in the users' words.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { changelogIndex, cleanNotes } from '../../src/core/updates.ts'

export function releaseNotes(root, version, required = false) {
  const file = join(root, 'docs/releases', version + '.md')
  const notes = existsSync(file) ? cleanNotes(readFileSync(file, 'utf8')) : undefined
  if (!notes && required) throw Error('Write what changed in docs/releases/' + version + '.md before releasing')
  if (required && !releaseDate(root, version)) throw Error('Add ' + version + ' with its date to docs/releases/index.json before releasing')
  return notes
}

/** The date a version was released, from docs/releases/index.json. */
export function releaseDate(root, version) {
  const file = join(root, 'docs/releases/index.json')
  if (!existsSync(file)) return
  return changelogIndex(JSON.parse(readFileSync(file, 'utf8'))).find(entry => entry.version === version)?.date
}
