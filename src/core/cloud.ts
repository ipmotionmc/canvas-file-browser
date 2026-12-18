import type { CreativeRun } from './creative'
/** All paths in the HTTP transport are virtual. No host OS path crosses this boundary. */
import type { Entry, DirectorySnapshot, Completion, Resolved, MoveResult, PasteResult } from './types'
import type { LayoutWrite, LayoutSnapshot, LayoutSaveResult } from './directoryLayout'
import type { CsvSnapshot, CsvAttachment, CsvSchema, CsvSchemaResult } from './csvTable'
import type { NewFileKind } from './fileTemplates'

export const CLOUD_ROOT = '/我的空间'
export const MAX_UPLOAD = 64 * 1024 * 1024
export interface ConversationSummary {
  projectRoot?: string
  cwd?: string
  status?: import('./agent').AgentStatus
  activity?: string
  action?: CreativeRun['action']
  answer?: string
  preview?: string
  id: string
  title: string
  updatedAt: number
}
export interface SavedMessage {
  run?: CreativeRun
  id: number
  text: string
  at: number
}
export interface CloudMediaApi {
  agentAvailable(): boolean
  creativeTurn(thread: string | null, text: string, dir: string, requestId: string, referenceId?:string|null, projectRoot?: string, replyLanguage?: import('./preferences').Locale): ConversationSummary
  stopCreativeTurn(thread: string): void
  mediaCapabilities(): { image: boolean; video: boolean; references: boolean }
  submitSeed(path: string, seed: import('./seed').Seed): boolean
  resumeSeed(jobId: string): void
}
export interface DirectoryCursor {
  directory: string
  version: number
  kind: Entry['kind']
  name: string
}
export interface DirectoryPage {
  items: Entry[]
  next: DirectoryCursor | null
  total: number
  stale?: true
}
// Only ordinary files use tuples. Folders, seeds and outputs retain their rich metadata.
export interface DirectoryChunk {
  path: string
  total: number
  more: boolean
  stale?: true
  items: (Entry | [id: string, name: string, mtime: number, size: number, type: Entry['fileType']])[]
}
export interface CloudApi {
  canvasOverview(path: string, timeZone: string): import('./canvasDirectory').CanvasOverview | null
  canvasFiles(path: string, directory: string, version: number, range: { offset: number; count: number }): Entry[] | null
  canvasPosition(path: string, directory: string, version: number): number | null
  changesSince(version: number): { version: number; paths: string[] | null }
  readBranch(from: string, target: string): DirectorySnapshot[]
  listPage(path: string, cursor?: DirectoryCursor | null): DirectoryPage
  projectJobs(root: string): import('./media').ProjectJob[]
  root(): Entry
  list(path: string): Entry[]
  resolve(path: string): Resolved
  locate(id: string): Entry | null
  complete(path: string): Completion
  mkdir(dir: string, name?: string): MoveResult
  createFile(dir: string, kind: NewFileKind): MoveResult
  move(path: string, destination: string, name?: string): MoveResult
  rename(path: string, name: string): MoveResult
  rmdirEmpty(path: string): MoveResult
  trash(path: string, revision?: string): MoveResult
  removed(): Entry[]
  restore(id: string): MoveResult
  paste(path: string, dir: string, mode: 'cut' | 'copy'): PasteResult
  readLayout(path: string): LayoutSnapshot
  saveLayouts(writes: LayoutWrite[]): LayoutSaveResult
  editCsv(path: string, edit: import('./csvEdit').CsvEdit, expected: string): string
  readCsv(path: string): CsvSnapshot
  saveSchema(path: string, schema: CsvSchema, revision: string | null): CsvSchemaResult
  attachments(path: string, references: string[]): CsvAttachment[]
  notes(path: string): { time: number; text: string }[]
  addNote(path: string, text: string): void
  conversations(): ConversationSummary[]
  messages(id: string): SavedMessage[]
  saveMessage(id: string | null, text: string, projectRoot?: string): ConversationSummary
  saveSeed(dir: string, seed: import('./seed').Seed): string
  updateSeed(path: string, expected: import('./seed').Seed, next: import('./seed').Seed): string
  attachSeed(path: string, expected: import('./seed').Seed): void
  mediaHistory(path: string): import('./seed').SeedHistory
  version(): number
}
export const cloudUrl = (path: string) => '/api/content?path=' + encodeURIComponent(path)
