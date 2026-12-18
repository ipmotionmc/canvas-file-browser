import { guideMotion } from '../website/src/player/guideMotion.ts'
import { tableReferences } from '../website/src/player/tableReferences.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  createReplayState,
  OperationRecorder,
  ReplayTimeline,
  parseReplay,
  sourceAt,
  validateSegments,
  type ReplayResource,
  type FileChange,
} from '../src/core/operations.ts'
import { withConversationPacing } from '../website/src/player/conversationPacing.ts'
import {
  directReplay,
  locateTableFocus,
  resolveGuidance,
  readGuidance,
} from '../website/src/player/direction.ts'
import { markers, previewWindows } from '../website/src/player/playback.ts'
import { buildTypingTracks } from '../website/src/player/typewriter.ts'

function recording() {
  const actor = { kind: 'user' as const, id: 'creator' }
  const sha256 = createHash('sha256').update('test').digest('hex')
  const resource: ReplayResource = {
    id: 'sha256:' + sha256,
    sha256,
    size: 4,
    mime: 'video/mp4',
    encoding: 'base64',
    data: 'dGVzdA==',
  }
  const recorder = new OperationRecorder(createReplayState(), { [resource.id]: resource }, () => 0)
  const rect = { x: 1, y: 1, width: 160, height: 90 }
  recorder.append(
    'session.started',
    { session: { id: 'chat', title: '制作', provider: 'demo', status: 'idle', activity: '' } },
    actor
  )
  const write = (
    at: number,
    id: string,
    name = '03C.mp4',
    prior: string | null = null,
    parentId = 'root'
  ) => {
    const changes: FileChange[] = []
    if (parentId !== 'root')
      changes.push({ type: 'directory.created', id: parentId, parentId: 'root', name: parentId, rect })
    changes.push({
      type: 'file.written',
      id,
      parentId,
      name,
      versionId: id + at,
      resourceId: resource.id,
      expectedVersionId: prior,
      ...(!prior && { initialRect: rect }),
    })
    recorder.append('fs.committed', { transactionId: 'write-' + id + at, changes }, actor, { at })
  }
  const message = (at: number, text: string, references: string[] = []) =>
    recorder.append(
      'message.created',
      { id: 'reply', sessionId: 'chat', role: 'assistant', text, references },
      actor,
      { at }
    ).sequence
  const finish = () =>
    new ReplayTimeline(recorder.finish({ id: 'demo', title: '导览', description: '' }, undefined, 1600))
  return { recorder, actor, message, write, finish }
}

test('a quote is visible only after the last revision, on the version available then, without new OPs', () => {
  const f = recording()
  f.write(20, 'take')
  f.message(100, '初稿')
  f.recorder.append(
    'message.text.replaced',
    { id: 'reply', text: '注意看 03C.mp4，', expectedRevision: 0 },
    f.actor,
    { at: 125 }
  )
  f.recorder.append(
    'message.text.appended',
    { id: 'reply', text: '袖子穿帮了。', expectedRevision: 1 },
    f.actor,
    { at: 200 }
  )
  f.write(300, 'take', '03C.mp4', 'take20')
  const timeline = f.finish(),
    { bundle } = timeline,
    source = bundle.presentation.segments
  const original = structuredClone(bundle)
  assert.equal(directReplay(timeline, source, {}), source)
  const edit = directReplay(timeline, source, { auto: true })
  assert.deepEqual(bundle, original)
  assert.equal(directReplay(timeline, edit, { auto: true }), edit)
  const roundTrip = parseReplay(JSON.parse(JSON.stringify({ ...bundle, presentation: { segments: edit } })))
  const paced = withConversationPacing(roundTrip.operations, roundTrip.presentation.segments)
  validateSegments(paced, bundle.sourceDuration)
  const [shot] = previewWindows(paced)
  assert.equal(shot.versionId, 'take20')
  assert.equal(sourceAt(paced, shot.start + 400), 200)
  assert.ok(shot.start >= buildTypingTracks(bundle.operations, paced).get('reply')!.at(-1)!.times.at(-1)!)
  assert.equal(markers(bundle.operations, paced, edit).length, 1)
  assert.equal(resolveGuidance(timeline.atSource(125), shot.guidance!), undefined)
  assert.deepEqual(resolveGuidance(timeline.atPresentation(shot.start + 400, paced), shot.guidance!), {
    text: '注意看 03C.mp4，袖子穿帮了。',
    role: 'assistant',
  })
  assert.equal(timeline.atPresentation(shot.end + 300, paced).versions.take300.id, 'take300')
  assert.deepEqual(roundTrip.operations, original.operations)
  assert.deepEqual(roundTrip.resources, original.resources)
})

