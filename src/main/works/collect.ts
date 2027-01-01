import { promises as fs } from 'node:fs'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import { seedSuffix } from '@core/seed'
import { scopedPath } from '../agents/files'

export class WorkError extends Error { constructor(message: string, readonly code?: string) { super(message) } }

export interface WorkFile { /** Below the work's address, with slashes. */ path: string; file: string; size: number }
export interface Collected { /** The page to open; empty shows the files themselves. */ entry: string; title: string; files: WorkFile[]; /** A page that was not built yet, so its files are shown in its place. */ sources?: boolean }

export const mostFiles = 2000
const page = /\.html?$/i
/** What a page can load. Other files that it only mentions stay on this computer. */
const asset = /\.(html?|css|m?js|json|webmanifest|wasm|svg|png|jpe?g|gif|webp|avif|bmp|ico|mp4|m4v|mov|webm|mp3|wav|m4a|aac|ogg|flac|vtt|woff2?|ttf|otf|glb|gltf|bin|hdr|ktx2|pdf|glsl|vert|frag|csv|geojson)$/i
const readable = /\.(html?|css|m?js|json|webmanifest|svg|gltf)$/i
const ignored = (name: string) => name.startsWith('.') || name === 'node_modules' || name === 'layout.json' || name.toLowerCase().endsWith(seedSuffix) || name === 'Thumbs.db'
const slashes = (path: string) => path.split(sep).join('/')

/** The files that make up a work: a folder, a page with what it loads, or one file. */
export async function collect(root: string, input: string): Promise<Collected> {
  const path = resolve(root, input), inside = relative(root, path)
  if (!await scopedPath(root, path) || inside.split(sep).some(part => part.startsWith('.'))) throw new WorkError('只能发布当前项目里的文件，隐藏文件除外')
  const stat = await fs.stat(path).catch(() => null)
  if (!stat) throw new WorkError('没有找到「' + basename(path) + '」')
  if (stat.isDirectory()) return folder(path)
  if (!stat.isFile()) throw new WorkError('只能发布文件或文件夹')
  if (page.test(path)) return pageWithFiles(root, path)
  return { entry: '', title: titleOf(path), files: [{ path: basename(path), file: path, size: stat.size }] }
}

const titleOf = (path: string) => [...basename(path).replace(/\.[^.]+$/, '')].slice(0, 100).join('') || '作品'
/** What the page calls itself. */
async function pageTitle(file: string, fallback: string) {
  const text = (await fs.readFile(file, 'utf8')).slice(0, 200_000)
  const title = /<title[^>]*>([^<]*)<\/title>/i.exec(text)?.[1].replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, name: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' })[name]!).replace(/\s+/g, ' ').trim()
  return title ? [...title].slice(0, 100).join('') : fallback
}

async function folder(root: string): Promise<Collected> {
  const files: WorkFile[] = [], waiting = [root]
  while (waiting.length) {
    const dir = waiting.pop()!
    for (const item of await fs.readdir(dir, { withFileTypes: true })) {
      // A link could lead out of the project.
      if (ignored(item.name) || item.isSymbolicLink()) continue
      const file = join(dir, item.name)
      if (item.isDirectory()) waiting.push(file)
      else if (item.isFile()) files.push({ path: slashes(relative(root, file)), file, size: (await fs.stat(file)).size })
      if (files.length > mostFiles) throw new WorkError(`这个文件夹超过 ${mostFiles} 个文件，请只发布成品所在的文件夹`)
    }
  }
  if (!files.length) throw new WorkError('这个文件夹里没有可以发布的文件')
  files.sort((a, b) => a.path.localeCompare(b.path, 'zh-CN', { numeric: true }))
  const top = files.filter(f => !f.path.includes('/') && page.test(f.path))
  const entry = top.find(f => /^index\.html?$/i.test(f.path)) ?? (top.length === 1 ? top[0] : undefined)
  const name = [...basename(root)].slice(0, 100).join('')
  if (!entry) return { entry: '', title: name, files }
  // The sources of a page that still has to be built show nothing in a browser, but someone may want to hand them over.
  if (files.some(f => f.path === 'package.json') && /<script[^>]+src=["'][^"']+\.(tsx?|jsx|vue|svelte)["']/i.test(await fs.readFile(entry.file, 'utf8')))
    return { entry: '', title: name, files, sources: true }
  return { entry: entry.path, title: await pageTitle(entry.file, name), files }
}

/** A page alone would be missing its pictures and scripts, so what it names and is there goes along. */
async function pageWithFiles(root: string, start: string): Promise<Collected> {
  const found = new Map<string, number>(), waiting = [start]
  const home = dirname(start)
  while (waiting.length) {
    const file = waiting.pop()!
    if (found.has(file)) continue
    const stat = await fs.stat(file)
    found.set(file, stat.size)
    if (found.size > mostFiles) throw new WorkError(`这个网页用到的文件超过 ${mostFiles} 个`)
    if (!readable.test(file) || stat.size > 20 << 20) continue
    const text = await fs.readFile(file, 'utf8')
    for (const name of named(text)) {
      // A script's paths are looked up from the page, a style sheet's and an import's from where they stand.
      const places = name.startsWith('/') ? [join(home, name)] : [...new Set([join(dirname(file), name), join(home, name)])]
      for (const path of places) {
        if (found.has(path) || !asset.test(path) || relative(root, path).split(sep).some(part => part.startsWith('.')) || !await scopedPath(root, path)) continue
        if ((await fs.lstat(path).catch(() => null))?.isFile()) { waiting.push(path); break }
      }
    }
  }
  // Files beside and above the page keep their places, so the address starts at the folder they share.
  let base = home
  for (const file of found.keys()) while (relative(base, file).startsWith('..')) base = dirname(base)
  const files = [...found].map(([file, size]) => ({ path: slashes(relative(base, file)), file, size })).sort((a, b) => a.path.localeCompare(b.path))
  return { entry: slashes(relative(base, start)), title: await pageTitle(start, titleOf(start)), files }
}

/** Everything in quotes or url() that ends like a file, without the addresses of other sites. */
export function named(text: string): string[] {
  const names = new Set<string>()
  const add = (raw: string) => {
    let name = raw.trim().replace(/[?#].*$/, '')
    if (!name || name.length > 500 || /^[a-z][a-z\d+.-]*:|^\/\/|[<>\n]/i.test(name) || !/\.[a-z\d]{1,12}$/i.test(name)) return
    try { name = decodeURI(name) } catch { /* A percent sign of its own. */ }
    names.add(name)
  }
  for (const m of text.matchAll(/"([^"\n]{1,600})"|'([^'\n]{1,600})'|`([^`\n$]{1,600})`|url\(\s*([^"')\s]{1,600})\s*\)|(?:src|href|poster)=([^"'\s>]{1,600})/gi)) {
    const value = m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5]
    add(value)
    // srcset: several, each with its size.
    if (value.includes(',') && !/^\s*data:/i.test(value)) for (const part of value.split(',')) add(part.trim().split(/\s+/)[0])
  }
  return [...names]
}
