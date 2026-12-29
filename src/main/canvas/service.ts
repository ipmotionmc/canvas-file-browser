import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { basename, dirname, join, relative, sep } from 'node:path'
import type { CanvasActivity, CanvasActor, CanvasOp, CanvasPicture, CanvasRequest, CanvasState } from '@core/canvasOps'
import { arrangeFolder, blocksOf, eraseNotes, lostSections, overlapping, placeItems, withLayout, writeSection, writeText, type CanvasFolder, type Named, type Placement, type Words } from '@core/canvasArrange'
import { createCanvasGroup, dissolveFolder, moveCanvasEntries, replaceTransferId, undoCanvasTransfer, type CanvasTransfer, type DirectoryView } from '@core/canvasGroups'
import { emptyLayout, type DirectoryLayout, type LayoutItem, type LayoutSaveResult, type LayoutSnapshot, type LayoutWrite } from '@core/directoryLayout'
import { applyPatch, diffLayout, invertPatch, type LayoutPatch } from '@core/layoutPatch'
import { noteIdOf, noteName, type CanvasNote } from '@core/canvasNotes'
import { projectSeeds } from '@core/seed'
import type { DirectoryChange, Entry, MoveResult } from '@core/types'
import type { Broadcast, Registry } from '../host'
import { pathWithin } from '../pathWithin'
import { mergeProjectLayouts, readProjectLayout } from '../projectLayout'
import { CanvasLog } from './log'

/** Files as the canvas shows them, and the ways to change them that also reach the project's history. */
export interface CanvasFiles {
  list(path: string): Promise<Entry[]>
  mkdir(dir: string, name?: string): Promise<MoveResult>
  move(path: string, dir: string, name?: string): Promise<MoveResult>
  rename(path: string, name: string): Promise<MoveResult>
  rmdirEmpty(path: string): Promise<MoveResult>
}
export interface CanvasOptions { root(): string | null; broadcast: Broadcast; files: CanvasFiles }

export type CanvasStep =
  | { action: 'arrange'; path: string; clusters?: Named[]; by?: 'name' | 'time' | 'type'; columns?: number }
  /** Notes are named like files of their folder, by `noteName`. */
  | { action: 'place'; items: string[]; to: Omit<Placement, 'beside'> & { beside?: string } }
  | { action: 'group'; items: string[]; name: string }
  | { action: 'move'; items: string[]; to: string }
  | { action: 'ungroup'; path: string }
  | { action: 'rename'; path: string; name: string }
  /** Words on the canvas. No file changes. */
  | { action: 'section' | 'text'; path: string; items?: string[]; words: Words }
  | { action: 'erase'; path: string; notes: string[] }

type Undo =
  | { kind: 'layout'; path: string; patch: LayoutPatch }
  | { kind: 'transfer'; transfer: CanvasTransfer }
  | { kind: 'mkdir'; path: string }
  | { kind: 'rename'; from: string; to: string }
interface Batch { root: string; actor: CanvasActor; undo: Undo[]; paths: string[] }

const USER: CanvasActor = { kind: 'user', id: 'user', name: '用户' }
const NO_WINDOW = '画布没有打开'
const BATCHES = 60
const pause = (ms: number) => new Promise(done => setTimeout(done, ms))
const LAYOUT_ONLY = ['arrange', 'place', 'section', 'text', 'erase']
const short = (text: string) => '「' + (text.length > 16 ? text.slice(0, 15) + '…' : text).replace(/\n/g, ' ') + '」'
const ok = (result: MoveResult) => { if (!result.ok) throw Error(result.error); return result.path }

/** What the user did to words on the canvas, for the agents. */
function userWrote(patch: LayoutPatch) {
  const [{ before, after }] = patch, text = (place: typeof before) => short(String((place as CanvasNote | null)?.text ?? ''))
  if (patch.length > 1) return `调整了 ${patch.length} 处画布文字`
  return !before ? `写了${text(after)}` : !after ? `删除了文字${text(before)}` : (before as CanvasNote).text !== (after as CanvasNote).text ? `把文字${text(before)}改成${text(after)}` : `调整了文字${text(after)}`
}

