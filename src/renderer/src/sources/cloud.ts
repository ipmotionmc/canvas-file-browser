import { listCloud } from './directoryStream'
import { cloudUrl, MAX_UPLOAD, type CloudApi, type CloudMediaApi } from '@core/cloud'
import type { DirectoryChange, Entry, MenuItem, MoveResult } from '@core/types'
type DesktopApi = Window['desktop']

// Older local servers may still be serving a newly built web client. Negotiate
// once with the root response, never downgrade after a failed preview request.
let hasThumbnails = true

export async function request<T>(endpoint: string, body: BodyInit = ''): Promise<T> {
  const res = await fetch('/api/' + endpoint, { method: 'POST', headers: { 'X-Workspace': '1' }, body })
  if (res.status === 401 && !['session', 'login'].includes(endpoint)) location.reload()
  const data = await res.json()
  if (!res.ok) throw Error(data?.error ?? '工作区服务不可用')
  if (endpoint === 'root') hasThumbnails = res.headers.get('X-Workspace-Thumbnails') === '1'
  return data
}
type RpcApi = CloudApi & CloudMediaApi
export function rpc<K extends keyof RpcApi>(key: K, ...args: Parameters<RpcApi[K]>) {
  return request<ReturnType<RpcApi[K]>>(key, JSON.stringify(args))
}
const failed = (error: unknown) => ({ ok: false as const, error: error instanceof Error ? error.message : '操作失败' })
export async function upload(dir: string, files: FileList | File[], progress?: (index:number) => void) {
  const errors: string[] = []
  for (const [i,file] of Array.from(files).entries()) {
    progress?.(i+1)
    try {
      if (file.size > MAX_UPLOAD) throw Error('超过 64 MB')
      await request<MoveResult>('upload?' + new URLSearchParams({ dir, name: file.name }), file)
    } catch (error) {
      errors.push(file.name + ' ' + failed(error).error)
    }
  }
  if (errors.length) throw Error(errors.join('、'))
}

export function popupMenu(items: MenuItem[], x: number, y: number) {
  return new Promise<string | null>((resolve) => {
    const layer = document.createElement('div')
    layer.className = 'cloud-menu-layer'
    const menu = document.createElement('div')
    menu.className = 'cloud-menu'
    menu.setAttribute('role','menu')
    const previous = document.activeElement
    layer.append(menu)
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation()
        close(null)
        return
      }
      const keys = ['ArrowDown','ArrowUp','Home','End']
      if(!keys.includes(e.key))return
      e.preventDefault()
      e.stopImmediatePropagation()
      const buttons = [...menu.querySelectorAll<HTMLButtonElement>('button:enabled')]
      const n=buttons.length
      if(!n)return
      const at=buttons.findIndex(b=>b===document.activeElement)
      const next=e.key==='Home'?0:e.key==='End'?n-1:(at+(e.key==='ArrowDown'?1:-1)+n)%n
      buttons[next].focus()
    }
    function close(id: string | null) {
      layer.remove()
      if(previous instanceof HTMLElement && previous.isConnected)previous.focus({preventScroll:true})
      window.removeEventListener('keydown', key, true)
      resolve(id)
    }
    layer.onpointerdown = (e) => {
      if (e.target === layer) close(null)
    }
    layer.oncontextmenu = (e) => e.preventDefault()
    function show(options: MenuItem[]) {
      menu.replaceChildren()
      for (const item of options) {
        if ('type' in item) {
          menu.append(document.createElement('hr'))
          continue
        }
        const btn = document.createElement('button')
        btn.textContent = item.label + (item.submenu ? '　›' : '')
        btn.setAttribute('role','menuitem')
        btn.disabled = item.enabled === false
        btn.onclick = () => (item.submenu ? show(item.submenu) : close(item.id))
        menu.append(btn)
      }
      menu.style.left = Math.max(5, Math.min(x, innerWidth - menu.offsetWidth - 6)) + 'px'
      menu.style.top = Math.max(5, Math.min(y, innerHeight - menu.offsetHeight - 6)) + 'px'
      menu.querySelector<HTMLButtonElement>('button:enabled')?.focus()
    }
    window.addEventListener('keydown', key, true)
    document.body.append(layer)
    show(items)
  })
}
let clipboard: { path: string; mode: 'cut' | 'copy' } | undefined
const observers = new Set<(event: DirectoryChange) => void>()
let watch: DirectoryChange = { root: '', paths: [] },
  timer = 0,
  version: number | undefined
