import { MessageChannelMain, type BrowserWindow, type MessagePortMain } from 'electron'
import { basename, join } from 'node:path'
import { artwork, type Artwork } from '@core/plugins'
import { ready, replySchema } from '@core/pluginWire'
import { partition } from './runtime'
import { previewBytes } from './access'
import type { Package } from './catalog'

// One short-lived renderer per window, never shared between package digests.
// It gets a bounded prefix, no view API, no filesystem and no shell bridge.
export function previewWorker(win: BrowserWindow) {
  const create = partition(win, 'thumbnail')
  let guest: ReturnType<typeof create> | undefined
  let port: MessagePortMain | undefined
  let digest = '', serial = 0, queued = 0, generation = 0
  let idle: NodeJS.Timeout | undefined
  let tail = Promise.resolve()
  let pending: ((result: Artwork | null) => void) | undefined
  function stop() {
    clearTimeout(idle)
    guest?.close()
    guest = undefined
    port?.close()
    port = undefined
    digest = ''
    pending?.(null)
  }
  function render(pkg: Package, input: unknown) {
    clearTimeout(idle)
    if (digest !== pkg.digest) stop()
    return new Promise<Artwork | null>(resolve => {
      const id = ++serial
      const timeout = setTimeout(stop, guest ? 1500 : 6000)
      pending = result => {
        pending = undefined
        clearTimeout(timeout)
        idle = setTimeout(stop, 1800)
        resolve(result)
      }
      const send = () => port?.postMessage({ type: 'call', id, input })
      if (guest) return send()
      digest = pkg.digest
      const renderer = guest = create({ ...pkg, logic: pkg.preview }, null, stop)
      void renderer.load().then(() => {
        if (renderer !== guest) return
        const channel = new MessageChannelMain()
        port = channel.port1
        let connected = false
        port.on('message', ({ data }) => {
          if (guest !== renderer) return
          if (!connected) {
            if (!ready.safeParse(data).success) return stop()
            connected = true
            return send()
          }
          const result = replySchema.safeParse(data)
          if (!result.success || result.data.id !== serial) return
          if (result.data.type === 'progress') return
          const value = result.data.type === 'ok' && artwork.safeParse(result.data.value)
          pending?.(value && value.success ? value.data : null)
        })
        port.start()
        renderer.view.webContents.postMessage('plugin:port', null, [channel.port2])
      }).catch(() => { if (guest === renderer) stop() })
    })
  }
  return {
    reset() { generation++; stop() },
    request(root: string, target: string, pkg: Package, valid: () => boolean) {
      if (!pkg.preview || queued >= 32) return Promise.resolve(null)
      const token = generation
      queued++
      const task = tail.then(async () => {
        if (!valid() || token !== generation) return null
        const match = pkg.manifest.match
        const path = 'marker' in match ? join(target, match.marker) : target
        const input = await previewBytes(root, path)
        if (!valid() || token !== generation) return null
        return render(pkg, {
          name: basename(target), ...input, text: new TextDecoder().decode(input.bytes),
          truncated: input.size > input.bytes.length,
        })
      }).catch(() => null)
      tail = task.then(() => { queued-- })
      return task
    },
  }
}
