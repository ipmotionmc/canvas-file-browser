import { promises as fs, constants } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { FILE_TEMPLATES, type NewFileKind } from '@core/fileTemplates'
import { entryRevision, type FileClipboardState, type MoveResult, type PasteResult } from '@core/types'
import { freeName, makeDir, moveEntry, renameEntry, removeEmptyDir, statEntry } from './localSource'

export interface FileClipboard {
  read(): Promise<{ paths: string[]; token: string | null }>
  write(paths: string[], token: string): Promise<void>
  clear(token: string): Promise<void>
}
const errorText = (e: unknown) => {
  const code = (e as NodeJS.ErrnoException).code
  const labels: Record<string, string> = { EACCES: '没有权限', EPERM: '没有权限', ENOENT: '文件已不存在', ENOSPC: '磁盘空间不足', EROFS: '磁盘是只读的' }
  return labels[code ?? ''] ?? (e instanceof Error ? e.message : String(e))
}
const inside = (root: string, path: string) => {
  const rel = relative(root, path)
  return rel === '' || (rel !== '..' && !rel.startsWith('../') && !rel.startsWith('..\\') && !isAbsolute(rel))
}

/** Disk operations stay in the main process; a clipboard cut is only consumed after success. */
export class FileOperations {
  private cut: { token: string; paths: string[] } | null = null
  private busy = false
  constructor(private root: () => string | null, private clipboard: FileClipboard, private trashItem: (path: string) => Promise<void>) {}

  private async directory(root: string, path: string) {
    if (!inside(resolve(root), resolve(path))) throw new Error('目标文件夹不在当前素材库内')
    const [base, actual] = await Promise.all([fs.realpath(root), fs.realpath(path)])
    if (!inside(base, actual) || !(await fs.stat(actual)).isDirectory()) throw new Error('目标文件夹不在当前素材库内')
    if (this.root() !== root) throw new Error('素材库已切换，请重试')
  }

  private async item(root: string, path: string) {
    if (resolve(root) === resolve(path)) throw new Error('不能操作当前素材库根目录')
    await this.directory(root, dirname(path))
    await fs.lstat(path) // Operate on a link itself, never trash its target.
  }

