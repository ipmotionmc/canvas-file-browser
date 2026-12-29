import type { Entry, Resolved } from '@core/types'
import type { CanvasBookmark, CanvasEngine } from '../canvas/engine'
import { useUi, type DirectoryView } from '../ui/store'

type State = ReturnType<typeof useUi.getState>
type StorageAccess = Pick<Storage, 'getItem' | 'setItem'>
type Resolve = (path: string) => Promise<Resolved>
interface ProjectView {
  tabs: string[]
  active?: string
  mode: DirectoryView
  camera?: CanvasBookmark
}

const limit = 24
const key = (root: Entry) => 'workspace-view-v1:' + root.id
function inside(root: Entry, path: unknown): path is string {
  if (typeof path !== 'string' || path.length > 4096) return false
  const prefix = root.path.replace(/[\\/]+$/, '') + (root.path.includes('\\') ? '\\' : '/')
  return path.startsWith(prefix) && path.slice(prefix.length).split(/[\\/]/).every(part => part && !part.startsWith('.'))
}

// Never serialize file contents, seed metadata, web pages or unsent prompts.
export function saveProject(storage: StorageAccess, state: State, camera?: CanvasBookmark) {
  const root = state.root
  if (!root) return
  const active = state.preview?.files[state.preview.index]?.path
  const paths = state.tabs.map(t => t.path).filter(path => inside(root, path))
  const tabs = paths.slice(-limit)
  if (active && paths.includes(active) && !tabs.includes(active)) tabs.splice(0, 1, active)
  const saved: ProjectView = { tabs, active: active && tabs.includes(active) ? active : undefined, mode: state.mode, camera }
  try { storage.setItem(key(root), JSON.stringify(saved)) } catch { /* Storage may be full or disabled. */ }
}

export function readProject(storage: StorageAccess, root: Entry): ProjectView | null {
  try {
    const saved = JSON.parse(storage.getItem(key(root)) || 'null')
    if (!Array.isArray(saved?.tabs)) return null
    const tabs = [...new Set<string>(saved.tabs.slice(0, limit).filter((path: unknown) => inside(root, path)))]
    const camera = saved.camera
    return {
      tabs, active: tabs.includes(saved.active) ? saved.active : undefined,
      mode: ['grid', 'list', 'gallery'].includes(saved.mode) ? saved.mode : 'canvas',
      camera: camera && (camera.path === root.path || inside(root, camera.path)) && typeof camera.id === 'string'
        ? camera : undefined,
    }
  } catch { return null }
}

export async function resolveTabs(paths: string[], resolve: Resolve) {
  const entries = await Promise.all(paths.map(async path => {
    try {
      const r = await resolve(path)
      if (r.exists && r.inRoot && !r.hidden && r.entry?.kind === 'file' && r.entry.path === path) return r.entry
    } catch { /* One missing or inaccessible file must not prevent restoring other tabs. */ }
  }))
  return entries.filter((entry): entry is Entry => !!entry)
}

export function connectProjectMemory(
  canvas: Pick<CanvasEngine, 'bookmark' | 'restoreBookmark'>,
  storage: StorageAccess,
  resolve: Resolve, /** Whether the file that was open comes back as well. */ reopen: () => boolean = () => true) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let generation = 0, interacted = false, restoring = false, dirty = false
  function flush(state = useUi.getState()) {
    clearTimeout(timer)
    if (!dirty || restoring) return
    saveProject(storage, state, canvas.bookmark())
    dirty = false
  }
  function changed() {
    interacted = dirty = true
    clearTimeout(timer)
    timer = setTimeout(flush, 350)
  }
  async function restore(root: Entry, initial: State, token: number) {
    const saved = readProject(storage, root)
    if (!saved || generation !== token) return
    const resume = !initial.pathJumping && !initial.pathEditing && !initial.renaming
    restoring = true
    try {
      const [tabs] = await Promise.all([
        resolveTabs(saved.tabs, resolve),
        resume && saved.camera && !interacted ? canvas.restoreBookmark(saved.camera).catch(() => {}) : undefined,
      ])
      if (generation !== token) return
      const current = useUi.getState()
      if (current.tabs !== initial.tabs) return
      const active = tabs.find(file => file.path === saved.active)
      const show = resume && !interacted && !current.seedDraft && !current.pathJumping &&
        !current.renaming && !current.selected && current.browser !== 'visible'
      current.set({
        tabs,
        ...(show ? { mode: saved.mode, preview: active && reopen() ? { files: [active], index: 0, restored: true } : null } : {}),
      })
    } finally {
      if (generation === token) {
        restoring = false
        if (dirty) changed()
      }
    }
  }
  const unsubscribe = useUi.subscribe((state, previous) => {
    if (state.root !== previous.root) {
      flush(previous)
      const token = ++generation
      restoring = interacted = dirty = false
      const root = state.root
      // setRoot installs the new canvas synchronously after publishing the UI root.
      if (root) queueMicrotask(() => void restore(root, state, token))
    } else if (state.tabs !== previous.tabs || state.preview !== previous.preview || state.mode !== previous.mode) {
      changed()
    }
  })
  const onExit = () => flush()
  window.addEventListener('pagehide', onExit)
  window.addEventListener('beforeunload', onExit)
  return {
    cameraChanged: changed,
    dispose() {
      flush()
      generation++
      unsubscribe()
      window.removeEventListener('pagehide', onExit)
      window.removeEventListener('beforeunload', onExit)
    },
  }
}