/**
 * Everything that changes a project's canvas passes here: what the user drags in any window and what agents do.
 * Each change is an operation with an author. Operations name only what they touched, so several people and agents
 * can work in one folder, and each can take back their own work without losing the others'.
 */
export class CanvasService {
  private logs = new Map<string, Promise<CanvasLog>>()
  private batches = new Map<string, Batch>()
  /** How far each conversation has seen the log. */
  private seen = new Map<string, { root: string; seq: number }>()
  private asked = new Map<string, { taken: boolean; take(): void; finish(value: unknown, failed: boolean): void }>()
  private turns: Promise<unknown> = Promise.resolve()
  constructor(private options: CanvasOptions) {}

  register({ handle }: Registry) {
    // Several windows may be open. The first to answer does the work.
    handle('canvas:answer', (_, id: string, state: 'taken' | 'done' | 'failed', value?: unknown) => {
      const request = this.asked.get(id)
      if (!request) return false
      if (state !== 'taken') { request.finish(value, state === 'failed'); return true }
      if (request.taken) return false
      request.taken = true
      request.take()
      return true
    })
    handle('canvas:undo', (_, batch: string) => this.undo(String(batch), USER))
  }

  // ---------- Log ----------

  private project() {
    const root = this.options.root()
    if (!root) throw Error('还没有打开项目')
    return root
  }
  log(root = this.project()) {
    let log = this.logs.get(root)
    if (!log) this.logs.set(root, log = CanvasLog.open(root))
    return log
  }
  private portable(root: string, path: string) { return relative(root, path).split(sep).join('/') || '.' }

  private async record(root: string, op: Omit<CanvasOp, 'seq' | 'at' | 'paths'> & { paths: string[] }) {
    return (await this.log(root)).add({ ...op, paths: op.paths.map(p => this.portable(root, p)) })
  }
  /** Something the user did to files by hand, so agents know about it. */
  async note(type: CanvasOp['type'], paths: string[], text: string) {
    const root = this.options.root()
    if (root) await this.record(root, { type, paths, text, batch: randomUUID(), actor: USER })
  }

  /** What others did since this conversation last looked, and marks it as seen. */
  async news(actor: CanvasActor) {
    const root = this.project(), log = await this.log(root)
    const news = this.since(log, root, actor)
    this.seen.set(actor.id, { root, seq: log.seq })
    return news
  }
  private since(log: CanvasLog, root: string, actor: CanvasActor) {
    const seen = this.seen.get(actor.id)
    if (seen?.root !== root) return []
    return log.ops.filter(op => op.seq > seen.seq && op.actor.id !== actor.id)
  }
  /** A turn starts with what is there now. Later changes by others count as news. */
  async join(actor: CanvasActor) {
    const root = this.options.root()
    if (root && this.seen.get(actor.id)?.root !== root) this.seen.set(actor.id, { root, seq: (await this.log(root)).seq })
  }
  /** Nobody's work is replaced by a plan that was made before it. */
  private async current(root: string, actor: CanvasActor, touches: (path: string) => boolean) {
    const log = await this.log(root)
    const other = this.since(log, root, actor).filter(op => op.paths.some(p => touches(join(root, p)))).at(-1)
    if (!other) return
    this.seen.set(actor.id, { root, seq: log.seq })
    throw Error(`「${other.actor.name}」刚刚${other.text}，和这一步是同一处，没有执行。先用 canvas_look 看现在的样子，再决定是否还要改。`)
  }

  // ---------- The open window ----------

