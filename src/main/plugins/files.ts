import { promises as fs } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { decodeText } from '@core/textEncoding'
import { pathWithin } from '../pathWithin'

const LIMIT = 32 * 1024 * 1024
export interface PluginScopeRoot {
  /** The opened file or folder, with links resolved. */
  target: string
  folder: boolean
  project: string
  readProject: boolean
  writeProject: boolean
  readonly: boolean
}
const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex')

/** The only way a plugin page reaches the disk. Every path is checked again after following links. */
export class PluginFiles {
  constructor(private scope: PluginScopeRoot) {}

  /** @param path relative to the target, or "project:…" */
  async locate(path = '', write = false): Promise<string> {
    const { target, folder, project, readProject, writeProject, readonly } = this.scope
    if (write && readonly) throw Error('此视图只能查看，不能修改')
    if (typeof path !== 'string' || path.includes('\0') || path.length > 1000) throw Error('路径无效')
    const shared = path.startsWith('project:')
    if (shared && !(write ? writeProject : readProject)) throw Error('插件没有访问整个项目的权限')
    const name = shared ? path.slice(8) : path
    if (!shared && !folder) {
      if (name) throw Error('此视图只能访问打开的文件')
      return target
    }
    const base = shared ? project : target
    const parts = name.split(/[/\\]/).filter(Boolean)
    if (parts.some((p) => p === '..' || p === '.' || p.startsWith('.') || (process.platform === 'win32' && p.includes(':')))) throw Error('路径无效：' + name)
    const full = resolve(base, ...parts)
    // Check the nearest part that exists, so a new file cannot be created through a link either.
    let existing = full
    while (!(await fs.lstat(existing).catch(() => null))) existing = dirname(existing)
    if (!pathWithin(base, full) || !pathWithin(base, await fs.realpath(existing).catch(() => ''))) throw Error('路径超出允许的范围')
    return full
  }

  async read(path?: string) {
    const file = await this.locate(path)
    const stat = await fs.stat(file)
    if (!stat.isFile()) throw Error('这不是文件')
    if (stat.size > LIMIT) throw Error('文件超过 32 MB，请用 bohu.url 读取')
    const data = await fs.readFile(file)
    const text = data.toString('utf8'), utf8 = data.equals(Buffer.from(text))
    // Older spreadsheets are often saved as GBK.
    return { text: utf8 ? text : decodeText(data) ?? text, revision: digest(data), utf8 }
  }
  async write(path: string, value: string | { base64: string }, revision?: string | null) {
    const file = await this.locate(path, true)
    if (this.scope.folder && file === this.scope.target) throw Error('请填写文件名')
    const data = typeof value === 'string' ? Buffer.from(value) : Buffer.from(value.base64, 'base64')
    if (data.length > LIMIT) throw Error('一次最多写入 32 MB')
    const old = await fs.readFile(file).catch((error) => { if (error.code === 'ENOENT') return null; throw error })
    if (revision === null && old) throw Error('文件已存在')
    if (typeof revision === 'string' && (!old || digest(old) !== revision)) throw Error('文件已被别处修改，请重新读取')
    await fs.mkdir(dirname(file), { recursive: true })
    const temporary = join(dirname(file), '.' + basename(file).slice(0, 100) + '.' + randomUUID().slice(0, 8) + '.tmp')
    try {
      await fs.writeFile(temporary, data, { flag: 'wx', ...(old && { mode: (await fs.stat(file)).mode }) })
      await fs.rename(temporary, file)
    } finally { await fs.unlink(temporary).catch(() => {}) }
    return { path: file, revision: digest(data) }
  }
  /** One piece of a large file. The last piece puts it in place, so a half-written file is never seen. */
  async writePart(path: string, { id, at, total }: { id: string; at: number; total: number }, data: Buffer) {
    const file = await this.locate(path, true)
    if (this.scope.folder && file === this.scope.target) throw Error('请填写文件名')
    if (!/^[0-9a-f-]{36}$/.test(id) || !(at >= 0) || !(total >= 0) || at + data.length > total) throw Error('写入请求无效')
    const temporary = join(dirname(file), '.' + id + '.part')
    await fs.mkdir(dirname(file), { recursive: true })
    try {
      const handle = await fs.open(temporary, at ? 'r+' : 'wx')
      try {
        if ((await handle.stat()).size !== at) throw Error('写入顺序不对')
        await handle.write(data, 0, data.length, at)
      } finally { await handle.close() }
      if (at + data.length < total) return
      await fs.rename(temporary, file)
      return file
    } catch (error) { await fs.unlink(temporary).catch(() => {}); throw error }
  }
  async list(path?: string) {
    const dir = await this.locate(path)
    const prefix = path?.startsWith('project:') ? 'project:' : ''
    const base = prefix ? this.scope.project : this.scope.target
    const items = await fs.readdir(dir, { withFileTypes: true })
    const result = []
    for (const item of items) {
      if (item.name.startsWith('.') || !(item.isFile() || item.isDirectory())) continue
      const full = join(dir, item.name), stat = await fs.stat(full).catch(() => null)
      if (stat) result.push({ name: item.name, path: prefix + relative(base, full).split(sep).join('/'), folder: item.isDirectory(), size: stat.size, mtime: stat.mtimeMs })
    }
    return result.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }))
  }
  async remove(path: string) {
    const file = await this.locate(path, true)
    if (!this.scope.folder || path.startsWith('project:')) throw Error('只能删除打开的文件夹中的文件')
    if (!(await fs.lstat(file)).isFile()) throw Error('只能删除文件')
    await fs.unlink(file)
    return file
  }
}
