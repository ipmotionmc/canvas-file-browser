import { join, relative, sep } from 'node:path'
import { pathWithin } from '../pathWithin'

/** Only observed work enters automatic history. Never crawl a project on each token. */
export class WorkingSet {
  private paths = new Map<string, Set<string>>()
  private size = 0
  overflow = false
  constructor(private root: string) {}
  static eligible(root: string, path: string) {
    if (!pathWithin(root, path)) return false
    const parts = relative(root, path).split(sep)
    if (
      parts.length > 32 ||
      parts.some(
        (p) =>
          !p || p.startsWith('.') || /^(node_modules|dist|build|coverage|__pycache__|target|vendor)$/i.test(p)
      )
    )
      return false
    const file = parts.at(-1)!
    if (
      /credential|password|secret|token|private[-_]?key|^auth\.json$|^config\.json$/i.test(file) ||
      !/\.(md|txt|csv|tsv|json|jsx?|tsx?|[mc]js|html|css|py|srt|svg|png|jpe?g|webp|gif|mp4|webm|mp3|wav)$/i.test(
        file
      ) ||
      /\.seed\.json$/i.test(file)
    )
      return false
    return true
  }
  include(path: string) {
    if (!WorkingSet.eligible(this.root, path)) return false
    const parts = relative(this.root, path).split(sep)
    let dir = this.root
    for (const name of parts) {
      const members = this.paths.get(dir) ?? new Set<string>()
      if (!members.has(name)) {
        if (this.size >= 300) {
          this.overflow = true
          return false
        }
        members.add(name)
        this.size++
        this.paths.set(dir, members)
      }
      dir = join(dir, name)
    }
    return true
  }
  entries(dir: string) {
    return [...(this.paths.get(dir) ?? [])].map((name) => ({ name }))
  }
}