test('ambiguous, future, unrelated and missing references leave the existing edit alone', () => {
  for (const text of [
    '注意看 03C.mp4 的水面。',
    '注意看 08C 的水面。',
    '注意看 04B 和 03C。',
    '这次做了试拍。',
    '注意看 https://demo.test/04B.mp4',
  ]) {
    const f = recording()
    f.write(20, 'A')
    f.write(30, 'B', '03C.mp4', null, 'drafts')
    f.write(40, 'C', '04B.mp4')
    f.message(100, text)
    f.write(180, 'future', '08C.mp4')
    const t = f.finish(),
      input = t.bundle.presentation.segments
    assert.equal(directReplay(t, input, { auto: true }), input, text)
  }
})

test('a unique version reference can resolve an ambiguous name, with no frame coordinates inferred', () => {
  const f = recording()
  f.write(20, 'A')
  f.write(30, 'B', '03C.mp4', null, 'drafts')
  f.message(110, '注意看 03C.mp4 的水面。', ['B'])
  const t = f.finish()
  const [shot] = previewWindows(directReplay(t, t.bundle.presentation.segments, { auto: true }))
  assert.equal(shot.versionId, 'B30')
  assert.equal(shot.guidance?.frames, undefined)
})

test('auto prefers the continuity issue, and never replaces the existing preview for a version', () => {
  const f = recording()
  f.write(20, 'A')
  f.write(30, 'B', '04C.mp4')
  f.message(110, '04C 保留到转场。03C 还有穿帮，袖子不一致。')
  const t = f.finish(),
    input = t.bundle.presentation.segments
  const [shot] = previewWindows(directReplay(t, input, { auto: true }))
  assert.equal(shot.versionId, 'A20')
  const legacy = {
    id: 'legacy',
    kind: 'hold' as const,
    from: 1600,
    to: 1600,
    duration: 3000,
    label: '试看',
    previewVersionId: 'A20',
  }
  const annotated = directReplay(t, [...input, legacy], { auto: true })
  assert.deepEqual(
    previewWindows(annotated).map((w) => w.versionId),
    ['B30', 'A20']
  )
  assert.equal(annotated.at(-1), legacy)
})

test('manual frame pairs reference real video versions and require the original words and valid coordinates', () => {
  const f = recording()
  f.write(20, 'A')
  f.write(30, 'B', '03D.mp4')
  const excerpt = '红袖连上了。'
  const messageSequence = f.message(90, excerpt)
  f.write(200, 'C', '05D.mp4')
  const t = f.finish(),
    input = t.bundle.presentation.segments
  const cue = {
    messageSequence,
    file: '03D.mp4',
    excerpt,
    frames: [
      { label: '原镜头', file: '03C.mp4', ms: 2020 },
      { label: '补拍', ms: 1060, circle: { x: 0.29, y: 0.24, radius: 0.1 } },
    ],
  }
  const edit = directReplay(t, input, { cues: [cue] })
  const segment = edit.find(readGuidance)!
  assert.deepEqual(
    readGuidance(segment)?.frames?.map((f) => f.versionId),
    ['A20', 'B30']
  )
  const damaged = {
    ...segment,
    guidance: { ...readGuidance(segment), frames: [{ url: 'https://demo.test/' }] },
  }
  assert.equal(readGuidance(damaged), undefined)
  for (const changes of [
    { excerpt: '从未说过。' },
    { file: '05D.mp4' },
    { offset: 100 },
    { frames: [{ file: '05D.mp4', ms: 0, label: '未来' }] },
    { frames: [{ ms: 200, label: '错误', circle: { x: 2, y: 0, radius: 0.5 } }] },
  ]) {
    assert.throws(() => directReplay(t, input, { cues: [{ ...cue, ...changes }] }))
  }
})