  private ask<T>(request: CanvasRequest, limit: number, signal?: AbortSignal): Promise<T> {
    const id = randomUUID()
    return new Promise<T>((done, fail) => {
      const end = (work: () => void) => { clearTimeout(timer); signal?.removeEventListener('abort', stop); this.asked.delete(id); work() }
      const stop = () => end(() => fail(Error('任务已停止')))
      let timer = setTimeout(() => end(() => fail(Error(NO_WINDOW))), 1500)
      this.asked.set(id, {
        taken: false,
        take: () => { clearTimeout(timer); timer = setTimeout(() => end(() => fail(Error('画布没有及时回应，请稍后再试'))), limit) },
        finish: (value, failed) => end(() => failed ? fail(Error(String(value))) : done(value as T)),
      })
      signal?.addEventListener('abort', stop, { once: true })
      this.options.broadcast('canvas:request', id, request)
    })
  }
  state(signal?: AbortSignal) { return this.ask<CanvasState>({ kind: 'state' }, 1500, signal).catch(() => null) }
  picture(path?: string, signal?: AbortSignal) { return this.ask<CanvasPicture>({ kind: 'picture', path }, 25_000, signal) }

  sheet(path: string, from: number, signal?: AbortSignal) { return this.ask<CanvasPicture>({ kind: 'sheet', path, from }, 25_000, signal) }

  /** A folder as the user sees it. Without a window only places that were saved are known. */
  async folder(path: string, measure = false, signal?: AbortSignal): Promise<CanvasFolder & { snapshot: LayoutSnapshot; guessed: boolean }> {
    for (let attempt = 0; ; attempt++) {
      let view: CanvasFolder | undefined
      try { view = await this.ask<CanvasFolder>({ kind: 'folder', path, measure }, 12_000, signal) }
      catch (error) { if ((error as Error).message !== NO_WINDOW) throw error }
      const snapshot = await readProjectLayout(path)
      if (snapshot.error) throw Error(snapshot.error)
      if (!view) return this.fromDisk(path, snapshot)
      if (view.revision === snapshot.revision) {
        // A large folder shows groups by month there. Its files are named from the disk, without places.
        const items = view.view.grouping ? (await this.fromDisk(path, snapshot)).items : view.items
        return { ...view, items, snapshot, guessed: false }
      }
      if (attempt === 4) throw Error('画布正在被修改，请稍后再试')
      this.changed(this.project(), [path])
      await pause(200)
    }
  }
  private async fromDisk(path: string, snapshot: LayoutSnapshot) {
    const entries = projectSeeds(await this.options.files.list(path)), saved = snapshot.document
    const view: DirectoryLayout = { ...emptyLayout(), ...saved, items: Object.create(null) }
    let guessed = false
    entries.forEach((entry, i) => {
      const place = saved && Object.hasOwn(saved.items, entry.name) ? saved.items[entry.name] : undefined
      if (!place) guessed = true
      const fresh: LayoutItem = { x: 28 + i % 6 * 160, y: 56 + Math.floor(i / 6) * 130, width: 140, height: 98, scale: .14 }
      view.items[entry.name] = { ...(place ?? fresh), id: entry.id }
    })
    const frame = saved?.canvas ?? { width: 1000, height: 700 }
    return {
      path, revision: snapshot.revision, snapshot, view, guessed, root: path === this.options.root(),
      frame: { x: frame.x ?? 0, y: frame.y ?? 0, w: frame.width, h: frame.height },
      items: entries.map(entry => {
        const p = view.items[entry.name], s = p.scale ?? p.width / 1000
        return { name: entry.name, kind: entry.kind, type: entry.fileType, count: entry.childCount, mtime: entry.mtime, state: entry.seed?.state,
          x: p.x + (p.originX ?? 0) * s, y: p.y + (p.originY ?? 0) * s, w: p.width, h: p.height }
      }),
    }
  }

  // ---------- Changes ----------

  /** Folders that are gone are read through the one they were in. */
  private async reread(root: string, paths: string[]) {
    const there = await Promise.all([...new Set(paths)].map(path => fs.stat(path).then(() => path, () => dirname(path))))
    this.changed(root, [...new Set(there)].filter(path => pathWithin(root, path)), { settled: true })
  }
  private changed(root: string, paths: string[], extra: Pick<DirectoryChange, 'layouts' | 'settled'> = {}) {
    this.options.broadcast('fs:changed', { root, paths, ...extra } satisfies DirectoryChange)
  }
  announce(activity: Omit<CanvasActivity, 'root'>) {
    const root = this.options.root()
    if (root) this.options.broadcast('canvas:activity', { root, ...activity } satisfies CanvasActivity)
  }

