import type { AgentFileChange } from '@core/agent'
import type { MediaRect } from './mediaGeometry'

type Mark = { kind: 'added' | 'modified'; until: number; nested: boolean }

/** File watchers can also see writes from other apps. Indicate what changed
 * during a task, without attributing each write to a particular process. */
export class TaskChanges {
  private marks = new Map<string, Mark>()
  private expires = 0

  clear() { this.marks.clear() }

  record(root: string, path: string, kind: AgentFileChange['kind'], time: number) {
    if (!path.startsWith(root.replace(/[/\\]$/, '') + (root.includes('\\') ? '\\' : '/'))) return
    const until = time + 3200
    this.expires = until
    const mark = (key: string, nested: boolean) => {
      const prior = this.marks.get(key)
      const added = prior && prior.until > time && prior.kind === 'added'
      this.marks.delete(key)
      this.marks.set(key, { kind: added || (!nested && kind === 'added') ? 'added' : 'modified', until,
        nested: nested && !(prior && prior.until > time && !prior.nested) })
      if (this.marks.size > 600) this.marks.delete(this.marks.keys().next().value!)
    }
    if (kind === 'deleted') this.marks.delete(path)
    else mark(path, false)
    for (let i = path.length - 1; i > root.length; i--) {
      if (path[i] === '/' || path[i] === '\\') mark(path.slice(0, i), true)
    }
  }

  get(path: string, expanded: boolean, time: number) {
    if (time >= this.expires && this.marks.size) this.clear()
    const mark = this.marks.get(path)
    if (mark && mark.until > time && (!mark.nested || !expanded)) return mark
  }
}

export function paintTaskChange(ctx: CanvasRenderingContext2D, mark: Mark, r: MediaRect,
  time: number, reduced: boolean, font: string) {
  const { x, y, w, h } = r
  if (w < 18 || h < 14) return
  ctx.save()
  ctx.globalAlpha = reduced ? 1 : Math.min(1, (mark.until - time) / 700)
  const added = mark.kind === 'added'
  ctx.strokeStyle = added ? '#24967ead' : '#5787c5ad'
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.roundRect(x - 2, y - 2, w + 4, h + 4, Math.min(9, h * .13))
  ctx.stroke()
  if (w >= 136 && h >= 80) {
    const width = added ? 36 : 46
    ctx.fillStyle = added ? '#e1f7ef' : '#e9f2ff'
    ctx.beginPath()
    ctx.roundRect(x + w - width - 6, y + 6, width, 19, 6)
    ctx.fill()
    ctx.fillStyle = added ? '#176d59' : '#376098'
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    ctx.font = '500 11px ' + font
    ctx.fillText(added ? '新增' : '已更新', x + w - width / 2 - 6, y + 15.5)
  }
  ctx.restore()
}
