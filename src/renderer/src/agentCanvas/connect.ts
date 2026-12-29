import type { CanvasActivity, CanvasPicture, CanvasRequest, CanvasState } from '@core/canvasOps'
import { noteIdOf, noteName } from '@core/canvasNotes'
import { parentPath } from '@core/fileGroup'
import { projectSeeds } from '@core/seed'
import { isPicture, type FileSource } from '@core/types'
import { engine, source } from '../App'
import { useAgent } from '../agent/store'
import { CanvasEngine, type Callbacks } from '../canvas/engine'
import { usePreferences } from '../preferences/store'
import { translate } from '../preferences/translate'
import { phone } from '../sources/runtime'
import { baseOf, toast } from '../ui/ops'
import { useUi } from '../ui/store'
import { showActivity } from './cursors'

/** Reads the project like the real canvas. Watching and saving stay with the one the user has. */
const readOnly: FileSource = {
  root: () => source.root(), list: path => source.list(path), readLayout: path => source.readLayout(path),
  thumbnail: (entry, size, signal) => source.thumbnail(entry, size, signal), contentUrl: entry => source.contentUrl(entry),
  readCsv: path => source.readCsv(path), csvAttachments: (path, references) => source.csvAttachments(path, references),
}
const nothing = () => {}
const silent: Callbacks = { onPath: nothing, onStats: nothing, onOpen: nothing, onSelect: nothing, onMove: nothing, onNotice: nothing, onFocus: nothing, onContextMenu: nothing }

/** A second canvas out of sight. It looks the same, and drawing it neither moves what the user sees nor needs the window in front. */
async function takePicture(path?: string): Promise<CanvasPicture> {
  const root = useUi.getState().root
  if (!engine || !root) throw Error('还没有打开项目')
  const view = path ? null : engine.cameraView(), scene = path ? null : engine.captureScene()
  const seen = scene && scene.viewport.width >= 200 && scene.viewport.height >= 200 ? scene : null
  const fit = seen ? Math.min(1, 1500 / Math.max(seen.viewport.width, seen.viewport.height)) : 1
  const canvas = document.createElement('canvas')
  canvas.className = 'agent-picture'
  canvas.setAttribute('aria-hidden', 'true')
  canvas.style.width = Math.round(seen ? seen.viewport.width * fit : 1400) + 'px'
  canvas.style.height = Math.round(seen ? seen.viewport.height * fit : 900) + 'px'
  document.body.append(canvas)
  const camera = new CanvasEngine(canvas, readOnly, silent, true)
  try {
    camera.workbench = true
    camera.keyboardEnabled = false
    // Room for a folder's title above its frame.
    camera.viewInsets = { horizontal: 34, vertical: 96 }
    camera.cfg.expand = 146
    // A still picture cannot be zoomed into, so small things show what they are as well.
    camera.cfg.thumb = 14
    const { settings, dark, locale, palette } = usePreferences.getState()
    camera.configureWorkbench({ ...settings, captions: true, overviewStacks: false, reduceMotion: true }, dark, locale, palette.board)
    camera.setRoot(root)
    return await camera.draw(seen && view ? { view, frame: seen.frame } : { path: path ?? root.path })
  } finally {
    camera.dispose()
    canvas.remove()
  }
}

const COLUMNS = 8, ROWS = 5, CELL = { w: 180, h: 158 }
/** Same size for all and names in full, which the canvas cannot offer for many pictures at once. */
async function contactSheet(path: string, from: number): Promise<CanvasPicture> {
  const pictures = projectSeeds(await source.list(path)).filter(e => e.kind === 'file' && isPicture(e.fileType)), page = pictures.slice(from, from + COLUMNS * ROWS)
  if (!page.length) throw Error(pictures.length ? '后面没有更多图片了' : '这个文件夹里没有图片或视频')
  const sheet = document.createElement('canvas'), ctx = sheet.getContext('2d')!
  sheet.width = Math.min(COLUMNS, page.length) * CELL.w; sheet.height = Math.ceil(page.length / COLUMNS) * CELL.h
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, sheet.width, sheet.height)
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
  const shown = await Promise.all(page.map(async (entry, i) => {
    const x = i % COLUMNS * CELL.w, y = Math.floor(i / COLUMNS) * CELL.h, room = { w: CELL.w - 8, h: CELL.h - 34 }
    const image = await source.thumbnail(entry, 320).then(blob => blob && createImageBitmap(blob)).catch(() => null)
    ctx.fillStyle = '#e8eaee'
    if (image) {
      const k = Math.min(room.w / image.width, room.h / image.height), w = image.width * k, h = image.height * k
      ctx.drawImage(image, x + (CELL.w - w) / 2, y + 4 + (room.h - h) / 2, w, h)
      image.close()
    } else ctx.fillRect(x + 4, y + 4, room.w, room.h)
    ctx.fillStyle = '#111'; ctx.font = '500 13px sans-serif'
    // The end of a name tells files of one series apart.
    let name = entry.name
    for (let cut = 1; ctx.measureText(name).width > CELL.w - 10; cut++) { const keep = Math.ceil((entry.name.length - cut) / 2); name = entry.name.slice(0, keep) + '…' + entry.name.slice(-keep) }
    ctx.fillText(name, x + CELL.w / 2, y + CELL.h - 15)
    return { path: entry.path, x, y, w: CELL.w, h: CELL.h }
  }))
  return { data: sheet.toDataURL('image/jpeg', .88).split(',')[1], width: sheet.width, height: sheet.height, shown, total: pictures.length }
}

