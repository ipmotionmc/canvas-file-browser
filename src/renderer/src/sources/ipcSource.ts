import type { LayoutWrite } from '@core/directoryLayout'
import { entryRevision, type DirectoryChange, type Entry, type FileSource } from '@core/types'

/** 桌面端数据源：经 preload 暴露的 IPC 走到主进程读本地磁盘 */
export class IpcSource implements FileSource {
  readCsv(path: string) { return window.desktop.csv.read(path) }
  csvAttachments(path: string, references: string[]) { return window.desktop.csv.attachments(path, references) }
  readLayout(path: string) { return window.desktop.readLayout(path) }
  saveLayouts(writes: LayoutWrite[]) { return window.desktop.saveLayouts(writes) }
  root() { return window.desktop.root() }
  list(path: string) { return window.desktop.list(path) }
  async thumbnail(entry: Entry, size: number) {
    const buf = await window.desktop.thumb(entry.path, entry.mtime, entry.size, size, entry.fileType ?? 'doc')
    return buf ? new Blob([buf as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }) : null
  }
  contentUrl(entry: Entry) { return 'cfb://local/' + encodeURIComponent(entry.path) + '?v=' + encodeURIComponent(entryRevision(entry)) }
  watchDirectories(root: string, paths: string[]) { return window.desktop.watchDirectories(root, paths) }
  onDirectoryChange(listener: (event: DirectoryChange) => void) { return window.desktop.onDirectoryChange(listener) }
}
