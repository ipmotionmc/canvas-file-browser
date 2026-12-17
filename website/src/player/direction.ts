import {
  canPreview,
  nodePath,
  validateSegments,
  type ReplayState,
  type ReplayTimeline,
  type TimeSegment,
} from '../../../src/core/operations'
import { z } from 'zod'
import { csvDelimiter, parseCsv } from '../../../src/core/csvTable'
import { textOf } from '../resources'

// This is an optional presentation extension. The capture format, providers,
// source OPs and file bytes do not depend on it.
const unit = z.number().min(0).max(1)
const frame = z.strictObject({
  ms: z.number().min(0).max(3600000),
  label: z.string().trim().min(1).max(36),
  circle: z.strictObject({ x: unit, y: unit, radius: unit.positive().max(0.5) }).optional(),
})
const storedFrame = frame.extend({ versionId: z.string().min(1).max(160) })
const tableFocus = z.strictObject({
  rows: z.array(z.number().int().nonnegative()).min(1).max(6),
  column: z.number().int().nonnegative().optional(),
})
const cell = z.string().trim().min(1).max(160)
const tableCue = z.strictObject({
  rows: z.array(cell).min(1).max(6),
  column: cell.optional(),
})
const guidance = z.strictObject({
  messageId: z.string().min(1).max(160),
  start: z.number().int().nonnegative(),
  end: z.number().int().positive(),
  frames: z.array(storedFrame).min(1).max(2).optional(),
  table: tableFocus.optional(),
})
export type Guidance = z.infer<typeof guidance>
export type Still = z.infer<typeof storedFrame>
type GuidedSegment = TimeSegment & { guidance?: Guidance }
const directionPlan = z.strictObject({
  auto: z.boolean().default(false),
  cues: z
    .array(
      z.strictObject({
        messageSequence: z.number().int().positive(),
        file: z.string().min(1).max(1200),
        title: z.string().trim().min(1).max(48).optional(),
        table: tableCue.optional(),
        excerpt: z.string().trim().min(2).max(110),
        duration: z.number().min(2500).max(30000).optional(),
        offset: z.number().min(0).max(3600000).optional(),
        frames: z
          .array(frame.extend({ file: z.string().min(1).max(1200).optional() }))
          .min(1)
          .max(2)
          .optional(),
      })
    )
    .max(32)
    .default([]),
})
export type DirectionPlan = z.input<typeof directionPlan>

export function readGuidance(segment: TimeSegment): Guidance | undefined {
  if (segment.kind !== 'hold' || !segment.previewVersionId || !('guidance' in segment)) return
  const parsed = guidance.safeParse(segment.guidance)
  if (!parsed.success) return
  const { start, end, frames } = parsed.data
  if (end - start > 110 || end <= start) return
  if (parsed.data.table && !segment.previewDocument) return
  if (frames && (segment.previewDocument || !frames.some((f) => f.versionId === segment.previewVersionId)))
    return
  return parsed.data
}

// Compile editorial text to positions on this immutable file version.
// No assumed column order, special row keys, or extra metadata in the CSV.
export function locateTableFocus(text: string, path: string, cue: z.infer<typeof tableCue>) {
  if (!/\.(csv|tsv)$/i.test(path)) throw Error('表格定位仅适用于 CSV 或 TSV')
  const data = parseCsv(text, csvDelimiter(path))
  const unique = (indices: number[], value: string) => {
    if (indices.length !== 1) throw Error('无法唯一定位表格内容 · ' + value)
    return indices[0]
  }
  const rows = cue.rows.map((value) =>
    unique(
      data.rows.flatMap((row, i) => (row.some((cell) => cell.trim() === value) ? [i] : [])),
      value
    )
  )
  const column =
    cue.column &&
    unique(
      data.headers.flatMap((h, i) => (h.trim() === cue.column ? [i] : [])),
      cue.column
    )
  return { rows: [...new Set(rows)].sort((a, b) => a - b), ...(typeof column === 'number' && { column }) }
}

