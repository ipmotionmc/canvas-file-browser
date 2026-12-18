import { targetPage } from '@core/douyin'
import { EmptyPage, InteractionRequired } from './collect'
import { csvDocument, type CaptureRow, type Source } from './files'

type ReadRows = (source: Source, limit: number, report: (message: string) => void) => Promise<CaptureRow[]>

// Read serially in the visible tab. A user changing pages must stop the run, not be navigated away.
export async function researchProfile(
  profile: Source,
  workLimit: number,
  limit: number,
  read: ReadRows,
  navigate: (video: Source) => Promise<void>,
  report: (message: string) => void,
  signal: AbortSignal
) {
  if (profile.kind !== 'profile') throw Error('请提供博主主页')
  const links = await read(profile, workLimit, (message) => report('作品清单 · ' + message))
  const works = new Map<string, { title: string; video: Source }>()
  for (const {
    values: [title, link],
  } of links) {
    const video = targetPage(link)
    if (video?.kind === 'video' && !works.has(video.id)) works.set(video.id, { title, video })
    if (works.size === workLimit) break
  }
  if (!works.size) throw Error('未找到可用的作品链接')
  const rows: string[][] = []
  let completed = 0,
    index = 0
  let interruption = ''
  const empty: number[] = []
  for (const { title, video } of works.values()) {
    signal.throwIfAborted()
    const prefix = '作品 ' + ++index + ' / ' + works.size + ' · '
    report(prefix + '正在打开')
    await navigate(video)
    try {
      const comments = await read(video, limit, (message) => report(prefix + message))
      const time = new Date().toISOString()
      for (const [i, { values }] of comments.entries()) {
        // The analysis table intentionally omits nicknames and profile handles.
        rows.push([
          'V' + index + '-' + String(i + 1).padStart(3, '0'),
          title,
          values[1],
          values[2],
          values[3],
          video.url,
          time,
        ])
      }
      completed++
    } catch (e) {
      if (e instanceof EmptyPage) empty.push(index)
      else if (e instanceof InteractionRequired && rows.length) {
        interruption = '第 ' + index + ' 条中断，' + e.message
        break
      } else throw e
    }
  }
  signal.throwIfAborted()
  if (!rows.length) throw Error('这些作品没有读取到可见评论，请检查评论区')
  const note = [
    '已保存 ' + completed + ' / ' + works.size + ' 部作品的 ' + rows.length + ' 条评论',
    works.size < workLimit ? '主页仅读取到 ' + works.size + ' 部' : '',
    empty.length ? '第 ' + empty.join('、') + ' 部未读取到评论' : '',
    interruption,
  ]
    .filter(Boolean)
    .join(' · ')
  return {
    content: csvDocument([
      ['证据编号', '作品标题', '评论', '发布信息', '点赞', '作品链接', '采集时间'],
      ...rows,
    ]),
    count: rows.length,
    note,
    interrupted: !!interruption,
  }
}
