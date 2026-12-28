import type { WebContents } from 'electron'
import { promises as fs } from 'node:fs'
import { navigateDouyin } from './navigation'
import { researchProfile } from './research'
import { bounded } from '../browserTimeout'
import {
  defaultWorkLimit,
  maxWorks,
  targetPage,
  type CaptureProgress,
  type CaptureRequest,
  type CaptureResult,
} from '@core/douyin'
import { randomUUID } from 'node:crypto'
import type { IpcMainEvent } from 'electron'
import { collectRows, type Inspect } from './collect'
import { captureCsv, publishCapture } from './files'
import { pathWithin } from '../pathWithin'
import type { SiteDownload } from './download'

export class Capture {
  private running?: AbortController
  constructor(
    private root: () => string | null,
    private download: SiteDownload,
    private send: (state: CaptureProgress) => void
  ) {}
  stop() {
    this.running?.abort()
  }
  get busy() {
    return !!this.running
  }
  async run(
    page: WebContents,
    request: CaptureRequest,
    dir?: string,
    agent?: AbortSignal,
    reportToAgent?: (message: string) => void
  ): Promise<CaptureResult> {
    if (this.running) throw Error('已有采集任务进行中')
    const project = this.root()
    const source = targetPage(page.getURL())
    const { kind, limit = 100, workLimit = defaultWorkLimit } = request
    if (!project) throw Error('请先选择项目目录')
    if (
      !['comments', 'works', 'download', 'research'].includes(kind) ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 500
    )
      throw Error('请输入 1 至 500 的条数')
    if (kind === 'research' && (!Number.isInteger(workLimit) || workLimit < 1 || workLimit > maxWorks))
      throw Error('作品数需为 1 至 ' + maxWorks + ' 之间的整数')
    const profile = kind === 'works' || kind === 'research'
    if (!source || profile !== (source.kind === 'profile'))
      throw Error(profile ? '请先打开抖音博主主页' : '请先打开一条抖音作品的详情页')
    if (request.url && targetPage(request.url)?.url !== source.url)
      throw Error('页面已经变化，请重新选择作品')
    let current = source
    const context = { ...request, url: source.url, limit }
    const controller = (this.running = new AbortController())
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(kind === 'research' ? 1200000 : 240000),
      ...(agent ? [agent] : []),
    ])
    const check = () => {
      if (
        signal.aborted ||
        this.root() !== project ||
        page.isDestroyed() ||
        targetPage(page.getURL())?.url !== current.url
      )
        throw Error('页面或项目已切换，任务已停止')
    }
    const progress = (message: string) => {
      this.send({ ...context, busy: true, message })
      reportToAgent?.(message)
    }
    const inspect: Inspect = async (action, scroll, first) => {
      check()
      const id = randomUUID()
      let receive!: (event: IpcMainEvent, token: string, value: Awaited<ReturnType<Inspect>> | null) => void
      const ipc = page.ipc
      try {
        const pending = new Promise<Awaited<ReturnType<Inspect>>>((resolve, reject) => {
          receive = (event, token, value) => {
            if (token !== id || event.senderFrame !== page.mainFrame) return
            if (value) resolve(value)
            else reject(Error('无法读取页面，请刷新后重试'))
          }
          ipc.on('capture:result', receive)
          page.send('capture:read', id, current.url, action, scroll, first)
        })
        const result = await bounded(pending, signal, 10000)
        check()
        return result
      } finally {
        ipc.off('capture:result', receive)
      }
    }
    try {
      progress('正在检查页面…')
      const dest = dir ?? project
      if (!pathWithin(await fs.realpath(project), await fs.realpath(dest)))
        throw Error('当前会话目录不在项目内')
      check()
      let result: CaptureResult
      if (kind === 'research') {
        const batch = await researchProfile(
          source,
          workLimit,
          limit,
          (target, count, report) => collectRows(target, count, inspect, signal, report),
          async (video) => {
            check()
            await navigateDouyin(page, video.url, signal)
            current = video
            check()
          },
          progress,
          signal
        )
        const file = await publishCapture(dest, source, batch.content, check, true)
        result = { file, count: batch.count, source: source.url, note: batch.note }
        this.send({ ...context, busy: false, message: result.note, result, error: batch.interrupted })
        return result
      } else if (kind === 'download') {
        const waitForClick = !reportToAgent
        const file = await this.download.save(page, source, dest, inspect, signal, check, progress, waitForClick)
        result = { file, count: 1, source: source.url, note: '视频已保存' }
      } else {
        const rows = await collectRows(source, limit, inspect, signal, progress)
        const file = await publishCapture(dest, source, captureCsv(source, rows), check)
        result = {
          file,
          count: rows.length,
          source: source.url,
          note:
            '已保存 ' +
            rows.length +
            ' 条' +
            (kind === 'works' ? '作品' : '评论') +
            ' · ' +
            (rows.length === limit ? '达到上限' : '页面已加载的内容'),
        }
      }
      this.send({ kind, busy: false, message: result.note, result })
      return result
    } catch (e) {
      const message = signal.aborted ? '采集已停止' : e instanceof Error ? e.message : '采集失败'
      this.send({ ...context, busy: false, message, error: !signal.aborted })
      throw Error(message)
    } finally {
      this.running = undefined
    }
  }
}
