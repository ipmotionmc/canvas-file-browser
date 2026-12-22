import { app, nativeImage } from 'electron'
import { join } from 'node:path'
import { promises as fs } from 'node:fs'
import { sips, thumbnailCache } from './thumbnailCache'

// macOS / Windows 走系统缩略图（QuickLook / Shell），图片视频都能出；其他平台只处理图片，视频交给渲染进程兜底。
// TODO: 按设计挪到 utility process，换 sharp + ffmpeg

const QL_MAX = 1024          // QuickLook 超过这个尺寸会退化成通用图标

export const thumbnail = thumbnailCache(() => join(app.getPath('userData'), 'thumbs'), async (path, file, size, fileType) => {
  let img: Electron.NativeImage | null = null
  const sys = process.platform === 'darwin' || process.platform === 'win32'
  // macOS 大图优先在独立进程缩放，避免在 Electron 主线程同步解码。
  const decodeFirst = fileType === 'image' && (size > QL_MAX || !sys)
  try {
    if (decodeFirst && process.platform === 'darwin' && await sips(path, file, size))
      return fs.readFile(file)
    if (decodeFirst) img = decodeImage(path, size)
    if ((!img || img.isEmpty()) && sys) {
      const s = Math.min(size, QL_MAX)
      img = await nativeImage.createThumbnailFromPath(path, { width: s, height: s })
    }
  } catch { img = null }
  if (!img || img.isEmpty()) return null
  const buf = img.toJPEG(82)
  fs.writeFile(file, buf).catch(() => {})
  return buf
})

function decodeImage(path: string, size: number): Electron.NativeImage | null {
  const full = nativeImage.createFromPath(path)
  if (full.isEmpty()) return null
  const { width, height } = full.getSize()
  if (Math.max(width, height) <= size) return full
  return full.resize(width >= height ? { width: size, quality: 'good' } : { height: size, quality: 'good' })
}
