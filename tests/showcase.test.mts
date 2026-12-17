import { ReplaySource } from '../src/renderer/src/sources/replaySource.ts'
import { framingCue, composeFrame } from '../website/src/player/cameraDirection.ts'
import { videoPosterLoader } from '../website/src/player/videoPosters.ts'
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

test('a hosted canvas retries a failed thumbnail once using the same image from the site', async (t) => {
  const state = new ReplayTimeline(source).atSequence(source.operations.length)
  const photo = Object.values(state.nodes).find(n => n.name === '03灯塔.jpg')!
  const version = state.versions[photo.versionIds.at(-1)!]
  const image = source.resources[version.resourceId]
  const files = new ReplaySource(
    state,
    { ...source.resources, [image.id]: { ...image, encoding: 'external' } },
    () => 'https://cdn.example/frame.jpg',
    undefined,
    () => './frame.jpg'
  )
  const entry = (await files.list(photo.parentId!)).find(e => e.id === photo.id)!
  const requests: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    requests.push(url)
    if (url.startsWith('https:')) throw new TypeError('interrupted')
    return new Response('original', { headers: { 'Content-Type': 'image/jpeg' } })
  })
  assert.equal(await (await files.thumbnail(entry))?.text(), 'original')
  assert.deepEqual(requests, ['https://cdn.example/frame.jpg', './frame.jpg'])
})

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

test('the camera only approaches a current file during an authored lead-in', () => {
  const windows = previewWindows(presentation.segments)
  const first = windows[0]
  const timeline = new ReplayTimeline(source)
  const state = timeline.atSource(sourceAt(presentation.segments, first.start))
  const version = state.versions[first.versionId]
  const before = timeline.atSequence(version.sequence - 1)
  const at = first.start - 540
  const cue = framingCue(windows, windows.at(-1), state, at, 5, 1)!
  assert.equal(cue.nodeId, version.nodeId)
  assert.equal(cue.seekId, 5)
  assert.equal(framingCue(windows, undefined, before, at, 5, 1), undefined)
  assert.equal(framingCue(windows, undefined, state, first.start - first.lead, 5, 1), undefined)
  assert.equal(framingCue([{ ...first, lead: 0 }], undefined, state, at, 5, 1), undefined)
  assert.equal(framingCue(windows, undefined, state, first.start + 1300, 5, 1), undefined)
  assert.equal(framingCue([], undefined, state, at, 5, 1), undefined)
  const n = state.nodes[cue.nodeId]
  const replaced = {
    ...state,
    nodes: { ...state.nodes, [n.id]: { ...n, versionIds: [...n.versionIds, 'newer'] } },
  }
  assert.equal(framingCue(windows, undefined, replaced, at, 5, 1), undefined)
})

test('a canvas approach follows the projected node, freezes, and skips late, oversized or rapid cuts', () => {
  const shot = previewWindows(presentation.segments)[0]
  const cue = { shot, time: shot.start - 600, nodeId: 'n', seekId: 1, speed: 1, finale: false }
  const view = { x: -12, y: 450, zoom: 0.72 }
  const frame = { width: 1200, height: 760 }
  const viewport = { width: 940, height: 375 }
  const file = { x: 90, y: 220, width: 98, height: 60 }
  const create = (patch = {}, box = file) => composeFrame({ ...cue, ...patch }, view, frame, viewport, box)
  const plan = create()!
  const fit = Math.min(viewport.width / frame.width, viewport.height / frame.height)
  const centre = view.x + (file.x + file.width / 2 - viewport.width / 2) / (view.zoom * fit)
  const start = plan.at(cue.time)
  assert.deepEqual(start.camera, view)
  assert.equal(start.strength, 0)
  let zoom = 0
  let lastX = file.x + file.width / 2
  for (let t = cue.time; t <= shot.start; t += 20) {
    const pose = plan.at(t)
    assert.deepEqual(pose, plan.at(t))
    assert.ok(pose.camera.zoom >= zoom)
    zoom = pose.camera.zoom
    const projected = viewport.width / 2 + (centre - pose.camera.x) * fit * zoom
    assert.ok(projected >= lastX - 1e-7 && projected < viewport.width / 2)
    lastX = projected
  }
  assert.ok(zoom > view.zoom && zoom <= view.zoom * 1.66)
  assert.ok(create({ finale: true })!.at(shot.start).camera.zoom > zoom)
  assert.equal(plan.at(shot.start + 320).strength, 0)
  assert.equal(create({}, { ...file, x: -300 }), undefined)
  assert.equal(create({}, { ...file, width: 580 }), undefined)
  assert.equal(create({ speed: 2 }), undefined)
  assert.equal(create({ time: shot.start - 45 }), undefined)
})

test('video stills use the requested file version and support offline JPEGs without a network read', async () => {
  const last = presentation.segments.at(-1)!
  const first = { ...last, id: 'earlier' }
  const poster = videoPosterLoader([first, last], {
    earlier: 'data:image/jpeg;base64,YWJj',
    [last.id]: 'data:image/jpeg;base64,ZA==',
  })!
  const state = new ReplayTimeline(source).atSequence(source.operations.length)
  const files = new ReplaySource(
    state,
    source.resources,
    () => {
      throw Error('unexpected original media read')
    },
    poster
  )
  const entry = (await files.list(state.rootId)).find((e) => e.name === film.path)!
  const blob = await files.thumbnail(entry)
  assert.equal(blob?.type, 'image/jpeg')
  assert.equal(await blob?.text(), 'abc')
  assert.equal(await poster('other version'), null)
  assert.equal(videoPosterLoader([last]), undefined)
  assert.equal(
    await videoPosterLoader([last], { [last.id]: 'https://example.org/untrusted.jpg' })!(
      last.previewVersionId!
    ),
    null
  )
})
