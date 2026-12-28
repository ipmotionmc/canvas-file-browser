import type { DownloadItem, Session, WebContents } from 'electron'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { publishCapture, type Source } from './files'
import { checkPage, type Inspect } from './collect'
import { targetPage } from '@core/douyin'

const maxSize = 300 * 1024 * 1024
export function downloadAllowed(value: string) {
  try {
    const url = new URL(value)
    if (url.protocol === 'blob:') return url.origin === 'https://www.douyin.com'
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      /(^|\.)(douyin\.com|douyinvod\.com|douyinpic\.com|bytecdn\.cn|bytedance\.com)$/i.test(url.hostname)
    )
  } catch {
    return false
  }
}

const claimants = new WeakMap<object, Set<(from: WebContents) => boolean>>()

// All downloads are denied except for one explicit, time-limited request
// from the same work in the same isolated tab. The site chooses availability.
export class SiteDownload {
  private accept?: (item: DownloadItem, from: WebContents) => boolean
  readonly detach: () => void
  // owns: whether a download came from this window's tab. Another window's
  // downloads are left for that window to answer.
  constructor(
    isolated: Session,
    other?: (item: DownloadItem, from: WebContents) => boolean,
    owns?: (from: WebContents) => boolean
  ) {
    const claim = owns ?? (() => true)
    let all = claimants.get(isolated)
    if (!all) claimants.set(isolated, (all = new Set()))
    const others = all.add(claim)
    const listener = (event: Electron.Event, item: DownloadItem, from: WebContents) => {
      // A download from no window's tab is still refused.
      if (!claim(from)) {
        if (![...others].some((owner) => owner(from))) event.preventDefault()
        return
      }
      if (!this.accept?.(item, from) && !other?.(item, from)) event.preventDefault()
    }
    isolated.on('will-download', listener)
    this.detach = () => {
      isolated.removeListener('will-download', listener)
      others.delete(claim)
    }
  }
  async save(
    page: WebContents,
    source: Source,
    root: string,
    inspect: Inspect,
    signal: AbortSignal,
    check: () => void,
    progress: (s: string) => void,
    waitForClick = true
  ) {
    const dir = await fs.mkdtemp(join(tmpdir(), 'canvas-video-'))
    const tempPath = join(dir, 'media.mp4')
    try {
      check()
      await new Promise<void>((resolve, reject) => {
        let active: DownloadItem | undefined
        let ended = false
        let timer = setTimeout(() => finish('抖音网页未开始下载'), waitForClick ? 35000 : 10000)
        const stop = () => finish('已取消下载')
        const finish = (failure?: string) => {
          if (ended) return
          ended = true
          clearTimeout(timer)
          signal.removeEventListener('abort', stop)
          this.accept = undefined
          if (failure) {
            if (active && active.getState() === 'progressing') active.cancel()
            reject(Error(failure))
          } else resolve()
        }
        signal.addEventListener('abort', stop, { once: true })
        this.accept = (item, from) => {
          if (active || page !== from || page.isDestroyed() || targetPage(page.getURL())?.url !== source.url)
            return false
          if (
            !downloadAllowed(item.getURL()) ||
            (!/\.mp4$/i.test(item.getFilename()) && item.getMimeType() !== 'video/mp4')
          )
            return false
          if (item.getTotalBytes() > maxSize) {
            finish('视频超过 300 MB')
            return false
          }
          active = item
          item.setSavePath(tempPath)
          clearTimeout(timer)
          timer = setTimeout(() => finish('视频下载超时'), 180000)
          progress('正在下载视频…')
          item.on('updated', () => {
            if (ended) return
            if (item.getReceivedBytes() > maxSize) {
              finish('视频超过 300 MB')
              return
            }
            progress('下载中 · ' + (item.getReceivedBytes() / 1048576).toFixed(1) + ' MB')
          })
          item.once('done', (_event, state) => finish(state === 'completed' ? undefined : '下载已中断'))
          return true
        }
        progress('正在查找作品的官方下载入口…')
        void inspect('download', false, true)
          .then((result) => {
            if (ended || active) return
            checkPage(result, source)
            if (result.state === 'download') progress('等待网页开始下载…')
            else if (waitForClick) progress('请在 35 秒内点击作品自带的下载按钮。')
            else finish('网页未找到下载按钮，可改用其他工具从公开分享链接下载。')
          })
          .catch((e) => finish(e.message))
      })
      check()
      return await publishCapture(root, source, { tempPath }, check)
    } finally {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {})
    }
  }
}
