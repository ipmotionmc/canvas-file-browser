import { hiddenInProject } from '@core/folderVisibility'
import { usePreferences } from '../preferences/store'
import { translate } from '../preferences/translate'
import { upload } from '../sources/cloud'
import { host, desktop, native, phone, seedHost } from '../sources/runtime'
import { pickFiles, uploadFromPhone } from '../sources/phone'
import { entryRevision, type Entry } from '@core/types'
import { parentPath } from '@core/fileGroup'
import { createCanvasGroup, dissolveFolder, moveCanvasEntries, undoCanvasTransfer, redoCanvasTransfer, replaceTransferId, type CanvasTransfer } from '@core/canvasGroups'
import type { CanvasScene } from '@core/canvasScene'
import { nodeTitle } from '@core/seed'
import { taskFinished } from '@core/fileTask'
import { creators } from '../plugins/store'
import { FILE_TEMPLATES, type NewFileKind } from '@core/fileTemplates'
import { showCanvasMenu, showPopup } from './CanvasMenu'
import { addMenu, fileMenu, transcriptItems, type FileMenuContext } from './fileMenu'
import { engine } from '../App'
import { useUi } from './store'
import { addNode, settleComposer, type NodeKind } from '../workbench/mediaNode'
import { referenceEntry } from '../agent/actions'
import { useAgent } from '../agent/store'
import { share } from '../works/share'

// 改动磁盘的操作都在这里：移动、新建文件夹、重命名，以及它们的撤销和右键菜单

export const dirOf = parentPath
export const baseOf = (p: string) => p.replace(/[/\\]+$/, '').split(/[/\\]/).pop() ?? p

type Op =
  | { kind: 'transfer'; transfer: CanvasTransfer; camera?: CanvasScene['camera'] | null }
  | { kind: 'mkdir'; path: string }
  | { kind: 'rename'; from: string; to: string }
  | { kind: 'trash'; path: string }
  | { kind: 'created-file'; path: string; revision: string }
  | { kind: 'paste'; mode: 'copy' | 'cut'; files: { from: string; path: string; revision: string }[] }
const undoStack: (Op & { at: number })[] = []
type TransferStep = Extract<Op, { kind: 'transfer' }> & { at: number }
const redoStack: TransferStep[] = []
const publishHistory = () => useUi.getState().set({
  canUndoFiles: !!undoStack.length && undoStack.at(-1)?.kind !== 'trash',
  canRedoFiles: !!redoStack.length,
})
export function clearFileRedo() {
  if (!redoStack.length) return
  redoStack.length = 0
  publishHistory()
}
const push = (op: Op) => {
  redoStack.length = 0
  engine?.layoutEditor.clearRedo()
  undoStack.push({ ...op, at: performance.now() })
  if (undoStack.length > 50) undoStack.shift()
  publishHistory()
}

/** Agents may arrange the same folders meanwhile. Their work stays when files are moved or put back. */
const shared = Object.assign(Object.create(host) as typeof host, { merge: true })

let toastId = 0
export const toast = (text: string, extra: { kind?: 'ok' | 'bad'; undo?: boolean; goto?: string; batches?: string[]; folders?: string[]; action?: { label: string; run(): void } } = {}) =>
  useUi.getState().set({ toast: { id: ++toastId, text, ...extra } })

// Opening a project changes both the host filesystem root and the renderer's canvas.
let switchingProject = false
const occupied = () => {
  const state = useUi.getState()
  return !!state.renaming || state.fileBusy || state.pathJumping || state.layoutEdit.busy || !!state.fileTask && !taskFinished(state.fileTask)
}
/** Another device wants to open a project. What is being written here is kept first; anything else unfinished keeps the project open. */
export async function readyToFollow() {
  const free = await settleComposer() && !switchingProject && !occupied() && !useUi.getState().editingTab
  return free ? undefined : '电脑上有没完成的编辑或文件操作，请先在电脑上处理'
}
export async function openProjectPath(path: string, onRoot: (entry: Entry) => void) {
  if (switchingProject || !(await settleComposer())) return false
  if (switchingProject) return false
  if (occupied()) {
    toast('请先完成当前编辑或文件操作')
    return false
  }
  switchingProject = true
  try {
    const next = await host.setRoot(path)
    if (next?.kind !== 'dir') throw Error()
    onRoot(next)
    return true
  } catch (error) {
    toast(phone && error instanceof Error && error.message || '项目目录不可用，请检查目录是否已移动', { kind: 'bad' })
    return false
  } finally { switchingProject = false }
}

