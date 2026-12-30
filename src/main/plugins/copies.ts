import { promises as fs } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { copyExact } from './store'

/**
 * Plugins do not run from the folder they lie in, but from a copy of exactly what was looked at and agreed to. A file
 * that changes a moment later, a hidden one or a link is not in it, and a page that is still open keeps its own version.
 */
export class PluginCopies {
  private made = new Map<string, Promise<string>>()
  constructor(private dir: string) {}
  /** Nothing is kept from an earlier run. */
  async start() {
    await fs.rm(this.dir, { recursive: true, force: true })
    await fs.mkdir(this.dir, { recursive: true, mode: 0o700 })
    this.dir = await fs.realpath(this.dir)
  }
  /** What comes with the application is checked in its own way and never changes in place. */
  of(plugin: { scope: string; dir: string; digest: string }): Promise<string> {
    if (plugin.scope === 'builtin') return fs.realpath(plugin.dir)
    const known = this.made.get(plugin.digest)
    if (known) return known
    const making = (async () => {
      const fresh = join(this.dir, '.new-' + randomUUID()), to = join(this.dir, plugin.digest)
      try {
        await copyExact(plugin.dir, fresh, plugin.digest)
        await fs.rename(fresh, to)
      } catch (error) { await fs.rm(fresh, { recursive: true, force: true }).catch(() => {}); throw error }
      return to
    })()
    this.made.set(plugin.digest, making)
    making.catch(() => { if (this.made.get(plugin.digest) === making) this.made.delete(plugin.digest) })
    return making
  }
  /** Versions that no page and no process uses any more. One that is still held on to goes the next time. */
  async tidy(used: Set<string>) {
    for (const [digest, making] of [...this.made]) {
      if (used.has(digest)) continue
      this.made.delete(digest)
      const dir = await making.catch(() => '')
      if (dir) await fs.rm(dir, { recursive: true, force: true }).catch(() => {})
    }
  }
}
