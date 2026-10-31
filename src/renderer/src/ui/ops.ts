import type { Entry, MenuItem } from '@core/types'
import { engine } from '../App'
import { useUi } from './store'

// 改动磁盘的操作都在这里：移动、新建文件夹、重命名，以及它们的撤销和右键菜单

export const dirOf = (p: string) => p.replace(/[/\\][^/\\]+[/\\]?$/, '') || '/'
export const baseOf = (p: string) => p.replace(/[/\\]+$/, '').split(/[/\\]/).pop() ?? p

type Op =
  | { kind: 'move'; from: string; to: string }
  | { kind: 'mkdir'; path: string }
  | { kind: 'rename'; from: string; to: string }
const undoStack: Op[] = []
const push = (op: Op) => { undoStack.push(op); if (undoStack.length > 50) undoStack.shift() }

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
  const r = await window.desktop.move(file.path, dest.path)
  if (!r.ok) { toast(r.error, { kind: 'bad' }); return }
  push({ kind: 'move', from: file.path, to: r.path })
  await engine?.afterMove(dirOf(file.path), dest.path, r.path)
  const renamed = baseOf(r.path) !== file.name ? `（同名，已改为「${baseOf(r.path)}」）` : ''
  toast(`已移动到「${dest.name}」${renamed}`, { undo: true, goto: r.path })
}

/** 新建文件夹，建好后马上进入重命名 */
export async function newFolderHere() {
  if (!engine || useUi.getState().renaming) return
  if (engine.navigation.moving || useUi.getState().pathJumping) { toast('进入目录后即可新建文件夹'); return }
  const dir = engine.currentDir()
  if (dir) await newFolder(dir)
}

export async function newFolder(dir: Entry) {
  const r = await window.desktop.mkdir(dir.path)
  if (!r.ok) { toast(r.error, { kind: 'bad' }); return }
  push({ kind: 'mkdir', path: r.path })
  await engine?.afterCreate(dir.path, r.path)
  useUi.getState().set({ renaming: { path: r.path, name: baseOf(r.path), kind: 'dir', created: true } })
}

/** 提交重命名；返回 true 表示可以关掉输入框 */
export async function commitRename(path: string, name: string, created: boolean): Promise<boolean> {
  if (name.trim() === baseOf(path)) return true
  const r = await window.desktop.rename(path, name)
  if (!r.ok) { toast(r.error, { kind: 'bad' }); return false }
  // 刚新建的文件夹改名：并进"新建"那一步，撤销时直接删掉
  const last = undoStack[undoStack.length - 1]
  if (created && last?.kind === 'mkdir' && last.path === path) last.path = r.path
  else push({ kind: 'rename', from: path, to: r.path })
  await engine?.afterRename(dirOf(path), r.path)
  toast(created ? `已新建「${baseOf(r.path)}」` : `已重命名为「${baseOf(r.path)}」`, { undo: true })
  return true
}

export async function undo() {
  const op = undoStack.pop()
  if (!op) { toast('没有可以撤销的操作'); return }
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
  } else {
    const r = await window.desktop.rename(op.to, baseOf(op.from))
    if (!r.ok) { undoStack.push(op); toast(`撤销失败：${r.error}`, { kind: 'bad' }); return }
    await engine?.afterRename(dirOf(op.to), r.path)
    toast(`已撤销重命名，改回「${baseOf(op.from)}」`, { kind: 'ok' })
  }
}

const MAC = window.desktop.platform === 'darwin'
const REVEAL = MAC ? '在 Finder 中显示' : '在资源管理器中显示'

/** 右键菜单：按点中的是文件、文件夹还是自动分组给不同的项 */
export async function contextMenu(ctx: { x: number; y: number; target: Entry | null; dir: Entry; isRoot: boolean }) {
  const { target, dir } = ctx
  const mk: MenuItem = { id: 'mkdir', label: `在「${dir.name}」中新建文件夹`, accelerator: 'Shift+CmdOrCtrl+N' }
  const sep: MenuItem = { type: 'separator' }
  let items: MenuItem[]
  if (target?.kind === 'file') {
    items = [
      { id: 'preview', label: '预览', accelerator: 'Space' },
      { id: 'open', label: '用默认应用打开' },
      { id: 'reveal', label: REVEAL },
      sep,
      { id: 'rename', label: '重命名…' },
      { id: 'copy', label: '复制路径' },
      sep,
      mk,
    ]
  } else if (target) {
    items = [
      { id: 'arrange', label: '自动整理布局（只调整坐标）', enabled: !!engine?.layoutEditor.active && !engine.layoutEditor.interacting },
      { id: 'gallery', label: '排列为图片墙（统一预览大小）', enabled: !!engine?.layoutEditor.active && !engine.layoutEditor.interacting },
      { id: 'compact', label: '收紧容器留白', enabled: !!engine?.layoutEditor.active && !engine.layoutEditor.interacting },
      sep,
      mk,
      sep,
      { id: 'enter', label: '进入' },
      { id: 'reveal', label: REVEAL },
      sep,
      { id: 'rename', label: '重命名…', enabled: !ctx.isRoot },
      { id: 'copy', label: '复制路径' },
    ]
  } else {
    // 自动分组：只是视图，操作落到它所在的真实文件夹
    items = [mk, sep, { id: 'copy', label: `复制「${dir.name}」的路径` }]
  }
  const id = await window.desktop.popupMenu(items, ctx.x, ctx.y)
  const t = target ?? dir
  switch (id) {
    case 'arrange': await engine?.arrangeFolder(t.path); break
    case 'gallery': await engine?.galleryFolder(t.path); break
    case 'compact': await engine?.compactFolder(t.path); break
    case 'mkdir': await newFolder(dir); break
    case 'preview': engine?.previewPath(t.path); break
    case 'open': await window.desktop.open(t.path); break
    case 'reveal': await window.desktop.reveal(t.path); break
    case 'enter': await engine?.reveal(t.path); break
    case 'copy': await window.desktop.copyText(t.path); toast('已复制路径'); break
    case 'rename': useUi.getState().set({ renaming: { path: t.path, name: t.name, kind: t.kind, created: false } }); break
  }
}
