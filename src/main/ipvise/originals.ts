import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { DownloadItem, IpcMainEvent, WebContents } from 'electron'
import type { IpAsset } from '@core/ipvise'
import { ipviseProject, type IpProgress } from '@core/ipviseRoute'
import { mediaExtension } from './export'

const singleLimit = 512 * 1024 * 1024
const totalLimit = 2 * 1024 * 1024 * 1024

function validSource(url: string) {
  try {
    const target = new URL(url)
    return target.protocol === 'blob:' ? target.origin === 'https://app.ipvise.ai' :
      target.protocol === 'https:' && !target.username && !target.password && !target.port
  } catch { return false }
}

async function inspect(path: string, kind: string, limit: number) {
  const file = await fs.open(path, 'r')
  try {
    const {size} = await file.stat()
    if (size < 12 || size > limit) return
    const head = Buffer.alloc(12)
    const {bytesRead} = await file.read(head)
    const extension = mediaExtension(head.subarray(0, bytesRead))
    if (!extension) return
    const media = ['png','jpg','webp','avif','gif'].includes(extension) ? 'image' :
      ['wav','ogg','mp3','m4a'].includes(extension) ? 'audio' : 'video'
    if (kind !== 'upload' && media !== (kind === 'video_edit' ? 'video' : kind)) return
    await file.chmod(0o600)
    return {size, extension}
  } finally { await file.close() }
}

// One collector per isolated browser. Accept one attachment per explicit
// click on the site's own node download button, only during this export.
export class OriginalCollector {
  accept?: (item: DownloadItem, from: WebContents) => boolean

  async collect(page: WebContents, shell: WebContents, project: string, signal: AbortSignal,
    folder: string, nodes: Map<string,string>) {
    const assets = new Map<string,IpAsset>()
    const ipc = page.ipc
    const host = shell.ipc
    let pending: string | undefined
    let active: DownloadItem | undefined
    let inspecting = false
    let total = 0
    let closed = false
    let expiry: ReturnType<typeof setTimeout> | undefined
    const current = () => !closed && !signal.aborted && !page.isDestroyed() && !shell.isDestroyed() &&
      ipviseProject(page.getURL()) === project
    const report = (collecting: IpProgress['collecting']) => {
      if (current()) shell.send('ipvise:progress', {collecting, done:assets.size, total:nodes.size})
    }
    await fs.mkdir(folder, {mode:0o700})
    if (!current()) throw Error('页面已切换或导出已取消')
    let resolve!: () => void, reject!: (error: Error) => void
    const promise = new Promise<void>((done, fail) => { resolve = done; reject = fail })
    const abort = () => reject(Error('页面已切换或导出已取消'))
    const limit = setTimeout(abort, 15 * 60_000)
    const finish = (event: IpcMainEvent) => {
      if (current() && event.senderFrame === shell.mainFrame && !active && !inspecting) resolve()
    }
    const request = (event: IpcMainEvent, id: string) => {
      if (!current() || event.senderFrame !== page.mainFrame || active || inspecting) return
      clearTimeout(expiry)
      // Ambiguous requests must not attribute one node's bytes to another.
      if (pending || !nodes.has(id) || assets.has(id)) {
        pending = undefined
        report('outside')
        return
      }
      pending = id
      report('waiting')
      expiry = setTimeout(() => { pending = undefined; report('ready') }, 60_000)
    }
    this.accept = (item, from) => {
      if (!current() || from !== page || active || inspecting || !pending) return false
      const id = pending
      pending = undefined
      clearTimeout(expiry)
      const remaining = Math.min(singleLimit, totalLimit - total)
      if (!validSource(item.getURL()) || remaining <= 0 || item.getTotalBytes() > remaining) {
        report('failed')
        return false
      }
      const path = join(folder, randomUUID())
      item.setSavePath(path)
      active = item
      report('receiving')
      item.on('updated', () => {
        if (item.getReceivedBytes() > remaining || !current()) item.cancel()
      })
      item.once('done', async (_event, status) => {
        clearTimeout(expiry)
        active = undefined
        inspecting = true
        const result = status === 'completed' && current()
          ? await inspect(path, nodes.get(id)!, remaining).catch(() => undefined) : undefined
        if (!current()) return
        if (result) {
          total += result.size
          assets.set(id, {staged:path, extension:result.extension})
        } else await fs.rm(path,{force:true}).catch(() => {})
        inspecting = false
        report(result ? 'ready' : 'failed')
      })
      expiry = setTimeout(() => item.cancel(), 180_000)
      return true
    }
    try {
      signal.addEventListener('abort', abort, {once:true})
      ipc.on('ipvise:download', request)
      host.on('ipvise:finish', finish)
      page.send('ipvise:collect', project)
      report('ready')
      await promise
      return assets
    } finally {
      closed = true
      this.accept = undefined
      clearTimeout(limit)
      clearTimeout(expiry)
      signal.removeEventListener('abort', abort)
      ipc.off('ipvise:download', request)
      host.off('ipvise:finish', finish)
      if (!page.isDestroyed()) page.send('ipvise:collect', null)
      if (active && active.getState() === 'progressing') active.cancel()
    }
  }
}
