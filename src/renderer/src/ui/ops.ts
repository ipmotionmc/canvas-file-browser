import { entryRevision, type Entry } from '@core/types'
import { taskFinished } from '@core/fileTask'
import { FILE_TEMPLATES, type NewFileKind } from '@core/fileTemplates'
import { arrangeMenu as arrangeMenuItems, fileMenu, type FileMenuContext } from './fileMenu'
import { ARRANGE_LABEL, type ArrangeMode } from '../canvas/arrangeOrder'
import { engine } from '../App'
import { useUi } from './store'
import { referenceEntry } from '../agent/actions'
import { useAgent } from '../agent/store'

// 改动磁盘的操作都在这里：移动、新建文件夹、重命名，以及它们的撤销和右键菜单

export const dirOf = (p: string) => p.replace(/[/\\][^/\\]+[/\\]?$/, '') || '/'
export const baseOf = (p: string) => p.replace(/[/\\]+$/, '').split(/[/\\]/).pop() ?? p

type Op =
  | { kind: 'move'; from: string; to: string }
  | { kind: 'mkdir'; path: string }
  | { kind: 'rename'; from: string; to: string }
  | { kind: 'trash'; path: string }
  | { kind: 'created-file'; path: string; revision: string }
  | { kind: 'paste'; mode: 'copy' | 'cut'; files: { from: string; path: string; revision: string }[] }
const undoStack: (Op & { at: number })[] = []
const push = (op: Op) => { undoStack.push({ ...op, at: performance.now() }); if (undoStack.length > 50) undoStack.shift() }

let toastId = 0
export const toast = (text: string, extra: { kind?: 'ok' | 'bad'; undo?: boolean; goto?: string } = {}) =>
  useUi.getState().set({ toast: { id: ++toastId, text, ...extra } })

/** Path links share the same native resolution and root-switch behavior as the path input. */
export async function jumpToPath(path: string) {
  const state = useUi.getState(), activeEngine = engine, originalRoot = state.root
  if (!activeEngine || !originalRoot || state.pathJumping || state.renaming) return
  state.set({ pathJumping: true })
  try {
    const resolved = await window.desktop.resolve(path)
    if (engine !== activeEngine || useUi.getState().root !== originalRoot) return
    if (!resolved.exists || !resolved.entry) { toast('这个路径已不存在，请刷新文件', { kind: 'bad' }); return }
    if (resolved.hidden) { toast('这是隐藏项，画布里不显示', { kind: 'bad' }); return }
    if (!resolved.inRoot) {
      const root = await window.desktop.setRoot(resolved.entry.kind === 'dir' ? resolved.path : dirOf(resolved.path))
      if (!root) { toast('无法打开这个文件夹', { kind: 'bad' }); return }
      state.set({ root, preview: null, pathEditing: null })
      activeEngine.setRoot(root)
      if (resolved.entry.kind === 'dir') return
    }
    const error = await activeEngine.reveal(resolved.path)
    if (error) toast(error, { kind: 'bad' })
  } catch { toast('无法跳转到这个路径，请检查文件是否仍在原处', { kind: 'bad' }) }
  finally { state.set({ pathJumping: false }) }
}

export async function move(file: Entry, dest: Entry) {
  await fileAction(async current => {
    const r = await window.desktop.move(file.path, dest.path)
    if (!r.ok) { toast(r.error, { kind: 'bad' }); return }
    if (!current()) return
    push({ kind: 'move', from: file.path, to: r.path })
    await engine?.afterMove(dirOf(file.path), dest.path, r.path)
    const renamed = baseOf(r.path) !== file.name ? `（同名，已改为「${baseOf(r.path)}」）` : ''
    toast(`已移动到「${dest.name}」${renamed}`, { undo: true, goto: r.path })
  })
}

