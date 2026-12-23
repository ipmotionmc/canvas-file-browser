import type { Entry } from '@core/types'
import { hiddenPage } from './bridge'

let tail: Promise<unknown> = Promise.resolve()
/** One page draws at a time. A folder full of plugin files must not start dozens of them. */
function inTurn<T>(work: () => Promise<T>) {
  const run = tail.then(work, work)
  tail = run.catch(() => {})
  return run
}
const base64 = (data: ArrayBuffer) => new Promise<string>((done) => {
  const reader = new FileReader()
  reader.onload = () => done(String(reader.result).split(',')[1] ?? '')
  reader.readAsDataURL(new Blob([data]))
})

/** Shown when a plugin has no picture, fails or takes too long. The item stays recognizable either way. */
async function card(entry: Entry) {
  const canvas = new OffscreenCanvas(640, 400), ctx = canvas.getContext('2d')!
  const paint = ctx.createLinearGradient(0, 0, 640, 400)
  paint.addColorStop(0, '#5f67c9')
  paint.addColorStop(1, '#3c7f92')
  ctx.fillStyle = paint
  ctx.fillRect(0, 0, 640, 400)
  ctx.fillStyle = '#ffffff24'
  for (const [x, y, w, h] of [[56, 56, 250, 160], [326, 56, 258, 74], [326, 150, 258, 66]]) { ctx.beginPath(); ctx.roundRect(x, y, w, h, 14); ctx.fill() }
  ctx.fillStyle = '#fff'
  ctx.font = '600 40px system-ui, sans-serif'
  ctx.fillText(entry.name.replace(/\.[^.]+$/, ''), 56, 292, 528)
  ctx.fillStyle = '#ffffffb8'
  ctx.font = '26px system-ui, sans-serif'
  ctx.fillText(entry.plugin?.name ?? '', 56, 336, 528)
  return canvas.convertToBlob({ type: 'image/png' })
}

export async function pluginPicture(entry: Entry): Promise<Blob> {
  const found = await window.desktop.plugins.picture(entry).catch(() => null)
  if (found instanceof Uint8Array) return new Blob([found as Uint8Array<ArrayBuffer>])
  if (!found) return card(entry)
  const data = await inTurn(() => new Promise<ArrayBuffer | null>((done) => {
    const finish = (value: ArrayBuffer | null) => { clearTimeout(timer); page.close(); done(value) }
    const timer = setTimeout(() => finish(null), 10_000)
    const page = hiddenPage(found, { thumbnail: finish })
  }))
  if (!data) { void window.desktop.plugins.close(found.token); return card(entry) }
  void window.desktop.plugins.keepPicture(found.token, entry, await base64(data)).catch(() => {})
  return new Blob([data], { type: 'image/png' })
}
