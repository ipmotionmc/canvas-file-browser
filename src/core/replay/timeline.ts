import type { ReplayState, ReplayBundle, TimeSegment } from './types'
import { clone } from './validation'
import { reduceOperation } from './reducer'
import { sourceAt } from './timing'
/** Checkpoints are derived caches. Every seek starts from an immutable snapshot. */
export class ReplayTimeline {
  private checkpoints: { index: number; state: ReplayState }[] = []
  constructor(readonly bundle: ReplayBundle) {
    let state = clone(bundle.initial); this.checkpoints.push({ index: 0, state })
    bundle.operations.forEach((op, index) => { state = reduceOperation(state, op, bundle.resources); if ((index + 1) % 20 === 0 || op.type === 'chapter.marked') this.checkpoints.push({ index: index + 1, state }) })
  }
  atSource(time: number) {
    let low = 0, high = this.bundle.operations.length
    while (low < high) { const mid = (low + high) >>> 1; if (this.bundle.operations[mid].at <= time) low = mid + 1; else high = mid }
    return this.atSequence(low)
  }
  atPresentation(time: number, segments = this.bundle.presentation.segments) { return this.atSource(sourceAt(segments, time)) }
  atSequence(sequence: number): ReplayState {
    const target = Math.max(0, Math.min(this.bundle.operations.length, Math.floor(sequence)))
    const checkpoint = this.checkpoints.filter(point => point.index <= target).at(-1)!
    let state = clone(checkpoint.state)
    for (let index = checkpoint.index; index < target; index++) state = reduceOperation(state, this.bundle.operations[index], this.bundle.resources)
    return state
  }
}
