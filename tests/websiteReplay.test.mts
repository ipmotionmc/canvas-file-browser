import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createReplayState,
  OperationRecorder,
  recommendPresentation,
  ReplayTimeline,
  parseReplay,
  presentationDuration,
  sourceAt,
  validateSegments,
  verifyResources,
} from '../src/core/operations.ts'
import { RecordingService } from '../src/main/recording/service.ts'
import { ReplaySource } from '../src/renderer/src/sources/replaySource.ts'
import { CASES } from '../website/src/cases.ts'
import { markers, originalTiming, sequenceAt } from '../website/src/player/playback.ts'
import { formatTime } from '../website/src/player/format.ts'
import { withConversationPacing } from '../website/src/player/conversationPacing.ts'

for (const item of CASES) {
  test('gallery agrees with package and preserves seek boundaries / ' + item.cover, async () => {
    const bundle = parseReplay(
      JSON.parse(await readFile(new URL('../website/public/' + item.file, import.meta.url), 'utf8'))
    )
    assert.equal(bundle.id, item.id)
    const edit = withConversationPacing(bundle.operations, bundle.presentation.segments)
    validateSegments(edit, bundle.sourceDuration)
    assert.equal(formatTime(presentationDuration(edit)), item.duration)
    const chapterList = markers(bundle.operations, edit, bundle.presentation.segments)
    assert.ok(chapterList.length)
    const original = originalTiming(bundle.sourceDuration)
    assert.deepEqual(
      markers(bundle.operations, original, bundle.presentation.segments).map((c) => c.id),
      chapterList.map((c) => c.id)
    )
    for (const marker of chapterList) {
      const at = sourceAt(edit, marker.time)
      const index = sequenceAt(bundle.operations, at)
      const op = bundle.operations.find((o) => o.id === marker.id)
      if (op) assert.ok(op.sequence <= index, marker.title)
      assert.ok(index === bundle.operations.length || bundle.operations[index].at > at)
    }
    if (item.cover !== 'lighthouse') return
    await verifyResources(bundle.resources)
    const timeline = new ReplayTimeline(bundle)
    const end = timeline.atSequence(bundle.operations.length)
    const prompts = end.messages.filter((m) => m.role === 'user')
    const answers = end.messages.filter((m) => m.role === 'assistant')
    assert.equal(prompts.length, 2)
    assert.equal(answers.length, 5)
    assert.ok(end.messages.every((m) => m.complete && m.text.length > 0))
    assert.ok(answers.every((m) => m.revision > 1))
    assert.equal(end.tools.length, 13)
    assert.ok(end.tools.every((t) => t.status === 'completed'))
    assert.equal(Object.values(end.sessions)[0].status, 'completed')
    const firstReply = timeline.atSequence(answers[0].createdSequence!)
    assert.ok(firstReply.messages[1].text.length < answers[0].text.length)
    assert.equal(firstReply.tools.length, 0)
    const firstTurn = timeline.atSequence(prompts[1].createdSequence! - 1)
    assert.deepEqual(
      firstTurn.messages.map((m) => m.text),
      end.messages.slice(0, 4).map((m) => m.text)
    )
    assert.equal(
      Object.values(firstTurn.nodes).some((n) => n.name.endsWith('.mp4')),
      false
    )
    assert.equal(
      Object.keys(bundle.resources).filter((id) => bundle.resources[id].mime === 'video/mp4').length,
      1
    )
    const nodes = Object.values(end.nodes)
    const board = nodes.find((n) => n.name === '分镜.csv')!
    assert.equal(board.versionIds.length, 3)
    assert.equal(firstTurn.nodes[board.id].versionIds.length, 2)
    assert.equal(timeline.atSequence(0).messages.length, 0)
    assert.equal(nodes.filter((n) => n.kind === 'file' && !n.deleted).length, 12)
    const source = new ReplaySource(end, bundle.resources, (id) => 'blob:' + id)
    const files = await source.list(end.rootId)
    assert.deepEqual(
      files.slice(0, 3).map((n) => n.name),
      ['工程', '画面', '声音']
    )
    assert.equal(files[1].childCount, 4)
    assert.ok((await source.readLayout(end.rootId)).document?.items['灯塔以北.mp4'])
    const changes: string[][] = []
    source.onDirectoryChange((e) => changes.push(e.paths))
    source.update({ ...end, camera: { ...end.camera, zoom: 2 } })
    assert.equal(changes.length, 0)
    const first = timeline.atSequence(end.versions[board.versionIds[0]].sequence)
    source.update(first)
    assert.ok(changes.at(-1)?.includes(end.rootId))
    assert.equal(
      (await source.list(end.rootId)).some((n) => n.name.endsWith('.mp4')),
      false
    )
    source.update(end)
    const csv = await source.readCsv(board.id)
    const images = await source.csvAttachments(
      board.id,
      csv.data.rows.map((row) => row.at(-1)!)
    )
    assert.equal(images.length, 4)
    assert.ok(images.every((i) => i.url?.startsWith('blob:')))
    assert.equal(
      bundle.resources[
        end.versions[end.nodes[bundle.presentation.featuredNodeIds![0]].versionIds[0]].resourceId
      ].mime,
      'video/mp4'
    )
  })
}

test('original clock covers all 24 hours with valid segment lengths', () => {
  for (const duration of [0, 1.6, 3600000, 3600000.5, 86400000]) {
    const clock = originalTiming(duration)
    validateSegments(clock, duration)
    assert.equal(sourceAt(clock, duration), duration)
  }
})

test('finishing and recommending a long continuous take both honor the one-hour segment cap', () => {
  const duration = 3600000.5
  const recorder = new OperationRecorder(createReplayState('一个长项目'), {}, () => 0)
  const actor = { kind: 'user', id: 'director' } as const
  for (const at of [0, duration])
    recorder.append('chapter.marked', { title: String(at) }, actor, { at })
  const bundle = recorder.finish({ id: 'long-take', title: '长片', description: '' })
  assert.equal(bundle.presentation.segments.length, 2)
  assert.equal(presentationDuration(bundle.presentation.segments), duration)
  const busy = Array.from({ length: 1301 }, (_, i) => ({ at: i * 3000, type: 'tool.updated' }))
  validateSegments(recommendPresentation(busy, busy.at(-1)!.at), busy.at(-1)!.at)
  const fullDay = recorder.finish({ id: 'day', title: '全天', description: '' }, undefined, 86400000)
  assert.equal(fullDay.presentation.segments.length, 24)
})

test('stopping immediately after a render captures the actual MP4 even before the polling interval', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'canvas-stop-render-'))
  const recording = new RecordingService(join(dir, '.output'))
  t.after(async () => {
    await recording.flush()
    await rm(dir, { recursive: true, force: true })
  })
  await recording.start(dir)
  const clip = await readFile(new URL('../website/demo-assets/color-sample.mp4', import.meta.url))
  await writeFile(join(dir, 'final.mp4'), clip)
  const { path, status } = await recording.stop()
  assert.deepEqual(status.warnings, [])
  const saved = parseReplay(JSON.parse(await readFile(path, 'utf8')))
  const file = Object.values(saved.resources).find((r) => r.mime === 'video/mp4')
  assert.ok(file)
  assert.deepEqual(Buffer.from(file.data, 'base64'), clip)
})