  async createFile(dir: string, kind: NewFileKind): Promise<MoveResult> {
    try {
      const root = this.root(), template = FILE_TEMPLATES.find(t => t.id === kind)
      if (!root || !template) throw new Error('新建文件请求无效')
      await this.directory(root, dir)
      for (;;) {
        const path = await freeName(dir, template.name)
        try { await fs.writeFile(path, template.content, { flag: 'wx' }); return { ok: true, path } }
        catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e }
      }
    } catch (e) { return { ok: false, error: errorText(e) } }
  }

  async createFolder(dir: string, name?: string): Promise<MoveResult> {
    try {
      const root = this.root()
      if (!root) throw new Error('还没有打开素材库')
      await this.directory(root, dir)
      return await makeDir(dir, name)
    } catch (e) { return { ok: false, error: errorText(e) } }
  }

  async rename(path: string, name: string): Promise<MoveResult> {
    try {
      const root = this.root()
      if (!root) throw new Error('还没有打开素材库')
      await this.item(root, path)
      return await renameEntry(path, name)
    } catch (e) { return { ok: false, error: errorText(e) } }
  }

  async move(path: string, dir: string, exactName?: string): Promise<MoveResult> {
    try {
      const root = this.root()
      if (!root) throw new Error('还没有打开素材库')
      await this.item(root, path); await this.directory(root, dir)
      return await moveEntry(path, dir, exactName)
    } catch (e) { return { ok: false, error: errorText(e) } }
  }

  async removeEmptyFolder(path: string): Promise<MoveResult> {
    try {
      const root = this.root()
      if (!root) throw new Error('还没有打开素材库')
      await this.item(root, path)
      if (!(await fs.lstat(path)).isDirectory()) throw new Error('只能撤销新建的空文件夹')
      return await removeEmptyDir(path)
    } catch (e) { return { ok: false, error: errorText(e) } }
  }

  async copy(path: string, mode: 'copy' | 'cut'): Promise<MoveResult> {
    try {
      const root = this.root()
      if (!root || !['copy', 'cut'].includes(mode)) throw new Error('复制请求无效')
      await this.item(root, path)
      const token = randomUUID()
      await this.clipboard.write([path], token)
      this.cut = mode === 'cut' ? { token, paths: [path] } : null
      return { ok: true, path }
    } catch (e) { return { ok: false, error: errorText(e) } }
  }

  private async contents() {
    const data = await this.clipboard.read()
    const mode = this.cut && data.token === this.cut.token ? 'cut' as const : 'copy' as const
    const paths = [...new Set(mode === 'cut' ? this.cut!.paths : data.paths)].filter(p => isAbsolute(p))
    // Finder can supply a directory alongside one of its children; copy it only once.
    return { mode, token: data.token, paths: paths.filter(p => !paths.some(other => other !== p && inside(other, p))) }
  }

  async clipboardState(): Promise<FileClipboardState> {
    try { const data = await this.contents(); return { count: data.paths.length, mode: data.mode } }
    catch { return { count: 0, mode: 'copy' } }
  }

  async paste(dir: string): Promise<PasteResult> {
    const result: PasteResult = { mode: 'copy', completed: [], failed: [] }
    if (this.busy) { result.failed.push({ path: dir, error: '文件操作进行中，请稍候' }); return result }
    this.busy = true
    try {
      const root = this.root()
      if (!root) throw new Error('还没有打开素材库')
      await this.directory(root, dir)
      const data = await this.contents()
      result.mode = data.mode
      if (!data.paths.length) throw new Error('剪贴板里没有可粘贴的文件')
      for (const from of data.paths) {
        try {
          await this.directory(root, dir)
          const [src, dest, st] = await Promise.all([fs.realpath(from), fs.realpath(dir), fs.lstat(from)])
          if (st.isDirectory() && inside(src, dest)) throw new Error('不能把文件夹放进它自己里面')
          let path: string
          if (data.mode === 'cut') {
            const moved = await moveEntry(from, dir)
            if (!moved.ok) throw new Error(moved.error)
            path = moved.path
          } else path = await copyEntry(from, dir)
          result.completed.push({ from, path })
          if (data.mode === 'cut' && this.cut?.token === data.token) this.cut.paths = this.cut.paths.filter(p => p !== from)
        } catch (e) { result.failed.push({ path: from, error: errorText(e) }) }
      }
      if (data.mode === 'cut' && this.cut?.token === data.token && !this.cut.paths.length) {
        this.cut = null
        await this.clipboard.clear(data.token!)
      }
    } catch (e) { result.failed.push({ path: dir, error: errorText(e) }) }
    finally { this.busy = false }
    return result
  }

  async trash(path: string, expectedRevision?: string): Promise<MoveResult> {
    try {
      const root = this.root()
      if (!root) throw new Error('还没有打开素材库')
      await this.item(root, path)
      if (expectedRevision) {
        const entry = await statEntry(path, false)
        if (!entry || entryRevision(entry) !== expectedRevision) throw new Error('文件已修改或替换，未撤销这次新建或复制')
      }
      await this.trashItem(resolve(path))
      return { ok: true, path }
    } catch (e) { return { ok: false, error: errorText(e) } }
  }
}

/** Reserve the destination before copying: never merge into or overwrite a concurrent file. */
async function copyEntry(from: string, dir: string): Promise<string> {
  const st = await fs.lstat(from)
  if (!st.isDirectory() && !st.isFile() && !st.isSymbolicLink()) throw new Error('不支持复制这种文件类型')
  for (;;) {
    const path = await freeName(dir, basename(from))
    let reserved = false
    try {
      if (st.isDirectory()) {
        await fs.mkdir(path); reserved = true
        await fs.cp(from, path, { recursive: true, force: false, errorOnExist: true, preserveTimestamps: true, verbatimSymlinks: true })
      } else if (st.isSymbolicLink()) {
        await fs.symlink(await fs.readlink(from), path)
      } else {
        const handle = await fs.open(path, 'wx'); await handle.close(); reserved = true
        await fs.copyFile(from, path, constants.COPYFILE_FICLONE)
        await fs.utimes(path, st.atime, st.mtime)
      }
      return path
    } catch (e) {
      if (reserved) await fs.rm(path, { recursive: true, force: true }).catch(() => {})
      if (!reserved && (e as NodeJS.ErrnoException).code === 'EEXIST') continue
      throw e
    }
  }
}
