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

export interface RecordingStatus {
  active: boolean
  root?: string
  sessionId?: string
  operations: number
  /** Distinct chat messages, independent of token and filesystem event counts. */
  messages?: number
  path?: string
  error?: string
  warnings: string[]
}

export interface RecordingHost {
  status(): Promise<RecordingStatus>
  start(path: string, sessionId?: string): Promise<RecordingStatus>
  resume(path: string, sessionId?: string): Promise<RecordingStatus | null>
  scene(scene: CanvasScene, viewer?: string | null): Promise<void>
  stop(): Promise<{ path: string; status: RecordingStatus }>
  export(): Promise<string | null>
}
