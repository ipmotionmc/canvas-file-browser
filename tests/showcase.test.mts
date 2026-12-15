import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  parseReplay,
  ReplayTimeline,
  validateSegments,
  sourceAt,
  presentationDuration,
} from '../src/core/operations.ts'
import { showcasePresentation } from '../website/src/player/showcase.ts'
import { withConversationPacing } from '../website/src/player/conversationPacing.ts'
import { markers, originalTiming, previewWindows, sequenceAt } from '../website/src/player/playback.ts'
import { finalScreening, shotMotion, shotOrigin, warmShot } from '../website/src/player/shotMotion.ts'

const source = parseReplay(
  JSON.parse(
    await readFile(new URL('../website/public/lighthouse.canvas-replay.json', import.meta.url), 'utf8')
  )
)
const film = { path: '灯塔以北.mp4', label: '成片', duration: 20000 }
const shots = ['03灯塔.jpg', '01日落.jpg', '02红帆.jpg'].map((name) => ({
  path: '画面/' + name,
  label: name,
  duration: 3000,
}))
const presentation = showcasePresentation(source, { shots, film })

test('the presentation warms one upcoming shot and only ends on the featured full film', () => {
  const bundle = parseReplay({ ...source, presentation })
  const state = new ReplayTimeline(bundle).atSequence(bundle.operations.length)
  const windows = previewWindows(presentation.segments)
  const first = windows[0]
  assert.equal(warmShot(windows, first.start - 701), undefined)
  assert.equal(warmShot(windows, first.start - 700), first)
  assert.equal(warmShot([{ ...first, document: true }], first.start - 50), undefined)
  const last = windows.at(-1)!
  assert.equal(finalScreening(bundle, state, windows, last.end), last)
  assert.equal(finalScreening(bundle, state, windows, last.end + 1), undefined)
  assert.equal(finalScreening(bundle, state, [{ ...last, offset: 1 }], last.end), undefined)
  assert.equal(finalScreening(bundle, state, [{ ...last, start: last.end - 3000 }], last.end), undefined)
  assert.equal(finalScreening(bundle, state, [{ ...last, versionId: first.versionId }], last.end), undefined)
})