/** Path links share the same native resolution and root-switch behavior as the path input. */
export async function jumpToPath(path: string, options?: { delivery?: boolean }) {
  const state = useUi.getState(), activeEngine = engine, originalRoot = state.root
  if (!activeEngine || state.pathJumping || state.renaming) return
  state.set({ pathJumping: true })
  try {
    const resolved = await host.resolve(path)
    if (engine !== activeEngine || useUi.getState().root !== originalRoot) return
    if (!resolved.exists || !resolved.entry) { toast('这个路径已不存在，请刷新文件', { kind: 'bad' }); return }
    if (originalRoot && resolved.inRoot && hiddenInProject(resolved.path, resolved.entry.kind, originalRoot.path, usePreferences.getState().settings.hiddenFolders)) {
      toast('此路径被隐藏，可在设置的「文件夹显示」中调整', { kind: 'bad' })
      return
    }
    if (resolved.hidden) { toast('这是隐藏项，画布里不显示', { kind: 'bad' }); return }
    if (!originalRoot || !resolved.inRoot) {
      const root = await host.setRoot(resolved.entry.kind === 'dir' ? resolved.path : dirOf(resolved.path))
      if (!root) { toast('无法打开这个文件夹', { kind: 'bad' }); return }
      state.set({ root, preview: null, pathEditing: null })
      activeEngine.setRoot(root)
      if (resolved.entry.kind === 'dir') return
    }
    const error = await activeEngine.reveal(resolved.path, options)
    if (error) toast(error, { kind: 'bad' })
  } catch { toast('无法跳转到这个路径，请检查文件是否仍在原处', { kind: 'bad' }) }
  finally { state.set({ pathJumping: false }) }
}

function finishMove(op: CanvasTransfer) {
  const names = new Set(op.selectedNames ?? [op.members[0].name])
  return engine?.afterMove(op.from, op.to, op.members.filter(m => names.has(m.name)).map(m => m.path), op.changes.map(c => c.path))
}

export async function move(file: Entry, dest: Entry, point?: { x: number; y: number }, entries = [file]) {
  await fileAction(async current => {
    const camera = engine?.cameraView()
    const changes = engine ? await engine.movePlacement(file, dest, point, entries) : []
    if (!current()) return
    const transfer = await moveCanvasEntries(shared, entries, dest.path, changes)
    if (!current()) return
    push({ kind: 'transfer', transfer, camera })
    const path = transfer.members[0].path
    await finishMove(transfer)
    if (current()) toast((entries.length > 1 ? entries.length + ' 项' : '') + '已移入「' + dest.name + '」', { undo: true, goto: path })
  })
}

export async function dissolve(folder: Entry) {
  if (folder.kind !== 'dir' || folder.path === useUi.getState().root?.path) return
  await fileAction(async current => {
    if (!engine) return
    const camera = engine.cameraView()
    const { parent, child } = await engine.folderViews(folder.path)
    if (!current()) return
    const transfer = await dissolveFolder(shared, folder, parent, child)
    if (!current()) return
    push({ kind: 'transfer', transfer, camera })
    engine.clearSelection()
    await engine.refresh(transfer.removed ? [parent.path] : [parent.path, child.path])
    if (current()) toast(transfer.removed ? '已解散「' + folder.name + '」，内容移至上级目录' : '内容已移出，文件夹仍有其他内容，已保留', { kind: 'ok', undo: true })
  })
}

/** 新建文件夹，建好后马上进入重命名 */
export async function newFolderHere() {
  if (!engine || useUi.getState().renaming) return
  if (engine.navigation.moving || useUi.getState().pathJumping) { toast('进入目录后即可新建文件夹'); return }
  const selected = useUi.getState().selected
  const dir = useUi.getState().mode === 'canvas' && selected?.kind === 'dir' ? selected : engine.currentDir()
  if (dir) await newFolder(dir)
}

