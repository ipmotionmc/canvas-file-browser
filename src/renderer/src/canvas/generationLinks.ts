import type { Entry, FileSource } from '@core/types'

interface Placed { node: { entry: Entry | null } }

const normalized = (path: string) => path.replaceAll('\\', '/')

/** Finds the files a result was made from. Async verification never updates the
 * selection: a later frame can only reuse a hash for the exact same listing entry. */
export class GenerationLinks {
  constructor(private repaint?: () => void) {}
  private hashes = new WeakMap<Entry, string | null>()
  /** Of files in folders that were not opened yet, so there is no entry to go by. */
  private unlisted = new WeakMap<Entry, Map<string, string | null>>()

  /** `at` tells where a path is on the canvas: the file itself, or the closed folder it is in. */
  find<T extends Placed>(result: Entry, at: (path: string) => T | undefined, root: string, source: Pick<FileSource, 'mediaHash'>): T[] {
    const found: T[] = []
    if (!result.generationRefs?.length || !source.mediaHash) return found
    const prefix = normalized(root).replace(/\/$/, '') + '/'
    const output = normalized(result.path)
    const dir = output.slice(0, output.lastIndexOf('/') + 1)
    // Prefer the original image. For grouped projects the input may have
    // moved alongside the result. Its filename alone never proves identity.
    for (const image of [true, false]) {
      for (const ref of result.generationRefs) {
        if ((ref.kind === 'image') !== image) continue
        const original = prefix + ref.path
        const sibling = dir + ref.path.slice(ref.path.lastIndexOf('/') + 1)
        for (const path of original === sibling ? [original] : [original, sibling]) {
          if (path === output) continue
          const hit = at(path), file = hit?.node.entry
          if (!hit || !file) continue
          const listed = normalized(file.path) === path
          // An open folder without the file does not have it.
          if (listed ? file.fileType !== ref.kind : dir.startsWith(normalized(file.path) + '/')) continue
          const hash = this.hashOf(file, listed ? undefined : path, source.mediaHash)
          if (hash === ref.hash) {
            if (!found.includes(hit)) found.push(hit)
            break
          }
          // Check one input at a time. Links already proven stay while the next is read.
          if (hash === null) return found
        }
      }
    }
    return found
  }
  /** Null while it is being read. */
  private hashOf(file: Entry, inside: string | undefined, read: (path: string) => Promise<string>) {
    const paths = inside === undefined ? undefined : this.unlisted.get(file) ?? new Map<string, string | null>()
    if (paths) this.unlisted.set(file, paths)
    const known = paths ? paths.get(inside!) : this.hashes.get(file)
    if (known !== undefined) return known
    const keep = (value: string | null) => { if (paths) paths.set(inside!, value); else this.hashes.set(file, value) }
    keep(null)
    void read(inside ?? file.path).then(keep, () => keep('')).then(() => this.repaint?.())
    return null
  }
}
