import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { MediaError, outputTarget, scopedFile, within } from './files'
import { binary, inputPolicy, runBinary } from './ffmpeg'
import { buildTimeline, fps, type AssemblyPlan, type InputInfo } from './assemblyPlan'

export interface AssemblyResult {
  checked: boolean
  clips: number
  durationSeconds: number
  width: number
  height: number
  outputPath?: string
}
interface Stream {
  codec_type: string
  codec_name: string
  width?: number
  height?: number
  duration?: string
  nb_frames?: string
}
async function inspect(probe: string, path: string, signal: AbortSignal) {
  const text = await runBinary(
    probe,
    [
      '-v',
      'error',
      ...inputPolicy,
      '-show_entries',
      'stream=codec_type,codec_name,width,height,duration,nb_frames:format=duration',
      '-of',
      'json',
      path,
    ],
    signal,
    15000
  )
  const data = JSON.parse(text) as { streams: Stream[]; format: { duration?: string } }
  const video = data.streams.find((s) => s.codec_type === 'video')
  const audio = data.streams.find((s) => s.codec_type === 'audio')
  return { video, audio, duration: Number(video?.duration ?? data.format.duration) }
}
const reason = (e: unknown) => (e instanceof MediaError ? e.message : '文件不可用')

export async function assemble(
  root: string,
  plan: AssemblyPlan,
  signal: AbortSignal,
  report: (text: string) => void
): Promise<AssemblyResult> {
  signal.throwIfAborted()
  const [encoder, probe] = await Promise.all([binary('ffmpeg'), binary('ffprobe')])
  const files = new Map<string, string>()
  const info = new Map<string, InputInfo>()
  const errors: string[] = []
  const seconds = plan.clips.reduce((total, c) => total + c.durationSeconds, 0)
  if (seconds > 300) throw new MediaError('单次合成最多 300 秒')
  const check = async (name: string, role: 'video' | 'audio' | 'overlay', label: string) => {
    signal.throwIfAborted()
    try {
      const extension = {
        video: /\.(mp4|mov|webm)$/i,
        audio: /\.(mp3|wav|m4a|mp4|mov|webm)$/i,
        overlay: /\.png$/i,
      }
      if (!extension[role].test(name)) throw new MediaError('文件类型不支持')
      let item = info.get(name)
      if (!item) {
        const path = await scopedFile(root, name)
        const stat = await fs.stat(path)
        if (!stat.isFile() || !stat.size || stat.size > 1024 ** 3)
          throw new MediaError('需要不超过 1 GB 的本地文件')
        const { video, audio, duration } = await inspect(probe, path, signal)
        if (video && (video.width ?? 0) * (video.height ?? 0) > 16777216)
          throw new MediaError('素材分辨率过大')
        if (role === 'overlay' && video?.codec_name !== 'png') throw new MediaError('需要透明 PNG')
        item = { video: !!video, audio: !!audio, duration }
        files.set(name, path)
        info.set(name, item)
      }
      if (role === 'audio' ? !item.audio : !item.video)
        throw new MediaError(role === 'audio' ? '缺少音轨' : '缺少画面')
      return item
    } catch (error) {
      signal.throwIfAborted()
      errors.push(label + '「' + name.slice(0, 140) + '」' + reason(error))
    }
  }
  report('正在核对 ' + plan.clips.length + ' 个镜头')
  for (const [i, clip] of plan.clips.entries()) {
    const label = '第 ' + (i + 1) + ' 镜'
    const item = await check(clip.path, 'video', label)
    if (
      item &&
      (!Number.isFinite(item.duration) ||
        item.duration + 1 / fps < (clip.trimStart ?? 0) + clip.durationSeconds)
    )
      errors.push(label + '「' + clip.path + '」可用时长不足')
    const overlay = clip.overlay
    if (overlay) {
      if (overlay.startSeconds >= overlay.endSeconds || overlay.endSeconds > clip.durationSeconds)
        errors.push(label + '字幕时间超出镜头范围')
      await check(overlay.path, 'overlay', label + '字幕')
    }
  }
  const timeline = Math.round(seconds * fps) / fps
  for (const [i, track] of (plan.audio ?? []).entries()) {
    if (track.startSeconds >= timeline) errors.push('第 ' + (i + 1) + ' 条音轨起点超出成片')
    await check(track.path, 'audio', '音轨 ' + (i + 1))
  }
  if (errors.length) throw new MediaError(errors.join('\n').slice(0, 4000))
  const { filter, inputs, frames, durationSeconds, width, height } = buildTimeline(plan, info)
  const summary = { clips: plan.clips.length, durationSeconds, width, height }
  const target = await outputTarget(root, plan.outputPath, 'video', !plan.checkOnly)
  signal.throwIfAborted()
  if (plan.checkOnly) return { checked: true, ...summary }
  const parent = dirname(target)
  const temp = join(parent, '.assembly-' + randomUUID() + '.mp4')
  const args = [
    '-v',
    'error',
    '-nostdin',
    '-xerror',
    '-n',
    '-nostats',
    '-progress',
    'pipe:1',
    '-filter_complex_threads',
    '2',
    ...inputs.flatMap((p) => [...inputPolicy, '-threads', '1', '-i', files.get(p)!]),
    '-filter_complex',
    filter,
    '-map',
    '[film]',
    '-map',
    '[mix]',
    // Limit the muxer as well as each audio filter. Validation below rejects
    // a truncated file before it can be linked into the project.
    '-t',
    String(durationSeconds),
    '-fs',
    String(16 * 1024 * 1024 + Math.ceil(durationSeconds * 4 * 1024 * 1024)),
    '-r',
    String(fps),
    '-c:v',
    'libx264',
    '-crf',
    '17',
    '-preset',
    'medium',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-ar',
    '48000',
    '-ac',
    '2',
    '-b:a',
    '192k',
    '-movflags',
    '+faststart',
    temp,
  ]
  try {
    let last = -1
    report('正在合成 ' + summary.clips + ' 个镜头')
    await runBinary(encoder, args, signal, 600000, (seconds) => {
      const n = Math.min(99, Math.floor((seconds / durationSeconds) * 100))
      if (n > last) {
        last = n
        report('正在合成 · ' + n + '%')
      }
    })
    report('正在核对画面和音轨')
    const { video, audio, duration } = await inspect(probe, temp, signal)
    if (
      video?.codec_name !== 'h264' ||
      audio?.codec_name !== 'aac' ||
      video.width !== width ||
      video.height !== height ||
      Number(video.nb_frames) !== frames ||
      !(Math.abs(duration - durationSeconds) < 0.05) ||
      !(Math.abs(Number(audio.duration) - durationSeconds) < 0.05)
    )
      throw new MediaError('导出的画面、音轨或时长校验失败，未保存成片')
    if (!within(root, await fs.realpath(parent))) throw new MediaError('输出目录已改变')
    signal.throwIfAborted()
    await fs.link(temp, target).catch(() => {
      throw new MediaError('无法保存成片，请检查文件名和目录权限')
    })
    return { checked: false, ...summary, outputPath: relative(root, target) }
  } finally {
    await fs.unlink(temp).catch(() => {})
  }
}