export async function newFolder(dir: Entry) {
  await fileAction(async current => {
    const r = await host.mkdir(dir.path)
    if (!r.ok) { toast(r.error, { kind: 'bad' }); return }
    if (!current()) return
    push({ kind: 'mkdir', path: r.path })
    await engine?.afterCreate(dir.path, r.path)
    if (current()) useUi.getState().set({ renaming: { path: r.path, name: baseOf(r.path), kind: 'dir', created: true } })
  })
}

/** 提交重命名；返回 true 表示可以关掉输入框 */
/** Layouts find a renamed file by its identity, but editing a prompt replaces the file behind the node.
 * Move its place to the new name, so a node stays where it is. */
async function renameNode(from: string, to: string) {
  const result = await host.rename(from, to)
  if (!result.ok || nodeTitle(from) === from) return result
  try {
    const dir = dirOf(from), old = baseOf(from), name = baseOf(result.path)
    const { document, revision } = await host.readLayout(dir)
    if (document && Object.hasOwn(document.items, old) && !Object.hasOwn(document.items, name)) {
      const { [old]: place, ...items } = document.items
      await host.saveLayouts([{ path: dir, expectedRevision: revision, document: { ...document, items: { ...items, [name]: place } } }])
    }
  } catch { /* The name has changed. Only its place falls back to the default. */ }
  return result
}
export async function commitRename(path: string, name: string, created: boolean): Promise<boolean> {
  if (name.trim() === baseOf(path)) return true
  const r = await renameNode(path, name)
  if (!r.ok) { toast(r.error, { kind: 'bad' }); return false }
  // 刚新建的文件夹改名：并进"新建"那一步，撤销时直接删掉
  const last = undoStack[undoStack.length - 1]
  if (created && (last?.kind === 'mkdir' || last?.kind === 'created-file') && last.path === path) {
    last.path = r.path
    if (last.kind === 'created-file') last.revision = await revisionAt(r.path)
  }
  else push({ kind: 'rename', from: path, to: r.path })
  await engine?.afterRename(dirOf(path), r.path)
  toast(created ? `已新建「${nodeTitle(baseOf(r.path))}」` : `已重命名为「${nodeTitle(baseOf(r.path))}」`, { undo: true })
  return true
}

export async function createFileGroup(name: string) {
  const files = useUi.getState().multiSelection
  await fileAction(async current => {
    const camera = engine?.cameraView()
    const transfer = await createCanvasGroup(shared, files, name.trim() || '新建分组', engine?.groupPlacement())
    if (!current()) return
    push({ kind: 'transfer', transfer, camera })
    engine?.clearSelection()
    await engine?.afterGroup(transfer.from, transfer.to)
    if (current()) toast('已将 ' + files.length + ' 项移入「' + transfer.folder!.name + '」', { kind: 'ok', undo: true, goto: transfer.to })
  })
}

// A recreated directory gets a fresh filesystem identity. Keep both directions
// of the in-memory history in sync, including earlier moves of that directory.
function replaceFolderId(oldId: string, newId: string) {
  if (oldId === newId) return
  engine?.layoutEditor.replaceFolderId(oldId, newId)
  for (const step of [...undoStack, ...redoStack]) {
    if (step.kind === 'transfer') step.transfer = replaceTransferId(step.transfer, oldId, newId)
  }
}