test('close-ups use relative file coordinates and freeze with the shared clock', () => {
  const stage = { x: 100, y: 80, width: 800, height: 450 }
  const origin = shotOrigin({ x: 300, y: 200, width: 160, height: 90 }, stage)
  assert.deepEqual(origin, { x: -120, y: -60, scale: 0.2 })
  assert.equal(shotOrigin(null, stage), null)
  assert.equal(shotOrigin({ ...stage, width: 0 }, stage), null)
  const [first] = previewWindows(presentation.segments)
  const pose = (time: number, seek = 0, rate = 1, film = false) =>
    shotMotion(first, time, seek, rate, film, origin)
  const middle = pose(first.start + 1200)
  assert.equal(middle.controls, 1)
  assert.equal(pose(first.start).mat, 0)
  assert.equal(pose(first.end).mat, 0)
  assert.deepEqual(pose(first.start, first.start), middle)
  assert.deepEqual(pose(first.end - 20, first.end - 20), middle)
  assert.deepEqual(pose(first.end, 0, 1, true), middle)
  const enter = pose(first.start + 115)
  assert.ok(enter.mat > 0 && enter.mat < 1)
  assert.deepEqual(pose(first.start + 115), enter)
  assert.notEqual(enter.transform, middle.transform)
  assert.match(pose(first.start, 0, 4).transform, /translate3d\(0px, 0px/)
})

test('movie close-ups follow real writes and never synthesize events, even for concurrent jobs', () => {
  const replay = parseReplay({ ...source, presentation })
  const timeline = new ReplayTimeline(replay)
  assert.deepEqual(replay.operations, source.operations)
  assert.deepEqual(replay.initial, source.initial)
  const paced = withConversationPacing(replay.operations, presentation.segments)
  validateSegments(paced, replay.sourceDuration)
  const windows = previewWindows(paced)
  assert.deepEqual(
    windows.map((w) => w.label),
    ['01日落.jpg', '02红帆.jpg', '03灯塔.jpg', '成片']
  )
  const chapters = markers(replay.operations, paced, presentation.segments)
  for (const w of windows) {
    assert.equal(chapters.find((c) => c.id === w.id)?.time, w.start)
    const at = sourceAt(paced, w.start)
    assert.equal(sourceAt(paced, w.end - 0.01), at)
    const state = timeline.atSequence(sequenceAt(replay.operations, at))
    assert.ok(state.versions[w.versionId])
  }
  const finale = windows.at(-1)!
  assert.equal(finale.end, presentationDuration(paced))
  assert.equal(finale.end - finale.start, 20000)
  assert.equal(
    timeline.atSequence(replay.operations.length).versions[finale.versionId].nodeId,
    presentation.featuredNodeIds[0]
  )
  assert.deepEqual(previewWindows(originalTiming(replay.sourceDuration)), [])
})

test('a close-up cannot expose future results or load text as media', () => {
  const hold = presentation.segments.find((s) => s.previewVersionId)!
  const finale = presentation.segments.at(-1)!
  const text = new ReplayTimeline(source).atSequence(source.operations.length)
  const board = Object.values(text.versions).find((v) => v.path === '分镜.csv')!
  for (const id of [finale.previewVersionId, board.id, 'not-recorded']) {
    const segments = presentation.segments.map((s) => (s === hold ? { ...s, previewVersionId: id } : s))
    assert.throws(() => parseReplay({ ...source, presentation: { segments } }), /作品特写/)
  }
  const segments = presentation.segments.map((s, i) =>
    i === 0 ? { ...s, previewVersionId: hold.previewVersionId } : s
  )
  assert.throws(() => validateSegments(segments, source.sourceDuration), /作品特写/)
  assert.throws(() => showcasePresentation(source, { shots, film: shots[0] }), /成片应为视频/)
})

test('a document cut requires a recorded text version and never creates a viewer event', () => {
  const board = { path: '分镜.csv', label: '镜头安排', document: true as const, duration: 3600 }
  const presentation = showcasePresentation(source, { shots: [board, ...shots], film })
  const replay = parseReplay({ ...source, presentation })
  const paced = withConversationPacing(replay.operations, replay.presentation.segments)
  const cut = previewWindows(paced).find((w) => w.document)!
  const at = sourceAt(paced, cut.start)
  const state = new ReplayTimeline(replay).atSequence(sequenceAt(replay.operations, at))
  assert.equal(state.versions[cut.versionId].path, board.path)
  assert.equal(cut.end - cut.start, board.duration)
  assert.deepEqual(replay.operations, source.operations)
  assert.throws(() => showcasePresentation(source, { shots: [{ ...board, afterSequence: 1 }], film }))
  assert.throws(() => showcasePresentation(source, { shots: [{ ...board, path: film.path }], film }))
  for (const patch of [{ previewOffset: 60 }, { previewDocument: false }, { previewVersionId: undefined }]) {
    const segments = presentation.segments.map((s) => (s.previewDocument ? { ...s, ...patch } : s))
    assert.throws(() => parseReplay({ ...source, presentation: { segments } }))
  }
})

test('an editorial cut can compare an exact moment later in the recording, without seeking into the future', () => {
  const last = source.operations.length
  const shot = { ...film, label: '查看结尾', duration: 1800, offset: 17750, afterSequence: last }
  const edit = showcasePresentation(source, { shots: [shot], film })
  const replay = parseReplay({ ...source, presentation: edit })
  const paced = withConversationPacing(replay.operations, edit.segments)
  const [excerpt, whole] = previewWindows(paced)
  assert.equal(excerpt.offset, 17750)
  assert.equal(whole.offset, 0)
  assert.equal(excerpt.versionId, whole.versionId)
  assert.ok(whole.start >= excerpt.end)
  assert.throws(
    () => showcasePresentation(source, { shots: [{ ...shot, afterSequence: 1 }], film }),
    /素材出现前/
  )
  const segments = edit.segments.map((s) => (s.previewOffset ? { ...s, previewOffset: -1 } : s))
  assert.throws(() => validateSegments(segments, source.sourceDuration), /起点无效/)
  const invalid = showcasePresentation(source, { shots: [{ ...shots[0], offset: 100 }], film })
  assert.throws(() => parseReplay({ ...source, presentation: invalid }), /只有视频/)
})
