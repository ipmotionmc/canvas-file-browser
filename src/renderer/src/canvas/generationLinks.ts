import type { Entry, FileSource } from '@core/types'

interface VisibleFile { node: { entry: Entry | null } }

const normalized = (path: string) => path.replaceAll('\\', '/')

/** The frame loop supplies only visible files. Async verification never updates
 * selection: a later frame can only reuse a hash for the exact same listing entry. */
export class GenerationLinks {
  constructor(private repaint?: () => void) {}
  private hashes = new WeakMap<Entry, string | null>()

  find<T extends VisibleFile>(result: Entry, visible: T[], root: string, source: Pick<FileSource, 'mediaHash'>): T[] {
    const found: T[] = []
    if (!result.generationRefs?.length || !source.mediaHash) return found
    const files = new Map<string, T>()
    for (const hit of visible) {
      const entry = hit.node.entry
      if (entry && entry !== result) files.set(normalized(entry.path), hit)
    }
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
          const hit = files.get(path)
          const file = hit?.node.entry
          if (file?.fileType !== ref.kind) continue
          const hash = this.hashes.get(file)
          if (hash === ref.hash) {
            if (!found.includes(hit!)) found.push(hit!)
            break
          }
          if (hash === undefined) {
            this.hashes.set(file, null)
            void source.mediaHash(file.path).then(
              value => this.hashes.set(file, value),
              () => this.hashes.set(file, '')
            ).then(() => this.repaint?.())
          }
          // Check one input at a time. Links already proven stay while the next is read.
          if (hash == null) return found
        }
      }
    }
    return found
  }
}