export async function redoLatest() {
  const editor = engine?.layoutEditor
  if (!editor || useUi.getState().fileBusy || editor.interacting) return
  // Redo proceeds in original chronological order across both histories.
  const step = redoStack.at(-1)
  if (editor.nextRedoAt < (step?.at ?? Infinity)) return editor.redo()
  if (!step) return
  await fileAction(async current => {
    const transfer = await redoCanvasTransfer(shared, step.transfer)
    if (!current()) return
    redoStack.pop()
    if (transfer.folder && step.transfer.folder)
      replaceFolderId(step.transfer.folder.id, transfer.folder.id)
    undoStack.push({ ...step, transfer })
    publishHistory()
    engine?.clearSelection()
    if (transfer.kind === 'group') await engine?.afterGroup(transfer.from, transfer.to)
    else if (transfer.kind === 'move') await finishMove(transfer)
    else await engine?.refresh(transfer.removed ? [transfer.to] : [transfer.from, transfer.to])
    if (current()) toast('已重做' + transferLabel(transfer), { kind: 'ok', undo: true, goto: transfer.kind === 'group' ? transfer.to : undefined })
  })
}

const transferLabel = (change: CanvasTransfer) =>
  change.kind === 'group' ? '打组' : change.kind === 'dissolve' ? '解散分组' : '移动'

/** Takes back what agents did, the latest first. The user's own history stays as it is. */
export async function undoAgent(batches: string[], folders: string[] = []) {
  await fileAction(async current => {
    if (folders.length) engine?.expectAgent('', folders)
    const paths: string[] = []
    let kept = 0, text = '', gone = 0
    for (const batch of [...batches].reverse()) {
      try {
        const result = await window.desktop.canvas.undo(batch)
        kept += result.skipped; text = result.text; paths.push(...result.paths)
      } catch (error) { if (batches.length === 1) throw error; gone++ }
    }
    if (!current()) return
    await engine?.afterAgent([...new Set(paths)])
    toast((batches.length > 1 ? '已撤销 ' + (batches.length - gone) + ' 次整理' : text) + (gone ? '，' + gone + ' 次不能再撤销' : '') +
      (kept ? '，之后又调整过的 ' + kept + ' 处保持不变' : ''), { kind: gone ? 'bad' : 'ok' })
  })
}

export async function undoLatest() {
  if (useUi.getState().fileBusy || engine?.layoutEditor.interacting) return
  if ((engine?.layoutEditor.lastUndoAt ?? 0) > (undoStack.at(-1)?.at ?? 0)) await engine?.layoutEditor.undo()
  else await undo()
}

export async function undo() {
  await fileAction(undoFiles)
  publishHistory()
}

async function undoFiles(current: () => boolean) {
  const op = undoStack.pop()
  if (!op) { toast('没有可以撤销的操作'); return }
  if (op.kind === 'transfer') {
    const change = op.transfer
    const result = await undoCanvasTransfer(shared, change).catch(error => {
      if (current()) undoStack.push(op)
      throw error
    })
    if (!current()) return
    redoStack.push(op)
    if (change.kind === 'group') change.removed = !result.retained
    if (result.created && change.folder) replaceFolderId(change.folder.id, result.created.id)
    engine?.clearSelection()
    await engine?.refresh(change.kind === 'group' && !result.retained ? [change.from] : [change.from, change.to, ...change.changes.map(c => c.path)])
    if (!current()) return
    if (op.camera) engine?.returnToCamera(op.camera)
    const label = transferLabel(change)
    toast(result.retained ? '已恢复原位置，保留有其他内容的文件夹' : '已撤销' + label, { kind: 'ok' })
    return
  }
  if (op.kind === 'trash') {
    undoStack.push(op)
    toast(desktop ? '删除的项目请到系统废纸篓或回收站中恢复' : '请到左侧回收站还原删除的项目'); return
  }
  // Other file commands are not replayable. Do not jump over them on redo.
  clearFileRedo()
  engine?.layoutEditor.clearRedo()
  if (op.kind === 'mkdir') {
    const r = await host.rmdirEmpty(op.path)
    if (!r.ok) { undoStack.push(op); toast(`撤销失败：${r.error}`, { kind: 'bad' }); return }
    await engine?.refresh([dirOf(op.path)])
    toast(`已撤销新建「${baseOf(op.path)}」`, { kind: 'ok' })
  } else if (op.kind === 'rename') {
    const r = await renameNode(op.to, baseOf(op.from))
    if (!r.ok) { undoStack.push(op); toast(`撤销失败：${r.error}`, { kind: 'bad' }); return }
    await engine?.afterRename(dirOf(op.to), r.path)
    toast(`已撤销重命名，改回「${nodeTitle(baseOf(op.from))}」`, { kind: 'ok' })
  } else {
    const files = op.kind === 'created-file' ? [{ path: op.path, from: '', revision: op.revision }] : [...op.files]
    for (const file of [...files].reverse()) {
      const moveBack = op.kind === 'paste' && op.mode === 'cut'
      const r = moveBack ? await host.move(file.path, dirOf(file.from), baseOf(file.from)) : await host.trash(file.path, file.revision)
      if (!r.ok) { undoStack.push(op); toast(`撤销失败：${r.error}`, { kind: 'bad' }); return }
      if (op.kind === 'paste') op.files = op.files.filter(f => f.path !== file.path)
      await engine?.refresh([dirOf(file.path), ...(moveBack ? [dirOf(file.from)] : [])])
    }
    toast('已撤销文件操作', { kind: 'ok' })
  }
}