  /** A layout that the user changed in one of the windows. The others follow. */
  async save(writes: LayoutWrite[]): Promise<LayoutSaveResult> {
    const root = this.project(), result = await mergeProjectLayouts(writes)
    if (!result.ok) return result
    const paths = writes.flatMap(w => w.document && w.patch ? w.patch.flatMap(({ at }) => at[0] === 'items' ? [join(w.path, at[1])] : at[0] === 'notes' ? [join(w.path, noteName(at[1]))] : at[0] === 'groups' && at[2] ? [join(w.path, at[2])] : []) : [])
    const words = writes.flatMap(w => w.document && w.patch ? w.patch.filter(({ at }) => at[0] === 'notes') : [])
    const text = words.length && words.length === paths.length ? userWrote(words) : `调整了 ${paths.length === 1 ? '「' + basename(paths[0]) + '」' : paths.length + ' 项'}的位置或大小`
    if (paths.length) await this.record(root, { type: 'layout', paths, text, batch: randomUUID(), actor: USER })
    // The window that saved has this version already and skips the message.
    setTimeout(() => this.changed(root, writes.map(w => w.path), { layouts: result.snapshots.map(({ path, snapshot }) => ({ path, revision: snapshot.revision })) }), 150).unref()
    return result
  }

  private get host() {
    const { files } = this.options
    return {
      ...files, merge: true, readLayout: readProjectLayout, saveLayouts: mergeProjectLayouts,
      move: async (path: string, dir: string, name?: string) => {
        // The user may be in the middle of a file operation of their own.
        for (let n = 0; ; n++) {
          const result = await files.move(path, dir, name)
          if (result.ok || !/进行中/.test(result.error) || n === 40) return result
          await pause(150)
        }
      },
    }
  }

  /** Runs the steps of one request, after those of any other agent. What was done before a step failed stays. */
  edit(actor: CanvasActor, cwd: string, steps: CanvasStep[], signal: AbortSignal) {
    const work = this.turns.then(() => this.run(actor, cwd, steps, signal))
    this.turns = work.catch(() => {})
    return work
  }
  private async run(actor: CanvasActor, cwd: string, steps: CanvasStep[], signal: AbortSignal) {
    signal.throwIfAborted()
    const root = this.project(), id = randomUUID()
    if (!pathWithin(root, cwd)) throw Error('会话不在当前打开的项目中')
    const batch: Batch = { root, actor, undo: [], paths: [] }, done: string[] = [], covered: [string, string][] = [], larger: string[] = []
    let failed: string | undefined
    for (const step of steps) {
      try {
        signal.throwIfAborted()
        if (this.options.root() !== root) throw Error('项目已切换')
        const { text, type, paths, folders, covers, grew } = await this.step(root, actor, step, batch, signal)
        await this.record(root, { type, paths, text, batch: id, actor })
        await this.reread(root, folders)
        if (covers?.length) covered.push(...covers)
        if (grew) larger.push(...folders)
        batch.paths.push(...paths)
        done.push(text)
      } catch (error) {
        await this.reread(root, []) // Windows were told to wait for this step.
        failed = signal.aborted ? '任务已停止' : error instanceof Error ? error.message : String(error)
        break
      }
    }
    if (batch.undo.length) {
      this.batches.set(id, batch)
      if (this.batches.size > BATCHES) this.batches.delete(this.batches.keys().next().value!)
    }
    return { batch: batch.undo.length ? id : undefined, done, failed, covered, larger, paths: [...new Set(batch.paths)] }
  }

  private async commit(folder: Awaited<ReturnType<CanvasService['folder']>>, next: DirectoryLayout, batch: Batch) {
    const patch = diffLayout(folder.view, next)
    if (!patch.length) return
    const result = await mergeProjectLayouts([{ path: folder.path, expectedRevision: folder.revision, document: next, patch }])
    if (!result.ok) throw Error(result.error)
    batch.undo.push({ kind: 'layout', path: folder.path, patch })
  }

