import type { ReplayState, ReplayBundle, TimeSegment, OperationType, OperationData, OperationActor, Operation } from './types'
import { clone, fail } from './validation'
import { reduceOperation } from './reducer'
import { parseReplay } from './bundle'
/** The recorder sequences facts; its output is the player's exact input format. */
export class OperationRecorder {
  private startedAt: number; private lastAt = 0; private operations: Operation[] = []
  private sources = new Map<string, { signature: string; operation: Operation }>()
  private state: ReplayState
  constructor(readonly initial: ReplayState, readonly resources: ReplayBundle['resources'], private now: () => number = () => performance.now()) { this.startedAt = now(); this.initial = clone(initial); this.state = clone(initial) }
  append<K extends OperationType>(type: K, data: OperationData[K], actor: OperationActor, options: { at?: number; sourceId?: string; context?: Operation['context'] } = {}): Operation<K> {
    const signature = JSON.stringify({ type, data, actor, context: options.context })
    if (options.sourceId && this.sources.has(options.sourceId)) {
      const old = this.sources.get(options.sourceId)!
      if (old.signature !== signature) fail('相同来源事件的内容发生冲突')
      return clone(old.operation) as Operation<K>
    }
    if (options.context?.causedBy && !this.operations.some(op => op.id === options.context!.causedBy)) fail('OP 因果引用必须指向之前的 OP')
    if (type === 'fs.committed' && this.operations.some(op => op.type === 'fs.committed' && op.data.transactionId === (data as OperationData['fs.committed']).transactionId)) fail('文件事务身份不可重复')
    const at = options.at ?? Math.max(this.lastAt, this.now() - this.startedAt)
    const operation = { id: 'op-' + (this.operations.length + 1), sequence: this.operations.length + 1, at, type, data: clone(data), actor: clone(actor), ...(options.context ? { context: clone(options.context) } : {}) } as Operation<K>
    const next = reduceOperation(this.state, operation, this.resources)
    this.state = next; this.operations.push(operation); this.lastAt = at
    if (options.sourceId) this.sources.set(options.sourceId, { signature, operation })
    return clone(operation)
  }
  get sequence() { return this.state.sequence }
  latestVersion(nodeId: string) { return this.state.nodes[nodeId]?.versionIds.at(-1) ?? null }
  get viewer() { return this.state.viewer && { ...this.state.viewer } }
  snapshot() { return clone(this.state) }
  finish(meta: Pick<ReplayBundle, 'id' | 'title' | 'description'>, segments?: TimeSegment[], duration?: number): ReplayBundle {
    const sourceDuration = Math.max(this.lastAt, duration ?? this.now() - this.startedAt, 1)
    const needed = new Set(Object.values(this.initial.versions).map(v => v.resourceId))
    for (const op of this.operations) if (op.type === 'fs.committed') for (const change of op.data.changes) if (change.type === 'file.written') needed.add(change.resourceId)
    needed.delete('')
    const resources = Object.fromEntries([...needed].map(id => [id, this.resources[id]]))
    return parseReplay({ ...meta, format: 'canvas-replay', version: 1, initial: this.initial, resources, operations: this.operations, sourceDuration, presentation: { segments: segments ?? [{ id: 'full', from: 0, to: sourceDuration, duration: sourceDuration, label: '完整过程', kind: 'action' }] } }, { allowExternal: true })
  }
}
