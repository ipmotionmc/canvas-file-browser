import { CanvasEngine } from '../src/renderer/src/canvas/engine'
import { emptyLayout } from '../src/core/directoryLayout'

async function run() {
  const canvas = document.querySelector('canvas')
  const layout = emptyLayout()
  const root = { id: 'root', path: '/test', name: 'test', kind: 'dir', mtime: 1, size: 0, childCount: 10000 }
  const entries = Array.from({ length: root.childCount }, (_, i) => {
    const name = 'photo-' + i + '.png', id = String(i)
    layout.items[name] = {
      id, x: i % 100 * 220, y: Math.floor(i / 100) * 150, width: 200, height: 120, z: i * 41 % 139, scale: 1,
    }
    return { kind: 'file', name, path: root.path + '/' + name, mtime: 1, size: 10000, id, fileType: 'image' }
  })
  const poster = document.createElement('canvas')
  poster.width = 320
  poster.height = 192
  const ctx = poster.getContext('2d')
  const grad = ctx.createLinearGradient(0, 0, 320, 192)
  grad.addColorStop(0, '#378')
  grad.addColorStop(1, '#abc')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, 320, 192)
  const blob = await new Promise(resolve => poster.toBlob(resolve, 'image/jpeg'))
  let requests = 0
  const source = {
    root: async () => root, list: async () => entries, contentUrl: () => '',
    readLayout: async () => ({ document: layout, revision: 'v' }),
    thumbnail: async () => { requests++; return STALLED ? new Promise(() => {}) : blob },
  }

  if (IDLE) {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
    let stats = 0
    const callbacks = new Proxy({ onStats() { stats++ } }, { get: (obj, key) => obj[key] ?? (() => {}) })
    const engine = new CanvasEngine(canvas, source, callbacks)
    engine.workbench = true
    engine.setRoot(root)
    await engine.root.pending
    const data = []
    try {
      for (const [mode, zoom] of [['overview', .05], ['dense', .30], ['detail', 1]]) {
        const before = engine.frameNo
        engine.applyCamera({ x: 11000, y: 7400, zoom }, { width: 1400, height: 900 })
        await wait(1500)
        if (engine.frameNo === before || !engine.drawnCount) throw Error('Camera change did not paint')
        const frame = engine.frameNo, updates = stats, reads = requests, start = performance.now()
        await wait(2000)
        data.push({ mode, elapsedMs: Math.round(performance.now() - start), drawn: engine.drawnCount,
          idlePaints: engine.frameNo - frame, idleStats: stats - updates, idleReads: requests - reads })
      }
      return data
    } finally { engine.dispose() }
  }

  // Drive one real frame per browser tick. Measure CPU submission, excluding
  // the wait for vsync, compositor and GPU. The page contains only this canvas.
  const raf = window.requestAnimationFrame.bind(window)
  let tick
  window.requestAnimationFrame = fn => { tick = fn; return 1 }
  const engine = new CanvasEngine(canvas, source, new Proxy({}, { get: () => () => {} }))
  engine.workbench = true
  engine.setRoot(root)
  await engine.root.pending
  if (engine.root.children?.length !== entries.length) throw Error('Incomplete test layout')
  let visited = 0
  const draw = engine.drawNode
  engine.drawNode = function (...args) { visited++; return draw.apply(this, args) }
  const data = []
  const mean = values => +(values.reduce((a, b) => a + b, 0) / values.length).toFixed(2)
  for (const [mode, frames] of [['pan', 80], ['zoom', 60], ['fit', 16]]) {
    const samples = [], counts = [], drawn = []
    for (let i = -4; i < frames; i++) {
      await new Promise(raf)
      const t = performance.now()
      const zoom = mode === 'pan' ? 1 : mode === 'zoom' ? .6 + .45 * Math.sin(i * .17) : .05
      const x = mode === 'fit' ? 11000 : 11000 + 9200 * Math.sin(i * .06)
      const y = mode === 'fit' ? 7500 : 7400 + 6200 * Math.cos(i * .08)
      engine.applyCamera({ x, y, zoom }, { width: 1400, height: 900 })
      engine.cameraChangedAt = t
      visited = 0
      tick(t)
      if (i < 0) continue
      samples.push(performance.now() - t)
      counts.push(visited)
      drawn.push(engine.drawnCount)
    }
    samples.sort((a, b) => a - b)
    data.push({
      mode, frames, meanMs: mean(samples), p95Ms: +samples[Math.ceil(.95 * frames) - 1].toFixed(2),
      visited: mean(counts), drawn: mean(drawn), queued: engine.thumbs.queue.size, requests,
      decodedMiB: +(engine.thumbs.bytes / 1024 ** 2).toFixed(1),
    })
  }
  engine.dispose()
  return data
}

run().catch(error => ({ error: String(error.stack ?? error) }))
  .then(data => fetch('/results', { method: 'POST', body: JSON.stringify(data) }))
