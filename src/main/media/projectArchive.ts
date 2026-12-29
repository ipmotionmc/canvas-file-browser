import { promises as fs } from 'node:fs'
import { extname, join } from 'node:path'
import { atomicFile, localPath, missing, portablePath, projectDir, readPrivate } from '../projectStorage'
import { within, MediaError } from './files'
import type { Origin } from './seeds'

const section = 'generations'
const referenceName = (hash: string, path: string) => hash.slice(7) + extname(path).toLowerCase()

/** Portable artefacts only. Provider receipts and resumable jobs never enter this store. */
export class ProjectArchive {
  private roots = new Set<string>()
  private claims = new Map<string, { root: string; name: string }>()
  private consumed = new Set<string>()
  root(cwd: string) {
    return [...this.roots].filter((r) => within(r, cwd)).sort((a, b) => b.length - a.length)[0]
  }
  used(cwd: string, seed: string) {
    return this.consumed.has(this.root(cwd) + '/' + seed.toLowerCase())
  }
  async open(root: string, load: (raw: unknown) => Promise<void>) {
    if (this.roots.has(root)) return
    this.roots.add(root)
    try {
      const dir = await projectDir(root, section)
      for (const name of await fs.readdir(dir)) {
        if (/^[a-f0-9-]{36}\.used$/.test(name)) this.consumed.add(root + '/' + name.slice(0, -5))
        if (!/^[a-f0-9-]{36}\.json$/.test(name)) continue
        try {
          const raw = JSON.parse((await readPrivate(join(dir, name), 1024 * 1024)).toString())
          if (raw.version !== 1 || name !== raw.id + '.json' || !raw.hash) throw Error('无效的记录')
          const { version, stamp, ...item } = raw
          for (const field of ['cwd', 'seedPath', 'outputPath']) item[field] = localPath(root, item[field])
          if (!within(item.cwd, item.seedPath) || !within(item.cwd, item.outputPath)) throw Error('无效的路径')
          await load(item)
        } catch {
          console.warn('跳过无法读取的项目生成记录', name)
        }
      }
    } catch (e) {
      if (!missing(e)) {
        this.roots.delete(root)
        throw e
      }
    }
  }

  async claim(cwd: string, seed: string, id: string) {
    const root = this.root(cwd)
    if (!root) return
    const name = seed.toLowerCase() + '.used'
    const dir = await projectDir(root, section, true)
    try {
      await atomicFile(join(dir, name), id, true)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new MediaError('这个节点已经生成过，请用「重新生成」')
      throw e
    }
    this.consumed.add(root + '/' + seed.toLowerCase())
    this.claims.set(id, { root, name })
  }
  async rollback(id: string) {
    const claim = this.claims.get(id)
    if (!claim) return
    const { root, name } = claim
    const path = join(await projectDir(root, section), name)
    if ((await readPrivate(path, 100)).toString() === id) {
      await fs.unlink(path)
      this.consumed.delete(root + '/' + name.slice(0, -5))
    }
    this.claims.delete(id)
  }

  async publish(
    root: string,
    item: Origin,
    source: (hash: string, path: string) => string,
    verify: (path: string) => Promise<string>
  ) {
    const dir = await projectDir(root, section, true)
    const target = join(dir, item.id + '.json')
    try {
      await fs.lstat(target)
      return
    } catch (e) {
      if (!missing(e)) throw e
    }
    for (const ref of item.seed.references) {
      const hash = ref.expectedHash
      if (!hash) continue
      const folder = await projectDir(root, section + '/references', true)
      const snapshot = join(folder, referenceName(hash, ref.path))
      try {
        const existing = await fs.lstat(snapshot)
        if (!existing.isFile() || (await verify(snapshot)) !== hash) throw Error('参考快照校验失败')
      } catch (e) {
        if (!missing(e)) throw e
        const original = source(hash, ref.path)
        if ((await verify(original)) !== hash) throw Error('参考快照校验失败')
        await atomicFile(snapshot, await fs.readFile(original), true).catch((error) => {
          if (error.code !== 'EEXIST') throw error
        })
      }
    }
    const { stamp, ...record } = item
    const data = {
      ...record,
      version: 1,
      cwd: portablePath(root, item.cwd),
      seedPath: portablePath(root, item.seedPath),
      outputPath: portablePath(root, item.outputPath),
    }
    await atomicFile(target, JSON.stringify(data), true)
    this.claims.delete(item.id)
  }
  async snapshot(root: string, hash: string, path: string) {
    const dir = await projectDir(root, section + '/references')
    return readPrivate(join(dir, referenceName(hash, path)), 256 * 1024 * 1024)
  }
}
