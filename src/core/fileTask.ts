export type FileTaskPhase = 'preparing' | 'running' | 'finishing' | 'done' | 'partial' | 'failed'

/** Counts describe actual filesystem work, including nested directories and empty files. */
export interface FileTaskProgress {
  id: string
  kind: 'copy' | 'move' | 'trash'
  phase: FileTaskPhase
  destination: string
  currentName: string
  itemsDone: number
  itemsTotal: number
  bytesDone: number
  bytesTotal: number
  completed: number
  failed: number
  error?: string
  startedAt: number
  updatedAt: number
}

export const taskFinished = (task: FileTaskProgress) => ['done', 'partial', 'failed'].includes(task.phase)

export function taskPercent(task: FileTaskProgress): number | null {
  if (task.phase === 'done') return 100
  if (task.phase !== 'running') return null
  const ratio = task.bytesTotal > 0 ? task.bytesDone / task.bytesTotal : task.itemsTotal > 0 ? task.itemsDone / task.itemsTotal : 0
  // Closing handles, preserving metadata and removing move sources are still real work.
  return Math.min(99, Math.max(0, Math.floor(ratio * 100)))
}