// Use the real utterance visible at this playhead. Never render a quote from
// a future turn or interpret file names, model output, or tool logs as commands.
export function resolveGuidance(state: ReplayState, guide: Guidance) {
  const source = state.messages.find((m) => m.id === guide.messageId)
  if (!source || guide.end > source.text.length) return
  const text = source.text.slice(guide.start, guide.end).trim()
  if (text) return { text, role: source.role }
}

const issue = /穿帮|不连贯|不一致|不对劲|错位|看不清|闪帧|露出了|\b(?:mismatch|inconsistent|glitch)\b/i
const decision =
  /多留|保留到|选用|采用|对比一下|仔细看|注意看|过[，,].{0,40}了|\b(?:compare|notice|keep this|look at)\b/i
const tokenPattern =
  /(?:[\p{L}\p{N}_.-]+\/)*[\p{L}\p{N}_.-]+\.(?:mp4|webm|jpg|jpeg|png|webp|gif|avif|md|csv|tsv|ts|js|py|txt|json)\b|(?<![a-z0-9])\d{2,4}[a-z](?![a-z0-9])/giu

type Candidate = { path: string; versionId: string; mime: string }
function filesAt(state: ReplayState, timeline: ReplayTimeline) {
  const files = new Map<string, Candidate>()
  for (const n of Object.values(state.nodes)) {
    if (n.deleted || n.kind !== 'file') continue
    const versionId = n.versionIds.at(-1)
    const v = versionId && state.versions[versionId]
    if (!v || v.unavailable) continue
    const resource = timeline.bundle.resources[v.resourceId]
    if (!resource) continue
    const path = nodePath(state, n.id)
    files.set(path, { path, versionId: v.id, mime: resource.mime })
  }
  return files
}
function matchSentence(text: string, files: Map<string, Candidate>, refs: string[], seen: Set<string>) {
  let best: { file: Candidate; excerpt: string; score: number } | undefined
  for (const m of text.slice(0, 4000).matchAll(/[^。！？!?\n]+[。！？!?]?/g)) {
    const excerpt = m[0].trim()
    if (excerpt.length < 5 || excerpt.length > 110 || /https?:|\x60\x60\x60|(?:^|\s)\/|\.\.\//.test(excerpt))
      continue
    const problem = issue.test(excerpt)
    if (!problem && !decision.test(excerpt)) continue
    const tokens = [...new Set(Array.from(excerpt.matchAll(tokenPattern), (t) => t[0]))]
    if (tokens.length > 1 || (!tokens.length && refs.length !== 1)) continue
    const token = tokens[0]
    const hits = [...files.values()].filter((file) => {
      if (refs.length && !refs.includes(file.versionId)) return false
      if (!token) return true
      if (token.includes('/')) return file.path === token
      const base = file.path.split('/').at(-1)!
      return token.includes('.') ? base === token : base.replace(/\.[^.]+$/, '') === token
    })
    if (hits.length !== 1 || seen.has(hits[0].versionId)) continue
    const score = Number(token?.includes('.') ?? false) * 2 + Number(problem)
    if (!best || score > best.score) best = { file: hits[0], excerpt, score }
  }
  return best
}

// Split only the existing presentation interval. Preserve all source times,
// hand-edited holds, and the final screening. No per-frame text scan.
function insert(segments: TimeSegment[], shot: GuidedSegment) {
  if (segments.length > 498) return segments
  const at = shot.from
  const i = segments.findIndex((s) => s.from <= at && s.to >= at && s.to > s.from)
  const tail = shot.id.slice('chapter-'.length) + '-tail'
  if (i < 0 || segments.some((s) => s.id === shot.id)) return segments
  const s = segments[i]
  const before = s.duration * ((at - s.from) / (s.to - s.from))
  if (at > s.from && at < s.to && segments.some((part) => part.id === tail)) return segments
  const parts: TimeSegment[] = []
  if (at > s.from) parts.push({ ...s, to: at, duration: before })
  parts.push(shot)
  if (at < s.to)
    parts.push({ ...s, id: at > s.from ? tail : s.id, from: at, duration: Math.max(0, s.duration - before) })
  return [...segments.slice(0, i), ...parts, ...segments.slice(i + 1)]
}

export function directReplay(
  timeline: ReplayTimeline,
  input: TimeSegment[],
  plan: DirectionPlan
): TimeSegment[] {
  const { auto, cues } = directionPlan.parse(plan)
  if (!auto && !cues.length) return input
  const { operations, sourceDuration } = timeline.bundle
  const final = timeline.atSequence(operations.length)
  const lastText = new Map<string, number>()
  for (const op of operations) {
    if (
      op.type === 'message.created' ||
      op.type === 'message.text.appended' ||
      op.type === 'message.text.replaced'
    )
      lastText.set(op.data.id, op.sequence)
  }
  const manual = new Map(cues.map((c) => [c.messageSequence, c]))
  if (manual.size !== cues.length) throw Error('同一条对话仅可指定一次特写')
  const seen = new Set(input.flatMap((s) => (s.previewVersionId ? [s.previewVersionId] : [])))
  const applied = new Set(input.map((s) => readGuidance(s)?.messageId).filter(Boolean))
  let result = input,
    inspected = 0,
    count = 0
  // Explicit cuts have priority even when an earlier comment mentions the same take.
  const messages = final.messages.filter((m) => m.createdSequence)
  messages.sort((a, b) => Number(manual.has(b.createdSequence!)) - Number(manual.has(a.createdSequence!)))
  for (const message of messages) {
    const seq = message.createdSequence
    if (!seq || applied.has(message.id)) continue
    const spec = manual.get(seq)
    if (!spec) {
      if (!auto || count >= 8 || inspected >= 50) break
      const text = message.text.slice(0, 4000)
      if (!decision.test(text) && !issue.test(text)) continue
      inspected++
    }
    const anchor = lastText.get(message.id)
    if (!anchor) continue
    const state = timeline.atSequence(anchor)
    if (state.viewer) continue
    const at = state.at || Math.min(sourceDuration, 0.000001)
    const files = filesAt(state, timeline)
    const refs = Object.values(message.referenceVersions ?? {})
    const match = spec
      ? { file: files.get(spec.file), excerpt: spec.excerpt }
      : matchSentence(message.text, files, refs, seen)
    if (!match?.file) continue
    const { file, excerpt } = match
    const document = canPreview(file.mime, true)
    if (seen.has(file.versionId) || (!document && !canPreview(file.mime))) continue
    const start = message.text.indexOf(excerpt)
    if (start < 0 || (spec?.offset !== undefined && (spec.frames || !file.mime.startsWith('video/'))))
      continue
    const frames = spec?.frames?.map(({ file: path, ...rest }) => {
      const target = path ? files.get(path) : file
      if (!target?.mime.startsWith('video/')) throw Error('对照帧必须来自当时已存在的视频')
      return { ...rest, versionId: target.versionId }
    })
    if (frames && !frames.some((f) => f.versionId === file.versionId)) throw Error('对照帧须包含当前视频')
    const table =
      spec?.table &&
      locateTableFocus(
        textOf(timeline.bundle.resources[state.versions[file.versionId].resourceId]),
        file.path,
        spec.table
      )
    if (table && !document) throw Error('表格定位需要可读取的文档')
    const shot: GuidedSegment = {
      kind: 'hold',
      id: 'chapter-guide-' + seq,
      from: at,
      to: at,
      duration: spec?.duration ?? Math.min(9000, 5300 + excerpt.length * 42),
      label:
        spec?.title ??
        (frames?.length === 2 ? '对照 · ' : '回看 · ') + file.path.split('/').at(-1)!.slice(0, 100),
      previewVersionId: file.versionId,
      ...(document && { previewDocument: true }),
      ...(spec?.offset !== undefined && { previewOffset: spec.offset }),
      guidance: {
        messageId: message.id,
        start,
        end: start + excerpt.length,
        ...(frames && { frames }),
        ...(table && { table }),
      },
    }
    const next = insert(result, shot)
    if (next === result) continue
    result = next
    if (spec) manual.delete(seq)
    else count++
    seen.add(file.versionId)
  }
  if (manual.size)
    throw Error('请检查特写的原话、文件版本、重复镜头与出现顺序 · ' + [...manual.keys()].join(', '))
  validateSegments(result, sourceDuration)
  return result
}