async function revisionAt(path: string) {
  const resolved = await host.resolve(path)
  if (!resolved.entry) throw new Error('文件已不存在，请刷新')
  // The host compares the plain file, without the plugin that opens it.
  return entryRevision({ ...resolved.entry, plugin: undefined })
}

export function resetFileHistory() { undoStack.length = 0; redoStack.length = 0; publishHistory() }

/** Keep late results from one library from changing selection in another. */
async function fileAction(action: (current: () => boolean) => Promise<void>) {
  const state = useUi.getState(), active = engine, root = state.root
  if (!active || !root || state.fileBusy || (state.fileTask && !taskFinished(state.fileTask)) || state.renaming || active.layoutEditor.interacting) return
  state.set({ fileBusy: true, toast: null })
  try { await action(() => engine === active && useUi.getState().root === root) }
  catch (error) { toast(error instanceof Error ? error.message : '文件操作失败，请重试', { kind: 'bad' }) }
  finally { state.set({ fileBusy: false }) }
}

export async function importFiles(dir: Entry, files: File[]) {
  if ((desktop && !phone) || !files.length) return
  await fileAction(async current => {
    try {
      if (phone) await uploadFromPhone(dir.path, files, (index, share) => {
        if (current()) toast('正在传到电脑 ' + (files.length > 1 ? index + ' / ' + files.length + ' · ' : '') + Math.floor(share * 100) + '%')
      })
      else await upload(dir.path, files, (index) => {
        if (current()) toast('正在上传 ' + index + ' / ' + files.length)
      })
      if (current()) toast('已上传 ' + files.length + ' 个文件到「' + dir.name + '」', { kind: 'ok' })
    } finally {
      if (current()) await engine?.refresh([dir.path])
    }
  })
}

export async function newFile(dir: Entry, kind: NewFileKind = 'text') {
  await fileAction(async current => {
    const r = await host.createFile(dir.path, kind)
    if (!r.ok) { toast(r.error, { kind: 'bad' }); return }
    if (!current()) return
    push({ kind: 'created-file', path: r.path, revision: await revisionAt(r.path) })
    await engine?.afterCreate(dir.path, r.path)
    if (!current()) return
    if (kind === 'storyboard') {
      const {entry} = await host.resolve(r.path)
      if (entry && current()) {
        useUi.getState().open([entry], 0)
        return
      }
    }
    useUi.getState().set({ renaming: { path: r.path, name: baseOf(r.path), kind: 'file', created: true } })
    toast('文件已创建，输入名称后按回车', { undo: true })
  })
}

/** An empty file or folder that its plugin opens and fills. */
export async function newPluginItem(dir: Entry, id: string) {
  const item = creators().find((c) => c.id === id)
  if (!item) return
  await fileAction(async current => {
    const path = await window.desktop.plugins.create(dir.path, item.key, item.view)
    await engine?.afterCreate(dir.path, path)
    const { entry } = await host.resolve(path)
    if (entry && current()) useUi.getState().open([entry], 0)
  })
}