function state(): CanvasState {
  const ui = useUi.getState(), hidden = useAgent.getState().view === 'conversation'
  const preview = ui.preview?.files[ui.preview.index]?.path ?? ui.codeFocus?.path
  const selected = ui.multiSelection.length ? ui.multiSelection : ui.selected ? [ui.selected] : []
  return {
    viewing: engine?.currentDir()?.path ?? null, selected: ui.note && !ui.note.draft ? [ui.note.dir.replace(/[/\\]$/, '') + (ui.note.dir.includes('\\') ? '\\' : '/') + noteName(ui.note.id)] : selected.map(e => e.path), ...(preview && { preview }),
    surface: hidden ? 'hidden' : ui.browser === 'visible' ? 'browser' : preview ? 'preview' : ui.mode === 'canvas' ? 'canvas' : 'list',
  }
}
async function respond(request: CanvasRequest) {
  if (!engine) throw Error('还没有打开项目')
  return request.kind === 'state' ? state() : request.kind === 'folder' ? engine.folderPlaces(request.path, request.measure) : request.kind === 'sheet' ? contactSheet(request.path, request.from) : takePicture(request.path)
}

async function show(paths: string[]) {
  const ui = useUi.getState()
  if (ui.renaming || ui.editingTab || ui.seedDraft || ui.pathJumping) return
  if (useAgent.getState().view === 'conversation' && !phone) useAgent.getState().setView('split')
  ui.set({ mode: 'canvas', preview: null })
  const error = await engine?.present(paths)
  if (error) toast(error, { kind: 'bad' })
}

type Done = Pick<CanvasActivity, 'actor' | 'state' | 'text' | 'paths'> & { batch: string }
let finishedWork: Done[] = [], firstAt = 0, quiet: ReturnType<typeof setTimeout> | undefined
/** One notice once things have come to rest, instead of one for every step of every agent. */
function report() {
  const work = finishedWork, last = work.at(-1)
  finishedWork = []
  if (!last) return
  engine?.reframe()
  const agents = new Set(work.map(w => w.actor.id)), all = [...new Set(work.flatMap(w => w.paths))], parents = [...new Set(all.map(parentPath))]
  // Words on the canvas are shown by going to their folder.
  const paths = all.filter(p => noteIdOf(baseOf(p)) === undefined)
  const name = last.actor.name || 'Agent'
  const text = work.length === 1 ? name + ' · ' + last.text : agents.size === 1 ? `${name} · 完成了 ${work.length} 次整理` : `${agents.size} 个会话完成了 ${work.length} 次整理`
  toast(text, { kind: work.some(w => w.state !== 'done') ? 'bad' : 'ok', batches: work.map(w => w.batch), folders: parents,
    goto: paths.length === 1 ? paths[0] : parents.length === 1 && parents[0] !== useUi.getState().root?.path ? parents[0] : undefined })
}
/** A notice must not offer to take back what is already gone. */
function forget(batch: string) {
  finishedWork = finishedWork.filter(w => w.batch !== batch)
  const { toast, set } = useUi.getState()
  if (!toast?.batches?.includes(batch)) return
  const batches = toast.batches.filter(b => b !== batch)
  set({ toast: batches.length ? { ...toast, batches } : null })
}
function finished({ actor, state, paths, text, batch, show: wanted }: CanvasActivity) {
  if (state === 'working' || !engine) return
  const after = paths.length && batch ? engine.afterAgent(paths) : Promise.resolve()
  void after.then(() => {
    if (wanted?.length && !phone) return show(wanted)
    if (!batch) return
    if (!finishedWork.length) firstAt = Date.now()
    finishedWork.push({ actor, state, paths, text, batch })
    clearTimeout(quiet)
    quiet = setTimeout(report, Date.now() - firstAt > 4000 ? 0 : 700)
  }).catch(() => {})
}

/** Answers what agents ask about the canvas, and shows what they do there. */
export function connectCanvas() {
  const { canvas } = window.desktop
  // A phone shows the same project, but the picture is taken by the computer.
  const offRequest = phone ? undefined : canvas.onRequest(async (id, request) => {
    if (!engine || !(await canvas.answer(id, 'taken').catch(() => false))) return
    try { await canvas.answer(id, 'done', await respond(request)) }
    catch (error) { void canvas.answer(id, 'failed', error instanceof Error ? error.message : String(error)).catch(() => {}) }
  })
  const offActivity = canvas.onActivity(activity => {
    if (activity.root !== useUi.getState().root?.path) { finishedWork = []; return }
    // The change itself arrives shortly after. Once it is done, what happens there is somebody else's again.
    engine?.expectAgent(activity.actor.id, activity.paths.flatMap(p => [p, parentPath(p)]), activity.state === 'working' ? 15_000 : 1000)
    if (activity.undone) forget(activity.undone)
    if (activity.files && activity.state === 'working') engine?.holdFiles()
    if (activity.actor.kind === 'agent') showActivity(activity)
    finished(activity)
  })
  return () => { offRequest?.(); offActivity(); clearTimeout(quiet); finishedWork = [] }
}
