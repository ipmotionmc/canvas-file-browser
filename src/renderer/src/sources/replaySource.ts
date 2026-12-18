import { replaySeeds } from './replaySeeds'
import { fileTypeOf, type DirectoryChange, type Entry, type FileSource } from '@core/types'
import { compareEntries } from '@core/directoryUpdates'
import { emptyLayout, parseDirectoryLayout, type LayoutSnapshot } from '@core/directoryLayout'
import { csvDelimiter, parseCsv, parseCsvSchema, type CsvSnapshot } from '@core/csvTable'
import { nodePath, resourceBytes, type ReplayResource, type ReplayState } from '@core/operations'

function indexDirectory(state: ReplayState) {
  const children = new Map<string, string[]>()
  for (const node of Object.values(state.nodes)) {
    if (node.deleted || !node.parentId) continue
    const list = children.get(node.parentId)
    if (list) list.push(node.id)
    else children.set(node.parentId, [node.id])
  }
  const seeds=replaySeeds(state)
  const count=(id:string)=>(children.get(id)?.length??0)+(seeds.get(id)?.length??0)
  const signatures = new Map<string, string>()
  for (const node of Object.values(state.nodes)) {
    if (node.deleted || node.kind !== 'directory') continue
    const listing = children.get(node.id)?.map(id => [state.nodes[id], count(id)])
    signatures.set(node.id, JSON.stringify([node, state.canvasLayouts?.[node.id], listing, seeds.get(node.id)]))
  }
  return { children, signatures, seeds, count }
}

/** Read-only filesystem at one recorded sequence. No IPC, local disk, agent or network. */
export class ReplaySource implements FileSource {
  private listeners = new Set<(event: DirectoryChange) => void>()
  private index: ReturnType<typeof indexDirectory>
  constructor(
    private state: ReplayState,
    private resources: Record<string, ReplayResource>,
    private url: (resourceId: string) => string,
    private videoPoster?: (versionId: string) => Promise<Blob | null>,
    private fallbackUrl?: (url: string) => string | undefined,
  ) {
    this.index = indexDirectory(state)
  }
  update(next: ReplayState) {
    if (this.state === next) return
    const previous = this.index.signatures
    this.index = indexDirectory(next)
    const current = this.index.signatures
    const dirs = new Set([...previous.keys(), ...current.keys()])
    const paths = [...dirs].filter(id => previous.get(id) !== current.get(id))
    this.state = next
    if (paths.length) for (const listener of this.listeners) listener({ root: next.rootId, paths })
  }
  private entry(id: string): Entry {
    const n = this.state.nodes[id]
    if (!n || n.deleted) throw new Error('回放中的文件不存在')
    const version = this.state.versions[n.versionIds.at(-1)!], resource = version && this.resources[version.resourceId]
    return { id, path: id, name: n.name, kind: n.kind === 'directory' ? 'dir' : 'file', size: version?.unavailable?.size ?? resource?.size ?? 0, mtime: version?.sequence ?? 0,
      childCount: this.index.count(id), fileType: version?.unavailable ? 'doc' : fileTypeOf(n.name) }
  }
  async root() { return this.entry(this.state.rootId) }
  async list(path: string) { return (this.index.children.get(path) ?? []).map(id => this.entry(id)).concat(this.index.seeds.get(path) ?? []).sort(compareEntries) }
  private version(id: string) { return this.state.versions[this.state.nodes[id]?.versionIds.at(-1)!] }
  private text(id: string) {
    const v = this.version(id), r = v && this.resources[v.resourceId]
    return r && r.encoding !== 'external' ? new TextDecoder().decode(resourceBytes(r)) : ''
  }
  async thumbnail(entry: Entry) {
    const v = this.version(entry.id), r = v && this.resources[v.resourceId]
    if (r?.mime.startsWith('video/') && !v.unavailable && this.videoPoster) return this.videoPoster(v.id)
    if (r?.encoding === 'external' && r.mime.startsWith('image/')) {
      const url = this.url(r.id)
      const fallback = this.fallbackUrl?.(url)
      if (fallback) {
        try {
          const response = await fetch(url, { signal: AbortSignal.timeout?.(4000) })
          if (response.ok && response.headers.get('content-type')?.startsWith('image/')) {
            const image = await response.blob()
            if (image.size) return image
          }
        } catch { /* An interrupted or CORS-blocked thumbnail can use the published original. */ }
      }
      const response = await fetch(fallback ?? url)
      return response.ok ? response.blob() : null
    }
    return r?.mime.startsWith('image/') ? new Blob([resourceBytes(r) as Uint8Array<ArrayBuffer>], { type: r.mime }) : null
  }
  contentUrl(entry: Entry) { const v = this.version(entry.id); return v?.resourceId ? this.url(v.resourceId) : '' }
  async readLayout(path: string): Promise<LayoutSnapshot> {
    const captured = this.state.canvasLayouts?.[path]
    if (captured) return { document: captured, revision: String(this.state.sequence) }
    const n = this.state.nodes[path], doc = emptyLayout()
    if (!n.autoLayout) doc.canvas = { width: Math.max(240, n.rect.width), height: Math.max(160, n.rect.height) }
    // Unplaced entries use the same packing as a new folder in the desktop canvas.
    for (const id of this.index.children.get(path) ?? []) {
      const child = this.state.nodes[id]
      if (!child.autoLayout) doc.items[child.name] = { ...child.rect, scale: 1, id: child.id }
    }
    return { document: parseDirectoryLayout(doc), revision: String(this.state.sequence) }
  }
  async readCsv(path: string): Promise<CsvSnapshot> {
    const text = this.text(path), n = this.state.nodes[path]
    const schemaNode = Object.values(this.state.nodes).find(c => !c.deleted && c.parentId === n.parentId && c.name === n.name + '.schema.json')
    let schema: CsvSnapshot['schema'] = { version: 1, columns: [] }, schemaError: string | undefined
    try { if (schemaNode) schema = parseCsvSchema(JSON.parse(this.text(schemaNode.id))) } catch (error) { schemaError = String(error) }
    return { text, data: parseCsv(text, csvDelimiter(n.name)), schema, revision: this.version(path)?.id ?? null, schemaError }
  }
  async csvAttachments(path: string, references: string[]) {
    const base = nodePath(this.state, path).split('/').slice(0, -1)
    return references.map(reference => {
      if (/^(?:[a-z][\w+.-]*:|[/\\])/i.test(reference)) return { reference, error: '回放仅允许包内相对路径' }
      const parts = [...base]
      for (const part of reference.replace(/\\/g, '/').split('/')) {
        if (part === '..') { if (!parts.length) return { reference, error: '路径超出回放目录' }; parts.pop() }
        else if (part && part !== '.') parts.push(part)
      }
      const n = Object.values(this.state.nodes).find(n => !n.deleted && nodePath(this.state, n.id) === parts.join('/'))
      const v = n && this.version(n.id), r = v && this.resources[v.resourceId]
      return r?.mime.startsWith('image/') ? { reference, path: n!.id, url: this.url(r.id) } : { reference, error: '此版本中没有该图片' }
    })
  }
  onDirectoryChange(listener: (event: DirectoryChange) => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
}