/** 新建文件夹，建好后马上进入重命名 */
export async function newFolderHere() {
  if (!engine || useUi.getState().renaming) return
  if (engine.navigation.moving || useUi.getState().pathJumping) { toast('进入目录后即可新建文件夹'); return }
  const selected = useUi.getState().selected
  const dir = selected?.kind === 'dir' ? selected : engine.currentDir()
  if (dir) await newFolder(dir)
}

export async function newFolder(dir: Entry) {
  await fileAction(async current => {
    const r = await window.desktop.mkdir(dir.path)
    if (!r.ok) { toast(r.error, { kind: 'bad' }); return }
    if (!current()) return
    push({ kind: 'mkdir', path: r.path })
    await engine?.afterCreate(dir.path, r.path)
    if (current()) useUi.getState().set({ renaming: { path: r.path, name: baseOf(r.path), kind: 'dir', created: true } })
  })
}

/** 提交重命名；返回 true 表示可以关掉输入框 */
export async function commitRename(path: string, name: string, created: boolean): Promise<boolean> {
  if (name.trim() === baseOf(path)) return true
  const r = await window.desktop.rename(path, name)
  if (!r.ok) { toast(r.error, { kind: 'bad' }); return false }
  // 刚新建的文件夹改名：并进"新建"那一步，撤销时直接删掉
  const last = undoStack[undoStack.length - 1]
  if (created && (last?.kind === 'mkdir' || last?.kind === 'created-file') && last.path === path) {
    last.path = r.path
    if (last.kind === 'created-file') last.revision = await revisionAt(r.path)
  }
  else push({ kind: 'rename', from: path, to: r.path })
  await engine?.afterRename(dirOf(path), r.path)
  toast(created ? `已新建「${baseOf(r.path)}」` : `已重命名为「${baseOf(r.path)}」`, { undo: true })
  return true
}

export async function undoLatest() {
  if (useUi.getState().fileBusy || engine?.layoutEditor.interacting) return
  if ((engine?.layoutEditor.lastUndoAt ?? 0) > (undoStack.at(-1)?.at ?? 0)) await engine?.layoutEditor.undo()
  else await undo()
}

export async function undo() {
  await fileAction(() => undoFiles())
}

async function undoFiles() {
  const op = undoStack.pop()
  if (!op) { toast('没有可以撤销的操作'); return }
  if (op.kind === 'trash') {
    undoStack.push(op); toast('删除的项目请到系统废纸篓或回收站中恢复'); return
  }
  if (op.kind === 'move') {
    const r = await window.desktop.move(op.to, dirOf(op.from), baseOf(op.from))
    if (!r.ok) { undoStack.push(op); toast(`撤销失败：${r.error}`, { kind: 'bad' }); return }
    await engine?.afterMove(dirOf(op.to), dirOf(op.from), r.path)
    toast(`已撤销移动，「${baseOf(op.from)}」回到原处`, { kind: 'ok', goto: r.path })
  } else if (op.kind === 'mkdir') {
    const r = await window.desktop.rmdirEmpty(op.path)
    if (!r.ok) { undoStack.push(op); toast(`撤销失败：${r.error}`, { kind: 'bad' }); return }
    await engine?.refresh([dirOf(op.path)])
    toast(`已撤销新建「${baseOf(op.path)}」`, { kind: 'ok' })
  } else if (op.kind === 'rename') {
    const r = await window.desktop.rename(op.to, baseOf(op.from))
    if (!r.ok) { undoStack.push(op); toast(`撤销失败：${r.error}`, { kind: 'bad' }); return }
    await engine?.afterRename(dirOf(op.to), r.path)
    toast(`已撤销重命名，改回「${baseOf(op.from)}」`, { kind: 'ok' })
  } else {
    const files = op.kind === 'created-file' ? [{ path: op.path, from: '', revision: op.revision }] : [...op.files]
    for (const file of [...files].reverse()) {
      const moveBack = op.kind === 'paste' && op.mode === 'cut'
      const r = moveBack ? await window.desktop.move(file.path, dirOf(file.from), baseOf(file.from)) : await window.desktop.trash(file.path, file.revision)
      if (!r.ok) { undoStack.push(op); toast(`撤销失败：${r.error}`, { kind: 'bad' }); return }
      if (op.kind === 'paste') op.files = op.files.filter(f => f.path !== file.path)
      await engine?.refresh([dirOf(file.path), ...(moveBack ? [dirOf(file.from)] : [])])
    }
    toast('已撤销文件操作', { kind: 'ok' })
  }
}