let polling: Promise<void> | undefined
let epoch = 0
function poll() {
  if (!watch.paths.length || document.hidden) return
  if (polling) return polling
  const generation = epoch
  polling = (async () => {
    try {
      const since = version
      const result = since === undefined
        ? { version: await rpc('version'), paths: [] }
        : await rpc('changesSince', since).catch(async () => ({ version: await rpc('version'), paths: null }))
      if (generation !== epoch) return
      version = result.version
      if (result.version === since) return
      const paths = result.paths ?? watch.paths
      if (paths.length) observers.forEach(listener => listener({ root: watch.root, paths }))
    } catch {
      // Retry without advancing the version after a network interruption.
      if (version === undefined && generation === epoch) version = -1
    } finally {
      if (generation === epoch) polling = undefined
    }
  })()
  return polling
}
function refreshOnReturn() {
  if (!document.hidden) void poll()
}
export type DirectoryHost = Omit<DesktopApi, 'list' | 'listUpdates' | 'saveImages' | 'seeds' | 'agent' | 'history' | 'recording' | 'currentFileTask' | 'onFileTask' | 'browser' | 'updates' | 'logs' | 'sample' | 'mediaSettings' | 'plugins' | 'usage' | 'account' | 'runtime' | 'shell' | 'assets' | 'phone' | 'canvas' | 'onProject' | 'onProjectSettle'> & {
  remoteThumbnails?: boolean
  list(path: string, first?: (entries: Entry[]) => void, signal?: AbortSignal): Promise<Entry[]>
}
export const cloud: DirectoryHost = {
  platform: 'linux',
  filePath: () => '',
  popupMenu,
  root: () => rpc('root'),
  searchProject: query => request<import('@core/projectSearch').SearchPage>('searchProject',JSON.stringify(query)),
  list: listCloud,
  pickRoot: () => rpc('root'),
  setRoot: async (path) => (await rpc('resolve', path)).entry ?? null,
  resolve: (path) =>
    rpc('resolve', path.replace(/\/$/, '')).catch(() => ({ path, exists: false, inRoot: false, hidden: false })),
  complete: (path) => rpc('complete', path).catch(() => ({ base: '', items: [] })),
  mkdir: (dir, name) => (name === undefined ? rpc('mkdir', dir).catch(failed) : rpc('mkdir', dir, name).catch(failed)),
  createFile: (dir, kind) => rpc('createFile', dir, kind).catch(failed),
  move: (path, dir, name) =>
    name === undefined ? rpc('move', path, dir).catch(failed) : rpc('move', path, dir, name).catch(failed),
  rename: (path, name) => rpc('rename', path, name).catch(failed),
  trash: (path, revision) =>
    revision === undefined ? rpc('trash', path).catch(failed) : rpc('trash', path, revision).catch(failed),
  rmdirEmpty: (path) => rpc('rmdirEmpty', path).catch(failed),
  copyText: (text) => navigator.clipboard.writeText(text),
  copyFiles: async (path, mode) => {
    clipboard = { path, mode }
    return { ok: true, path }
  },
  fileClipboardState: async () => ({ mode: clipboard?.mode ?? 'copy', count: clipboard ? 1 : 0 }),
  pasteFiles: async (dir) => {
    if (!clipboard) throw Error('没有要粘贴的文件')
    const current = clipboard
    const result = await rpc('paste', current.path, dir, current.mode)
    if (current === clipboard && current.mode === 'cut') clipboard = undefined
    return result
  },
  get remoteThumbnails() { return hasThumbnails },
  thumb: async (_path, mtime, fileSize, edge, _type, id) => {
    if (!hasThumbnails || !id) return null
    const query = new URLSearchParams({ entry: id, mtime: String(mtime), size: String(fileSize), edge: String(edge) })
    const res = await fetch('/api/thumbnail?' + query)
    if (res.status === 204) return null
    if (!res.ok || res.headers.get('Content-Type') !== 'image/jpeg') throw Error('Preview unavailable')
    return new Uint8Array(await res.arrayBuffer())
  },
  open: async (path) => {
    const a = document.createElement('a')
    a.href = cloudUrl(path) + '&download'
    a.download = ''
    a.click()
    return ''
  },
  reveal: async (path) => {
    await navigator.clipboard.writeText(path)
  },
  readLayout: (path) => rpc('readLayout', path),
  saveLayouts: (writes) => rpc('saveLayouts', writes).catch(failed),
  csv: {
    read: (path) => rpc('readCsv', path),
    edit: (path, edit, expected) => rpc('editCsv', path, edit, expected),
    attachments: (path, refs) => rpc('attachments', path, refs),
    saveSchema: (path, schema, rev) => rpc('saveSchema', path, schema, rev).catch(failed),
  },
  watchDirectories: async (root, paths) => {
    watch = { root, paths }
    if (!paths.length) {
      document.removeEventListener('visibilitychange', refreshOnReturn)
      clearInterval(timer)
      timer = 0
      epoch++
      polling = undefined
      version = undefined
    } else if (!timer) {
      document.addEventListener('visibilitychange', refreshOnReturn)
      timer = window.setInterval(poll, 3500)
      await poll()
    }
  },
  onDirectoryChange: (listener) => {
    observers.add(listener)
    return () => {
      observers.delete(listener)
    }
  },
}
