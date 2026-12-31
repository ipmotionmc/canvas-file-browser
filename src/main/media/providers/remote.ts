import { openAsBlob } from 'node:fs'
import { basename } from 'node:path'
import { z } from 'zod'
import type { MediaCapabilities } from '@core/referenceVideo'
import type { AudioInput, ImageInput, MediaReference, VideoInput } from '../contracts'
import { MediaError } from '../files'
import type { Transcript } from '@core/transcript'
import type { Channel, GenerationProvider, VideoPoll } from './contracts'
import { promptTemplate, referencePrompt } from './prompt'
import { checkReferenceImages } from './referenceImage'
import { downloadAudio, downloadImage, downloadSubtitles, downloadVideo, SubmissionLimited, TransientReadError } from './transport'

export interface MediaServiceConfig {
  url: string
  /** A service token, or a signed-in 唐伯虎 account's device token read when each request is sent. */
  token: string | (() => string)
}

const failure = z.object({ error: z.object({
  kind: z.enum(['failed', 'limited', 'transient']), message: z.string().max(500),
  uncertain: z.boolean().optional(), retryAfterMs: z.number().optional(), code: z.string().max(60).optional(),
  detail: z.string().max(4000).optional(),
}) })
const word = { begin: z.number(), end: z.number(), text: z.string() }
const transcript = z.object({ speechSeconds: z.number(), sentences: z.object({ ...word, speaker: z.number().optional(), words: z.object(word).array() }).array() })
const line = z.union([failure, transcript, z.object({ phase: z.string() }), z.object({ id: z.string().min(1).max(220) }), z.object({ mime: z.string(), data: z.string() }),
  z.object({ url: z.string().url(), subtitlesUrl: z.string().url().optional() })])
const capabilities = z.object({ image: z.boolean(), video: z.boolean(), audio: z.boolean().optional(), transcript: z.boolean().optional(), references: z.boolean(),
  referenceVideo: z.object({ minPixels: z.number(), maxPixels: z.number() }).optional(), models: z.string().array().optional(),
  prices: z.record(z.string(), z.record(z.string(), z.number())).optional(),
  /** template: the service names each mentioned reference the model's way. */
  prompts: z.literal('template').optional().catch(undefined) })

function fail(value: z.infer<typeof failure>): never {
  const { kind, message, uncertain, retryAfterMs = 0, detail } = value.error
  const headers = new Headers({ 'retry-after': String(Math.ceil(retryAfterMs / 1000)) })
  if (kind === 'limited') throw new SubmissionLimited(new Response(null, { headers }))
  if (kind === 'transient') throw new TransientReadError(message, new Response(null, { headers }))
  throw new MediaError(message, uncertain, detail)
}

