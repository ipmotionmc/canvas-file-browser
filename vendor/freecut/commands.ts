/** Edits the open project with the same actions the buttons use, so every step can be undone and changed by hand. */
import { applyOp } from '@/headless/edit-ops'
import { setEditCanvas } from '@/headless/edit-op-support'
import { useMediaLibraryStore } from '@/features/media-library/stores/media-library-store'
import { useItemsStore } from '@/features/timeline/stores/items-store'
import { useTimelineCommandStore } from '@/features/timeline/stores/timeline-command-store'
import { useTransitionsStore } from '@/features/timeline/stores/transitions-store'
import { useTimelineSettingsStore } from '@/features/timeline/stores/timeline-settings-store'
import { useProjectStore } from '@/features/projects/stores/project-store'
import { mediaSources, projectFile } from './workspace'
import { useRenderQueueStore } from '@/features/export/stores/render-queue-store'
import { buildRenderJob } from '@/features/export/utils/build-render-job'
import { saveTimeline } from '@/features/timeline/stores/timeline-persistence'
import { idle, PROJECT } from './workspace'
declare const bohu: any

/** The editor's own step ignores an item that was never moved before, and says nothing. */
function place({ id, transform }: any) {
  const item = useItemsStore.getState().itemById[id]
  if (!item || !transform || typeof transform !== 'object') throw Error('需要已有的 id 和 transform')
  return applyOp({ op: 'updateItem', id, updates: { transform: { ...(item as any).transform, ...transform } } } as any)
}
/** Paths in a conversation start at its working directory, the ones kept here at the project. */
const inside = (cwd: string, path: string) => {
  if (path.startsWith('project:')) return path
  const parts: string[] = []
  for (const part of (cwd ? cwd + '/' + path : path).split('/')) if (part === '..') { if (!parts.pop()) throw Error('素材需要在当前项目内：' + path) } else if (part && part !== '.') parts.push(part)
  return 'project:' + parts.join('/')
}
const outside = (cwd: string, path?: string) => {
  if (!path?.startsWith('project:')) return path
  const from = cwd ? cwd.split('/') : [], to = path.slice(8).split('/')
  while (from.length && from[0] === to[0]) { from.shift(); to.shift() }
  return [...from.map(() => '..'), ...to].join('/')
}
const byPath = (path: string) => [...mediaSources].find(([id, s]) => s.path === path && useMediaLibraryStore.getState().mediaById[id])?.[0]
/** Media ids for paths of the project. Files that are not in the library yet are added. */
async function bring(paths: string[]) {
  const wanted = [...new Set(paths)].filter((p) => !byPath(p))
  if (wanted.length) {
    const known = new Map<string, any>((await bohu.project.media()).map((f: any) => [f.path, f]))
    for (const path of wanted) if (!known.has(path)) throw Error('项目里没有这个素材：' + path.replace('project:', ''))
    await useMediaLibraryStore.getState().importHandlesForPlacement(wanted.map((p) => projectFile(p, known.get(p).mtime, known.get(p).size)) as any)
    for (const path of wanted) if (!byPath(path)) throw Error('无法读取素材：' + path.replace('project:', ''))
  }
  return byPath
}
export function describe(_?: unknown, { cwd = '' } = {}) {
  const { tracks, items } = useItemsStore.getState(), fps = useTimelineSettingsStore.getState().fps, project = useProjectStore.getState().currentProject
  return {
    fps, width: project?.metadata.width, height: project?.metadata.height,
    tracks: tracks.map((t) => ({ id: t.id, name: t.name, kind: t.kind })),
    items: [...items].sort((a, b) => a.from - b.from).map((i: any) => ({ id: i.id, type: i.type, trackId: i.trackId, from: i.from, durationInFrames: i.durationInFrames, label: i.label,
      source: i.mediaId && outside(cwd, mediaSources.get(i.mediaId)?.path), sourceStart: i.sourceStart, text: i.text, linked: i.linkedGroupId })),
    transitions: useTransitionsStore.getState().transitions.map((t) => ({ id: t.id, leftClipId: t.leftClipId, rightClipId: t.rightClipId, presentation: t.presentation, durationInFrames: t.durationInFrames })),
  }
}
const STEPS = ['append', 'addClip', 'addText', 'addItem', 'updateItem', 'moveItem', 'removeItems', 'split', 'trimStart', 'trimEnd', 'addTransition', 'updateTransition', 'removeTransition', 'addTrack', 'addKeyframe', 'removeKeyframes', 'addEffect', 'removeEffect', 'setTransform']
/** A piece of a file after what is already on the track. Times are seconds in the file. */
function append({ mediaId, in: start = 0, out, seconds, trackId }: any) {
  const { items } = useItemsStore.getState(), fps = useTimelineSettingsStore.getState().fps, media = useMediaLibraryStore.getState().mediaById[mediaId]!
  const kind = media.mimeType.split('/')[0], tracks = useItemsStore.getState().tracks.filter((t) => !t.isGroup && (t.kind ?? 'video') === (kind === 'audio' ? 'audio' : 'video'))
  const track = trackId ?? tracks[0]?.id, from = Math.max(0, ...items.filter((i) => i.trackId === track).map((i) => i.from + i.durationInFrames))
  const end = kind === 'image' ? start + (seconds ?? 3) : out ?? (seconds ? start + seconds : media.duration), length = Math.round((end - start) * fps)
  if (!(length > 0) || start < 0 || (kind !== 'image' && end > media.duration + 0.05)) throw Error(`取用范围 ${start}–${end} 秒无效，素材长 ${media.duration.toFixed(2)} 秒`)
  const made = applyOp({ op: 'addClip', mediaId, from, durationInFrames: length, ...(track && { trackId: track }) } as any) as { created: { id: string }[] }
  if (kind !== 'image') for (const { id } of made.created) {
    const item = useItemsStore.getState().itemById[id] as any, rate = item.sourceFps ?? fps
    applyOp({ op: 'updateItem', id, updates: { sourceStart: Math.round(start * rate), sourceEnd: Math.min(item.sourceDuration, Math.round(end * rate)) } } as any)
  }
  return { ...made, from, durationInFrames: length }
}
/** Each step may name media by path. A failed step stops there and says which one. What was done is saved and can be undone in the editor. */
export async function edit({ steps }: { steps: Record<string, any>[] }, { cwd = '' } = {}) {
  if (!Array.isArray(steps) || !steps.length) throw Error('steps 需要是非空数组')
  const project = useProjectStore.getState().currentProject, results: unknown[] = []
  setEditCanvas({ width: project?.metadata.width ?? 1920, height: project?.metadata.height ?? 1080, fps: useTimelineSettingsStore.getState().fps })
  const clean = steps.map((s) => typeof s.source === 'string' ? { ...s, source: inside(cwd, s.source) } : s)
  const find = await bring(clean.flatMap((s) => typeof s.source === 'string' ? [s.source] : []))
  let problem: string | undefined
  const history = useTimelineCommandStore.getState().undoStack
  for (const [n, step] of clean.entries()) {
    const { source, ...rest } = step as any
    try {
      if (!STEPS.includes(rest.op)) throw Error('没有这个操作，可用：' + STEPS.join('、'))
      const op = { ...(rest.op === 'addText' && { label: String(rest.text ?? '').slice(0, 30) }), ...rest, ...(source && { mediaId: find(source) }) }
      results.push(op.op === 'append' ? append(op) : op.op === 'setTransform' ? place(op) : applyOp(op))
    } catch (error) { problem = `第 ${n + 1} 步 ${rest.op} 失败，之后的步骤没有执行：${(error as Error).message}`; break }
  }
  // One request is one step back, however many the editor made of it.
  useTimelineCommandStore.setState(({ undoStack }) => { const first = undoStack.findIndex((e) => !history.includes(e)); return first < 0 ? {} : { undoStack: undoStack.slice(0, first + 1) } })
  if (results.length) { await saveTimeline(PROJECT); await idle() }
  return { applied: results.length, results, ...(problem && { problem }) }
}
/** Renders to 成片/ inside the item. */
export async function exportFilm({ quality = 'high' }: { quality?: 'low' | 'medium' | 'high' | 'ultra' } = {}) {
  const { width, height } = useProjectStore.getState().currentProject!.metadata
  const job = await buildRenderJob({ settings: { mode: 'video', codec: 'h264', quality, resolution: { width, height }, videoContainer: 'mp4', renderWholeProject: true } as any })
  useRenderQueueStore.getState().enqueueJobs([job])
  const done = await new Promise<any>((resolve) => { const look = () => { const j = useRenderQueueStore.getState().jobs.find((j) => j.id === job.id); if (!j || ['completed', 'failed', 'cancelled'].includes(j.status)) { stop(); resolve(j) } }; const stop = useRenderQueueStore.subscribe(look) })
  await idle()
  if (done?.status !== 'completed') throw Error(done?.error ?? '导出已取消')
  return { file: done.savedPath.replace(/^.*exports\//, '成片/'), bytes: done.fileSize }
}

/** A project of the plugin before this one: { width, height, fps, clips: [{ src, type, in, out }] }, one after another. Its file is left as it was. */
export interface OldProject { width?: number; height?: number; fps?: number; clips: { src: string; type?: string; in: number; out: number }[] }
export async function takeOver(old: OldProject, folder: string) {
  const known = new Set((await bohu.project.media()).map((f: any) => f.path)), lost: string[] = [], steps = []
  for (const clip of old.clips) {
    const source = clip.src.startsWith('project:') ? clip.src : inside(folder, clip.src)
    if (!known.has(source)) lost.push(source.slice(8)); else steps.push({ op: 'append', source, in: clip.type === 'image' ? 0 : clip.in, ...(clip.type === 'image' ? { seconds: clip.out - clip.in } : { out: clip.out }) })
  }
  const result = steps.length ? await edit({ steps }) : { applied: 0 }
  return { ...result, lost }
}