  private async step(root: string, actor: CanvasActor, step: CanvasStep, batch: Batch, signal: AbortSignal): Promise<{ text: string; type: CanvasOp['type']; paths: string[]; folders: string[]; covers?: [string, string][]; grew?: boolean }> {
    const at = (paths: string[], text: string) => this.announce({ actor, state: 'working', paths, text, ...(!LAYOUT_ONLY.includes(step.action) && { files: true as const }) })
    if (step.action === 'arrange') {
      at([step.path], '整理布局')
      await this.current(root, actor, p => dirname(p) === step.path)
      const folder = await this.folder(step.path, true, signal)
      if (folder.view.grouping) throw Error('这个文件夹文件太多，画布已按月份分组。先把文件移到子文件夹，再整理')
      if (!folder.items.length) throw Error('文件夹是空的')
      const next = arrangeFolder(folder, blocksOf(folder, step.clusters ?? [], step.by), step.columns), lost = lostSections(folder.view, next)
      await this.commit(folder, next, batch)
      const grew = !folder.root && Math.max(...withLayout(folder, next).map(i => i.y + i.h)) > folder.frame.y + folder.frame.h
      return { type: 'layout', text: `整理了「${basename(step.path)}」的布局` + (lost.length ? '，去掉了空出来的分区' + lost.map(short).join('') : ''), paths: [...folder.items.map(i => i.name), ...Object.keys(next.notes ?? {}).map(noteName)].map(name => join(step.path, name)), folders: [step.path], grew }
    }
    if (step.action === 'place') {
      const dir = this.parent(step.items)
      at(step.items, '摆放')
      // An area takes along whatever is in it.
      const areas = step.items.some(p => noteIdOf(basename(p)))
      await this.current(root, actor, p => step.items.includes(p) || (areas && dirname(p) === dir))
      const folder = await this.folder(dir, false, signal)
      if (folder.view.grouping) throw Error('这个文件夹按月份分组显示，不能单独摆放')
      if (folder.guessed) throw Error('画布没有打开，还不知道其他文件的位置。可以用 arrange 整理整个文件夹，或请用户打开画布')
      const names = step.items.map(p => basename(p)), next = placeItems(folder, names, step.to)
      await this.commit(folder, next, batch)
      const covers = overlapping(withLayout(folder, next), 200).filter(pair => pair.filter(name => names.includes(name)).length === 1).slice(0, 12)
      return { type: 'layout', text: `摆放了${this.names(step.items)}`, paths: step.items, folders: [dir], covers }
    }
    if (step.action === 'section' || step.action === 'text' || step.action === 'erase') {
      const items = 'items' in step ? step.items ?? [] : []
      const ids = step.action === 'erase' ? step.notes : step.words.note ? [step.words.note] : []
      const touched = [...items, ...ids.map(id => join(step.path, id))]
      at(touched.length ? touched : [step.path], step.action === 'erase' ? '删除文字' : step.action === 'section' ? '划分区' : '写文字')
      await this.current(root, actor, p => touched.includes(p))
      const folder = await this.folder(step.path, items.length > 0, signal)
      if (folder.view.grouping) throw Error('这个文件夹按月份分组显示，不能加文字。先把文件移到子文件夹')
      if (step.action !== 'erase' && folder.guessed) throw Error('画布没有打开，还不知道其他文件的位置，请用户打开画布后再试')
      if (step.action === 'erase') {
        const words = ids.map(id => folder.view.notes?.[noteIdOf(id) ?? '']?.text ?? '')
        await this.commit(folder, eraseNotes(folder, ids), batch)
        return { type: 'note', text: ids.length === 1 ? `删除了文字${short(words[0])}` : `删除了 ${ids.length} 条文字`, paths: touched, folders: [step.path] }
      }
      const { next, id } = step.action === 'section' ? writeSection(folder, step.words, items.map(p => basename(p))) : writeText(folder, step.words)
      await this.commit(folder, next, batch)
      const note = next.notes![id], covers = step.action === 'text' && step.words.beside
        ? folder.items.filter(i => i.x < note.x + note.width && i.x + i.w > note.x && i.y < note.y + note.height && i.y + i.h > note.y).map((i): [string, string] => [noteName(id), i.name]) : []
      return { type: 'note', text: (step.words.note ? '修改了' : '添加了') + (step.action === 'section' ? '分区' : '文字') + short(note.text), paths: [join(step.path, noteName(id)), ...items], folders: [step.path], covers }
    }
    if (step.action === 'group') {
      const dir = this.parent(step.items)
      at(step.items, '打组')
      await this.current(root, actor, p => step.items.includes(p))
      const [entries, folder] = await Promise.all([this.pick(step.items), this.folder(dir, false, signal)])
      const placement = folder.view.grouping || folder.guessed ? undefined : { dir: this.view(folder), margin: { side: 28, top: 56, bottom: 28 } }
      const transfer = await createCanvasGroup(this.host, entries, step.name, placement)
      batch.undo.push({ kind: 'transfer', transfer })
      return { type: 'group', text: `把 ${entries.length} 项放进新文件夹「${transfer.folder!.name}」`, paths: [transfer.to, ...transfer.members.map(m => m.path)], folders: [dir, transfer.to] }
    }
    if (step.action === 'move') {
      at(step.items, '移动')
      await this.current(root, actor, p => step.items.includes(p))
      const existing = await fs.stat(step.to).catch(() => null)
      if (existing && !existing.isDirectory()) throw Error(`「${basename(step.to)}」不是文件夹`)
      if (!existing) {
        const made = ok(await this.host.mkdir(dirname(step.to), basename(step.to)))
        batch.undo.push({ kind: 'mkdir', path: made })
      }
      const moved: string[] = [], from = new Set(step.items.map(p => dirname(p)))
      for (const dir of from) {
        const names = step.items.filter(p => dirname(p) === dir), { document } = await readProjectLayout(dir)
        // Their old places are part of the change, so taking it back also puts them where they were.
        const left = document && applyPatch(document, names.flatMap(p => {
          const place = Object.hasOwn(document.items, basename(p)) ? document.items[basename(p)] : undefined
          return place ? [{ at: ['items', basename(p)], before: place, after: null }] : []
        })).document
        const transfer = await moveCanvasEntries(this.host, await this.pick(names), step.to, left ? [{ path: dir, before: document, after: left }] : [])
        batch.undo.push({ kind: 'transfer', transfer })
        moved.push(...transfer.members.map(m => m.path))
      }
      return { type: 'move', text: `把${this.names(step.items)}移到「${basename(step.to)}」`, paths: [...step.items, ...moved], folders: [...from, step.to, dirname(step.to)] }
    }
    if (step.action === 'ungroup') {
      at([step.path], '解散文件夹')
      await this.current(root, actor, p => p === step.path || pathWithin(step.path, p))
      const dir = dirname(step.path)
      const [entry] = await this.pick([step.path])
      const [parent, child] = [await this.folder(dir, false, signal), await this.folder(step.path, false, signal)]
      if (parent.guessed || child.guessed) throw Error('画布没有打开，还不知道文件的位置，请用户打开画布后再试')
      const transfer = await dissolveFolder(this.host, entry, this.view(parent), this.view(child))
      batch.undo.push({ kind: 'transfer', transfer })
      return { type: 'ungroup', text: `解散了文件夹「${entry.name}」`, paths: [step.path, ...transfer.members.map(m => m.path)], folders: [dir, step.path] }
    }
    if (step.action !== 'rename') throw Error('未知的步骤')
    at([step.path], '重命名')
    await this.current(root, actor, p => p === step.path)
    const to = await this.rename(step.path, step.name)
    batch.undo.push({ kind: 'rename', from: step.path, to })
    return { type: 'rename', text: `把「${basename(step.path)}」改名为「${basename(to)}」`, paths: [step.path, to], folders: [dirname(step.path)] }
  }

