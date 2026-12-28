// Release notes live in docs/releases/<version>.md: a few short lines in the users' words.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanNotes } from '../../src/core/updates.ts'

export function releaseNotes(root, version, required = false) {
  const file = join(root, 'docs/releases', version + '.md')
  const notes = existsSync(file) ? cleanNotes(readFileSync(file, 'utf8')) : undefined
  if (!notes && required) throw Error('Write what changed in docs/releases/' + version + '.md before releasing')
  return notes
}
