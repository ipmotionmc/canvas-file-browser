import { promises as fs } from 'node:fs'
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { videoSizeIssue, type VideoPixelRange } from '@core/referenceVideo'
import type { MediaReference } from './contracts'

export class MediaError extends Error {
  constructor(message:string,readonly uncertain=false) {super(message)}
}
const mimeTypes: Record<string, string> = { '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.webp':'image/webp', '.mp4':'video/mp4', '.mov':'video/quicktime', '.webm':'video/webm', '.mp3':'audio/mpeg', '.wav':'audio/wav', '.m4a':'audio/mp4' }
export function within(root: string, path: string) { const rel = relative(root, path); return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)) }
export async function scopedFile(root: string, input: string) {
  if (isAbsolute(input) || input.includes('\0') || /^[a-z]+:/i.test(input)) throw new MediaError('请使用会话目录内的相对路径')
  const path = resolve(root, input)
  if (!within(root, path)) throw new MediaError('路径不能超出会话目录')
  const real = await fs.realpath(path).catch(() => { throw new MediaError('参考文件不存在：' + input) })
  if (!within(root, real)) throw new MediaError('参考文件链接不能指向会话目录外')
  return real
}
/** Quotes support spaces. Bare paths stop at prose punctuation, preserving encounter order. */
export function promptPaths(prompt: string): string[] {
  const found: string[] = []
  const token = /@「([^」\n]+)」|`([^`\n]+)`|"([^"\n]+)"|'([^'\n]+)'|([^\s「」`"'，。；：！？、（）()<>\[\]{}]+?\.(?:png|jpe?g|webp|mp4|mov|webm|mp3|wav|m4a))(?![a-zA-Z0-9_\/-]|\.[a-zA-Z0-9])/gi
  for (const match of prompt.matchAll(token)) {
    // A plain @filename may follow Chinese prose without a separating space.
    const bare = match[5]
    if (bare && /^(?:https?:|data:)/i.test(bare)) continue
    const candidate = (match[1] ?? match[2] ?? match[3] ?? match[4] ?? bare.slice(bare.lastIndexOf('@') + 1)).trim()
    if (mimeTypes[extname(candidate).toLowerCase()] && !/^(?:https?:|data:)/i.test(candidate)) found.push(candidate)
  }
  return [...new Set(found)]
}
async function probe(path: string, kind: 'video' | 'audio'): Promise<Pick<MediaReference, 'duration' | 'width' | 'height'>> {
  let binary = process.env.CANVAS_MEDIA_FFPROBE
  if (binary && !isAbsolute(binary)) throw new MediaError('CANVAS_MEDIA_FFPROBE 必须是 ffprobe 的绝对路径')
  if (!binary) {
    for (const candidate of ['/opt/homebrew/bin/ffprobe','/usr/local/bin/ffprobe','/usr/bin/ffprobe']) {
      if (await fs.access(candidate).then(()=>true,()=>false)) {binary=candidate;break}
    }
  }
  binary ??= 'ffprobe'
  // V:0 excludes album art. Read duration and video geometry in one bounded probe.
  const args = [
    '-v', 'error', '-protocol_whitelist', 'file',
    '-format_whitelist', 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,mp3,wav',
    '-select_streams', kind === 'video' ? 'V:0' : 'a:0',
    '-show_entries', 'format=duration:stream=width,height', '-of', 'json', path,
  ]
  const options = { timeout: 15000, maxBuffer: 4096, env: { PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin' } }
  return new Promise((done, reject) => {
    execFile(binary, args, options, (error, out) => {
      try {
        if (error) throw error
        const data = JSON.parse(out)
        const duration = Number(data.format?.duration)
        if (!Number.isFinite(duration) || duration <= 0) throw new Error()
        if (kind === 'audio') return done({ duration })
        const { width, height } = data.streams[0]
        if (![width, height].every((n) => Number.isInteger(n) && n > 0)) throw new Error()
        done({ duration, width, height })
      } catch {
        reject(new MediaError('无法读取参考音视频的时长或尺寸，请安装 ffprobe 并检查文件'))
      }
    })
  })
}
export async function referencesFor(root: string, prompt: string, explicit: string[] = []): Promise<MediaReference[]> {
  const result: MediaReference[] = []
  for (const input of [...new Set([...promptPaths(prompt), ...explicit])]) {
    const path = await scopedFile(root, input)
    if (result.some(item => item.path === path)) continue
    const mime = mimeTypes[extname(path).toLowerCase()]
    const stat = await fs.stat(path)
    if (!mime || !stat.isFile() || stat.size <= 0 || stat.size > 100 * 1024 * 1024) throw new MediaError('参考素材格式或大小无效：' + input)
    const kind = mime.split('/')[0] as MediaReference['kind']
    result.push({ path, relativePath:relative(root,path), mime, kind, bytes:stat.size, ...(kind !== 'image' ? await probe(path, kind) : {}) })
  }
  if (result.length > 15 || result.reduce((n, r) => n + r.bytes, 0) > 150 * 1024 * 1024) throw new MediaError('参考素材过多或总大小超过 150 MB')
  return result
}
export function validateReferences(kind: 'image' | 'video', refs: MediaReference[], mode?: string, pixels?: VideoPixelRange) {
  const images = refs.filter(r => r.kind === 'image'), videos = refs.filter(r => r.kind === 'video'), audio = refs.filter(r => r.kind === 'audio')
  if (kind === 'image' && (images.length !== refs.length || images.length > 4 || refs.reduce((n,r) => n+r.bytes,0) > 30*1024*1024)) throw new MediaError('生图最多引用 4 张图片，合计不超过 30 MB')
  if (kind !== 'video') return
  if (mode === 'text' && refs.length) throw new MediaError('文生视频不接受参考素材，请改用 reference 模式')
  if (mode === 'reference' && !images.length && !videos.length) throw new MediaError('参考模式至少需要一张图片或一个视频，不能只有音频')
  if (images.length > 9 || videos.length > 3 || audio.length > 3) throw new MediaError('视频最多引用 9 张图片、3 个视频、3 个音频')
  if (videos.some(r => r.duration! < 2 || r.duration! > 15.2) || videos.reduce((n,r) => n + r.duration!,0) > 15.2) throw new MediaError('参考视频每段需为 2–15 秒，总时长不超过 15 秒')
  if (pixels) {
    for (const ref of videos) {
      const issue = videoSizeIssue(ref.relativePath, ref.width!, ref.height!, pixels)
      if (issue) throw new MediaError(issue + '未提交生成任务。')
    }
  }
  if (audio.some(r => r.duration! < 1.8 || r.duration! > 15.2)) throw new MediaError('参考音频需为 2–15 秒')
}
export async function outputTarget(root: string, input: string, kind: 'image' | 'video', createParent = true): Promise<string> {
  if (isAbsolute(input) || !within(root, resolve(root,input))) throw new MediaError('输出文件必须位于会话目录内')
  if (!(kind === 'video' ? /\.mp4$/i : /\.(png|jpe?g|webp)$/i).test(input)) throw new MediaError('视频输出使用 .mp4，图片输出使用 .png、.jpg 或 .webp')
  const target = resolve(root,input), parent = dirname(target)
  // Walk existing ancestors before creating directories; never follow an escaping symlink.
  let existing = parent
  while (true) {
    try { if (!within(root, await fs.realpath(existing))) throw new MediaError('输出目录链接不能超出会话目录'); break }
    catch (error) { if (error instanceof MediaError) throw error; const next = dirname(existing); if (next === existing) throw new MediaError('输出目录不可用'); existing = next }
  }
  if (createParent) {
    await fs.mkdir(parent,{recursive:true})
    if (!within(root, await fs.realpath(parent))) throw new MediaError('输出目录已改变')
  }
  if (await fs.lstat(target).then(() => true, () => false)) throw new MediaError('输出文件已存在，请使用新的文件名')
  return target
}
export async function writeExclusive(root: string, target: string, data: Uint8Array) {
  if (!within(root, await fs.realpath(dirname(target)))) throw new MediaError('输出目录已改变')
  const temp = resolve(dirname(target),'.media-' + randomUUID() + '.tmp')
  try { await fs.writeFile(temp,data,{flag:'wx',mode:0o600}); await fs.link(temp,target) }
  catch { throw new MediaError('无法保存生成结果，目标可能已存在或目录不可写') }
  finally { await fs.unlink(temp).catch(() => {}) }
}
