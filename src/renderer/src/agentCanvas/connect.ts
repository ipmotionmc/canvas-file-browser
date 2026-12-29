import type { CanvasActivity, CanvasPicture, CanvasRequest, CanvasState } from '@core/canvasOps'
import { parentPath } from '@core/fileGroup'
import type { FileSource } from '@core/types'
import { engine, source } from '../App'
import { useAgent } from '../agent/store'
import { CanvasEngine, type Callbacks } from '../canvas/engine'
import { usePreferences } from '../preferences/store'
import { translate } from '../preferences/translate'
import { phone } from '../sources/runtime'
import { toast } from '../ui/ops'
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
    camera.cfg.thumb = 40
    const { settings, dark, locale, palette } = usePreferences.getState()
    camera.configureWorkbench({ ...settings, captions: true, overviewStacks: false, reduceMotion: true }, dark, locale, palette.board)
    camera.setRoot(root)
    return await camera.draw(seen && view ? { view, frame: seen.frame } : { path: path ?? root.path })
  } finally {
    camera.dispose()
    canvas.remove()
  }
}

function state(): CanvasState {
  const ui = useUi.getState(), hidden = useAgent.getState().view === 'conversation'
  const preview = ui.preview?.files[ui.preview.index]?.path ?? ui.codeFocus?.path
  const selected = ui.multiSelection.length ? ui.multiSelection : ui.selected ? [ui.selected] : []
  return {
    viewing: engine?.currentDir()?.path ?? null, selected: selected.map(e => e.path), ...(preview && { preview }),
    surface: hidden ? 'hidden' : ui.browser === 'visible' ? 'browser' : preview ? 'preview' : ui.mode === 'canvas' ? 'canvas' : 'list',
  }
}
async function respond(request: CanvasRequest) {
  if (!engine) throw Error('还没有打开项目')
  return request.kind === 'state' ? state() : request.kind === 'folder' ? engine.folderPlaces(request.path, request.measure) : takePicture(request.path)
}

async function show(paths: string[]) {
  const ui = useUi.getState()
  if (ui.renaming || ui.editingTab || ui.seedDraft || ui.pathJumping) return
  if (useAgent.getState().view === 'conversation' && !phone) useAgent.getState().setView('split')
  ui.set({ mode: 'canvas', preview: null })
  const error = await engine?.present(paths)
  if (error) toast(error, { kind: 'bad' })
}

function finished({ actor, state, paths, text, batch, show: wanted }: CanvasActivity) {
  if (state === 'working' || !engine) return
  const after = paths.length && batch ? engine.afterAgent(paths) : Promise.resolve()
  void after.then(() => {
    if (wanted?.length && !phone) return show(wanted)
    if (!batch) return
    const parents = new Set(paths.map(parentPath))
    const tr = (value: string) => translate(usePreferences.getState().locale, value)
    toast((actor.name || tr('Agent')) + ' · ' + text, { kind: state === 'done' ? 'ok' : 'bad', batch, folders: [...parents], goto: paths.length === 1 ? paths[0] : parents.size === 1 ? [...parents][0] : undefined })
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
    if (activity.root !== useUi.getState().root?.path) return
    // The change itself arrives shortly after. Once it is done, what happens there is somebody else's again.
    engine?.expectAgent(activity.actor.id, activity.paths.flatMap(p => [p, parentPath(p)]), activity.state === 'working' ? 15_000 : 1000)
    showActivity(activity)
    finished(activity)
  })
  return () => { offRequest?.(); offActivity() }
}
