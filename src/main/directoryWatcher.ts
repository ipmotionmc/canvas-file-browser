import { changeLimit } from '../core/directoryUpdates'
import { watch, promises as fs, type FSWatcher, type WatchListener } from 'node:fs'
import { isAbsolute, relative, resolve, join } from 'node:path'
import type { DirectoryChange } from '../core/types'

/** Watch only directories the canvas has loaded. Events describe dirty directories,
 * never guessed file operations: editors may save by replacing an inode. */
export class DirectoryWatcher {
  private root: string
  private emit: (event: DirectoryChange) => void
  private desired = new Set<string>()
  private handles = new Map<string, { watcher: FSWatcher; identity: string; mtimeMs: number; reportedAt: number }>()
  private dirty = new Set<string>()
  private members = new Map<string, Set<string>>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private retry: ReturnType<typeof setInterval> | null = null
  private generation = 0
  private checking = new Map<string, Promise<void>>()

  constructor(
    root: string,
    emit: (event: DirectoryChange) => void,
    private readonly subscribe = (path: string, listener: WatchListener<string>) =>
      watch(path, { persistent: false }, listener)
  ) {
    this.root = resolve(root)
    this.emit = emit
  }

  reset(root: string) { this.dispose(); this.root = resolve(root) }

  async setDirectories(paths: string[]) {
    this.desired = new Set(paths.map(p => resolve(p)).filter(p => this.contains(p)))
    for (const [path, record] of this.handles) {
      if (!this.desired.has(path)) { record.watcher.close(); this.handles.delete(path); this.dirty.delete(path); this.members.delete(path) }
    }
    if (this.desired.size && !this.retry) {
      // Reattach after a watched directory is replaced or temporarily unavailable.
      // Reuse the directory stat to catch missed member changes without walking the subtree.
      this.retry = setInterval(() => {
        for (const path of this.desired) void this.ensure(path, true)
      }, 2000)
      this.retry.unref()
    } else if (!this.desired.size && this.retry) {
      clearInterval(this.retry); this.retry = null
    }
    // Descending one level should only stat the new directory. Native events
    // and the periodic identity check above still detect replaced ancestors.
    await Promise.all([...this.desired].filter(path => !this.handles.has(path)).map(path => this.ensure(path)))
  }

  private contains(path: string) {
    const rel = relative(this.root, path)
    return rel === '' || (!rel.startsWith('..' + (process.platform === 'win32' ? '\\' : '/')) && rel !== '..' && !isAbsolute(rel))
  }

  private ensure(path: string, report = false): Promise<void> {
    const checking = this.checking.get(path)
    if (checking) return checking
    const work = this.attach(path, report).finally(() => {
      if (this.checking.get(path) === work) this.checking.delete(path)
    })
    this.checking.set(path, work)
    return work
  }

  private async attach(path: string, report: boolean) {
    const generation = this.generation
    const previous = this.handles.get(path)
    try {
      const st = await fs.stat(path)
      if (generation !== this.generation || !this.desired.has(path)) return
      if (!st.isDirectory()) throw new Error('Not a directory')
      const identity = st.dev + ':' + st.ino
      if (previous?.identity === identity) {
        // A native event can be lost just after subscription. Only repeat a
        // refresh if this change was not already covered by a delivered batch.
        if (previous.mtimeMs !== st.mtimeMs) {
          if (st.mtimeMs > previous.reportedAt || st.mtimeMs < previous.mtimeMs) this.changed(path)
          previous.mtimeMs = st.mtimeMs
        }
        return
      }
      previous?.watcher.close(); this.handles.delete(path)
      const watcher = this.subscribe(path, (_type, filename) => {
        if (this.handles.get(path)?.watcher !== watcher) return
        this.changed(path, filename?.toString())
        // A renamed/recreated child directory needs a watcher on the new inode.
        if (filename) {
          const child = join(path, filename.toString())
          if (this.desired.has(child)) void this.ensure(child, true)
        }
      })
      this.handles.set(path, { watcher, identity, mtimeMs: st.mtimeMs, reportedAt: 0 })
      watcher.on('error', () => {
        if (this.handles.get(path)?.watcher !== watcher) return
        watcher.close(); this.handles.delete(path); this.changed(path)
      })
      if (report) this.changed(path)
    } catch {
      if (generation !== this.generation || !this.desired.has(path)) return
      if (previous) { previous.watcher.close(); this.handles.delete(path); this.changed(path) }
    }
  }

  private changed(path: string, filename?: string) {
    if (!this.desired.has(path)) return
    if (!this.dirty.has(path)) this.members.set(path, new Set())
    const names = this.members.get(path)
    if (names) {
      if (filename && !filename.includes('/')) names.add(filename)
      else this.members.delete(path)
      if (names.size > changeLimit) this.members.delete(path)
    }
    this.dirty.add(path)
    // A bounded batch still delivers during a continuous stream of writes.
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      const paths = [...this.dirty].filter(p => this.desired.has(p))
      const members = [...this.members].map(([path, names]) => ({ path, names: [...names] }))
      this.members.clear()
      this.dirty.clear()
      const reportedAt = Date.now()
      for (const path of paths) {
        const handle = this.handles.get(path)
        if (handle) handle.reportedAt = reportedAt
      }
      if (paths.length) this.emit({ root: this.root, paths, ...(members.length ? { members } : {}) })
    }, 100)
  }

  dispose() {
    this.generation++
    this.checking.clear()
    if (this.timer) clearTimeout(this.timer)
    if (this.retry) clearInterval(this.retry)
    this.timer = null; this.retry = null
    for (const { watcher } of this.handles.values()) watcher.close()
    this.handles.clear(); this.desired.clear(); this.dirty.clear(); this.members.clear()
  }
}
