import type { LayoutEditState } from '../canvas/layoutEditor'
import { create } from 'zustand'
import type { Entry } from '@core/types'
import type { FileTaskProgress } from '@core/fileTask'
import type { NavigationState, Stats } from '../canvas/engine'

export interface Crumb { id: number; name: string; path?: string }   // 自动分组没有 path

interface UiState {
  layoutEdit: LayoutEditState
  root: Entry | null
  crumbs: Crumb[]
  stats: Stats | null
  navigation: NavigationState
  selected: Entry | null
  inspectorOpen: boolean
  preview: { files: Entry[]; index: number } | null
  pathEditing: string | null     // 路径输入框打开时的初始内容
  pathMode: 'go' | 'root'
  pathJumping: boolean
  fileBusy: boolean
  fileTask: FileTaskProgress | null
  codeFocus: Entry | null
  renaming: { path: string; name: string; kind: 'dir' | 'file'; created: boolean } | null
  toast: { id: number; text: string; kind?: 'ok' | 'bad'; undo?: boolean; goto?: string } | null
  set: (p: Partial<UiState>) => void
}

export const useUi = create<UiState>(set => ({
  layoutEdit: { active: false, busy: false, status: '', canUndo: false },
  root: null, crumbs: [], stats: null, selected: null, inspectorOpen: false, preview: null, pathEditing: null, pathMode: 'go', toast: null, renaming: null, codeFocus: null,
  navigation: { canBack: false, canForward: false, moving: false, dir: null },
  pathJumping: false, fileBusy: false, fileTask: null,
  set: p => set(p),
}))