test('guide motion orders the quote, connector and annotations, without a second trace on exit', () => {
  const shot = { id: 'test', label: 'cut', versionId: 'v', start: 2000, end: 10200, offset: 0, lead: 0 }
  const at = (time: number) => guideMotion(shot, time, 0, false)
  assert.equal(at(2000).opacity, 0)
  assert.equal(at(2300).opacity, 1)
  assert.ok(at(2300).trace > 0 && at(2300).trace < 1)
  assert.equal(at(2980).anchor, 1)
  assert.equal(at(2980).art, 0)
  assert.equal(at(4500).art, 1)
  assert.equal(at(4780).annotation(0), 1)
  assert.equal(at(4780).annotation(1), 0)
  assert.equal(at(5800).annotation(1), 1)
  assert.equal(at(9980).anchor, 0)
  assert.equal(at(10200).art, 0)
  assert.equal(at(10200).opacity, 0)
  assert.equal(guideMotion(shot, 2000, 2000, false).anchor, 1)
  assert.equal(guideMotion(shot, 2000, 0, true).trace, 1)
  assert.equal(guideMotion(shot, 5000, 5000, true).mediaTime, at(5000).mediaTime)
})

test('table cues bind unique cells in arbitrary CSV and TSV layouts, including the first column', () => {
  const csv = '旁白,备注,编号\n"第一句, 第二句",预备,A-1\n看着船,下一场,A-2\n看着船,尾声,A-3'
  assert.deepEqual(locateTableFocus(csv, '片单.csv', { rows: ['A-3', '下一场'], column: '旁白' }), {
    rows: [1, 2],
    column: 0,
  })
  assert.deepEqual(
    locateTableFocus('编号\t备注\nA\t水面\nB\t甲板', 'notes.tsv', { rows: ['甲板'], column: '备注' }),
    { rows: [1], column: 1 }
  )
  for (const cue of [{ rows: ['看着船'] }, { rows: ['A-4'] }, { rows: ['A-1'], column: '不存在' }]) {
    assert.throws(() => locateTableFocus(csv, '片单.csv', cue), /唯一定位/)
  }
  assert.throws(() => locateTableFocus(csv, '片单.md', { rows: ['尾声'] }), /CSV/)
})

test('a literal file containing + wins, and a partial reference list never silently drops a file', () => {
  const f = recording()
  f.write(20, 'a', 'A.mp4')
  f.write(30, 'b', 'B.mp4')
  f.write(40, 'both', 'A.mp4 + B.mp4')
  const v = f.finish().atSource(50).versions
  const lookup = (key: string) => Object.values(v).find((version) => version.path === key) ?? null
  assert.deepEqual(tableReferences('A.mp4 + B.mp4', lookup), [v.both40])
  assert.deepEqual(tableReferences('B.mp4 + A.mp4', lookup), [v.b30, v.a20])
  assert.deepEqual(tableReferences('["A.mp4","B.mp4"]', lookup), [v.a20, v.b30])
  assert.equal(tableReferences('A.mp4 + future.mp4', lookup), undefined)
  assert.equal(tableReferences('不涉及文件的 A + B', lookup), undefined)
})

test('recorded chapters and guided previews retain separate playheads and chapter titles', () => {
  const f = recording()
  f.write(20, 'A')
  f.recorder.append('chapter.marked', { title: '分镜' }, f.actor, { at: 40 })
  const excerpt = '这一版先看袖子。'
  const messageSequence = f.message(100, excerpt)
  const t = f.finish(),
    { bundle } = t
  const edit = directReplay(t, bundle.presentation.segments, {
    cues: [{ messageSequence, excerpt, file: '03C.mp4', title: '看袖子' }],
  })
  const paced = withConversationPacing(bundle.operations, edit)
  const chapters = markers(bundle.operations, paced, edit)
  assert.deepEqual(
    chapters.map((c) => c.title),
    ['分镜', '看袖子']
  )
  assert.equal(chapters[1].time, previewWindows(paced)[0].start)
  assert.deepEqual(
    markers(bundle.operations, bundle.presentation.segments).map((c) => c.title),
    ['分镜']
  )
})
