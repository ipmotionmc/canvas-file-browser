import type { WebContents } from 'electron'
import { targetPage } from '@core/douyin'
import { bounded } from '../browserTimeout'

// Video and third-party assets can keep the load event pending after the DOM is ready.
export async function navigateDouyin(page: WebContents, url: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const expected = targetPage(url)
  let onReady!: () => void
  const ready = new Promise<void>((resolve) => {
    onReady = () => {
      const target = targetPage(page.getURL())
      if (target && (!expected || target.url === expected.url)) resolve()
    }
    page.on('dom-ready', onReady)
  })
  try {
    await bounded(Promise.race([page.loadURL(url), ready]), signal, 60000)
    signal.throwIfAborted()
    if (expected && targetPage(page.getURL())?.url !== expected.url)
      throw Error('作品或主页已切换，请确认链接后重试')
  } finally {
    page.off('dom-ready', onReady)
  }
}
