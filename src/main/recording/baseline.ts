import type { MediaStore } from './mediaStore'
import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { createReplayState, type ReplayResource } from '@core/operations'
import { emptyLayout, parseDirectoryLayout } from '@core/directoryLayout'
import { fileTypeOf } from '@core/types'
import { readProjectLayout } from '../projectLayout'
import { CaptureResources, stamp, type FileState } from './observedFile'
import { visibleName, WorkingSet } from './workingSet'

const MAX_ENTRIES = 1500
type Entry = { path: string; name: string; parentId: string; directory: boolean; index: number }

/** One bounded, breadth-first inventory per automatic episode. A file first
 * observed here is present at sequence zero, never a synthetic creation. */
export async function openingSnapshot(
  root: string,
  title: string,
  excluded: ReadonlySet<string>,
  started: number,
  warn: (text: string) => void,
  media?: MediaStore
) {
  const initial = createReplayState(title)
  const resources: Record<string, ReplayResource> = {}
  const store = new CaptureResources(resources, media)
  const files = new Map<string, FileState>([[root, { id: 'root', kind: 'directory', inode: '' }]])
  const directories = [{ path: root, id: 'root' }]
  const contents: Entry[] = []
  const after: string[] = []
  const layouts = (initial.canvasLayouts = {} as NonNullable<typeof initial.canvasLayouts>)
  const check = async (entry: Entry) => {
    const stat = await fs.lstat(entry.path).catch(() => null)
    if (!stat || stat.isSymbolicLink() || (entry.directory ? !stat.isDirectory() : !stat.isFile())) return
    if (stat.birthtimeMs > started + 2) {
      after.push(entry.path)
      return
    }
    if ((await fs.realpath(entry.path).catch(() => null)) !== entry.path) return
    const id = 'node-' + randomUUID()
    const kind = entry.directory ? 'directory' : 'file'
    const state: FileState = { id, kind, inode: stat.dev + ':' + stat.ino, stamp: stamp(stat) }
    const versions: string[] = []
    if (entry.directory) directories.push({ path: entry.path, id })
    else {
      const versionId = 'version-' + randomUUID()
      const data = await store.capture(entry.path, stat, 'initial')
      if (!data) {
        after.push(entry.path)
        return
      }
      if (data.unavailable) warn('部分文件仅保存了名称和大小')
      versions.push(versionId)
      state.hash = data.hash
      initial.versions[versionId] = {
        id: versionId,
        nodeId: id,
        resourceId: data.resourceId,
        ...(data.unavailable && { unavailable: data.unavailable }),
        sequence: 0,
        at: 0,
        path: relative(root, entry.path).split(sep).join('/'),
      }
    }
    files.set(entry.path, state)
    // The shared engine supplies its native packing for items without a saved layout.
    const rect = {
      x: 40 + (entry.index % 4) * 260,
      y: 60 + Math.floor(entry.index / 4) * 200,
      width: 240,
      height: 170,
    }
    initial.nodes[id] = { id, parentId: entry.parentId, name: entry.name, kind, rect, versionIds: versions }
  }
  let count = 0
  for (const dir of directories) {
    if (count >= MAX_ENTRIES) {
      warn('项目目录超过初始快照上限')
      break
    }
    const entries: Entry[] = []
    try {
      if ((await fs.realpath(dir.path)) !== dir.path) continue
      for await (const item of await fs.opendir(dir.path)) {
        if (!visibleName(item.name) || (!item.isFile() && !item.isDirectory())) continue
        const path = join(dir.path, item.name)
        if (excluded.has(path)) continue
        if (!WorkingSet.eligible(root, path)) {
          warn('部分目录层级过深')
          continue
        }
        if (count >= MAX_ENTRIES) {
          warn('项目目录超过初始快照上限')
          break
        }
        count++
        entries.push({ path, name: item.name, parentId: dir.id, directory: item.isDirectory(), index: 0 })
      }
    } catch {
      warn('部分目录无法读取')
    }
    entries.sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name))
    for (const [index, entry] of entries.entries()) {
      entry.index = index
      if (entry.directory) await check(entry)
      else contents.push(entry)
    }
    layouts[dir.id] = emptyLayout()
  }
  // Keep small source files readable even if a directory contains many heavy renders.
  const priority = (entry: Entry) =>
    ({ code: 0, text: 1, doc: 2, image: 3, audio: 4, video: 5, plugin: 6 })[fileTypeOf(entry.name)]
  contents.sort((a, b) => priority(a) - priority(b))
  for (const file of contents) await check(file)
  for (const dir of directories) {
    if ((await fs.realpath(dir.path).catch(() => null)) !== dir.path) continue
    const saved = (await readProjectLayout(dir.path)).document
    if (!saved) continue
    const items = Object.fromEntries(
      Object.entries(saved.items).filter(([name]) => files.has(join(dir.path, name)))
    )
    layouts[dir.id] = parseDirectoryLayout({
      format: saved.format,
      version: saved.version,
      canvas: saved.canvas,
      items,
    })
  }
  return { initial, resources, files, after }
}
