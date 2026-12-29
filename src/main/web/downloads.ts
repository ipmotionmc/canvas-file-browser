import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import type { DownloadItem, WebContents } from 'electron'
import type { BrowserDownload } from '@core/browser'
import { placeFile } from './files'

export interface DownloadPlan { root: string; folder?: string; name?: string }
export type SavedFile = { path: string; name: string }
interface Expected extends DownloadPlan { page: WebContents; started: (saved: Promise<SavedFile>, id: number) => void }

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'image/avif': '.avif', 'image/svg+xml': '.svg',
  'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov', 'audio/mpeg': '.mp3', 'audio/wav': '.wav', 'audio/mp4': '.m4a',
  'application/pdf': '.pdf', 'application/zip': '.zip', 'text/csv': '.csv', 'text/plain': '.txt', 'application/json': '.json',
}
/** The canvas recognizes files by extension, which many addresses leave out. */
export function downloadName(wanted: string | undefined, given: string, mime: string) {
  const ext = extname(given) || EXTENSIONS[mime.split(';')[0].toLowerCase()] || ''
  if (wanted) return extname(wanted) ? wanted : wanted + ext
  return extname(given) ? given : given + ext
}

/** Any site's downloads land in the project. A file appears there only once it is complete. */
export class PageDownloads {
  private list: BrowserDownload[] = []
  private items = new Map<number, DownloadItem>()
  private expected?: Expected
  private next = 1
  constructor(private root: () => string | null, private changed: () => void) {}

  get state() { return this.list }
  cancel(id: number) { this.items.get(id)?.cancel() }
  dismiss(id: number) { this.list = this.list.filter(d => d.id !== id || d.state === 'running'); this.changed() }

  /** Claim the page's next download for the agent, with the folder and name it asked for. */
  expect(page: WebContents, plan: DownloadPlan) {
    let off = () => {}
    const started = new Promise<{ saved: Promise<SavedFile>; id: number }>(resolve => {
      const expected: Expected = { ...plan, page, started: (saved, id) => resolve({ saved, id }) }
      this.expected = expected
      off = () => { if (this.expected === expected) this.expected = undefined }
    })
    return { started, stop: off }
  }

  accept = (item: DownloadItem, from: WebContents) => {
    const plan = this.expected?.page === from ? this.expected : undefined
    const root = plan?.root ?? this.root()
    if (!root) return false
    if (plan) this.expected = undefined
    const id = this.next++, name = downloadName(plan?.name, item.getFilename(), item.getMimeType())
    const entry: BrowserDownload = { id, name, received: 0, total: item.getTotalBytes(), state: 'running' }
    this.list = [...this.list.filter(d => d.state === 'running' || this.list.length < 6), entry].slice(-12)
    this.items.set(id, item)
    // The path must be set before this event returns. The folder follows before any byte is written.
    const temp = join(tmpdir(), 'bohu-download-' + process.pid + '-' + id + '-' + Date.now())
    item.setSavePath(temp)
    let shown = 0
    item.on('updated', () => {
      Object.assign(entry, { received: item.getReceivedBytes(), total: item.getTotalBytes() })
      if (Date.now() - shown > 250) { shown = Date.now(); this.changed() }
    })
    const saved = new Promise<SavedFile>((resolve, reject) => {
      item.once('done', async (_event, state) => {
        try {
          if (state !== 'completed') throw Error(state === 'cancelled' ? '下载已取消' : '下载中断')
          const file = await placeFile(root, plan?.folder ?? '下载', name, { path: temp })
          Object.assign(entry, { state: 'completed', received: item.getReceivedBytes(), total: item.getReceivedBytes(), name: file.name, file })
          resolve(file)
        } catch (error) {
          Object.assign(entry, { state: 'failed', error: (error as Error).message })
          reject(error)
        } finally {
          this.items.delete(id)
          // The conversation and the canvas have the file. A failure stays until it is read.
          if (entry.state === 'completed') setTimeout(() => this.dismiss(id), 12000).unref()
          await fs.rm(temp, { force: true }).catch(() => {})
          this.changed()
        }
      })
    })
    saved.catch(() => {})
    plan?.started(saved, id)
    this.changed()
    return true
  }
  stop() { for (const item of this.items.values()) item.cancel() }
}
