import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { CanvasOp } from '@core/canvasOps'
import { atomicFile, missing, projectDir, readPrivate } from '../projectStorage'

const FILE = 'log.jsonl', KEEP = 400, REWRITE = 1200
const line = (op: CanvasOp) => JSON.stringify({ ...op, paths: op.paths.slice(0, 200) })

/** What happened on a project's canvas, in order. It travels with the project, so whoever works there next can read
 * what was done and by whom. */
export class CanvasLog {
  readonly ops: CanvasOp[] = []
  private lines = 0
  private tail: Promise<unknown> = Promise.resolve()
  private constructor(private root: string) {}

  static async open(root: string) {
    const log = new CanvasLog(root)
    try {
      const text = (await readPrivate(join(await projectDir(root, 'ops'), FILE))).toString('utf8')
      for (const saved of text.split('\n').filter(Boolean).slice(-KEEP)) {
        // The last line can be cut short by a crash.
        try { const op = JSON.parse(saved); if (Number.isSafeInteger(op?.seq) && Array.isArray(op.paths) && op.actor) log.ops.push(op) } catch { /* Skipped. */ }
      }
      log.lines = text.split('\n').length
    } catch (error) { if (!missing(error)) console.warn('Canvas history is unavailable', error) }
    return log
  }
  get seq() { return this.ops.at(-1)?.seq ?? 0 }

  add(op: Omit<CanvasOp, 'seq' | 'at'>) {
    const entry: CanvasOp = { seq: this.seq + 1, at: Date.now(), ...op }
    this.ops.push(entry)
    if (this.ops.length > KEEP * 2) this.ops.splice(0, this.ops.length - KEEP)
    // Memory keeps every path, because plans are checked against them. The file is for reading later.
    this.tail = this.tail.then(() => this.write(entry)).catch(error => console.warn('Unable to save canvas history', error))
    return entry
  }
  private async write(op: CanvasOp) {
    const path = join(await projectDir(this.root, 'ops', true), FILE)
    if (++this.lines <= REWRITE) return fs.appendFile(path, line(op) + '\n', { mode: 0o600 })
    const kept = this.ops.slice(-KEEP)
    await atomicFile(path, kept.map(line).join('\n') + '\n')
    this.lines = kept.length
  }
  flush() { return this.tail }
}
