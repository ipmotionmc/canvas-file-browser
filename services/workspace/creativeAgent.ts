import { randomUUID } from 'node:crypto'
import { posix } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { locales, type Locale } from '@core/preferences'
import { CLOUD_ROOT } from '@core/cloud'
import { seedFormat, nextSeedName, type Seed } from '@core/seed'
import { creativePlan, imageMentions, type CreativeRun, type Delivery } from '@core/creative'
import type { Entry } from '@core/types'
import type { Storage } from './storage'
import type { WorkspaceMedia } from './media'
import type { Planner } from './planner'

function cell(value: string) {
  const safe = /^\s*[=+@-]/.test(value) ? "'" + value : value
  return '"' + safe.replaceAll('"', '""') + '"'
}
function outputName(store: Storage, dir: string, name: string, ext: string) {
  const entries = store.list(dir)
  const occupied = entries.some(
    (e) => e.name.replace(/\.(seed\.json|png|jpe?g|webp|mp4)$/i, '').toLowerCase() === name.toLowerCase()
  )
  return (occupied ? nextSeedName(name + ext, entries) : name) + ext
}

export class CreativeAgent {
  private listeners = new Set<() => void>()
  subscribe(listener: () => void) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  private notify() {
    for (const listener of this.listeners) listener()
  }
  private active = new Map<string, { abort: AbortController; done: Promise<void> }>()
  constructor(
    db: DatabaseSync,
    private plan: Planner,
    private media?: WorkspaceMedia
  ) {
    // Restarting the server can recover a submitted seed but must never repeat a plan.
    db.prepare(
      `UPDATE creative_runs SET data=json_set(data,'$.status','stopped','$.stage','服务已重启，请查看画布上的原任务')
      WHERE json_extract(data,'$.status')='running'`
    ).run()
  }
  send(store: Storage, args: unknown[]) {
    const [id, text, dir, request, referenceId, projectRoot, replyLanguage] = z
      .tuple([
        z.uuid().nullable(),
        z.string().trim().min(1).max(10000),
        z.string(),
        z.uuid(),
        z.uuid().nullish(),
        z.string().optional(),
        z.enum(locales).nullish(),
      ])
      .parse(args)
    const folder = store.resolve(dir).entry
    if (folder?.kind !== 'dir') throw Error('请先打开创作目录')
    if (projectRoot && dir !== projectRoot && !dir.startsWith(projectRoot + '/')) throw Error('工作目录不在项目内')
    const startedAt = Date.now()
    const state: CreativeRun = {
      status: 'running',
      stage: '正在准备会话',
      outputs: [],
      steps: [{ kind: 'plan', startedAt }],
      updatedAt: startedAt,
    }
    const { duplicate, thread } = store.startRun(id, text, request, state, projectRoot)
    if (!duplicate) {
      this.notify()
      const abort = new AbortController()
      const commit = (updates: Partial<CreativeRun>) => {
        Object.assign(state, updates, { updatedAt: Date.now() })
        store.syncRun(request, state)
        this.notify()
      }
      const task = this.execute(store, thread, dir, text, state, commit, abort.signal, referenceId, replyLanguage ?? undefined)
        .catch(() => {
          if (abort.signal.aborted)
            commit({
              status: 'stopped',
              stage: '已停止后续步骤',
              error: !state.action ? undefined : '已提交的生成任务仍会在画布中完成。',
            })
          else
            commit({
              status: 'failed',
              stage: '执行未完成',
              error: !state.action
                ? '未能获取创作方案，请检查本机 Codex 登录状态和网络。'
                : (state.error ?? state.stage + '时遇到问题，请检查画布上的种子状态。'),
            })
        })
        .finally(() => this.active.delete(thread))
      this.active.set(thread, { abort, done: task })
    }
    return store.conversations().find((s) => s.id === thread)!
  }
  stop(id: string) {
    this.active.get(id)?.abort.abort()
  }
  async settle() {
    for (const task of this.active.values()) task.abort.abort()
    await this.wait()
  }
  async wait() {
    await Promise.allSettled([...this.active.values()].map((t) => t.done))
  }
  private async execute(
    store: Storage,
    thread: string,
    dir: string,
    text: string,
    state: CreativeRun,
    commit: (data: Partial<CreativeRun>) => void,
    signal: AbortSignal,
    referenceId?: string | null,
    replyLanguage?: Locale
  ) {
    const history = store.messages(thread).slice(-7, -1)
    const previous = history
      .flatMap((h) => h.run?.outputs ?? [])
      .reverse()
      .find((o) => o.kind === 'image')
    const mentions = imageMentions(text)
    if (new Set(mentions.map((m) => m.name)).size > 1) {
      commit({ status: 'failed', stage: '需要选择参考图', error: '目前每轮只支持一张参考图，请保留一张。' })
      return
    }
    const name = mentions[0]?.name
    const pinned = referenceId ? store.locate(referenceId) : null
    let source = referenceId
      ? pinned?.name === name && pinned?.fileType === 'image'
        ? pinned
        : undefined
      : name
        ? store.list(dir).find((e) => e.name === name && e.fileType === 'image')
        : undefined
    if (referenceId && !source) {
      commit({ status: 'failed', stage: '参考图已变化', error: '请重新从画布选择参考图。' })
      return
    }
    if (name && !source) {
      commit({ status: 'failed', stage: '未找到参考图', error: '请确认当前目录内有「' + name + '」。' })
      return
    }
    const progress = (stage: string) => {
      if (!signal.aborted && state.status === 'running' && stage !== state.stage) commit({ stage })
    }
    const plan = creativePlan.parse(
      await this.plan(
        {
          text,
          reference: source?.name,
          replyLanguage,
          history: history.map((h) => ({
            user: h.text.slice(0, 2000),
            assistant: h.run?.answer?.slice(0, 2000),
            outputs: h.run?.outputs.map((o) => posix.basename(o.path)) ?? [],
          })),
        },
        signal,
        progress
      )
    )
    signal.throwIfAborted()
    const { action, answer, aspectRatio } = plan
    const base =
      plan.title
        .replace(/[\\/:*?"<>|\x00-\x1f.」]/g, '')
        .trim()
        .slice(0, 36) || '新作品'
    commit({
      title: base,
      action,
      video:
        action === 'video' || action === 'sequence'
          ? { duration: plan.duration, generateAudio: plan.generateAudio }
          : undefined,
      answer,
      stage: '正在准备素材',
    })
    if (action === 'reply') {
      commit({ status: 'completed', stage: '已回复' })
      return
    }
    const add = (entry: Entry, kind: Delivery['kind']) =>
      commit({ outputs: [...state.outputs, { id: entry.id, path: entry.path, kind }] })
    const begin = (kind: Delivery['kind'], stage: string) =>
      commit({ stage, steps: [...(state.steps ?? []), { kind, startedAt: Date.now() }] })
    if (action === 'storyboard' || action === 'sequence') {
      if (!plan.shots.length) throw Error()
      begin('storyboard', '正在写入分镜表')
      const rows = [['时间', '画面', '运镜'], ...plan.shots.map((s) => [s.time, s.visual, s.motion])]
      const csv = rows.map((row) => row.map(cell).join(',')).join('\r\n')
      const file = store.upload(dir, base + ' · 分镜.csv', Buffer.from(csv))
      if (!file.ok) throw Error()
      add(store.resolve(file.path).entry!, 'storyboard')
    }
    if (action === 'storyboard') {
      commit({ status: 'completed', stage: '分镜已完成' })
      return
    }
    if (!source && plan.useLastImage) {
      const last = previous && store.locate(previous.id)
      if (!last || last.fileType !== 'image' || !last.path.startsWith(dir + '/')) {
        commit({
          status: 'failed',
          stage: '需要参考图',
          error: '当前项目中找不到上次的图片，请用 @文件名 指定参考图。',
        })
        return
      }
      source = last
    }
    if (source) {
      const current = store.locate(source.id)
      if (!current || current.fileType !== 'image' || current.mtime !== source.mtime) {
        commit({ status: 'failed', stage: '参考图已变化', error: '请重新选择参考图后再生成。' })
        return
      }
      source = current
    }
    const caps = this.media?.capabilities()
    if (
      !this.media ||
      !caps ||
      ((action === 'image' || action === 'sequence') && !caps.image) ||
      ((action === 'video' || action === 'sequence') &&
        (!caps.video || ((source || action === 'sequence') && !caps.references)))
    ) {
      commit({ status: 'failed', stage: '生成服务不可用', error: '请检查图片、视频或参考素材的宿主配置。' })
      return
    }
    // Stop following a submitted seed immediately. Its worker owns completion
    // and recovery, independently of this conversation.
    const media = this.media
    const generate = async (seed: Seed) => {
      signal.throwIfAborted()
      let stop: () => void
      const interrupted = new Promise<never>((_, reject) => {
        stop = () => reject(signal.reason)
        signal.addEventListener('abort', stop, { once: true })
      })
      try {
        return await Promise.race([media.generate(store, dir, seed, progress), interrupted])
      } finally {
        signal.removeEventListener('abort', stop!)
      }
    }
    const common = (prompt: string) => {
      if (!prompt.trim()) throw Error()
      const path = source?.path.slice(CLOUD_ROOT.length + 1)
      return {
        format: seedFormat,
        version: 1,
        seedId: randomUUID(),
        prompt: path ? '参考@「' + path + '」 ' + prompt : prompt,
        references: path ? [{ kind: 'image' as const, path }] : [],
      } as const
    }
    if (action === 'image' || action === 'sequence') {
      begin('image', '正在生成图片')
      const params = common(plan.imagePrompt)
      const seed: Seed = {
        ...params,
        references: [...params.references],
        kind: 'image',
        model: 'nano-banana-2',
        parameters: { aspectRatio, imageSize: '1K' },
        outputName: outputName(store, dir, base + ' · 关键帧', '.png'),
      }
      source = await generate(seed)
      add(source, 'image')
    }
    signal.throwIfAborted()
    if (action === 'video' || action === 'sequence') {
      begin('video', source ? '正在用参考图生成视频' : '正在生成视频')
      const params = common(plan.videoPrompt)
      const seed: Seed = {
        ...params,
        references: [...params.references],
        kind: 'video',
        model: 'seedance-2.0',
        parameters: {
          mode: source ? 'reference' : 'text',
          resolution: '720p',
          durationSeconds: plan.duration,
          generateAudio: plan.generateAudio,
          aspectRatio,
        },
        outputName: outputName(store, dir, base + ' · 成片', '.mp4'),
      }
      add(await generate(seed), 'video')
    }
    commit({ status: 'completed', stage: '创作完成' })
  }
}
