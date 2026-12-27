import type { PastedImage } from '@core/agent'

type Clipboard = Pick<DataTransfer, 'files' | 'getData'>

/** Claude takes at most 5 MB a picture. A larger screenshot is sent as a JPEG of the same size instead. */
const MAX_PLAIN = 3.5 * 1024 * 1024

/**
 * The pictures a paste should attach, or none when it should paste as text.
 * Copied files (from Finder) are always pictures. A bitmap that comes with words, like cells copied from a
 * spreadsheet, pastes the words; one that comes with only an address, like an image copied from a page, is the picture.
 */
export function clipboardImages(clipboard: Clipboard, filePath: (file: File) => string): File[] {
  const images = Array.from(clipboard.files ?? []).filter(file => file.type.startsWith('image/'))
  if (!images.length) return []
  if (images.some(file => filePath(file))) return images
  const text = clipboard.getData('text/plain').trim()
  return !text || /^https?:\/\/\S+$/i.test(text) ? images : []
}

const base64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(String(reader.result).slice(String(reader.result).indexOf(',') + 1))
  reader.onerror = () => reject(reader.error)
  reader.readAsDataURL(blob)
})

async function smaller(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file)
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    const context = canvas.getContext('2d')!
    context.fillStyle = '#fff'
    context.fillRect(0, 0, bitmap.width, bitmap.height)
    context.drawImage(bitmap, 0, 0)
    return await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 })
  } finally { bitmap.close() }
}

/** What the main process needs to keep each picture: the file's own place when it has one, and its bytes. */
export async function pastedImages(files: File[], filePath: (file: File) => string): Promise<PastedImage[]> {
  return Promise.all(files.map(async file => {
    const path = filePath(file)
    const big = !path && file.size > MAX_PLAIN && file.type !== 'image/gif'
    const blob = big ? await smaller(file).catch(() => file) : file
    return { data: await base64(blob), name: path ? file.name : undefined, ...(path ? { path } : {}) }
  }))
}
