import { promises as fs } from 'node:fs'
import { basename, extname, join } from 'node:path'
import type { AgentReference, PastedImage } from '@core/agent'
import { freeName } from '../localSource'
import { pathWithin } from '../pathWithin'

export const MAX_PASTED = 12
const MAX_BYTES = 12 * 1024 * 1024
/** Images from outside the working folder are copied here, as the + menu's 添加图片 already does. */
export const ATTACHMENTS = 'attachments'
const IMAGE_EXT = ['.png', '.jpg', '.jpeg', '.webp', '.gif']

/** What the bytes are, whatever the name says. Only formats both agents read. */
export function imageType(bytes: Uint8Array): '.png' | '.jpg' | '.gif' | '.webp' | undefined {
  const at = (offset: number, ...values: number[]) => values.every((v, i) => bytes[offset + i] === v)
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return '.png'
  if (at(0, 0xff, 0xd8, 0xff)) return '.jpg'
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return '.gif'
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return '.webp'
}

const two = (n: number) => String(n).padStart(2, '0')
/** 截图 2026-12-27 14.03.png: a name that says what it is and when, in the order Finder sorts it. */
export function screenshotName(now: Date, ext: string) {
  return `截图 ${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}.${two(now.getMinutes())}${ext}`
}

/** A copied file keeps its own name. A picture copied from a page or a screenshot has none worth keeping. */
function pastedName(name: unknown, ext: string, now: Date) {
  const own = typeof name === 'string' ? basename(name.replace(/\\/g, '/')).trim() : ''
  const stem = own.slice(0, own.length - extname(own).length).replace(/[\x00-\x1f:*?"<>|]/g, '_').slice(0, 100)
  if (!stem || stem.startsWith('.') || /^(image|img|clipboard|untitled|pasted|blob)(\s*\d*)$/i.test(stem)) return screenshotName(now, ext)
  return stem + ext
}

/** The folder a draft belongs to: inside the open project, or one of the conversations' own folders. */
export async function agentDirectory(cwd: unknown, root: string | null, sessionFolders: string[]) {
  if (typeof cwd !== 'string' || !cwd) throw new Error('工作目录无效')
  const canonical = await fs.realpath(cwd)
  if (!root || (!pathWithin(await fs.realpath(root), canonical) && !sessionFolders.includes(canonical))) throw new Error('工作目录无效')
  return canonical
}

/**
 * Pictures pasted into the composer, as files the agents can open. An image already in the working folder is
 * used where it is; anything else is written under attachments/, never over an existing file.
 */
export async function savePastedImages(cwd: string, images: PastedImage[], now = new Date()): Promise<AgentReference[]> {
  if (!Array.isArray(images) || !images.length) return []
  if (images.length > MAX_PASTED) throw new Error(`一次最多粘贴 ${MAX_PASTED} 张图片`)
  const planned: ({ path: string } | { bytes: Buffer; name: string })[] = []
  for (const image of images) {
    const inPlace = typeof image?.path === 'string' && image.path ? await fs.realpath(image.path).catch(() => '') : ''
    if (inPlace && pathWithin(cwd, inPlace) && IMAGE_EXT.includes(extname(inPlace).toLowerCase()) && (await fs.stat(inPlace)).isFile()) {
      planned.push({ path: inPlace })
      continue
    }
    const bytes = Buffer.from(typeof image?.data === 'string' ? image.data : '', 'base64')
    if (bytes.length > MAX_BYTES) throw new Error('请粘贴 12 MB 以内的图片')
    const ext = imageType(bytes)
    if (!ext) throw new Error('只能粘贴 PNG、JPEG、GIF 或 WebP 图片')
    planned.push({ bytes, name: pastedName(image.name, ext, now) })
  }
  const result: AgentReference[] = []
  const folder = join(cwd, ATTACHMENTS)
  for (const item of planned) {
    if ('path' in item) { result.push({ path: item.path, name: basename(item.path), kind: 'file' }); continue }
    await fs.mkdir(folder, { recursive: true })
    for (;;) {
      const path = await freeName(folder, item.name)
      try { await fs.writeFile(path, item.bytes, { flag: 'wx' }) }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue; throw error }
      result.push({ path, name: basename(path), kind: 'file' })
      break
    }
  }
  return result
}
