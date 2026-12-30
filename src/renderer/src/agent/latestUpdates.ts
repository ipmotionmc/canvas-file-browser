interface Options<T> {
  key(item: T): string
  /** This one says something the next might not repeat, so it is never replaced by it. */
  urgent(item: T): boolean
  apply(item: T): void
  now?: () => number
  later?: (run: () => void, ms: number) => void
}

/** Every update holds the whole conversation, so one that is still waiting is worth nothing once the next is here.
 * While the window draws, only the newest of each conversation waits. Drawing takes half of the time at most, or a slow
 * computer would fall further and further behind and stop taking what the person types. */
export function latestUpdates<T>({ key, urgent, apply, now = () => performance.now(), later = (run, ms) => void setTimeout(run, ms) }: Options<T>) {
  const waiting = new Map<string, T>()
  let resting = false
  const draw = (items: T[]) => {
    resting = true
    const began = now()
    for (const item of items) apply(item)
    // React draws right after this task, so the next one knows what it cost.
    later(() => later(next, Math.min(500, now() - began)), 0)
  }
  const next = () => {
    resting = false
    if (!waiting.size) return
    const items = [...waiting.values()]
    waiting.clear()
    draw(items)
  }
  return {
    push(item: T) {
      if (urgent(item)) { waiting.delete(key(item)); apply(item) }
      else if (resting) waiting.set(key(item), item)
      else draw([item])
    },
    /** Something newer than what waits is already known. */
    drop: (id: string) => { waiting.delete(id) },
  }
}