  private names(paths: string[]) { return paths.length === 1 ? noteIdOf(basename(paths[0])) ? '一处文字' : `「${basename(paths[0])}」` : ` ${paths.length} 项` }
  private parent(paths: string[]) {
    const dir = dirname(paths[0])
    if (paths.some(p => dirname(p) !== dir)) throw Error('这些项目不在同一个文件夹里，请分开操作')
    return dir
  }
  private view(folder: Awaited<ReturnType<CanvasService['folder']>>): DirectoryView { return { path: folder.path, snapshot: folder.snapshot, view: folder.view } }
  private async pick(paths: string[]) {
    const entries = new Map(projectSeeds(await this.options.files.list(dirname(paths[0]))).map(e => [e.path, e]))
    return paths.map(path => entries.get(path) ?? (() => { throw Error(`找不到「${basename(path)}」`) })())
  }
  /** Keeps the place on the canvas, which is saved under the name. */
  private async rename(path: string, name: string) {
    const to = ok(await this.host.rename(path, name)), dir = dirname(path), { document, revision } = await readProjectLayout(dir)
    const place = document && Object.hasOwn(document.items, basename(path)) ? document.items[basename(path)] : undefined
    if (document && place && to !== path) {
      const patch: LayoutPatch = [{ at: ['items', basename(path)], before: place, after: null }, { at: ['items', basename(to)], before: null, after: place }]
      await mergeProjectLayouts([{ path: dir, expectedRevision: revision, document: applyPatch(document, patch).document, patch }])
    }
    return to
  }

