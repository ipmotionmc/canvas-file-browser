import type { DirectoryLayout } from './directoryLayout'
import type { Entry } from './types'
/** Platform-neutral observation of the real engine; paths only exist before publication. */
export interface CanvasScene {
  root: Entry
  viewport: { width: number; height: number }
  frame: { width: number; height: number }
  camera: { x: number; y: number; zoom: number }
  directories: { entry: Entry; layout: DirectoryLayout }[]
  selected: Entry | null
}

export interface RecordingStatus { active: boolean; root?: string; sessionId?: string; operations: number; path?: string; error?: string; warnings: string[] }