/** The access token must not cross a public network in clear text. */
export function serviceAddress(raw: string) {
  const url = URL.canParse(raw) ? new URL(raw) : null
  const local = url && (/^(localhost|127\.0\.0\.1|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/.test(url.hostname))
  if (!url || url.username || url.password || url.search || url.hash || !(url.protocol === 'https:' || (url.protocol === 'http:' && local)))
    throw Error('生成服务地址需使用 https，本机和内网可用 http')
  return url.href.replace(/\/+$/, '')
}

/** Calls the generation service, which owns every provider key. Jobs, files and recovery stay on this host. */
export class RemoteMediaProvider implements GenerationProvider {
  readonly checkVideoReferences = checkReferenceImages
  readonly url: string
  connected = false
  onChange?: () => void
  private caps: MediaCapabilities = { image: false, video: false, references: false }
  private templates = false
  private checked = 0
  private pending?: Promise<void>
  /** account: paid by the signed-in 唐伯虎 account's media credits, so a missing sign-in says so. */
  constructor(private config: MediaServiceConfig, private request: typeof fetch = fetch, readonly account = false) { this.url = serviceAddress(config.url) }

  private token() { return typeof this.config.token === 'function' ? this.config.token() : this.config.token }
  private send(path: string, init: RequestInit = {}) {
    const token = this.token()
    return this.request(this.url + path, { ...init, redirect: 'error', headers: token ? { Authorization: 'Bearer ' + token } : {} })
  }
  capabilities() {
    if (Date.now() - this.checked > 60_000) void this.refresh().catch(() => {})
    return this.caps
  }
  /** Before a job is admitted, so a service that has just come back is noticed. */
  async ready() {
    if (!this.connected || Date.now() - this.checked > 60_000) await this.refresh()
  }
  refresh() {
    return this.pending ??= this.load().finally(() => { this.pending = undefined })
  }
  private async load() {
    const before = JSON.stringify([this.connected, this.caps])
    try {
      if (this.account && !this.token()) throw new MediaError('登录唐伯虎账号后即可用媒体积分生图、生视频')
      const res = await this.send('/v1/capabilities', { signal: AbortSignal.timeout(8000) })
      if (res.status === 401) throw new MediaError(this.account ? '唐伯虎账号登录已失效，请重新登录' : '生成服务访问令牌无效')
      if (!res.ok) throw Error()
      const { prompts, ...caps } = capabilities.parse(await res.json())
      this.caps = caps
      this.templates = prompts === 'template'
      this.connected = true
    } catch (error) {
      this.connected = false
      this.caps = { image: false, video: false, references: false }
      throw error instanceof MediaError ? error : new MediaError('无法连接生成服务，请稍后重试')
    } finally {
      this.checked = Date.now()
      if (before !== JSON.stringify([this.connected, this.caps])) this.onChange?.()
    }
  }

  /** An older service only takes the prompt as the model should read it. */
  private prompt(prompt: string, refs: MediaReference[], frames = false) {
    return this.templates ? promptTemplate(prompt, refs) : { prompt: referencePrompt(prompt, refs, frames) }
  }
  private async generate(path: string, request: object, refs: Pick<MediaReference, 'path' | 'mime'>[], progress: (phase: string) => void = () => {}) {
    const form = new FormData()
    form.set('request', JSON.stringify(request))
    for (const ref of refs) form.append('reference', await openAsBlob(ref.path, { type: ref.mime }), basename(ref.path))
    // From here on the service may have been billed. An unknown outcome is never sent again.
    const lost = () => new MediaError('与生成服务的连接中断，未确认结果，未重复提交', true)
    let res: Response
    try { res = await this.send(path, { method: 'POST', body: form, signal: AbortSignal.timeout(40 * 60_000) }) }
    catch (error) {
      if ((error as { cause?: { code?: string } }).cause?.code === 'ECONNREFUSED') throw new MediaError('无法连接生成服务，未提交')
      throw lost()
    }
    if (!res.ok) {
      const parsed = failure.safeParse(await res.json().catch(() => null))
      if (parsed.success) fail(parsed.data)
      throw new MediaError('生成服务返回 HTTP ' + res.status + '，未自动重新提交', res.status >= 500)
    }
    let rest = ''
    const parts: string[] = []
    const decoder = new TextDecoder()
    let size = 0
    const read = (text: string) => {
      if (!text.trim()) return
      let parsed
      try { parsed = line.safeParse(JSON.parse(text)) } catch { throw lost() }
      if (!parsed.success) throw new MediaError('生成服务响应格式无效', true)
      if ('error' in parsed.data) fail(parsed.data)
      if ('phase' in parsed.data) { progress(parsed.data.phase); return }
      return parsed.data
    }
    try {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        if ((size += chunk.length) > 96 * 1024 * 1024) throw new MediaError('生成服务响应超过大小限制', true)
        const text = decoder.decode(chunk, { stream: true })
        if (!text.includes('\n')) { parts.push(text); continue }
        const lines = (parts.splice(0).join('') + text).split('\n')
        rest = lines.pop()!
        if (rest) parts.push(rest)
        for (const item of lines) { const result = read(item); if (result) return result }
      }
    } catch (error) { throw error instanceof MediaError ? error : lost() }
    throw lost()
  }
  async image(input: ImageInput, refs: MediaReference[]) {
    const { model, aspectRatio, imageSize, quality, thinking, search } = input
    const result = await this.generate('/v1/images', { ...this.prompt(input.prompt, refs), model, aspectRatio, imageSize, quality, thinking: thinking || undefined, search: search || undefined }, refs)
    if ('url' in result) return this.downloadImage(result.url)
    if (!('data' in result) || !['image/png', 'image/jpeg', 'image/webp'].includes(result.mime)) throw new MediaError('生图响应格式无效', true)
    return { data: Buffer.from(result.data, 'base64'), mime: result.mime }
  }
  async video(input: VideoInput, refs: MediaReference[], progress: (phase: string) => void) {
    // Options are sent only when set, so an older service still accepts ordinary requests.
    const { model, aspectRatio, resolution, durationSeconds, generateAudio, returnLastFrame } = input
    const frames = input.mode === 'frames'
    const result = await this.generate('/v1/videos', { ...this.prompt(input.prompt, refs, frames), model, aspectRatio, resolution,
      durationSeconds, generateAudio, frames: frames || undefined, returnLastFrame: returnLastFrame || undefined }, refs, progress)
    if (!('id' in result)) throw new MediaError('视频提交响应无效；请勿重复提交', true)
    return result.id
  }
  async audio(input: AudioInput, refs: MediaReference[], progress: (phase: string) => void) {
    const { speechRate, loudness, pitch, subtitles, outputPath } = input
    const result = await this.generate('/v1/audio', { ...this.prompt(input.prompt, refs), format: outputPath.toLowerCase().endsWith('.wav') ? 'wav' : 'mp3',
      speechRate, loudness, pitch, subtitles: subtitles || undefined }, refs, progress)
    if (!('url' in result)) throw new MediaError('音频响应格式无效', true)
    progress('正在下载音频')
    return {
      data: await downloadAudio(result.url, this.request),
      subtitles: result.subtitlesUrl ? await downloadSubtitles(result.subtitlesUrl, this.request).catch(() => undefined) : undefined,
    }
  }
  async transcribe(recording: string, input: { seconds: number; speakers: boolean }, progress: (phase: string) => void): Promise<Transcript> {
    const result = await this.generate('/v1/transcripts', input, [{ path: recording, mime: 'audio/mp4' }], progress)
    if (!('sentences' in result)) throw new MediaError('转写响应格式无效', true)
    return result
  }
  /** Service IDs name their gateway. Tasks submitted before the switch only have it in the job record. */
  async poll(id: string, channel: Channel = 'ppio', signal?: AbortSignal): Promise<VideoPoll> {
    const task = /^(ppio|novita|volcengine|pixverse):/.test(id) ? id : channel + ':' + id
    const timeout = AbortSignal.timeout(75_000)
    let res: Response, value: unknown
    try {
      res = await this.send('/v1/videos/' + encodeURIComponent(task), { signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
      value = await res.json()
    } catch { throw new TransientReadError('查询任务时连接中断或超时') }
    if (!res.ok) {
      const parsed = failure.safeParse(value)
      if (parsed.success) fail(parsed.data)
      throw new TransientReadError('查询服务暂时不可用')
    }
    const state = z.object({ state: z.enum(['running', 'succeeded', 'failed']), url: z.string().optional(),
      lastFrameUrl: z.string().optional(), reason: z.string().max(200).optional(), detail: z.string().max(4000).optional() }).safeParse(value)
    if (!state.success) throw new MediaError('视频任务状态响应无效')
    return state.data
  }
  download(url: string, signal?: AbortSignal) { return downloadVideo(url, this.request, signal) }
  downloadImage(url: string, signal?: AbortSignal) { return downloadImage(url, this.request, signal) }
}
