import { PreviewCache } from './previewCache'
import type { DirectoryHost } from './cloud'
import type { LayoutWrite } from '@core/directoryLayout'
import { type DirectoryChange, type Entry, type FileSource } from '@core/types'

/** 画布只接收 FileSource，宿主负责路径、传输和权限。 */
export class DirectorySource implements FileSource {
  constructor(
    private host: DirectoryHost,
    private url: (entry: Entry) => string,
    readonly mediaHash?: (path: string) => Promise<string>,
    readonly listUpdates?: FileSource['listUpdates'],
    readonly readBranch?: FileSource['readBranch'],
    readonly regions?: FileSource['regions'],
    private pluginPicture?: (entry: Entry) => Promise<Blob>
  ) {}
  readCsv(path: string) {
    return this.host.csv.read(path)
  }
  csvAttachments(path: string, references: string[]) {
    return this.host.csv.attachments(path, references)
  }
  readLayout(path: string) {
    return this.host.readLayout(path)
  }
  saveLayouts(writes: LayoutWrite[]) {
    return this.host.saveLayouts(writes)
  }
  root() {
    return this.host.root()
  }
  list(path: string, first?: (entries: Entry[]) => void, signal?: AbortSignal) {
    return this.host.list(path, first, signal)
  }
  get remoteThumbnails() { return this.host.remoteThumbnails }
  private previews = new PreviewCache(async (entry, edge) => {
    if (entry.fileType === 'plugin') return this.pluginPicture?.(entry) ?? null
    const buf = await this.host.thumb(entry.path, entry.mtime, entry.size, edge, entry.fileType ?? 'doc', entry.id)
    return buf ? new Blob([buf as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }) : null
  })
  thumbnail(entry: Entry, size: number, signal?: AbortSignal) {
    return this.previews.get(entry, size, signal)
  }
  contentUrl(entry: Entry) {
    return this.url(entry)
  }
  watchDirectories(root: string, paths: string[]) {
    return this.host.watchDirectories(root, paths)
  }
  onDirectoryChange(listener: (event: DirectoryChange) => void) {
    return this.host.onDirectoryChange(listener)
  }
}
