import { randomUUID } from 'node:crypto'
import type { FileTaskProgress } from '@core/fileTask'

export type ProgressListener = (progress: FileTaskProgress) => void

/** One reporter per operation; phase changes and the final result bypass IPC throttling. */
export class FileTask {
  readonly state: FileTaskProgress
  private lastSent = 0

  constructor(kind: FileTaskProgress['kind'], destination: string, private listener?: ProgressListener) {
    const now = Date.now()
    this.state = { id: randomUUID(), kind, destination, phase: 'preparing', currentName: '', itemsDone: 0, itemsTotal: 0,
      bytesDone: 0, bytesTotal: 0, completed: 0, failed: 0, startedAt: now, updatedAt: now }
    this.emit(true)
  }

  update(patch: Partial<FileTaskProgress>, force = false) {
    const changedPhase = patch.phase !== undefined && patch.phase !== this.state.phase
    Object.assign(this.state, patch)
    this.emit(force || changedPhase)
  }

  discover(bytes: number) {
    this.state.itemsTotal++
    this.state.bytesTotal += bytes
    this.emit()
  }

  advance(bytes = 0, items = 0) {
    this.state.bytesDone += bytes
    this.state.itemsDone += items
    this.emit()
  }

  finish(completed: number, failed: number, error?: string) {
    this.update({ phase: failed ? (completed ? 'partial' : 'failed') : 'done', completed, failed, error }, true)
  }

  private emit(force = false) {
    const now = Date.now()
    if (!force && now - this.lastSent < 80) return
    this.lastSent = now
    this.state.updatedAt = now
    // Closing a window or a faulty observer must never interrupt a disk operation.
    try { this.listener?.({ ...this.state }) } catch { /* observer detached */ }
  }
}
