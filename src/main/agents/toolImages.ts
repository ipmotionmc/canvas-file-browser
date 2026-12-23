import { promises as fs } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { TOOL_IMAGE_NAME, type ToolImage } from '@core/agent'
import { atomicFile, projectDir } from '../projectStorage'

const MAX_BYTES = 10 * 1024 * 1024
export const MAX_IMAGES = 12

/** Screenshots in a tool result: MCP, Claude and Responses-style blocks, including one nested MCP result. */
export function toolImages(result: unknown): ToolImage[] {
  const found: ToolImage[] = []
  const add = (data: unknown) => { if (typeof data === 'string' && data && found.length < MAX_IMAGES) found.push({ data }) }
  function inspect(content: unknown, depth: number) {
    if (depth > 4 || !Array.isArray(content)) return
    for (const item of content) {
      if (!item || typeof item !== 'object') continue
      if (item.type === 'image') add(item.data ?? (item.source?.type === 'base64' ? item.source.data : undefined))
      else if (item.type === 'input_image' || item.type === 'inputImage') {
        // Only embedded data. A remote address is never fetched on the agent's behalf.
        add(String(item.image_url ?? item.imageUrl ?? '').match(/^data:image\/[\w.+-]+;base64,(.+)$/s)?.[1])
      } else if (item.type === 'text' && typeof item.text === 'string' && item.text.trimStart().startsWith('{') && item.text.includes('"content"')) {
        try { inspect(JSON.parse(item.text).content, depth + 1) } catch { /* Plain tool output. */ }
      }
    }
  }
  inspect(Array.isArray(result) ? result : (result as { content?: unknown } | null | undefined)?.content, 0)
  return found
}

// Trust the bytes, not the declared type. SVG and anything else active is never stored.
function imageType(data: Buffer) {
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png'
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'jpg'
  if (/^GIF8[79]a/.test(data.toString('latin1', 0, 6))) return 'gif'
  if (data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') return 'webp'
}

/** Keep the picture as the agent saw it, beside the session. Transcripts only hold the content hash. */
export async function saveToolImage(root: string, cwd: string, image: ToolImage): Promise<string | undefined> {
  let data: Buffer
  if ('path' in image) {
    const path = resolve(cwd, image.path)
    const stat = await fs.stat(path)
    if (!stat.isFile() || stat.size > MAX_BYTES) return
    data = await fs.readFile(path)
  } else {
    if (image.data.length > MAX_BYTES * 1.4) return
    data = Buffer.from(image.data, 'base64')
  }
  const type = imageType(data)
  if (!type || data.length > MAX_BYTES) return
  const name = createHash('sha256').update(data).digest('hex') + '.' + type
  await atomicFile(join(await projectDir(root, 'images', true), name), data, true)
    .catch(error => { if (error.code !== 'EEXIST') throw error })
  return name
}

export async function toolImageFile(root: string, name: string) {
  if (!TOOL_IMAGE_NAME.test(name)) throw Error('图片编号无效')
  const path = join(await projectDir(root, 'images'), name)
  const stat = await fs.lstat(path)
  if (!stat.isFile()) throw Error('图片不可用')
  const type = name.slice(name.lastIndexOf('.') + 1)
  return { path, size: stat.size, type: 'image/' + (type === 'jpg' ? 'jpeg' : type) }
}