  /** Takes back one request. Whatever others changed again in the meantime stays as they left it. */
  undo(id: string, actor: CanvasActor) {
    const work = this.turns.then(() => this.takeBack(id, actor))
    this.turns = work.catch(() => {})
    return work
  }
  /** The latest request of a conversation that can still be taken back. */
  latest(actor: CanvasActor) { return [...this.batches].filter(([, b]) => b.actor.id === actor.id && b.root === this.options.root()).at(-1)?.[0] }

  private async takeBack(id: string, actor: CanvasActor) {
    const batch = this.batches.get(id), root = this.project()
    if (!batch || batch.root !== root || (actor.kind === 'agent' && batch.actor.id !== actor.id)) throw Error('这次整理已经撤销或不能再撤销')
    const folders = new Set<string>()
    let skipped = 0
    this.announce({ actor, state: 'working', paths: batch.paths, text: '撤销', ...(batch.undo.some(u => u.kind !== 'layout') && { files: true as const }) })
    try {
      while (batch.undo.length) {
        const step = batch.undo.at(-1)!
        if (step.kind === 'layout') {
          for (let attempt = 0; ; attempt++) {
            const { document, revision, error } = await readProjectLayout(step.path).catch(() => ({ document: null, revision: null, error: undefined }))
            if (error) throw Error(error)
            if (!document) break
            const back = applyPatch(document, invertPatch(step.patch), true)
            const result = back.applied ? await mergeProjectLayouts([{ path: step.path, expectedRevision: revision, document: back.document }]) : { ok: true as const }
            if (!result.ok && (!result.conflict || attempt === 4)) throw Error(result.error)
            if (result.ok) { skipped += back.skipped; break }
          }
          folders.add(step.path)
        } else if (step.kind === 'transfer') {
          const { transfer } = step, { created } = await undoCanvasTransfer(this.host, transfer) as { created?: { id: string } }
          if (created && transfer.folder) for (const other of batch.undo)
            if (other.kind === 'transfer') other.transfer = replaceTransferId(other.transfer, transfer.folder.id, created.id)
          folders.add(transfer.from).add(transfer.to).add(dirname(transfer.to))
        } else if (step.kind === 'mkdir') {
          await this.host.rmdirEmpty(step.path)
          folders.add(dirname(step.path))
        } else {
          await this.rename(step.to, basename(step.from))
          folders.add(dirname(step.from))
        }
        batch.undo.pop()
      }
      this.batches.delete(id)
    } finally { if (folders.size) await this.reread(root, [...folders]) }
    const text = `撤销了「${batch.actor.name}」的整理`
    await this.record(root, { type: 'undo', paths: batch.paths, text, batch: id, actor })
    this.announce({ actor, state: 'done', paths: [], text: '撤销', undone: id })
    return { text, skipped, paths: batch.paths }
  }

  async flush() { await Promise.all([...this.logs.values()].map(async log => (await log).flush())) }
}
