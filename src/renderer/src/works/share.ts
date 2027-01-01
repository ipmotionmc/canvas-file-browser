import type { Entry } from '@core/types'
import type { Work } from '@core/works'
import { nodeTitle } from '@core/seed'
import { browserLogin } from '../account/store'
import { translate } from '../preferences/translate'
import { usePreferences } from '../preferences/store'
import { toast } from '../ui/ops'

const tr = (text: string) => translate(usePreferences.getState().locale, text)
export const plainError = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, '')
export const openWork = (work: Pick<Work, 'url'>) => void window.desktop.works.open(work.url)

async function copyLink(work: Pick<Work, 'url'>, said: string) {
  await window.desktop.copyText(work.url)
  toast(said, { kind: 'ok', action: { label: tr('打开'), run: () => openWork(work) } })
}

function shareFailed(error: unknown) {
  const text = plainError(error)
  toast(tr(text), { kind: 'bad', ...(/请先登录唐伯虎账号|请在客户端重新登录/.test(text) && { action: { label: tr('登录'), run: () => void browserLogin() } }) })
}

/** Publishes a file or a folder, or brings its link up to date, and leaves the link in the clipboard. */
export async function share(entry: Pick<Entry, 'path' | 'name'>) {
  const name = `「${nodeTitle(entry.name)}」`
  toast(tr('正在发布') + name)
  const stop = window.desktop.works.onProgress(({ path, sent, total }) => {
    if (path === entry.path && total) toast(tr('正在发布') + name + ' ' + Math.floor(sent / total * 100) + '%')
  })
  try {
    const { work, updated, sources } = await window.desktop.works.publish(entry.path)
    await copyLink(work, tr(sources ? '链接已复制。这是还没构建的网页源代码，打开是文件列表' : updated ? '已更新，链接不变，已复制' : '已发布，链接已复制。拿到链接的人都能打开'))
  } catch (error) { shareFailed(error) }
  finally { stop() }
}
