import type { LayoutEditState } from '../canvas/layoutEditor'
import { create } from 'zustand'
import type { Entry } from '@core/types'
import type { FileTaskProgress } from '@core/fileTask'
import type { CanvasEngine, NavigationState, NoteState, Stats } from '../canvas/engine'
import type { SeedInput } from '@core/seedSelection'
import type { Seed, ShotLink } from '@core/seed'

export interface Crumb { id: number; name: string; path?: string }   // 自动分组没有 path

export type DirectoryView = 'canvas' | 'grid' | 'list' | 'gallery'
export interface SeedDraft {
  dir: string
  kind?: Seed['kind']
  anchor?: ReturnType<CanvasEngine['seedAnchor']>
  initial?: Seed
  editPath?: string
  /** The node being edited failed. Saving it starts a fresh attempt in the same place. */
  retry?: boolean
  /** False when it opens from a click on the canvas, so canvas shortcuts keep working. */
  focus?: boolean
  tablePath?: string
  inputs?: SeedInput[]
}

/** What to point at in the opened file: where a seed came from, or one record of a table. */
type ShotFocus = { link: ShotLink; seedId?: string; record?: undefined } | { record: string; link?: undefined; seedId?: undefined }
interface UiState {
  canvasPanel: 'help' | 'settings' | null
  seedDraft: SeedDraft | null
  browser: 'closed' | 'visible' | 'background'
  mode: DirectoryView
  tabs: Entry[]
  editingTab: string | null
  open: (files: Entry[], index: number, shotFocus?: ShotFocus) => void
  refresh: number
  layoutEdit: LayoutEditState
  root: Entry | null
  crumbs: Crumb[]
  stats: Stats | null
  navigation: NavigationState
  selected: Entry | null
  multiSelection: Entry[]
  /** The area or text selected on the canvas. */
  note: NoteState | null
  inspectorOpen: boolean
  preview: { files: Entry[]; index: number; shotFocus?: ShotFocus; restored?: boolean } | null
  pathEditing: string | null     // 路径输入框打开时的初始内容
  pathMode: 'go' | 'root'
  pathJumping: boolean
  canUndoFiles: boolean
  canRedoFiles: boolean
  fileBusy: boolean
  fileTask: FileTaskProgress | null
  codeFocus: Entry | null
  renaming: { path: string; name: string; kind: 'dir' | 'file'; created: boolean } | null
  toast: { id: number; text: string; kind?: 'ok' | 'bad'; undo?: boolean; goto?: string; /** What agents did on the canvas, to take back. */ batches?: string[]; folders?: string[] } | null
  set: (p: Partial<UiState>) => void
}

export function workspaceReference(state: Pick<UiState, 'browser' | 'preview' | 'selected'>) {
  if (state.browser === 'visible') return null
  return state.preview ? state.preview.files[state.preview.index] ?? null : state.selected
}

export const useUi = create<UiState>(set => ({
  canvasPanel: null, seedDraft: null,
  layoutEdit: { active: false, busy: false, status: '', canUndo: false, canRedo: false },
  root: null, crumbs: [], stats: null, selected: null, multiSelection: [], note: null, inspectorOpen: false, preview: null, pathEditing: null, pathMode: 'go', toast: null, renaming: null, codeFocus: null,
  navigation: { canBack: false, canReturnToOrigin: false, canForward: false, moving: false, dir: null },
  pathJumping: false, canUndoFiles: false, canRedoFiles: false, fileBusy: false, fileTask: null,
  browser: 'closed', mode: 'canvas', tabs: [], editingTab: null, refresh: 0,
  open: (files, index, shotFocus) => set(state => {
    const file = files[index]
    if (!file) return {}
    const tabs = state.tabs.some(t => t.path === file.path)
      ? state.tabs.map(t => t.path === file.path ? file : t)
      : [...state.tabs, file]
    return { tabs, browser: state.browser === 'closed' ? 'closed' : 'background', preview: { files, index, shotFocus }, pathEditing: null }
  }),
  set: p => set(state => ({
    ...(state.browser === 'visible' && p.browser !== 'visible' && ('preview' in p || p.renaming || p.root) ? { browser:'background' as const } : {}),
    ...(p.fileBusy === false || 'renaming' in p && p.renaming === null ? { refresh: state.refresh+1 } : {}),
    ...(p.root && (p.root.path !== state.root?.path || p.root.id !== state.root?.id) ? { tabs: [], editingTab: null, mode: 'canvas' as const, preview: null, stats: null, selected: null, multiSelection: [], note: null, seedDraft: null, toast: null } : {}),
    ...(p.renaming ? { preview: null } : {}),
    ...p
  })),
}))
