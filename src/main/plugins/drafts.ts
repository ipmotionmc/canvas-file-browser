import { mkdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { snapshot } from '@core/pluginWire'
import { atomicFile, missing, readPrivate } from '../projectStorage'
import { revision } from './marker'

const operations = new Map<string, Promise<void>>()

// Queue reads too. A rapid tab switch may start a new instance before the
// previous instance has finished committing its last acknowledged checkpoint.
export function draftStore(data: string, root: string, path: string, digest: string) {
  const directory = join(data, 'plugin-drafts')
  const file = join(directory, revision(JSON.stringify([root, path, digest])) + '.json')
  function sequence<T>(action: () => Promise<T>) {
    const task = (operations.get(file) ?? Promise.resolve()).then(action)
    const done = task.then(() => {}, () => {})
    operations.set(file, done)
    void done.then(() => { if (operations.get(file) === done) operations.delete(file) })
    return task
  }
  return {
    read: () => sequence(async () => {
      try {
        return snapshot.parse(JSON.parse((await readPrivate(file, 2 * 1024 * 1024 + 256)).toString()))
      } catch (error) {
        if (missing(error)) return null
        throw error
      }
    }),
    write: (base: string, value: unknown) => sequence(async () => {
      const content = JSON.stringify(snapshot.parse({ revision: base, value }))
      if (Buffer.byteLength(content) > 2 * 1024 * 1024 + 256) throw Error('Draft too large')
      await mkdir(directory, { recursive: true, mode: 0o700 })
      await atomicFile(file, content)
    }),
    discard: () => sequence(() => unlink(file).catch(error => { if (!missing(error)) throw error })),
  }
}
