import { Hash } from 'fast-sha256'
import type { ReplayBundle, ReplayResource } from '@core/operations'
import { mediaPath } from '@core/replay/limits'
import { playbackBase } from './config'

export interface ReplayMedia {
  url(resource: ReplayResource): string
  originalUrl?(resource: ReplayResource): string
  save(bundle: ReplayBundle): Promise<boolean>
}

async function streamChecked(
  resource: ReplayResource,
  stream: ReadableStream<Uint8Array>,
  output?: FileSystemWritableFileStream,
  signal?: AbortSignal
) {
  const hash = new Hash()
  const reader = stream.getReader()
  let size = 0
  try {
    for (;;) {
      signal?.throwIfAborted()
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > resource.size) throw Error('回放素材大小异常')
      hash.update(value)
      if (output) await output.write(value as Uint8Array<ArrayBuffer>)
    }
    const digest = Array.from(hash.digest(), (b) => b.toString(16).padStart(2, '0')).join('')
    if (size !== resource.size || digest !== resource.sha256)
      throw Error('回放素材校验失败 ' + mediaPath(resource))
    await output?.close()
  } catch (error) {
    await reader.cancel().catch(() => {})
    await output?.abort().catch(() => {})
    throw error
  } finally {
    reader.releaseLock()
  }
}

// The browser can read only the supplied files or our own static media path.
// Never interpret a URL, directory traversal, or filename in a recording.
export function browserMedia(files?: Map<string, File>, signal?: AbortSignal) {
  const url = (r: ReplayResource) => import.meta.env.BASE_URL + mediaPath(r)
  function file(r: ReplayResource) {
    const f = files!.get(mediaPath(r))
    if (!f || f.size !== r.size) throw Error('缺失或不完整的回放素材 ' + mediaPath(r))
    return f
  }
  return {
    // Static showcases are verified on build. Imported directories are checked locally.
    async verify(r: ReplayResource) {
      if (files) await streamChecked(r, file(r).stream(), undefined, signal)
    },
    url: (r: ReplayResource) =>
      files ? URL.createObjectURL(file(r).slice(0, r.size, r.mime)) : playbackBase + mediaPath(r),
    originalUrl: files ? undefined : url,
    async save(bundle: ReplayBundle) {
      const picker = (
        window as Window & {
          showDirectoryPicker?: (opts: { mode: string }) => Promise<FileSystemDirectoryHandle>
        }
      ).showDirectoryPicker
      if (!picker) throw Error('此回放含独立素材，请使用支持文件夹写入的桌面浏览器导出')
      const root = await picker.call(window, { mode: 'readwrite' })
      const destination = await root.getDirectoryHandle('创作回放-' + crypto.randomUUID(), { create: true })
      const assets = await destination.getDirectoryHandle('replay-media', { create: true })
      for (const r of Object.values(bundle.resources)) {
        if (r.encoding !== 'external') continue
        const response = files ? null : await fetch(url(r))
        if (response && !response.ok) throw Error('素材下载失败')
        const stream = files ? file(r).stream() : response?.body
        if (!stream) throw Error('素材不可读取')
        const output = await assets.getFileHandle(mediaPath(r).split('/')[1], { create: true })
        await streamChecked(r, stream, await output.createWritable())
      }
      const manifest = await destination.getFileHandle('project.canvas-replay.json', { create: true })
      const writer = await manifest.createWritable()
      await writer.write(JSON.stringify(bundle))
      await writer.close()
      return true
    },
  }
}
