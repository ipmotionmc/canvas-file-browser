import { randomUUID } from 'node:crypto'
import type { WebContents, IpcMainEvent } from 'electron'
import { webAddress } from '@core/browser'
import { bounded } from '../browserTimeout'
import type { inspectWebPage } from './page'

export type WebObservation = ReturnType<typeof inspectWebPage> & { url: string }
export type WebTask = (url: string | undefined, direction: number, cwd: string,
  signal: AbortSignal, expected?: string) => Promise<WebObservation>

export async function observe(page: WebContents, target: string | undefined,
  direction: number, signal: AbortSignal, expected?: string): Promise<WebObservation> {
  signal.throwIfAborted()
  if (expected && expected !== page.getURL()) throw Error('浏览器页面已切换，请重新确认目标页面')
  if (target && (page.getURL() !== target || page.isLoadingMainFrame())) {
    let ready!: () => void
    const firstRender = new Promise<void>(resolve => { ready = resolve })
    page.once('dom-ready', ready)
    try {
      await bounded(Promise.race([page.loadURL(target), firstRender]), signal, 20000)
    } finally {
      page.off('dom-ready', ready)
    }
  }
  signal.throwIfAborted()
  const url = page.getURL()
  if (!webAddress(url)) throw Error('当前没有可读取的网页')
  const token = randomUUID()
  const frame = page.mainFrame
  let receive!: (event: IpcMainEvent, id: string, value: ReturnType<typeof inspectWebPage>) => void
  const response = new Promise<WebObservation>((resolve, reject) => {
    receive = (event, id, value) => {
      if (id !== token || event.senderFrame !== frame) return
      if (!value || page.isDestroyed() || page.mainFrame !== frame || page.getURL() !== url)
        return reject(Error('网页内容已变化，请重新读取'))
      resolve({ ...value, url })
    }
    page.ipc.on('web:observation', receive)
    page.send('web:observe', token, url, direction)
  })
  try { return await bounded(response, signal, 6000) }
  finally { page.ipc.off('web:observation', receive) }
}
