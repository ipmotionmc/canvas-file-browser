/**
 * The editor keeps its work in a folder it was given. Here that folder is the opened *.cut:
 *   project.json, media-links.json, thumbnail.jpg, 成片/*, media/<id>.json with the path of the original.
 * Everything else it writes can be made again and stays in memory. A timeline.json is from the plugin before this one.
 */
declare const bohu: any
declare const BohuFile: any
export const PROJECT = 'main'
export const mediaSources = new Map<string, { path: string; size?: number; mtime?: number }>()
export const projectFile = (path: string, mtime?: number, size?: number) => new BohuFile({ path, url: bohu.url(path), name: path.split('/').at(-1)!.replace(/^project:/, ''), mtime, size })

type File_ = { data: Blob; handle?: any; mtime: number }
type Folder = Map<string, File_ | Folder>
const root: Folder = new Map()
const missing = (name: string) => new DOMException(name + ' 不存在', 'NotFoundError')

/** Where a file of the editor lives in the project, or nothing when it is only a cache. */
function placeOf(path: string[]): string | undefined {
  const [area, id, ...rest] = path, name = rest.join('/')
  if (name.endsWith('.tmp')) return
  if (area === 'projects' && id === PROJECT) return rest[0] === 'exports' ? ['成片', ...rest.slice(1)].join('/') : rest.length === 1 && /^(project|media-links|animation-presets)\.json$|^thumbnail\.jpg$/.test(name) ? name : undefined
  if (area === 'media' && name === 'metadata.json') return 'media/' + id + '.json'
}
let known = ''
let tail: Promise<unknown> = Promise.resolve()
const queued = <T>(work: () => Promise<T>) => { const run = tail.then(work, work); tail = run.catch(() => {}); return run }
export const idle = () => tail
export const lastProject = () => known
async function keep(path: string[], data: Blob | null) {
  const place = placeOf(path)
  if (!place) return
  return queued(async () => {
    if (!data) return bohu.files.remove(place).catch(() => {})
    if (place.startsWith('media/')) {
      const value = JSON.parse(await data.text()), source = mediaSources.get(value.id)
      return bohu.files.write(place, JSON.stringify({ source: source?.path, ...value }, null, 1))
    }
    if (place === 'project.json') { const text = await data.text(); await bohu.files.write(place, text); known = text; return }
    return bohu.save(place, data)
  })
}

class Handle {
  constructor(readonly kind: 'file' | 'directory', readonly path: string[]) {}
  get name() { return this.path.at(-1) ?? 'cut' }
  async isSameEntry(other: Handle) { return this.path.join('/') === other?.path?.join('/') }
  async queryPermission() { return 'granted' }
  async requestPermission() { return 'granted' }
}
const folderAt = (path: string[]) => path.reduce<Folder>((f, name) => { const next = f.get(name); if (!(next instanceof Map)) throw missing(name); return next }, root)
class FileHandle extends Handle {
  constructor(path: string[]) { super('file', path) }
  private get entry() { const e = folderAt(this.path.slice(0, -1)).get(this.name); if (!e || e instanceof Map) throw missing(this.name); return e }
  async getFile() { const e = this.entry; return e.handle ? e.handle.getFile() : new File([e.data], this.name, { type: e.data.type, lastModified: e.mtime }) }
  async createWritable() {
    let parts: Blob = new Blob(), at = 0
    const write = async (chunk: any) => {
      if (chunk?.type === 'seek') { at = chunk.position; return }
      if (chunk?.type === 'truncate') { parts = parts.slice(0, chunk.size); return }
      if (chunk?.type === 'write') { at = chunk.position ?? at; chunk = chunk.data }
      // The original of a clip stays where it is.
      if (chunk?.__bohu) { parts = chunk; return }
      const next = new Blob([chunk])
      parts = at === parts.size ? new Blob([parts, next]) : new Blob([parts.slice(0, at), new Uint8Array(Math.max(0, at - parts.size)), next, parts.slice(at + next.size)])
      at += next.size
    }
    return {
      write, seek: async (n: number) => { at = n }, truncate: async (n: number) => { parts = parts.slice(0, n) }, abort: async () => {},
      close: async () => { folderAt(this.path.slice(0, -1)).set(this.name, { data: parts, mtime: Date.now() }); await keep(this.path, parts) },
    }
  }
  async move(parent: DirectoryHandle, name: string) {
    const entry = this.entry, from = folderAt(this.path.slice(0, -1))
    folderAt(parent.path).set(name, entry)
    from.delete(this.name)
    await keep([...parent.path, name], entry.data)
  }
}
export class DirectoryHandle extends Handle {
  constructor(path: string[]) { super('directory', path) }
  async getDirectoryHandle(name: string, { create = false } = {}) {
    const here = folderAt(this.path)
    if (!(here.get(name) instanceof Map)) { if (!create) throw missing(name); here.set(name, new Map()) }
    return new DirectoryHandle([...this.path, name])
  }
  async getFileHandle(name: string, { create = false } = {}) {
    const here = folderAt(this.path), entry = here.get(name)
    if (entry instanceof Map) throw new DOMException(name, 'TypeMismatchError')
    if (!entry) { if (!create) throw missing(name); here.set(name, { data: new Blob(), mtime: Date.now() }) }
    return new FileHandle([...this.path, name])
  }
  async removeEntry(name: string, _?: { recursive?: boolean }) {
    const here = folderAt(this.path), entry = here.get(name)
    if (!entry) throw missing(name)
    here.delete(name)
    const gone = async (e: File_ | Folder, path: string[]): Promise<void> => { if (e instanceof Map) for (const [n, c] of e) await gone(c, [...path, n]); else await keep(path, null) }
    await gone(entry, [...this.path, name])
  }
  async *values() { for (const [name, e] of [...folderAt(this.path)]) yield e instanceof Map ? new DirectoryHandle([...this.path, name]) : new FileHandle([...this.path, name]) }
  async *keys() { for await (const h of this.values()) yield h.name }
  async *entries() { for await (const h of this.values()) yield [h.name, h] as const }
  [Symbol.asyncIterator]() { return this.entries() }
}
const put = (path: string[], file: File_) => { let at = root; for (const name of path.slice(0, -1)) { if (!at.has(name)) at.set(name, new Map()); at = at.get(name) as Folder } at.set(path.at(-1)!, file) }

