import { basename, dirname, join, relative, sep } from 'node:path'
import { IGNORED_DIRS } from '@core/types'
import { pathWithin } from '../pathWithin'

const excluded = new Set([...IGNORED_DIRS, 'vendor', 'env', '__MACOSX'].map((n) => n.toLowerCase()))
const sensitive =
  /credential|password|secret|token|private[-_]?key|^auth\.json$|^config\.json$|^id_(rsa|ed25519|dsa|ecdsa)|(?:^|\.)env(?:\.|$)|\.(?:key|pem|p12|pfx|keystore|seed\.json)$/i
export function visibleName(name: string) {
  return (
    !!name &&
    name.length <= 240 &&
    !name.startsWith('.') &&
    !excluded.has(name.toLowerCase()) &&
    !sensitive.test(name) &&
    !/[\\\x00-\x1f]/.test(name)
  )
}

/** Initial files stay in the baseline. Only paths being worked on enter subsequent scans. */
export class WorkingSet {
  private paths = new Map<string, Set<string>>()
  private size = 0
  overflow = false
  constructor(private root: string) {}
  static eligible(root: string, path: string) {
    if (!pathWithin(root, path)) return false
    const rel = relative(root, path)
    const parts = rel.split(sep)
    return rel.length <= 2000 && parts.length <= 32 && parts.every(visibleName)
  }
  has(path: string) {
    return !!this.paths.get(dirname(path))?.has(basename(path))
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
