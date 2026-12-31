import type { LayoutSnapshot, LayoutWrite, LayoutSaveResult } from './directoryLayout'
import type { CsvSnapshot, CsvAttachment } from './csvTable'
// 画布层与数据源之间的边界。画布只认这里的类型，不直接碰文件系统。

/** plugin: drawn from a picture that a plugin provides. */
export type FileType = 'video' | 'image' | 'audio' | 'code' | 'text' | 'doc' | 'plugin'

export interface Entry {
  id: string          // 稳定 ID，不用路径当 ID（本地用 dev-ino）
  path: string        // 数据源内的定位符，只交给数据源解释
  name: string
  kind: 'dir' | 'file'
  childCount?: number // 目录用，给布局估尺寸
  size: number
  mtime: number
  fileType?: FileType
  /** Cloud schema metadata can change independently of the table bytes. */
  csvRevision?: string
  seed?: import('./seed').SeedCard
  /** Archived inputs of a known output, relative to the workspace asset root. */
  generationRefs?: import('./seed').GenerationRef[]
  seedSlot?: Pick<Entry,'id'|'name'|'path'> & Pick<import('./seed').SeedCard,'tableSource'|'seedId'|'aspectRatio'|'work'> & { manual?: true }
  /** Opened by a plugin. A folder shown as one item has kind "file" here, so the canvas never looks inside. */
  plugin?: import('./plugins').EntryPlugin
  /** A folder the user chose to browse although a plugin could show it. */
  plainFolder?: true
  ignored?: boolean   // node_modules 之类：默认折叠，不自动展开
}

export interface DirectorySnapshot {
  path: string
  entries: Entry[]
  snapshot: LayoutSnapshot
}

export interface FileSource {
  regions?: import('./canvasDirectory').CanvasRegionSource
  readBranch?(from: string, target: string): Promise<DirectorySnapshot[]>
  mediaHash?(path: string): Promise<string>
  readCsv?(path: string): Promise<CsvSnapshot>
  csvAttachments?(path: string, references: string[]): Promise<CsvAttachment[]>
  readLayout?(path: string): Promise<LayoutSnapshot>
  saveLayouts?(writes: LayoutWrite[]): Promise<LayoutSaveResult>
  root(): Promise<Entry | null>
  list(path: string): Promise<Entry[]>
  listUpdates?(path: string, names: string[]): Promise<DirectoryUpdate | null>
  /** 网络数据源生成预览失败时，避免自动下载大型原件。 */
  readonly remoteThumbnails?: boolean
  /** 返回可直接交给 createImageBitmap 的数据，无法预览时返回 null。 */
  thumbnail(entry: Entry, size: number, signal?: AbortSignal): Promise<Blob | null>
  /** 原文件的可访问 URL，用于大图和视频播放 */
  contentUrl(entry: Entry): string
  watchDirectories?(root: string, paths: string[]): Promise<void>
  onDirectoryChange?(listener: (event: DirectoryChange) => void): () => void
}

export interface DirectoryUpdate { names: string[]; changed: Entry[] }
export interface DirectoryChange {
  root: string
  paths: string[]
  members?: { path: string; names: string[] }[]
  /** Set when only places on the canvas changed. A window that already has this version need not read again. */
  layouts?: { path: string; revision: string | null }[]
  /** A change of files together with their places is complete. */
  settled?: true
}

/** Cache identity also changes on replacement, rename and same-timestamp size changes. */
export const entryRevision = (e: Entry) => [e.id, e.path, e.mtime, e.size, ...(e.plugin ? [e.plugin.version] : [])].join(':')

/** 路径输入框的校验结果 */
export interface Resolved {
  path: string          // 规范化后的绝对路径；在素材库内时按素材库的写法
  exists: boolean
  inRoot: boolean
  hidden: boolean       // 路径上有隐藏项，画布不显示
  entry?: Entry
}

export type MoveResult = { ok: true; path: string } | { ok: false; error: string }
/** PNG images, base64 encoded so they cross the browser build's JSON transport too. */
export type ImageWrite = { name: string; data: string }
export type SaveImagesResult = { ok: true; paths: string[] } | { ok: false; error: string }

/** 右键菜单项：渲染进程描述，主进程用原生菜单弹出，返回被点的 id */
export type MenuItem = { id: string; label: string; enabled?: boolean; accelerator?: string; submenu?: MenuItem[]; /** What it does, below its name. */ note?: string; /** A plugin whose colour it takes. */ plugin?: string } | { type: 'separator' } | { type: 'title'; label: string; /** Whose the next lines are. Its picture stands before the name. */ plugin?: string }

export interface FileClipboardState { count: number; mode: 'copy' | 'cut' }
export interface PasteResult {
  mode: 'copy' | 'cut'
  completed: { from: string; path: string }[]
  failed: { path: string; error: string }[]
}

export interface Completion { base: string; items: { name: string; dir: boolean }[] }

const EXT: Record<string, FileType> = {}
for (const e of ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi']) EXT[e] = 'video'
for (const e of ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'heic', 'avif', 'tif', 'tiff', 'svg']) EXT[e] = 'image'
for (const e of ['wav', 'mp3', 'aac', 'm4a', 'flac', 'ogg']) EXT[e] = 'audio'
for (const e of ['js', 'mjs', 'cjs', 'jsx', 'ts', 'mts', 'cts', 'tsx', 'vue', 'svelte', 'py', 'go', 'rs', 'java', 'kt', 'kts', 'swift',
  'c', 'h', 'cc', 'cpp', 'hpp', 'cxx', 'm', 'mm', 'cs', 'rb', 'php', 'lua', 'dart', 'scala', 'sh', 'bash', 'zsh', 'fish', 'ps1',
  'sql', 'css', 'scss', 'less', 'html', 'htm', 'xml', 'graphql', 'proto', 'r', 'jl', 'ex', 'exs', 'zig', 'nim']) EXT[e] = 'code'
for (const e of ['md', 'markdown', 'txt', 'csv', 'tsv', 'json', 'jsonc', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'env',
  'log', 'srt', 'vtt', 'lock', 'gitignore', 'dockerfile', 'makefile']) EXT[e] = 'text'

const TEXT_NAMES = new Set(['dockerfile', 'makefile', 'license', 'readme', 'changelog', '.gitignore', '.env'])

export function fileTypeOf(name: string): FileType {
  const i = name.lastIndexOf('.')
  if (TEXT_NAMES.has(name.toLowerCase())) return 'text'
  return (i >= 0 && EXT[name.slice(i + 1).toLowerCase()]) || 'doc'
}

/** Shown on the canvas by a thumbnail. */
export const isPicture = (t: FileType | undefined) => t === 'image' || t === 'video' || t === 'plugin'

/** 能按文本读取、在画布上画内容的类型 */
export function isTextual(t: FileType | undefined) { return t === 'code' || t === 'text' }

/** 默认折叠的目录：依赖、构建产物、缓存 */
export const IGNORED_DIRS = new Set(['node_modules', '__pycache__', 'dist', 'build', 'target', 'Pods', 'DerivedData', 'coverage', 'venv', 'bower_components'])

/** 浏览器能直接解码的格式，决定能否在渲染进程里兜底生成缩略图/直接预览 */
export function browserPlayable(name: string): boolean {
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase()
  return ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'svg', 'mp4', 'm4v', 'webm', 'mov', 'mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'].includes(ext)
}
