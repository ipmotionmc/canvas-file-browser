import { setTimeout as delay } from 'node:timers/promises'
import { targetPage, type CaptureKind } from '@core/douyin'
import { type CaptureRow, type Source } from './files'
import type { inspectDouyin } from './page'

export type Inspect = (
  kind: CaptureKind,
  scroll: boolean,
  first: boolean
) => Promise<ReturnType<typeof inspectDouyin>>

export class InteractionRequired extends Error {}
export class EmptyPage extends Error {}

export function checkPage(page: Awaited<ReturnType<Inspect>>, source: Source) {
  if (targetPage(page.url)?.url !== source.url) throw Error('页面已切换，已停止采集')
  if (page.state === 'verify') throw new InteractionRequired('请在抖音页面完成验证后重试')
  if (page.state === 'login') throw new InteractionRequired('请在抖音官方页面扫码登录后重试')
}

export async function collectRows(
  source: Source,
  limit: number,
  inspect: Inspect,
  signal: AbortSignal,
  progress: (value: string) => void,
  interval = 900
) {
  const kind = source.kind === 'profile' ? 'works' : 'comments'
  const rows = new Map<string, CaptureRow>()
  // Initial page hydration is separate from scrolling. A slow first paint must
  // not consume the scroll budget or make a missing comment list look like a login wall.
  let loading = 0,
    idle = 0,
    scans = 0
  let last = ''
  const publish = (message: string) => {
    if (message !== last) progress(message)
    last = message
  }
  while (rows.size < limit && scans < 60) {
    signal.throwIfAborted()
    const page = await inspect(kind, rows.size > 0, scans === 0)
    signal.throwIfAborted()
    checkPage(page, source)
    if (page.state === 'empty') {
      if (rows.size) break
      throw new EmptyPage('作品暂无可见评论，或评论已关闭')
    }
    if (!rows.size && page.state === 'loading') {
      if (++loading >= 120) throw new EmptyPage('作品加载超时，请刷新网页后重试')
      publish('正在加载作品，等待评论区就绪…')
      await delay(interval, undefined, { signal })
      continue
    }
    scans++
    const before = rows.size
    for (const row of page.rows) {
      if (!row.key || row.values.length !== (kind === 'works' ? 2 : 4)) continue
      rows.set(row.key, row)
      if (rows.size >= limit) break
    }
    idle = rows.size === before ? idle + 1 : 0
    publish(
      rows.size
        ? '已读取 ' + rows.size + ' / ' + limit + ' 条'
        : kind === 'works'
          ? '等待作品列表加载…'
          : '等待评论区加载…'
    )
    if (idle >= (rows.size ? 5 : 40) || rows.size >= limit) break
    await delay(interval, undefined, { signal })
  }
  if (!rows.size)
    throw new EmptyPage(
      kind === 'works' ? '未找到作品，请检查主页的作品列表' : '未读取到评论，请确认评论区已展开或刷新网页重试'
    )
  return [...rows.values()]
}