export async function copyFiles(entry: Entry, mode: 'copy' | 'cut') {
  await fileAction(async () => {
    const r = await host.copyFiles(entry.path, mode)
    if (!r.ok) { toast(r.error, { kind: 'bad' }); return }
    toast(mode === 'cut' ? `已剪切「${nodeTitle(entry.name)}」，粘贴后移动` : `已复制「${nodeTitle(entry.name)}」，可粘贴到其他文件夹`)
  })
}

export async function pasteFiles(dir: Entry) {
  await fileAction(async current => {
    useUi.getState().set({ toast: null })
    const result = await host.pasteFiles(dir.path)
    if (!current()) return
    if (result.completed.length) {
      const files = await Promise.all(result.completed.map(async file => ({ ...file, revision: await revisionAt(file.path) })))
      push({ kind: 'paste', mode: result.mode, files })
      await engine?.refresh([dir.path, ...result.completed.map(f => dirOf(f.from))])
      const last = result.completed.at(-1)!
      await engine?.afterCreate(dir.path, last.path)
      if (current()) {
        const resolved = await host.resolve(last.path)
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
    const r = await host.trash(entry.path)
    if (!r.ok) { toast(r.error, { kind: 'bad' }); return }
    if (!current()) return
    push({ kind: 'trash', path: entry.path })
    await engine?.refresh([dirOf(entry.path)])
    toast(`已将「${nodeTitle(entry.name)}」移到${host.platform === 'darwin' ? '废纸篓，可在 Finder 中放回' : '回收站，可从中恢复'}`, { kind: 'ok' })
  })
}

/** The words of a recording or a video, saved beside it. The list of generations shows how far it is. */
async function transcribe(entry: Entry, speakers: boolean) {
  const root = useUi.getState().root?.path
  toast('正在把语音转成文字，进度在「生成任务」里')
  try {
    const { transcript } = await seedHost.transcribe!(entry.path, speakers)
    // The project may have been changed meanwhile; the files are in the one it started in.
    if (useUi.getState().root?.path !== root) return
    await engine?.refresh([dirOf(entry.path)])
    toast('文字稿和字幕已保存在原文件旁边', { kind: 'ok', goto: transcript })
  } catch (error) {
    toast((error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, ''), { kind: 'bad' })
  }
}
/** The same choice as in the file's menu, below a button. */
export async function transcriptMenu(entry: Entry, button: HTMLElement) {
  const tr = (text: string) => translate(usePreferences.getState().locale, text), box = button.getBoundingClientRect()
  const id = await showPopup(transcriptItems.map(item => ({ ...item, label: tr(item.label) })), box.left, box.bottom + 6, { label: tr('语音转文字') })
  if (id) void transcribe(entry, id === 'transcribe-speakers')
}

/** The menu behind a double-click on blank canvas. */
export async function addAt(dir: Entry, point: { x: number; y: number }) {
  const state = useUi.getState(), active = engine
  if (!active || state.fileBusy || (state.fileTask && !taskFinished(state.fileTask)) || state.renaming) return
  const id = await showCanvasMenu({ items: addMenu(creators(), phone), title: dir.name, ...point, mac: host.platform === 'darwin', desktop: native })
  if (!id || engine !== active || useUi.getState().root !== state.root) return
  try {
    const template = FILE_TEMPLATES.find(t => 'new:' + t.id === id)
    if (id === 'upload') await importFiles(dir, await pickFiles())
    else if (id.startsWith('add:')) await addNode(id.slice(4) as NodeKind, dir.path, point)
    else if (id === 'mkdir') await newFolder(dir)
    else if (id.startsWith('plugin:')) await newPluginItem(dir, id)
    else if (template) await newFile(dir, template.id)
  } catch (error) { toast(error instanceof Error ? error.message : '添加失败，请重试', { kind: 'bad' }) }
}

export async function contextMenu(ctx: FileMenuContext) {
  const state = useUi.getState(), active = engine
  state.set({ inspectorOpen: false })
  if (state.fileBusy || (state.fileTask && !taskFinished(state.fileTask)) || state.renaming || !active) return
  try {
    const clipboard = ctx.selection ? { count: 0, mode: 'copy' as const } : await host.fileClipboardState()
    if (engine !== active || useUi.getState().root !== state.root) return
    const mac = host.platform === 'darwin'
    const canMoveUp = state.mode === 'canvas' && ctx.target?.kind === 'dir' && !ctx.selection && !!active.folderExitFor(ctx.target)
    const items = fileMenu({ ...ctx, canMoveUp, creators: creators() }, clipboard, active.layoutEditor.active && !active.layoutEditor.interacting, mac, desktop, usePreferences.getState().locale, native)
    const id = await showCanvasMenu({ items, title: ctx.selection ? '已选中' : nodeTitle((ctx.target ?? ctx.dir).name), x: ctx.x, y: ctx.y, mac, desktop: native })
    if (!id || engine !== active || useUi.getState().root !== state.root) return
    if (ctx.selection && useUi.getState().multiSelection !== state.multiSelection) return
    const t = ctx.target ?? ctx.dir
    if (id.startsWith('plugin:')) return await newPluginItem(ctx.dir, id)
    if (id.startsWith('new:')) {
      const template = FILE_TEMPLATES.find(t => t.id === id.slice(4))
      if (template) await newFile(ctx.dir, template.id)
      return
    }
    if (id.startsWith('add:'))
      return await addNode(id.slice(4) as NodeKind, ctx.dir.path, !ctx.target && state.mode === 'canvas' ? { x: ctx.x, y: ctx.y } : undefined)
    if (['details','arrange','gallery','compact'].includes(id)) useUi.getState().set({mode:'canvas'})
    switch (id) {
      case 'plugin-plain': case 'plugin-show':
        await window.desktop.plugins.plain(t.path, id === 'plugin-plain')
        await active.refreshLoaded()
        break
      case 'move-up': {
        const exit = active.folderExitFor(t)
        if (!exit) return toast('目录已变化，请重新选择')
        const rect = exit.position(0, 0)
        await move(t, exit.target, { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 })
        break
      }
      case 'group': await createFileGroup(''); break
      case 'clear-selection': active.clearSelection(); break
      case 'align-left': await active.arrangeSelection('left'); break
      case 'align-top': await active.arrangeSelection('top'); break
      case 'align-horizontal': await active.arrangeSelection('horizontal'); break
      case 'align-vertical': await active.arrangeSelection('vertical'); break
      case 'details': active.selectEntry(t); useUi.getState().set({ inspectorOpen: true }); break
      case 'agent-reference': referenceEntry(t); break
      case 'agent-session': { const agent = useAgent.getState(); agent.select(null); agent.setDirectory(t.kind === 'dir' ? t.path : ctx.dir.path); agent.setView('split'); break }
      case 'arrange': await active.arrangeFolder(t.path); break
      case 'gallery': await active.galleryFolder(t.path); break
      case 'compact': await active.compactFolder(t.path); break
      case 'dissolve': await dissolve(t); break
      case 'mkdir': await newFolder(ctx.dir); break
      case 'preview':
        if (state.mode === 'canvas') active.previewPath(t.path)
        else state.open([t], 0)
        break
      case 'open': { const error = await host.open(t.path); if (error) toast(error, { kind: 'bad' }); break }
      case 'reveal': await host.reveal(t.path); break
      case 'enter': await jumpToPath(t.path); break
      case 'transcribe': case 'transcribe-speakers': void transcribe(t, id === 'transcribe-speakers'); break
      case 'share': void share(t); break
      case 'copy-path': await host.copyText(t.path); toast('已复制路径'); break
      case 'copy-files': await copyFiles(t, 'copy'); break
      case 'cut': await copyFiles(t, 'cut'); break
      case 'paste': await pasteFiles(ctx.dir); break
      case 'trash': await trash(t); break
      case 'refresh':
        await active.refreshLoaded()
        state.set({ refresh: useUi.getState().refresh + 1 })
        break
      case 'rename': useUi.getState().set({ renaming: { path: t.path, name: t.name, kind: t.kind, created: false } }); break
    }
  } catch (error) { toast(error instanceof Error ? error.message : '无法打开菜单，请重试', { kind: 'bad' }) }
}
