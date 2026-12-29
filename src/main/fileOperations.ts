import { constants, promises as fs } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { FILE_TEMPLATES, type NewFileKind } from '@core/fileTemplates'
import { entryRevision, type FileClipboardState, type ImageWrite, type MoveResult, type PasteResult, type SaveImagesResult } from '@core/types'
import { FileTask, type ProgressListener } from './fileTask'
import { planCopy, copyPlanned, verifyCopySource, CopyCollision, type CopyPlan } from './fileTransfer'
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

const maxReceived = 4 * 1024 ** 3
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
/** One plain name: no folders, nothing hidden, nothing the file system reads specially. */
const plainName = (name: unknown): name is string => typeof name === 'string' && name.length > 0 && name.length <= 120 &&
  name === name.trim() && !name.startsWith('.') && !/[\\/:*?"<>|\x00-\x1f]/.test(name)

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

  /** A file sent from a phone. It appears under its own name once all of it has arrived, never over another file. */
  async receive(dir: string, name: string, data: AsyncIterable<Uint8Array>, expected?: number): Promise<string> {
    const root = this.root()
    if (!root) throw new Error('还没有打开素材库')
    if (!plainName(name) || name.startsWith('.')) throw new Error('文件名无效')
    await this.directory(root, dir)
    const partial = join(dir, '.receiving-' + randomUUID())
    try {
      const file = await fs.open(partial, 'wx')
      let size = 0
      try {
        for await (const chunk of data) {
          if ((size += chunk.length) > maxReceived) throw new Error('文件不能超过 4 GB')
          await file.write(chunk)
        }
      } finally { await file.close() }
      if (expected !== undefined && size !== expected) throw new Error('上传中断，请重试')
      if (this.root() !== root) throw new Error('项目已切换，请重试')
      for (;;) {
        const path = await freeName(dir, name)
        // link fails when the name was taken meanwhile, where rename would replace that file.
        try { await fs.link(partial, path); return path }
        catch (e) {
          const { code } = e as NodeJS.ErrnoException
          if (code === 'EEXIST') continue
          if (!['ENOTSUP', 'EPERM', 'ENOSYS', 'EOPNOTSUPP'].includes(code ?? '')) throw e
          await fs.copyFile(partial, path, constants.COPYFILE_EXCL)
          return path
        }
      }
    } finally { await fs.rm(partial, { force: true }).catch(() => {}) }
  }

  /** Pictures made in the app, such as review screenshots, written into a folder under `dir`. Never over an existing file. */
  async saveImages(dir: string, folder: string, images: ImageWrite[]): Promise<SaveImagesResult> {
    try {
      const root = this.root()
      if (!root) throw new Error('还没有打开素材库')
      if (!plainName(folder) || !Array.isArray(images) || !images.length || images.length > 50) throw new Error('保存图片的请求无效')
      const files = images.map(image => {
        const bytes = Buffer.from(typeof image?.data === 'string' ? image.data : '', 'base64')
        if (!plainName(image?.name) || !/\.png$/i.test(image.name) || bytes.length > 40 * 1024 * 1024 || !bytes.subarray(0, 8).equals(PNG))
          throw new Error('图片内容无效')
        return { name: image.name, bytes }
      })
      await this.directory(root, dir)
      const target = join(dir, folder)
      await fs.mkdir(target).catch((e: NodeJS.ErrnoException) => { if (e.code !== 'EEXIST') throw e })
      await this.directory(root, target)
      const paths: string[] = []
      for (const file of files) for (;;) {
        const path = await freeName(target, file.name)
        try { await fs.writeFile(path, file.bytes, { flag: 'wx' }); paths.push(path); break }
        catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e }
      }
      return { ok: true, paths }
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

  async move(path: string, dir: string, exactName?: string, progress?: ProgressListener): Promise<MoveResult> {
    if (this.busy) return { ok: false, error: '文件操作进行中，请稍候' }
    this.busy = true
    const task = new FileTask('move', dir, progress)
    try {
      const root = this.root()
      if (!root) throw new Error('还没有打开素材库')
      await this.item(root, path); await this.directory(root, dir)
      task.update({ phase: 'running', itemsTotal: 1, currentName: basename(path) })
      const result = await this.moveWithProgress(path, dir, task, exactName)
      task.finish(result.ok ? 1 : 0, result.ok ? 0 : 1, result.ok ? undefined : result.error)
      return result
    } catch (e) {
      const error = errorText(e)
      task.finish(0, 1, error)
      return { ok: false, error }
    } finally { this.busy = false }
  }

  private async moveWithProgress(path: string, dir: string, task: FileTask, exactName?: string) {
    let copied = false
    const result = await moveEntry(path, dir, exactName, async (from, target) => {
      // Same-volume rename needs no traversal. Only enumerate when a cross-disk copy is required.
      task.update({ phase: 'preparing', itemsTotal: task.state.itemsTotal - 1 })
      const plan = await planCopy(from, task)
      task.update({ phase: 'running' })
      await copyPlanned(plan, target, task)
      task.update({ phase: 'finishing' })
      try { await verifyCopySource(plan) }
      catch (error) {
        await fs.rm(target, { recursive: true, force: true }).catch(() => {})
        throw error
      }
      copied = true
    })
    if (result.ok && !copied) task.advance(0, 1)
    return result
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

  async paste(dir: string, progress?: ProgressListener): Promise<PasteResult> {
    const result: PasteResult = { mode: 'copy', completed: [], failed: [] }
    if (this.busy) { result.failed.push({ path: dir, error: '文件操作进行中，请稍候' }); return result }
    this.busy = true
    const task = new FileTask('copy', dir, progress)
    try {
      const root = this.root()
      if (!root) throw new Error('还没有打开素材库')
      await this.directory(root, dir)
      const data = await this.contents()
      result.mode = data.mode
      task.update({ kind: data.mode === 'cut' ? 'move' : 'copy' })
      if (!data.paths.length) throw new Error('剪贴板里没有可粘贴的文件')
      const plans = new Map<string, CopyPlan>()
      const valid: string[] = []
      for (const from of data.paths) {
        const before = { itemsTotal: task.state.itemsTotal, bytesTotal: task.state.bytesTotal }
        try {
          const st = await fs.lstat(from)
          if (st.isDirectory()) {
            const [src, dest] = await Promise.all([fs.realpath(from), fs.realpath(dir)])
            if (inside(src, dest)) throw new Error('不能把文件夹放进它自己里面')
          }
          if (data.mode === 'copy') plans.set(from, await planCopy(from, task))
          else task.discover(0)
          valid.push(from)
        } catch (e) { task.update(before); result.failed.push({ path: from, error: errorText(e) }) }
      }
      task.update({ phase: 'running' })
      for (const from of valid) {
        try {
          await this.directory(root, dir)
          task.update({ phase: 'running', currentName: basename(from) })
          let path: string
          if (data.mode === 'cut') {
            const moved = await this.moveWithProgress(from, dir, task)
            if (!moved.ok) throw new Error(moved.error)
            path = moved.path
          } else path = await copyEntry(plans.get(from)!, dir, task)
          result.completed.push({ from, path })
          if (data.mode === 'cut' && this.cut?.token === data.token) this.cut.paths = this.cut.paths.filter(p => p !== from)
        } catch (e) { result.failed.push({ path: from, error: errorText(e) }) }
      }
      task.update({ phase: 'finishing' })
      if (data.mode === 'cut' && this.cut?.token === data.token && !this.cut.paths.length) {
        this.cut = null
        await this.clipboard.clear(data.token!)
      }
    } catch (e) { result.failed.push({ path: dir, error: errorText(e) }) }
    finally {
      this.busy = false
      const first = result.failed[0]
      task.finish(result.completed.length, result.failed.length, first ? `${basename(first.path)}：${first.error}` : undefined)
    }
    return result
  }

  async trash(path: string, expectedRevision?: string, progress?: ProgressListener): Promise<MoveResult> {
    if (this.busy) return { ok: false, error: '文件操作进行中，请稍候' }
    this.busy = true
    const task = new FileTask('trash', dirname(path), progress)
    task.update({ currentName: basename(path), itemsTotal: 1 })
    try {
      const root = this.root()
      if (!root) throw new Error('还没有打开素材库')
      await this.item(root, path)
      if (expectedRevision) {
        const entry = await statEntry(path, false)
        if (!entry || entryRevision(entry) !== expectedRevision) throw new Error('文件已修改或替换，未撤销这次新建或复制')
      }
      task.update({ phase: 'finishing' })
      await this.trashItem(resolve(path))
      task.advance(0, 1)
      task.finish(1, 0)
      return { ok: true, path }
    } catch (e) {
      const error = errorText(e)
      task.finish(0, 1, error)
      return { ok: false, error }
    } finally { this.busy = false }
  }
}

/** Retry only a reservation collision, never an error inside a partially copied tree. */
async function copyEntry(plan: CopyPlan, dir: string, task: FileTask): Promise<string> {
  for (;;) {
    const path = await freeName(dir, basename(plan.path))
    try { await copyPlanned(plan, path, task); return path }
    catch (e) {
      if (e instanceof CopyCollision && e.destination === path) continue
      throw e
    }
  }
}
