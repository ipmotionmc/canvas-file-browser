import { ipcRenderer } from 'electron'
import { ipviseProject, type IpScope } from '@core/ipviseRoute'

// A copied graph only names its media. Only transfer media actually presented
// by this node. No guessed storage paths, account tokens or new generation.
async function readPreview(node: HTMLElement, signal: AbortSignal): Promise<Uint8Array | undefined> {
  const area = node.querySelector('[data-slot="preview-area"]')
  const media = area?.querySelector('video, img') ?? node.querySelector('audio')
  const src = media instanceof HTMLVideoElement ? (media.readyState ? media.currentSrc : '') || media.poster :
    media instanceof HTMLAudioElement ? media.currentSrc :
    media instanceof HTMLImageElement && media.naturalWidth ? media.currentSrc : ''
  if (!src) return
  const url = new URL(src)
  if (url.protocol !== 'https:' && !(url.protocol === 'blob:' && url.origin === location.origin)) return
  if (url.username || url.password || url.port) return
  const response = await fetch(url, { signal, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'force-cache' })
  const max = 32 * 1024 * 1024
  if (response.status !== 200 || !response.body || Number(response.headers.get('content-length')) > max) {
    await response.body?.cancel()
    return
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) { await reader.cancel(); return }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
  return bytes
}

// Read only the current rendered graph. No synthetic editing gestures and no
// React internals. Absolute geometry is independent of viewport zoom and pan.
function loadedGraph() {
  const viewport = document.querySelector<HTMLElement>('.react-flow__viewport')
  if (!viewport) return
  const transform = getComputedStyle(viewport).transform
  const scale = transform === 'none' ? 1 : new DOMMatrix(transform).a
  if (!(scale > 0)) return
  const origin = viewport.getBoundingClientRect()
  const nodes = Array.from(document.querySelectorAll<HTMLElement>('.react-flow__node[data-id]'), el => {
    const clientId = el.dataset.id!
    const box = el.getBoundingClientRect()
    const type = Array.from(el.classList).find(c => c.startsWith('react-flow__node-'))?.slice('react-flow__node-'.length)
    const label = el.querySelector<HTMLElement>('[data-label-input], [data-base-node] span[title]')?.title
    const text = type === 'text' ? el.querySelector<HTMLElement>('[data-slot="text-area"]')?.innerText : undefined
    return { clientId, type: type || 'unknown', label, data: { text },
      position: { x: (box.x - origin.x) / scale, y: (box.y - origin.y) / scale },
      dimensions: { width: box.width / scale || undefined, height: box.height / scale || undefined } }
  })
  const ids = new Set(nodes.map(n => n.clientId))
  const edges = Array.from(document.querySelectorAll('.react-flow__edge[data-id]')).flatMap((el, i) => {
    const match = /^Edge from (\S+) to (\S+)$/.exec(el.getAttribute('aria-label') ?? '')
    if (!match || !ids.has(match[2])) return []
    const id = el.getAttribute('data-id') ?? ''
    return [{ clientId: /^[a-zA-Z0-9_-]{1,128}$/.test(id) ? id : 'edge-' + i, source: match[1], target: match[2], type: 'default' }]
  })
  return nodes.length ? JSON.stringify({ nodes, edges }) : undefined
}

export function installIpviseExport() {
  if (location.origin !== 'https://app.ipvise.ai') return
  let collecting: string | null = null
  ipcRenderer.on('ipvise:collect', (_, project: string | null) => { collecting = project })
  window.addEventListener('click', event => {
    if (!event.isTrusted || !collecting || ipviseProject(location.href) !== collecting ||
      !(event.target instanceof Element)) return
    const button = event.target.closest<HTMLButtonElement>('[data-slot="node-action-bar-pill"] button')
    if (!button || button.disabled || button.getAttribute('aria-disabled') === 'true' ||
      !['下载','下載','Download','ダウンロード'].includes(button.getAttribute('aria-label') ?? '')) return
    const node = button.closest<HTMLElement>('.react-flow__node[data-id]')
    if (node) ipcRenderer.send('ipvise:download', node.dataset.id)
  }, true)
  let copied: { project: string; key: string } | undefined
  // A key can only come from an explicit copy on this project in this tab.
  window.addEventListener('copy', event => {
    const project = ipviseProject(location.href)
    if (!event.isTrusted || !project) return
    const key = event.clipboardData?.getData('text/plain')
    copied = key && /^iplex-canvas-clip:[a-f0-9-]{36}$/i.test(key) ? { project, key } : undefined
  })
  const pending = new Map<string, AbortController>()
  ipcRenderer.on('ipvise:cancel', (_, id: string) => pending.get(id)?.abort())
  ipcRenderer.on('ipvise:read', async (_, id: string, project: string, scope: IpScope, nodeId?: string) => {
    if (ipviseProject(location.href) !== project) return
    let result: Uint8Array | string | undefined
    try {
      if (nodeId) {
        const node = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(nodeId)}"]`)
        if (node) {
          const controller = new AbortController()
          pending.set(id, controller)
          result = await readPreview(node, AbortSignal.any([controller.signal, AbortSignal.timeout(9000)]))
        }
      } else {
        const raw = scope === 'loaded' ? loadedGraph() :
          copied?.project === project ? sessionStorage.getItem(copied.key) : null
        if (raw && raw.length <= 8 * 1024 * 1024) result = raw
      }
    } catch { result = undefined } finally {
      pending.delete(id)
      ipcRenderer.send('ipvise:result', id, ipviseProject(location.href) === project ? result : undefined)
    }
  })
}