/** Saves something the editor offers as a download, next to the other results. */
export async function saveResult(name: string, data: Blob, progress: (n: number) => void) {
  const here = ['projects', PROJECT, 'exports'], cut = name.lastIndexOf('.')
  const taken = new Set((await bohu.files.list('成片').catch(() => [])).map((f: any) => f.name))
  let free = name
  for (let n = 2; taken.has(free); n++) free = name.slice(0, cut) + ' (' + n + ')' + name.slice(cut)
  await bohu.save('成片/' + free, data, progress)
  put([...here, free], { data: new Blob(), handle: projectFile('成片/' + free, Date.now(), data.size), mtime: Date.now() })
  return '成片/' + free
}
/** Reads the folder once. Large results are only pointed at. */
export async function mount() {
  for (const name of ['projects', 'media', 'content']) root.set(name, new Map())
  ;(root.get('projects') as Folder).set(PROJECT, new Map())
  const list = async (path?: string) => (await bohu.files.list(path).catch(() => [])) as { name: string; path: string; folder: boolean; size: number; mtime: number }[]
  const text = async (path: string) => (await bohu.files.read(path)).text as string
  const top = await list()
  for (const f of top) if (!f.folder) {
    if (f.name.endsWith('.json')) { const t = await text(f.path); if (f.name === 'project.json') known = t; put(['projects', PROJECT, f.name], { data: new Blob([t], { type: 'application/json' }), mtime: f.mtime }) }
    else if (f.name === 'thumbnail.jpg') put(['projects', PROJECT, f.name], { data: await fetch(bohu.url(f.path)).then((r) => r.blob()), mtime: f.mtime })
  }
  if (top.some((f) => f.folder && f.name === '成片')) for (const f of await list('成片')) if (!f.folder) put(['projects', PROJECT, 'exports', f.name], { data: new Blob(), handle: projectFile(f.path, f.mtime, f.size), mtime: f.mtime })
  if (top.some((f) => f.folder && f.name === 'media')) await Promise.all((await list('media')).filter((f) => f.name.endsWith('.json')).map(async (f) => {
    const { source, ...value } = JSON.parse(await text(f.path))
    if (source) mediaSources.set(value.id, { path: source, size: value.fileSize, mtime: value.fileLastModified })
    // The application has small pictures of everything in the project already.
    if (source && !/^audio/.test(value.mimeType)) put(['media', value.id, 'thumbnail.jpg'], { data: new Blob(), handle: new BohuFile({ path: source, url: bohu.thumb(source), name: 'thumbnail.jpg' }), mtime: f.mtime })
    put(['media', value.id, 'metadata.json'], { data: new Blob([JSON.stringify(value)]), mtime: f.mtime })
  }))
  return new DirectoryHandle([])
}