async function revisionAt(path: string) {
  const resolved = await window.desktop.resolve(path)
  if (!resolved.entry) throw new Error('文件已不存在，请刷新')
  return entryRevision(resolved.entry)
}

export function resetFileHistory() { undoStack.length = 0 }

/** Keep late results from one library from changing selection in another. */
async function fileAction(action: (current: () => boolean) => Promise<void>) {
  const state = useUi.getState(), active = engine, root = state.root
  if (!active || !root || state.fileBusy || (state.fileTask && !taskFinished(state.fileTask)) || state.renaming || active.layoutEditor.interacting) return
  state.set({ fileBusy: true })
  try { await action(() => engine === active && useUi.getState().root === root) }
  catch (error) { toast(error instanceof Error ? error.message : '文件操作失败，请重试', { kind: 'bad' }) }
  finally { state.set({ fileBusy: false }) }
}

export async function newFile(dir: Entry, kind: NewFileKind = 'text') {
  await fileAction(async current => {
    const r = await window.desktop.createFile(dir.path, kind)
    if (!r.ok) { toast(r.error, { kind: 'bad' }); return }
    if (!current()) return
    push({ kind: 'created-file', path: r.path, revision: await revisionAt(r.path) })
    await engine?.afterCreate(dir.path, r.path)
    if (!current()) return
    useUi.getState().set({ renaming: { path: r.path, name: baseOf(r.path), kind: 'file', created: true } })
    toast('文件已创建，输入名称后按回车', { undo: true })
  })
}

export async function copyFiles(entry: Entry, mode: 'copy' | 'cut') {
  await fileAction(async () => {
    const r = await window.desktop.copyFiles(entry.path, mode)
    if (!r.ok) { toast(r.error, { kind: 'bad' }); return }
    toast(mode === 'cut' ? `已剪切「${entry.name}」，粘贴后移动` : `已复制「${entry.name}」，可粘贴到其他文件夹`)
  })
}

export async function pasteFiles(dir: Entry) {
  await fileAction(async current => {
    useUi.getState().set({ toast: null })
    const result = await window.desktop.pasteFiles(dir.path)
    if (!current()) return
    if (result.completed.length) {
      const files = await Promise.all(result.completed.map(async file => ({ ...file, revision: await revisionAt(file.path) })))
      push({ kind: 'paste', mode: result.mode, files })
      await engine?.refresh([dir.path, ...result.completed.map(f => dirOf(f.from))])
      const last = result.completed.at(-1)!
      await engine?.afterCreate(dir.path, last.path)
      if (current()) {
        const resolved = await window.desktop.resolve(last.path)
        if (resolved.entry) engine?.selectEntry(resolved.entry)
      }
    }
    const count = result.completed.length
    const failed = result.failed.length ? `；${result.failed.length} 项失败：${result.failed[0].error}` : ''
    toast(count ? `已${result.mode === 'cut' ? '移动' : '粘贴'} ${count} 项${failed}` : (result.failed[0]?.error ?? '没有可粘贴的文件'),
      { kind: result.failed.length ? 'bad' : 'ok', undo: count > 0 })
  })
}

export async function trash(entry: Entry) {
  await fileAction(async current => {
    const r = await window.desktop.trash(entry.path)
    if (!r.ok) { toast(r.error, { kind: 'bad' }); return }
    if (!current()) return
    push({ kind: 'trash', path: entry.path })
    await engine?.refresh([dirOf(entry.path)])
    toast(`已将「${entry.name}」移到${window.desktop.platform === 'darwin' ? '废纸篓，可在 Finder 中放回' : '回收站，可从中恢复'}`, { kind: 'ok' })
  })
}

