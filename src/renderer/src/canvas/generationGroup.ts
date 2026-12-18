import { seedStatusLabel } from '@core/seed'
import type { Entry } from '@core/types'

export interface GenerationItem {
  id: number
  name: string
  path: string
  status: string
  detail: string
  tone: 'draft' | 'active' | 'ready' | 'issue'
}

export interface GenerationGroup {
  id: number
  name: string
  items: GenerationItem[]
  ready: number
  active: number
  issues: number
  visibleUntil: number
}

// Called after seed/result projection, never from the paint loop. A directory
// may contain several versions of a shot, so count assets, not spreadsheet rows.
export function generationGroup(
  folder: { id: number; name: string },
  children: readonly { id: number; entry: Entry | null }[],
  previous: GenerationGroup | undefined,
  time: number
): GenerationGroup | undefined {
  const items: GenerationItem[] = []
  let active = 0, ready = 0, issues = 0
  for (const { id, entry } of children) {
    if (!entry) continue
    const { seed, seedSlot, path } = entry
    if (seedSlot && (entry.fileType === 'image' || entry.fileType === 'video')) {
      const status = seedSlot.manual ? '已关联' : '已完成'
      items.push({ id, name: entry.name, path, status, detail: status, tone: 'ready' })
      ready++
      continue
    }
    if (!seed || (seed.kind !== 'image' && seed.kind !== 'video') || seed.state === 'used') continue
    const name = entry.name.replace(/\.seed\.json$/i, '')
    const pending = ['preparing', 'submitted', 'running'].includes(seed.state)
    // A previously completed seed without a matching local file cannot be played.
    const missing = seed.state === 'succeeded' || seed.state === 'linked'
    const tone = pending ? 'active' : seed.state === 'draft' ? 'draft' : 'issue'
    if (pending) active++
    if (tone === 'issue') issues++
    const status = missing ? '未找到成品' : seedStatusLabel(seed)
    items.push({ id, name, path, status, detail: missing ? status : seed.phase || status, tone })
  }
  if (!items.length) return
  const visibleUntil = previous?.active && !active ? time + 6000 : previous?.visibleUntil ?? 0
  return { id: folder.id, name: folder.name, items, active, ready, issues, visibleUntil }
}