/** Arrange a folder's direct children and offer undo in the temporary slot. */
export async function arrange(dir: Entry, mode: ArrangeMode) {
  const active = engine
  if (!active) return
  if (await active.arrangeFolder(dir.path, mode)) toast(`已${ARRANGE_LABEL[mode]}整理「${dir.name}」`, { kind: 'ok', undo: true })
}

/** The hover 整理 button on a folder opens only the arrange choices. */
export async function arrangeMenu(ctx: { x: number; y: number; dir: Entry }) {
  const active = engine
  if (!active || useUi.getState().fileBusy) return
  try {
    const enabled = active.layoutEditor.active && !active.layoutEditor.interacting
    if (!enabled) { toast('切换到「摆放」即可整理布局。'); return }
    const id = await window.desktop.popupMenu(arrangeMenuItems(enabled), ctx.x, ctx.y)
    if (!id || engine !== active) return
    if (id.startsWith('arrange:')) await arrange(ctx.dir, id.slice(8) as ArrangeMode)
    else if (id === 'gallery') await active.galleryFolder(ctx.dir.path)
  } catch (error) { toast(error instanceof Error ? error.message : '无法打开菜单，请重试', { kind: 'bad' }) }
}

export async function contextMenu(ctx: FileMenuContext) {
  const state = useUi.getState(), active = engine
  state.set({ inspectorOpen: false })
  if (state.fileBusy || (state.fileTask && !taskFinished(state.fileTask)) || state.renaming || !active) return
  try {
    const clipboard = await window.desktop.fileClipboardState()
    if (engine !== active || useUi.getState().root !== state.root) return
    const items = fileMenu(ctx, clipboard, active.layoutEditor.active && !active.layoutEditor.interacting, window.desktop.platform === 'darwin')
    const id = await window.desktop.popupMenu(items, ctx.x, ctx.y)
    if (!id || engine !== active || useUi.getState().root !== state.root) return
    const t = ctx.target ?? ctx.dir
    if (id.startsWith('arrange:')) { await arrange(t, id.slice(8) as ArrangeMode); return }
    if (id.startsWith('new:')) {
      const template = FILE_TEMPLATES.find(t => t.id === id.slice(4))
      if (template) await newFile(ctx.dir, template.id)
      return
    }
    switch (id) {
      case 'details': active.selectEntry(t); useUi.getState().set({ inspectorOpen: true }); break
      case 'agent-reference': referenceEntry(t); break
      case 'agent-session': { const agent = useAgent.getState(); agent.select(null); agent.setDirectory(t.kind === 'dir' ? t.path : ctx.dir.path); agent.setView('split'); break }
      case 'gallery': await active.galleryFolder(t.path); break
      case 'compact': await active.compactFolder(t.path); break
      case 'mkdir': await newFolder(ctx.dir); break
      case 'preview': active.previewPath(t.path); break
      case 'open': { const error = await window.desktop.open(t.path); if (error) toast(error, { kind: 'bad' }); break }
      case 'reveal': await window.desktop.reveal(t.path); break
      case 'enter': await active.reveal(t.path); break
      case 'copy-path': await window.desktop.copyText(t.path); toast('已复制路径'); break
      case 'copy-files': await copyFiles(t, 'copy'); break
      case 'cut': await copyFiles(t, 'cut'); break
      case 'paste': await pasteFiles(ctx.dir); break
      case 'trash': await trash(t); break
      case 'refresh': await active.refreshLoaded(); break
      case 'rename': useUi.getState().set({ renaming: { path: t.path, name: t.name, kind: t.kind, created: false } }); break
    }
  } catch (error) { toast(error instanceof Error ? error.message : '无法打开菜单，请重试', { kind: 'bad' }) }
}
